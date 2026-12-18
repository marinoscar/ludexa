import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import ReplayRounded from '@mui/icons-material/ReplayRounded';
import { Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogTitle, IconButton, Stack, Typography } from '@mui/material';
import { getGame, type AnyGameModule } from '@ludexa/game-registry';
import type { GameViewProps, NewGameRequest, SessionSnapshot } from '@ludexa/game-sdk';
import { useEffect, useState, type ComponentType, type ReactElement } from 'react';
import { Link as RouterLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { markGameOpen } from '../../packs/state';
import { loadGameView } from '../../services/gameViews';
import { openPlaySession, preferredPlayMode, type PlaySession } from '../../services/playSession';
import { toResultRecord } from '../../services/saveStore';
import { playPath } from '../../services/sessions';
import { syncAchievements } from '../../services/statistics';
import { useProfiles } from '../../services/profiles';
import { focusStyles, SkipLink } from '../../shell/ConsumerShell';
import { GameNotFound } from './GameDetailsPage';
import { useGameTitle } from './useGameAvailability';

export const STORAGE_FAILURE_NOTICE = "Progress can't be saved on this device right now.";

/** What the next round deals: a fresh game, or the same deal again (restart, #24). */
interface NextRound {
  readonly seed?: number;
  readonly options?: unknown;
}

interface Loaded {
  readonly session: PlaySession;
  readonly View: ComponentType<GameViewProps<unknown, unknown>>;
}

/**
 * Runs one game, full-bleed in the game's own colours, with minimal chrome
 * (back to the library, new game). Resumes the active save of the mode or deals
 * a new game. The tab going to the background pauses the clock and saves; a
 * `pagehide` saves too. A storage failure never stops play: the game continues
 * in memory and a quiet notice says progress can't be saved right now.
 */
export function PlayPage(): ReactElement {
  // While a game is open the server game pack sync waits (E04, #164).
  useEffect(() => markGameOpen(), []);
  const { gameId = '' } = useParams();
  const game = getGame(gameId);
  if (!game) {
    return (
      <Box component="main" id="main" sx={{ p: 3 }}>
        <GameNotFound />
      </Box>
    );
  }
  return <GameRunner game={game} />;
}

function GameRunner({ game }: { game: AnyGameModule }): ReactElement {
  const { manifest } = game;
  const name = useGameTitle(game);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const asked = params.get('mode');
  const requested = asked !== null && manifest.modes.some((m) => m.id === asked) ? asked : null;
  const { store, health, activeProfile, touch } = useProfiles();
  const [round, setRound] = useState(0);
  const [next, setNext] = useState<NextRound>({});
  /** A brief, neutral line about the attempt the player just ended without a win (#24). */
  const [ended, setEnded] = useState<string | null>(null);
  /** The question the New game dialog asks, or null when it is closed. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [snapshot, setSnapshot] = useState<SessionSnapshot<unknown, unknown> | null>(null);
  const [storageFailed, setStorageFailed] = useState(false);
  const [failed, setFailed] = useState(false);
  const c = manifest.theme.colors;

  // No mode named (the library's Play), or an unknown one: open the player's preferred
  // mode (#26), written into the address so a reload comes back to the same game.
  useEffect(() => {
    if (requested) return;
    let live = true;
    void preferredPlayMode(game, store, activeProfile.id)
      .catch(() => manifest.modes[0]!.id)
      .then((preferred) => {
        if (live) navigate(playPath(manifest.id, preferred), { replace: true });
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requested, store, activeProfile.id, manifest.id]);

  useEffect(() => {
    if (!requested) return;
    let live = true;
    let session: PlaySession | null = null;
    setLoaded(null);
    setSnapshot(null);
    setFailed(false);
    void (async () => {
      try {
        const [opened, View] = await Promise.all([
          openPlaySession({
            game,
            store,
            profileId: activeProfile.id,
            mode: requested,
            seed: next.seed,
            options: next.options,
            onStorageFailure: () => live && setStorageFailed(true),
            onSnapshot: (next) => live && setSnapshot(next),
          }),
          loadGameView(game),
        ]);
        session = opened;
        if (!live) return;
        setSnapshot(opened.controller.getSnapshot());
        setLoaded({ session: opened, View: View as ComponentType<GameViewProps<unknown, unknown>> });
      } catch {
        if (live) setFailed(true);
      }
    })();

    const onVisibility = () => {
      if (!session) return;
      if (document.visibilityState === 'hidden') session.controller.background();
      else session.controller.foreground();
    };
    const onPageHide = () => {
      if (!session) return;
      session.controller.background();
      void session.controller.flush();
      void session.settings.flush();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      if (session) {
        // Leaving the page: save the active time; the library re-reads the list.
        session.controller.background();
        void session.controller.flush().finally(touch);
      }
    };
    // `touch` and `game` are stable for a page; a new round, profile or mode is a new session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manifest.id, store, activeProfile.id, requested, round]);

  const mode = requested ?? '';

  // #27: once a game is finished (its result already recorded), store the achievements its
  // results earned, once each. Local only; nothing is shown in front of the game for it.
  const finishedSession = snapshot?.status === 'finished' ? snapshot.sessionId : null;
  useEffect(() => {
    if (finishedSession === null || !game.statistics) return;
    void syncAchievements(store, activeProfile.id, game);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finishedSession, store, activeProfile.id]);

  /**
   * New game. With another mode (the view's settings sheet, #26): open that mode, whose
   * game in progress stays saved like this one (one per profile and mode). Otherwise the
   * game in progress ends and the next is dealt: a new deal with the settings as they are
   * now, or the same seed and options again (restart, #24). A played attempt that is not
   * finished is recorded once as the game's `abandonResult` (a loss for Solitaire,
   * S4–S6), and a brief, neutral line says so.
   */
  const newGame = async (request: NewGameRequest & NextRound = {}) => {
    if (request.mode && request.mode !== mode && manifest.modes.some((m) => m.id === request.mode)) {
      navigate(playPath(manifest.id, request.mode));
      return;
    }
    const controller = loaded?.session.controller;
    const snap = controller?.getSnapshot();
    if (controller && snap && snap.status !== 'finished' && snap.status !== 'abandoned') {
      const result = snap.state !== null ? (game.abandonResult?.(snap.state) ?? null) : null;
      await controller.abandon({ result }).catch(() => undefined);
      if (result !== null && snap.state !== null) {
        const summary = game.summarizeSave?.({ state: game.engine.serialize(snap.state), saveSchemaVersion: manifest.saveSchemaVersion, mode, activeMs: controller.activeMs() });
        setEnded(`Last game ended without a win${summary ? `: ${summary.text}` : ''}.`);
      } else setEnded(null);
    } else if (snap?.status !== 'abandoned') setEnded(null);
    setNext({ seed: request.seed, options: request.options });
    setRound((r) => r + 1);
  };

  /**
   * The header's New game: asks first when the game in progress would be lost, in the
   * game's own words (`newGameQuestion`, #93), or when ending it would count as not won.
   */
  const askNewGame = () => {
    const snap = loaded?.session.controller.getSnapshot();
    const inProgress = snap && snap.state !== null && snap.status !== 'finished' && snap.status !== 'abandoned';
    const question = inProgress ? (game.newGameQuestion?.(snap.state) ?? null) : null;
    const counts = inProgress && (game.abandonResult?.(snap.state) ?? null) !== null;
    if (question) setConfirming(question);
    else if (counts) setConfirming('Start a new game? This game will count as a loss.');
    else void newGame();
  };

  // The game's page asked for a new game and the player already confirmed it there (#93):
  // end the saved one once it is open, and drop the request from the address.
  const freshAsked = params.get('new') === '1';
  useEffect(() => {
    if (!freshAsked || !loaded || !requested) return;
    navigate(playPath(manifest.id, requested), { replace: true });
    void newGame();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [freshAsked, loaded]);

  const pastResults = async () => {
    const current = loaded?.session.controller.getSnapshot().sessionId;
    const list = await store.listResults(activeProfile.id, { gameId: manifest.id });
    return list.filter((r) => r.sessionId !== current).map(toResultRecord);
  };

  const finished = snapshot?.status === 'finished' && !game.showsResults;
  const modeLabel = manifest.modes.find((m) => m.id === mode)?.label ?? '';

  return (
    <Box sx={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', bgcolor: c.ground, color: c.text }}>
      {focusStyles}
      <SkipLink target="game" />
      <Box
        component="header"
        sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1, py: 0.5, borderBottom: `1px solid ${c.divider}`, bgcolor: c.surface }}
      >
        <IconButton component={RouterLink} to="/" aria-label="Back to the library" sx={{ color: c.text, width: 48, height: 48 }}>
          <ArrowBackRounded />
        </IconButton>
        <Typography component="p" sx={{ flex: 1, minWidth: 0, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {name}
          {modeLabel && (
            <Box component="span" sx={{ color: c.muted, fontWeight: 400 }}>
              {' · '}
              {modeLabel}
            </Box>
          )}
        </Typography>
        <Button
          onClick={askNewGame}
          startIcon={<ReplayRounded aria-hidden />}
          disabled={!loaded}
          sx={{ color: c.text, minHeight: 48, whiteSpace: 'nowrap', '&.Mui-disabled': { color: c.muted } }}
        >
          New game
        </Button>
      </Box>
      {(storageFailed || health === 'unavailable') && (
        <Alert severity="info" variant="outlined" sx={{ m: 1, color: c.text, borderColor: c.divider, '& .MuiAlert-icon': { color: c.muted } }}>
          {STORAGE_FAILURE_NOTICE} You can keep playing.
        </Alert>
      )}
      <Dialog open={confirming !== null} onClose={() => setConfirming(null)} aria-labelledby="new-game-title">
        <DialogTitle id="new-game-title">{confirming}</DialogTitle>
        <DialogActions>
          <Button onClick={() => setConfirming(null)} sx={{ minHeight: 48 }}>
            Keep playing
          </Button>
          <Button
            variant="contained"
            disableElevation
            onClick={() => {
              setConfirming(null);
              void newGame();
            }}
            sx={{ minHeight: 48 }}
          >
            New game
          </Button>
        </DialogActions>
      </Dialog>
      {ended && (
        <Alert
          role="status"
          severity="info"
          variant="outlined"
          onClose={() => setEnded(null)}
          sx={{ m: 1, color: c.text, borderColor: c.divider, '& .MuiAlert-icon': { color: c.muted }, '& .MuiAlert-action': { color: c.text } }}
        >
          {ended}
        </Alert>
      )}
      <Box component="main" id="game" tabIndex={-1} sx={{ flex: 1, display: 'flex', flexDirection: 'column', outline: 'none', minHeight: 0 }}>
        {failed ? (
          <Stack spacing={2} sx={{ p: 3, alignItems: 'flex-start' }}>
            <Typography>This game couldn&apos;t start.</Typography>
            <Button variant="contained" disableElevation onClick={() => setRound((r) => r + 1)} sx={{ minHeight: 48, bgcolor: c.primary, color: c.onPrimary }}>
              Try again
            </Button>
          </Stack>
        ) : loaded && snapshot?.state != null ? (
          <loaded.View
            state={snapshot.state}
            dispatch={(action: unknown) => void loaded.session.controller.dispatch(action)}
            services={loaded.session.services}
            theme={manifest.theme}
            manifest={manifest}
            activeMs={() => loaded.session.controller.activeMs()}
            onNewGame={(request?: NewGameRequest) => void newGame(request)}
            onRestart={(request) => void newGame({ seed: request.seed, options: request.options })}
            onExit={() => void navigate('/')}
            pastResults={pastResults}
            saveStatus={snapshot.saveStatus}
            save={() => loaded.session.controller.save()}
          />
        ) : (
          <Box sx={{ flex: 1, display: 'grid', placeItems: 'center' }}>
            <CircularProgress aria-label={`Loading ${name}`} sx={{ color: c.primary }} />
          </Box>
        )}
      </Box>
      {finished && (
        <Box component="footer" role="region" aria-label="Game over" sx={{ display: 'flex', gap: 1, p: 2, flexWrap: 'wrap', bgcolor: c.surface, borderTop: `1px solid ${c.divider}` }}>
          <Button onClick={() => void newGame()} variant="contained" disableElevation sx={{ minHeight: 48, bgcolor: c.primary, color: c.onPrimary }}>
            Play again
          </Button>
          <Button component={RouterLink} to="/" sx={{ minHeight: 48, color: c.text }}>
            Library
          </Button>
        </Box>
      )}
    </Box>
  );
}
