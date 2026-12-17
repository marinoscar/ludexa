import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import ReplayRounded from '@mui/icons-material/ReplayRounded';
import { Alert, Box, Button, CircularProgress, IconButton, Stack, Typography } from '@mui/material';
import { getGame, type AnyGameModule } from '@ludexa/game-registry';
import type { GameViewProps, NewGameRequest, SessionSnapshot } from '@ludexa/game-sdk';
import { useEffect, useState, type ComponentType, type ReactElement } from 'react';
import { Link as RouterLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { loadGameView } from '../../services/gameViews';
import { openPlaySession, preferredPlayMode, type PlaySession } from '../../services/playSession';
import { playPath } from '../../services/sessions';
import { useProfiles } from '../../services/profiles';
import { focusStyles, SkipLink } from '../../shell/ConsumerShell';
import { GameNotFound } from './GameDetailsPage';

export const STORAGE_FAILURE_NOTICE = "Progress can't be saved on this device right now.";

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
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const asked = params.get('mode');
  const requested = asked !== null && manifest.modes.some((m) => m.id === asked) ? asked : null;
  const { store, health, activeProfile, touch } = useProfiles();
  const [round, setRound] = useState(0);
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

  /**
   * New game. With another mode (the view's settings sheet, #26): open that mode, whose
   * game in progress stays saved like this one (one per profile and mode). Otherwise the
   * game in progress ends and a new one is dealt with the settings as they are now.
   */
  const newGame = async (request?: NewGameRequest) => {
    if (request?.mode && request.mode !== mode && manifest.modes.some((m) => m.id === request.mode)) {
      navigate(playPath(manifest.id, request.mode));
      return;
    }
    const controller = loaded?.session.controller;
    if (controller && controller.getSnapshot().status !== 'finished') await controller.abandon().catch(() => undefined);
    setRound((r) => r + 1);
  };

  const finished = snapshot?.status === 'finished';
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
          {manifest.name}
          {modeLabel && (
            <Box component="span" sx={{ color: c.muted, fontWeight: 400 }}>
              {' · '}
              {modeLabel}
            </Box>
          )}
        </Typography>
        <Button
          onClick={() => void newGame()}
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
          />
        ) : (
          <Box sx={{ flex: 1, display: 'grid', placeItems: 'center' }}>
            <CircularProgress aria-label={`Loading ${manifest.name}`} sx={{ color: c.primary }} />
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
