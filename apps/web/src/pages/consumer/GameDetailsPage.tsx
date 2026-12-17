import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import { Alert, Box, Button, Chip, Paper, Stack, Typography } from '@mui/material';
import { getGame } from '@ludexa/game-registry';
import type { ReactElement } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';

import { playPath, useActiveSessions } from '../../services/sessions';
import { relativeTime } from '../../services/time';

/** A game's page: what it is, its modes, and Play or Resume per mode. */
export function GameDetailsPage(): ReactElement {
  const { gameId = '' } = useParams();
  const game = getGame(gameId);
  const { sessions } = useActiveSessions(gameId);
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
        <Typography variant="h4" component="h1" sx={{ color: c.text }}>
          {manifest.name}
        </Typography>
        <Typography sx={{ color: c.muted, mt: 1 }}>{manifest.description}</Typography>
        <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
          <Chip label={manifest.category} size="small" sx={{ bgcolor: c.surface, color: c.text, textTransform: 'capitalize' }} />
          <Chip label="Plays offline" size="small" sx={{ bgcolor: c.surface, color: c.text }} />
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
                    {active ? `In progress · last played ${relativeTime(active.updatedAt)}` : 'New game'}
                  </Typography>
                </Box>
                <Button
                  component={RouterLink}
                  to={playPath(manifest.id, mode.id)}
                  variant="contained"
                  disableElevation
                  aria-label={`${active ? 'Resume' : 'Play'} ${manifest.name}, ${mode.label}`}
                  sx={{ minHeight: 48, minWidth: 112 }}
                >
                  {active ? 'Resume' : 'Play'}
                </Button>
              </Paper>
            );
          })}
        </Stack>
      </Box>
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
