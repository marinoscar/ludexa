import { Alert, Box, Button, Card, CardContent, Stack, Typography } from '@mui/material';
import { getGame, listGames } from '@ludexa/game-registry';
import type { GameSession } from '@ludexa/local-storage';
import { useEffect, type ReactElement } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { preloadGameViews } from '../../services/gameViews';
import { savedGameLine } from '../../services/saveSummary';
import { playPath, useActiveSessions } from '../../services/sessions';
import { relativeTime } from '../../services/time';
import { GameCard } from './GameCard';
import { GameTile } from './GameTile';
import { useGameTitle } from './useGameAvailability';

function ResumeCard({ session }: { session: GameSession }): ReactElement | null {
  const game = getGame(session.gameId);
  const name = useGameTitle(game);
  if (!game) return null;
  const { manifest } = game;
  const c = manifest.theme.colors;
  const mode = manifest.modes.find((m) => m.id === session.mode)?.label ?? session.mode;
  return (
    <Card component="li" variant="outlined" sx={{ listStyle: 'none', display: 'flex', alignItems: 'stretch', overflow: 'hidden' }}>
      <Box aria-hidden sx={{ width: 8, flexShrink: 0, bgcolor: c.primary }} />
      <Box sx={{ display: 'flex', alignItems: 'center', pl: 2 }}>
        <GameTile manifest={manifest} width={96} />
      </Box>
      <CardContent sx={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap', '&:last-child': { pb: 2 } }}>
        <Box sx={{ flex: 1, minWidth: 160 }}>
          <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 700 }}>
            {name}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {savedGameLine(game, session) ?? mode} · last played {relativeTime(session.updatedAt)}
          </Typography>
        </Box>
        <Button
          component={RouterLink}
          to={playPath(manifest.id, session.mode)}
          variant="contained"
          disableElevation
          aria-label={`Resume ${name}, ${mode}`}
          sx={{ minHeight: 48, minWidth: 112 }}
        >
          Resume
        </Button>
      </CardContent>
    </Card>
  );
}

/** The performance mark set when the library is first interactive (the cold-start measurement reads it). */
export const LIBRARY_INTERACTIVE_MARK = 'ludexa:library-interactive';

/** The home: games in progress first, then every game in this build. */
export function LibraryPage(): ReactElement {
  const { sessions, setAside } = useActiveSessions();
  const games = listGames();
  useEffect(() => {
    if (performance.getEntriesByName(LIBRARY_INTERACTIVE_MARK).length === 0) performance.mark(LIBRARY_INTERACTIVE_MARK);
    preloadGameViews();
  }, []);
  return (
    <Stack spacing={4}>
      <Typography variant="h4" component="h1">
        Library
      </Typography>
      {(sessions.length > 0 || setAside.length > 0) && (
        <Box component="section" aria-labelledby="resume-heading">
          <Typography id="resume-heading" variant="h5" component="h2" sx={{ mb: 1.5 }}>
            Pick up where you left off
          </Typography>
          {setAside.length > 0 && (
            <Alert severity="info" variant="outlined" sx={{ mb: 1.5 }}>
              A saved game couldn&apos;t be opened and was set aside.
            </Alert>
          )}
          <Stack component="ul" spacing={1.5} sx={{ p: 0, m: 0 }} aria-labelledby="resume-heading">
            {sessions.map((session) => (
              <ResumeCard key={session.id} session={session} />
            ))}
          </Stack>
        </Box>
      )}
      <Box component="section" aria-labelledby="games-heading">
        <Typography id="games-heading" variant="h5" component="h2" sx={{ mb: 1.5 }}>
          All games
        </Typography>
        <Box
          data-testid="game-grid"
          sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))', md: 'repeat(3, minmax(0, 1fr))' } }}
        >
          {games.map((game) => (
            <GameCard key={game.manifest.id} game={game} />
          ))}
        </Box>
      </Box>
    </Stack>
  );
}
