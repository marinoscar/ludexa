import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import EmojiEventsRounded from '@mui/icons-material/EmojiEventsRounded';
import { Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, LinearProgress, Paper, Stack, TextField, Typography } from '@mui/material';
import { getGame, type AnyGameModule } from '@ludexa/game-registry';
import type { AchievementStatus, StatGroup } from '@ludexa/game-sdk';
import { useEffect, useState, type ReactElement } from 'react';
import { Link as RouterLink, useParams, useSearchParams } from 'react-router-dom';

import { useProfiles } from '../../services/profiles';
import { loadStatistics, recordAchievements, resetStatistics, type LoadedStatistics } from '../../services/statistics';
import { GameNotFound } from './GameDetailsPage';

/** A date as the player's device writes it ("17 Dec 2026"). */
export function formatDay(ms: number, locale?: string): string {
  return new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The figures of one group as a definition list: two columns at 360 px, more on wider screens. */
export function StatFigures({ group }: { group: StatGroup }): ReactElement {
  return (
    <Box
      component="dl"
      aria-label={`${group.label} statistics`}
      sx={{ m: 0, display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fill, minmax(min(140px, 100%), 1fr))' }}
    >
      {group.figures.map((f) => (
        <Paper key={f.id} variant="outlined" data-figure={f.id} sx={{ p: 1.5, minWidth: 0, display: 'flex', flexDirection: 'column-reverse' }}>
          <Typography component="dt" variant="body2" color="text.secondary">
            {f.label}
          </Typography>
          <Typography component="dd" variant="h5" sx={{ m: 0, fontWeight: 700, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
            {f.value}
          </Typography>
        </Paper>
      ))}
    </Box>
  );
}

/** Achievements with their progress and earned date; nothing is locked behind the network. */
export function AchievementList({ achievements, labelledBy }: { achievements: readonly AchievementStatus[]; labelledBy: string }): ReactElement {
  return (
    <Stack component="ul" spacing={1} aria-labelledby={labelledBy} sx={{ p: 0, m: 0 }}>
      {achievements.map((a) => {
        const earned = a.earnedAt !== null;
        return (
          <Paper key={a.id} component="li" variant="outlined" data-achievement={a.id} data-earned={earned ? 'true' : 'false'} sx={{ listStyle: 'none', p: 1.5, display: 'flex', gap: 1.5, alignItems: 'flex-start' }}>
            <EmojiEventsRounded aria-hidden sx={{ mt: 0.25, color: earned ? 'primary.main' : 'text.disabled' }} />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 700 }}>
                {a.title}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {a.description}
              </Typography>
              {earned ? (
                <Typography variant="body2" sx={{ mt: 0.5 }}>
                  Earned {formatDay(a.earnedAt!)}
                </Typography>
              ) : (
                <Box sx={{ mt: 0.75 }}>
                  <LinearProgress
                    variant="determinate"
                    value={(100 * a.current) / a.target}
                    aria-label={`${a.title} progress`}
                    aria-valuetext={`${a.current} of ${a.target}`}
                    sx={{ height: 6, borderRadius: 3 }}
                  />
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                    {a.current} of {a.target}
                  </Typography>
                </Box>
              )}
            </Box>
          </Paper>
        );
      })}
    </Stack>
  );
}

/** `/stats/:gameId`: one game's statistics, filtered by profile and mode, with its achievements and a reset. */
export function GameStatsPage(): ReactElement {
  const { gameId = '' } = useParams();
  const game = getGame(gameId);
  if (!game?.statistics) return <GameNotFound />;
  return <GameStats game={game} />;
}

function GameStats({ game }: { game: AnyGameModule }): ReactElement {
  const { manifest } = game;
  const { store, profiles, activeProfile, dataVersion, touch } = useProfiles();
  const [params, setParams] = useSearchParams();
  const asked = params.get('profile');
  const profile = profiles.find((p) => p.id === asked) ?? activeProfile;
  const [loaded, setLoaded] = useState<LoadedStatistics | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [resetDone, setResetDone] = useState(false);
  const [resetFailed, setResetFailed] = useState(false);
  const groups = loaded?.statistics.groups ?? [];
  const groupId = params.get('mode');
  const group = groups.find((g) => g.id === groupId) ?? groups[0];

  useEffect(() => {
    let live = true;
    setFailed(false);
    loadStatistics(store, profile.id, game).then(
      (next) => {
        if (!live) return;
        setLoaded(next);
        // Earned achievements are stored once (results imported or synced since the last game).
        if (next) void recordAchievements(store, profile.id, manifest.id, next.statistics.achievements).catch(() => undefined);
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [store, profile.id, game, manifest.id, dataVersion]);

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    next.set(key, value);
    setParams(next, { replace: true });
  };

  const reset = async () => {
    setConfirming(false);
    setResetFailed(false);
    try {
      await resetStatistics(store, profile.id, manifest.id);
      setResetDone(true);
      touch();
    } catch {
      setResetFailed(true);
    }
  };

  const earned = loaded?.achievements.filter((a) => a.earnedAt !== null).length ?? 0;

  return (
    <Stack spacing={3} sx={{ minWidth: 0 }}>
      <Box>
        <Button component={RouterLink} to={`/games/${encodeURIComponent(manifest.id)}`} startIcon={<ArrowBackRounded aria-hidden />} sx={{ minHeight: 48 }}>
          {manifest.name}
        </Button>
      </Box>
      <Box>
        <Typography variant="h4" component="h1">
          {manifest.name} statistics
        </Typography>
        <Typography color="text.secondary">On this device, from finished games.</Typography>
      </Box>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' } }}>
        <TextField
          select
          label="Profile"
          value={profile.id}
          onChange={(e) => {
            setResetDone(false);
            setParam('profile', e.target.value);
          }}
          slotProps={{ select: { native: true }, htmlInput: { 'data-filter': 'profile' } }}
        >
          {profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </TextField>
        <TextField
          select
          label="Mode"
          value={group?.id ?? ''}
          disabled={groups.length === 0}
          onChange={(e) => setParam('mode', e.target.value)}
          slotProps={{ select: { native: true }, htmlInput: { 'data-filter': 'mode' } }}
        >
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.played > 0 ? `${g.label} (${g.played})` : g.label}
            </option>
          ))}
        </TextField>
      </Box>
      {failed && (
        <Alert severity="info" variant="outlined">
          Statistics couldn&apos;t be read on this device right now.
        </Alert>
      )}
      {!loaded && !failed && <CircularProgress aria-label={`Loading ${manifest.name} statistics`} />}
      {loaded && group && (
        <Box component="section" aria-labelledby="stats-group-heading" data-stats-group={group.id}>
          <Typography id="stats-group-heading" variant="h5" component="h2" sx={{ mb: 1.5 }}>
            {group.label}
          </Typography>
          {group.played === 0 && (
            <Typography color="text.secondary" sx={{ mb: 1.5 }}>
              {loaded.resetAt !== null ? 'No games finished since the statistics were reset.' : 'Finish a game and it counts here.'}
            </Typography>
          )}
          <StatFigures group={group} />
          {loaded.resetAt !== null && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
              Counting since {formatDay(loaded.resetAt)}.
            </Typography>
          )}
        </Box>
      )}
      {loaded && (
        <Box component="section" aria-labelledby="achievements-heading">
          <Typography id="achievements-heading" variant="h5" component="h2" sx={{ mb: 0.5 }}>
            Achievements
          </Typography>
          <Typography color="text.secondary" sx={{ mb: 1.5 }}>
            {earned} of {loaded.achievements.length} earned by {profile.name}
          </Typography>
          <AchievementList achievements={loaded.achievements} labelledBy="achievements-heading" />
        </Box>
      )}
      {loaded && (
        <Box component="section" aria-labelledby="reset-heading">
          <Typography id="reset-heading" variant="h6" component="h2">
            Reset statistics
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Starts {profile.name}&apos;s {manifest.name} numbers again from zero. Saved games, achievements and other profiles are kept.
          </Typography>
          {resetDone && (
            <Alert severity="success" variant="outlined" role="status" sx={{ mb: 1 }}>
              Statistics reset for {profile.name}.
            </Alert>
          )}
          {resetFailed && (
            <Alert severity="info" variant="outlined" sx={{ mb: 1 }}>
              The statistics couldn&apos;t be reset. Nothing was changed.
            </Alert>
          )}
          <Button variant="outlined" color="error" onClick={() => setConfirming(true)} aria-haspopup="dialog" sx={{ minHeight: 48 }}>
            Reset statistics
          </Button>
        </Box>
      )}
      <Dialog open={confirming} onClose={() => setConfirming(false)} aria-labelledby="reset-title" aria-describedby="reset-text">
        <DialogTitle id="reset-title">
          Reset {manifest.name} statistics for {profile.name}?
        </DialogTitle>
        <DialogContent>
          <DialogContentText id="reset-text">
            Played, won, streaks and bests start again from zero. Saved games, finished results, achievements and other profiles are kept.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirming(false)} autoFocus sx={{ minHeight: 48 }}>
            Cancel
          </Button>
          <Button color="error" variant="contained" disableElevation onClick={() => void reset()} sx={{ minHeight: 48 }}>
            Reset
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
