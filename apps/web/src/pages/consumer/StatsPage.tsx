import { Box, Button, Paper, Stack, Typography } from '@mui/material';
import { getGame, listGames } from '@ludexa/game-registry';
import type { GameResult } from '@ludexa/local-storage';
import { useEffect, useState, type ReactElement } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { useProfiles } from '../../services/profiles';

function Figure({ label, value }: { label: string; value: number }): ReactElement {
  return (
    <Paper variant="outlined" sx={{ p: 2, minWidth: 0 }}>
      <Typography variant="h4" component="p">
        {value}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
    </Paper>
  );
}

/** The active profile's finished games, from this device, and a link to each game's own statistics (#27). */
export function StatsPage(): ReactElement {
  const { store, activeProfile, dataVersion } = useProfiles();
  const [results, setResults] = useState<readonly GameResult[] | null>(null);
  useEffect(() => {
    let live = true;
    store.listResults(activeProfile.id).then(
      (list) => live && setResults(list),
      () => live && setResults([]),
    );
    return () => {
      live = false;
    };
  }, [store, activeProfile.id, dataVersion]);
  const list = results ?? [];
  const byGame = new Map<string, GameResult[]>();
  for (const result of list) byGame.set(result.gameId, [...(byGame.get(result.gameId) ?? []), result]);
  return (
    // `data-stats-loaded`: the figures are this profile's, not the 0 shown before they are read.
    <Stack spacing={3} data-stats-loaded={results !== null ? 'true' : 'false'}>
      <Typography variant="h4" component="h1">
        Stats
      </Typography>
      <Typography color="text.secondary">For {activeProfile.name}, on this device.</Typography>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
        <Figure label="Games finished" value={list.length} />
        <Figure label="Games won" value={list.filter((r) => r.outcome === 'won').length} />
      </Box>
      {results !== null && list.length === 0 && <Typography color="text.secondary">Finish a game and it shows up here.</Typography>}
      {[...byGame].map(([gameId, gameResults]) => (
        <Paper key={gameId} variant="outlined" component="section" aria-label={getGame(gameId)?.manifest.name ?? gameId} sx={{ p: 2 }}>
          <Typography variant="h6" component="h2">
            {getGame(gameId)?.manifest.name ?? gameId}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {gameResults.length} finished, {gameResults.filter((r) => r.outcome === 'won').length} won
          </Typography>
        </Paper>
      ))}
      {listGames().some((g) => g.statistics) && (
        <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap' }}>
          {listGames()
            .filter((g) => g.statistics)
            .map((g) => (
              <Button key={g.manifest.id} component={RouterLink} to={`/stats/${encodeURIComponent(g.manifest.id)}`} variant="outlined" sx={{ minHeight: 48 }}>
                {g.manifest.name} statistics
              </Button>
            ))}
        </Stack>
      )}
    </Stack>
  );
}
