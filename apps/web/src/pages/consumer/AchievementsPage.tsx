import { Paper, Stack, Typography } from '@mui/material';
import type { AchievementUnlock } from '@ludexa/local-storage';
import { useEffect, useState, type ReactElement } from 'react';

import { useProfiles } from '../../services/profiles';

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
    </Stack>
  );
}
