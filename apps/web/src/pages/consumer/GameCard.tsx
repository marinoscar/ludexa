import PlayArrowRounded from '@mui/icons-material/PlayArrowRounded';
import { Box, Button, Card, CardActions, CardContent, Link, Typography } from '@mui/material';
import type { AnyGameModule } from '@ludexa/game-registry';
import type { GameAvailability } from '@ludexa/game-sdk';
import { useEffect, useState, type ReactElement } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { usePackPending, usePackVersion } from '../../packs/state';
import { useProfiles } from '../../services/profiles';
import { playPath } from '../../services/sessions';
import { loadResultsSummary } from '../../services/statistics';

/** The game's line for the active profile (#27: best score and current streak), read from local storage only; null until there is one. */
function useResultsSummary(game: AnyGameModule): string | null {
  const { store, activeProfile, dataVersion } = useProfiles();
  const [summary, setSummary] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (!game.resultsSummary) return;
    void loadResultsSummary(store, activeProfile.id, game).then((line) => live && setSummary(line));
    return () => {
      live = false;
    };
  }, [store, activeProfile.id, dataVersion, game]);
  return summary;
}

/** The card's line while the server's game files download (E04, #164). */
export const GETTING_READY = 'Getting ready · downloading the game files';

/** The game's availability line (#82), from this device only; null for a game that declares none. */
function useAvailability(game: AnyGameModule): GameAvailability | null {
  const [availability, setAvailability] = useState<GameAvailability | null>(null);
  // Read again after a server pack was installed or removed (E04).
  const packVersion = usePackVersion();
  useEffect(() => {
    let live = true;
    if (!game.availability) return;
    void game
      .availability()
      .then((a) => live && setAvailability(a))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [game, packVersion]);
  return availability;
}

/** A game in the library, wearing the game's own theme (ground, surface, text, primary). */
export function GameCard({ game }: { game: AnyGameModule }): ReactElement {
  const { manifest } = game;
  const c = manifest.theme.colors;
  const headingId = `game-${manifest.id}-name`;
  const summary = useResultsSummary(game);
  const fetched = useAvailability(game);
  // While the server's pack for this game downloads (E04), the card says so; the bundled
  // content still plays, so Play stays.
  const gettingReady = usePackPending(manifest.id);
  const availability: GameAvailability | null = gettingReady ? { label: GETTING_READY, ready: false } : fetched;
  return (
    <Card
      component="article"
      aria-labelledby={headingId}
      data-game-id={manifest.id}
      variant="outlined"
      sx={{ bgcolor: c.surface, color: c.text, borderColor: c.divider, height: '100%', display: 'flex', flexDirection: 'column' }}
    >
      <Box aria-hidden sx={{ height: 72, bgcolor: c.ground, borderBottom: `1px solid ${c.divider}`, display: 'flex', alignItems: 'center', px: 2 }}>
        <Box sx={{ width: 40, height: 40, borderRadius: '12px', bgcolor: c.primary, color: c.onPrimary, display: 'grid', placeItems: 'center', fontWeight: 700, fontSize: 20 }}>
          {manifest.name.charAt(0)}
        </Box>
      </Box>
      <CardContent sx={{ flex: 1 }}>
        <Typography id={headingId} variant="h6" component="h3" sx={{ color: c.text }}>
          {manifest.name}
        </Typography>
        <Typography variant="body2" sx={{ color: c.muted, mt: 0.5 }}>
          {manifest.description}
        </Typography>
        {availability && (
          <Typography variant="body2" data-availability={gettingReady ? 'getting-ready' : availability.ready ? 'ready' : 'needs-files'} sx={{ color: c.text, mt: 1 }}>
            {availability.label}
          </Typography>
        )}
        {summary && (
          <Typography variant="body2" data-results-summary sx={{ color: c.text, mt: 1, fontWeight: 600 }}>
            {summary}
          </Typography>
        )}
      </CardContent>
      <CardActions sx={{ px: 2, pb: 2, gap: 1, flexWrap: 'wrap' }}>
        <Button
          component={RouterLink}
          to={playPath(manifest.id)}
          variant="contained"
          disableElevation
          startIcon={<PlayArrowRounded aria-hidden />}
          aria-label={`Play ${manifest.name}`}
          sx={{ minHeight: 48, bgcolor: c.primary, color: c.onPrimary, '&:hover': { bgcolor: c.primary, filter: 'brightness(1.08)' } }}
        >
          Play
        </Button>
        {availability?.action && !availability.ready && game.loadSettingsView && (
          <Button
            component={RouterLink}
            to={`/games/${encodeURIComponent(manifest.id)}?settings=open`}
            variant="outlined"
            data-availability-action
            sx={{ minHeight: 48, color: c.text, borderColor: c.muted }}
          >
            {availability.action.label}
          </Button>
        )}
        <Link
          component={RouterLink}
          to={`/games/${encodeURIComponent(manifest.id)}`}
          aria-label={`About ${manifest.name}`}
          sx={{ color: c.text, minHeight: 48, display: 'inline-flex', alignItems: 'center', px: 1, textDecorationColor: c.muted }}
        >
          Details
        </Link>
      </CardActions>
    </Card>
  );
}
