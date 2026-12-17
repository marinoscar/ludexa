import { Box, Button, Paper, Stack, Typography } from '@mui/material';
import { listGames, type AnyGameModule } from '@ludexa/game-registry';
import type { AchievementUnlock } from '@ludexa/local-storage';
import { useEffect, useState, type ReactElement } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { useProfiles } from '../../services/profiles';
import { loadStatistics, recordAchievements, type LoadedStatistics } from '../../services/statistics';
import { AchievementList } from './GameStatsPage';

/** One game's achievements for the active profile, with progress (#27). */
function GameAchievements({ game }: { game: AnyGameModule }): ReactElement | null {
  const { store, activeProfile, dataVersion, touch } = useProfiles();
  const [loaded, setLoaded] = useState<LoadedStatistics | null>(null);
  useEffect(() => {
    let live = true;
    loadStatistics(store, activeProfile.id, game).then(
      (next) => {
        if (!live || !next) return;
        setLoaded(next);
        // Earned achievements are stored once (results imported or synced since the last game); the count above follows.
        void recordAchievements(store, activeProfile.id, game.manifest.id, next.statistics.achievements).then(
          (created) => created > 0 && touch(),
          () => undefined,
        );
      },
      () => live && setLoaded(null),
    );
    return () => {
      live = false;
    };
  }, [store, activeProfile.id, dataVersion, game, touch]);
  if (!loaded) return null;
  const id = `achievements-${game.manifest.id}`;
  return (
    <Box component="section" aria-labelledby={id}>
      <Typography id={id} variant="h5" component="h2" sx={{ mb: 1.5 }}>
        {game.manifest.name}
      </Typography>
      <AchievementList achievements={loaded.achievements} labelledBy={id} />
      <Button component={RouterLink} to={`/stats/${encodeURIComponent(game.manifest.id)}`} sx={{ mt: 1, minHeight: 48 }}>
        {game.manifest.name} statistics
      </Button>
    </Box>
  );
}

/** The active profile's unlocked achievements, from this device. Each game brings its own list. */
export function AchievementsPage(): ReactElement {
  const { store, activeProfile, dataVersion } = useProfiles();
  const [unlocks, setUnlocks] = useState<readonly AchievementUnlock[] | null>(null);
  useEffect(() => {
    let live = true;
    store.listAchievements(activeProfile.id).then(
      (list) => live && setUnlocks(list),
      () => live && setUnlocks([]),
    );
    return () => {
      live = false;
    };
  }, [store, activeProfile.id, dataVersion]);
  const games = listGames().filter((g) => g.statistics);
  return (
    <Stack spacing={3}>
      <Typography variant="h4" component="h1">
        Achievements
      </Typography>
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography variant="h4" component="p">
          {unlocks?.length ?? 0}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Unlocked by {activeProfile.name}
        </Typography>
      </Paper>
      {unlocks !== null && unlocks.length === 0 && <Typography color="text.secondary">No achievements yet. Play a game to earn your first.</Typography>}
      {games.map((game) => (
        <GameAchievements key={game.manifest.id} game={game} />
      ))}
    </Stack>
  );
}
