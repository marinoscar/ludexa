import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import ReplayRounded from '@mui/icons-material/ReplayRounded';
import { Alert, Box, Button, CircularProgress, IconButton, Stack, Typography } from '@mui/material';
import { getGame, type AnyGameModule } from '@ludexa/game-registry';
import type { GameViewProps, SessionSnapshot, ViewComponent } from '@ludexa/game-sdk';
import { useEffect, useState, type ComponentType, type ReactElement } from 'react';
import { Link as RouterLink, useParams, useSearchParams } from 'react-router-dom';

import { openPlaySession, type PlaySession } from '../../services/playSession';
import { useProfiles } from '../../services/profiles';
import { focusStyles, SkipLink } from '../../shell/ConsumerShell';
import { GameNotFound } from './GameDetailsPage';

export const STORAGE_FAILURE_NOTICE = "Progress can't be saved on this device right now.";

type AnyView = ViewComponent<GameViewProps<unknown, unknown>>;

interface Loaded {
  readonly session: PlaySession;
  readonly View: ComponentType<GameViewProps<unknown, unknown>>;
}

/** Remembers the view of each game once loaded (it is bundled; loading is only deferred). */
const views = new Map<string, AnyView>();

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
  const requested = params.get('mode');
  const mode = manifest.modes.some((m) => m.id === requested) ? requested! : manifest.modes[0]!.id;
  const { store, health, activeProfile, touch } = useProfiles();
  const [round, setRound] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [snapshot, setSnapshot] = useState<SessionSnapshot<unknown, unknown> | null>(null);
  const [storageFailed, setStorageFailed] = useState(false);
  const [failed, setFailed] = useState(false);
  const c = manifest.theme.colors;

  useEffect(() => {
    let live = true;
    let session: PlaySession | null = null;
    setLoaded(null);
    setSnapshot(null);
    setFailed(false);
    void (async () => {
      try {
        const cached = views.get(manifest.id);
        const [opened, View] = await Promise.all([
          openPlaySession({
            game,
            store,
            profileId: activeProfile.id,
            mode,
            onStorageFailure: () => live && setStorageFailed(true),
            onSnapshot: (next) => live && setSnapshot(next),
          }),
          cached ? Promise.resolve(cached) : game.loadView().then((m) => m.default as AnyView),
        ]);
        views.set(manifest.id, View);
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
  }, [manifest.id, store, activeProfile.id, mode, round]);

  const newGame = async () => {
    const controller = loaded?.session.controller;
    if (controller && controller.getSnapshot().status !== 'finished') await controller.abandon().catch(() => undefined);
    setRound((r) => r + 1);
  };

  const finished = snapshot?.status === 'finished';
  const modeLabel = manifest.modes.find((m) => m.id === mode)?.label ?? mode;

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
          <Box component="span" sx={{ color: c.muted, fontWeight: 400 }}>
            {' · '}
            {modeLabel}
          </Box>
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
            Back to the library
          </Button>
        </Box>
      )}
    </Box>
  );
}
