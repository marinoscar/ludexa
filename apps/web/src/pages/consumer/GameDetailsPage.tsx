import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import InsightsRounded from '@mui/icons-material/InsightsRounded';
import TuneRounded from '@mui/icons-material/TuneRounded';
import { Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Modal, Paper, Stack, Typography } from '@mui/material';
import { getGame, type AnyGameModule } from '@ludexa/game-registry';
import { createGameSettings, type GameSettings, type GameSettingsViewProps } from '@ludexa/game-sdk';
import { useEffect, useState, type ComponentType, type ReactElement } from 'react';
import { Link as RouterLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { useProfiles } from '../../services/profiles';
import { playPath, useActiveSessions } from '../../services/sessions';
import { loadSettingsPort, type LoadedSettingsPort } from '../../services/settingsPort';
import { savedGameLine } from '../../services/saveSummary';
import { GameTile } from './GameTile';
import { useGameTitle } from './useGameAvailability';
import { relativeTime } from '../../services/time';

/** A game's page: what it is, its modes, and Play or Resume per mode. */
export function GameDetailsPage(): ReactElement {
  const { gameId = '' } = useParams();
  const game = getGame(gameId);
  const { sessions } = useActiveSessions(gameId);
  const name = useGameTitle(game);
  const navigate = useNavigate();
  /** The mode whose saved game the player asked to replace (#93), while the question is open. */
  const [replacing, setReplacing] = useState<{ id: string; label: string; line: string } | null>(null);
  if (!game) return <GameNotFound />;
  const { manifest } = game;
  const c = manifest.theme.colors;
  return (
    <Stack spacing={3}>
      <Box>
        <Button component={RouterLink} to="/" startIcon={<ArrowBackRounded aria-hidden />} sx={{ minHeight: 48 }}>
          Library
        </Button>
      </Box>
      <Paper variant="outlined" sx={{ bgcolor: c.ground, color: c.text, borderColor: c.divider, p: { xs: 2, sm: 3 } }}>
        <Box sx={{ maxWidth: 480, mb: 2, borderRadius: 1, overflow: 'hidden' }}>
          <GameTile manifest={manifest} />
        </Box>
        <Typography variant="h4" component="h1" sx={{ color: c.text }}>
          {name}
        </Typography>
        <Typography sx={{ color: c.muted, mt: 1 }}>{manifest.description}</Typography>
        <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
          <Chip label={manifest.category} size="small" sx={{ bgcolor: c.surface, color: c.text, textTransform: 'capitalize' }} />
          <Chip label="Plays offline" size="small" sx={{ bgcolor: c.surface, color: c.text }} />
        </Stack>
        <Stack direction="row" sx={{ mt: 2, gap: 1, flexWrap: 'wrap' }}>
          {game.loadSettingsView && <GameSettingsButton game={game} />}
          {game.statistics && (
            <Button
              component={RouterLink}
              to={`/stats/${encodeURIComponent(manifest.id)}`}
              startIcon={<InsightsRounded aria-hidden />}
              variant="outlined"
              sx={{ minHeight: 48, color: c.text, borderColor: c.muted }}
            >
              {name} statistics
            </Button>
          )}
        </Stack>
      </Paper>
      <Box component="section" aria-labelledby="modes-heading">
        <Typography id="modes-heading" variant="h5" component="h2" sx={{ mb: 1.5 }}>
          Modes
        </Typography>
        <Stack spacing={1.5}>
          {manifest.modes.map((mode) => {
            const active = sessions.find((s) => s.mode === mode.id);
            return (
              <Paper key={mode.id} variant="outlined" sx={{ p: 2, display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
                <Box sx={{ flex: 1, minWidth: 140 }}>
                  <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 700 }}>
                    {mode.label}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {active ? `${(game && savedGameLine(game, active)) ?? 'In progress'} · last played ${relativeTime(active.updatedAt)}` : 'New game'}
                  </Typography>
                </Box>
                {active && (
                  <Button
                    onClick={() => setReplacing({ id: mode.id, label: mode.label, line: savedGameLine(game, active) ?? 'In progress' })}
                    aria-haspopup="dialog"
                    aria-label={`New game of ${name}, ${mode.label}`}
                    sx={{ minHeight: 48 }}
                  >
                    New game
                  </Button>
                )}
                <Button
                  component={RouterLink}
                  to={playPath(manifest.id, mode.id)}
                  variant="contained"
                  disableElevation
                  aria-label={`${active ? 'Resume' : 'Play'} ${name}, ${mode.label}`}
                  sx={{ minHeight: 48, minWidth: 112 }}
                >
                  {active ? 'Resume' : 'Play'}
                </Button>
              </Paper>
            );
          })}
        </Stack>
      </Box>
      <Dialog open={replacing !== null} onClose={() => setReplacing(null)} aria-labelledby="replace-title" aria-describedby="replace-text">
        <DialogTitle id="replace-title">Start a new game of {replacing?.label}?</DialogTitle>
        <DialogContent>
          <DialogContentText id="replace-text">Your saved game ({replacing?.line}) ends and is not kept.</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReplacing(null)} sx={{ minHeight: 48 }}>
            Keep it
          </Button>
          <Button
            variant="contained"
            disableElevation
            onClick={() => {
              const mode = replacing?.id;
              setReplacing(null);
              if (mode) navigate(playPath(manifest.id, mode, true));
            }}
            sx={{ minHeight: 48 }}
          >
            New game
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}

export function GameNotFound(): ReactElement {
  return (
    <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
      <Typography variant="h4" component="h1">
        Game not found
      </Typography>
      <Alert severity="info" variant="outlined">
        This game is not in this version of Ludexa.
      </Alert>
      <Button component={RouterLink} to="/" variant="contained" disableElevation sx={{ minHeight: 48 }}>
        Back to the library
      </Button>
    </Stack>
  );
}

interface OpenSettings {
  readonly View: ComponentType<GameSettingsViewProps>;
  readonly port: LoadedSettingsPort;
  readonly settings: GameSettings;
}

/**
 * The game's own settings sheet on its page (#26), for the active profile: the same
 * sheet as the game's menu, read and written through local storage only. It opens
 * in a modal (focus kept inside, Esc closes) and changes no game in progress.
 */
function GameSettingsButton({ game }: { game: AnyGameModule }): ReactElement {
  const { manifest } = game;
  const c = manifest.theme.colors;
  const { store, activeProfile } = useProfiles();
  // `?settings=open` (the card's availability action, #96) opens the sheet on arrival.
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState(() => params.get('settings') === 'open');
  const [sheet, setSheet] = useState<OpenSettings | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setFailed(false);
    void (async () => {
      try {
        const [port, module] = await Promise.all([loadSettingsPort(store, activeProfile.id, manifest.id), game.loadSettingsView!()]);
        if (live) setSheet({ View: module.default as ComponentType<GameSettingsViewProps>, port, settings: createGameSettings(manifest.id, port) });
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [open, store, activeProfile.id, manifest.id, game]);

  const close = () => {
    if (params.has('settings')) {
      const next = new URLSearchParams(params);
      next.delete('settings');
      setParams(next, { replace: true });
    }
    void sheet?.port.flush();
    setOpen(false);
    setSheet(null);
  };

  return (
    <>
      <Button
        onClick={() => setOpen(true)}
        startIcon={<TuneRounded aria-hidden />}
        aria-haspopup="dialog"
        sx={{ minHeight: 48, color: c.text, borderColor: c.muted }}
        variant="outlined"
      >
        {manifest.name} settings
      </Button>
      <Modal open={open} onClose={close}>
        <Box sx={{ position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', p: 1, boxSizing: 'border-box', outline: 'none' }}>
          {sheet ? (
            <sheet.View settings={sheet.settings} theme={manifest.theme} manifest={manifest} onClose={close} />
          ) : failed ? (
            <Alert severity="info" onClose={close}>
              Settings couldn&apos;t open. Try again.
            </Alert>
          ) : (
            <CircularProgress aria-label={`Loading ${manifest.name} settings`} sx={{ color: c.primary }} />
          )}
        </Box>
      </Modal>
    </>
  );
}
