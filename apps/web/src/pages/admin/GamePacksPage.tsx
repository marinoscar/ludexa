import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardActions,
  CardContent,
  CircularProgress,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  LinearProgress,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutlined';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutlineOutlined';
import HourglassEmptyIcon from '@mui/icons-material/HourglassEmpty';
import { isPlatformApiError, usePlatformHost } from '@marinoscar/platform-web/core';

import { packReason, refusalCode } from './gamePackReasons';

/** A pack, as `GET /api/admin/game-packs` returns it. */
export interface AdminGamePack {
  id: string;
  typeId: string;
  title: string;
  status: 'processing' | 'ready' | 'failed' | string;
  errorCode: string | null;
  sourceKind: 'git' | 'zip' | string;
  sourceUrl: string | null;
  sourceRef: string | null;
  available: boolean;
  sizeBytes: string | null;
  contentVersion: number;
  fileCount: number | null;
  builtAt: string | null;
}

/** A game that takes a pack. */
export interface GamePackType {
  id: string;
  defaultTitle: string;
}

interface PackList {
  packs: AdminGamePack[];
  types: GamePackType[];
}

/** How often the page reloads while a pack is being built. */
export const POLL_MS = 3000;

const formatSize = (bytes: string | null): string => {
  const n = Number(bytes ?? 0);
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
};

/** The words for a failed call. */
/** What players get without a game's files (#172: each game says its own). */
const WITHOUT_FILES: Record<string, { empty: string; removed: string }> = {
  'retro-adventure': { empty: 'No game files yet: players see the practice levels only.', removed: 'new devices get the practice levels only.' },
  'dos-games': { empty: 'No game files yet: players have no DOS games to play.', removed: 'new devices get no DOS games.' },
  doom: { empty: 'No game files yet: players have no shooter games to play. Freedoom is free to use.', removed: 'new devices get no shooter games.' },
  scummvm: { empty: 'No game files yet: players have no adventures to play. Several, such as Lure of the Temptress, are free to use.', removed: 'new devices get no adventures.' },
};
const emptyText = (typeId: string) => WITHOUT_FILES[typeId]?.empty ?? 'No game files yet.';
const removedText = (typeId: string) => WITHOUT_FILES[typeId]?.removed ?? 'new devices do not get them.';

function errorText(error: unknown): string {
  if (isPlatformApiError(error)) {
    const code = refusalCode(error.details);
    if (code) return packReason(code);
    if (error.status === 409) return 'This game’s pack is being built. Wait until it finishes.';
    if (error.status === 503) return 'Set up object storage first (Administration → Storage).';
    if (error.status === 403) return 'You do not have permission to change game packs.';
    return error.message;
  }
  return 'The server could not be reached. Try again.';
}

const STATUS = {
  processing: { label: 'Processing', color: 'info.main', Icon: HourglassEmptyIcon },
  ready: { label: 'Ready', color: 'success.main', Icon: CheckCircleOutlineIcon },
  failed: { label: 'Failed', color: 'error.main', Icon: ErrorOutlineIcon },
} as const;

/** A status word with its icon, in its colour. */
function StatusLabel({ status }: { status: keyof typeof STATUS }) {
  const { label, color, Icon } = STATUS[status];
  return (
    <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', color }}>
      <Icon fontSize="small" aria-hidden />
      <Typography variant="subtitle2" component="span">
        {label}
      </Typography>
    </Stack>
  );
}

/** The status line of one game's pack. */
function PackStatus({ pack }: { pack: AdminGamePack }) {
  if (pack.status === 'processing') {
    return (
      <Box>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <StatusLabel status="processing" />
          <Typography variant="body2" color="text.secondary">
            Downloading and checking the game files…
          </Typography>
        </Stack>
        <LinearProgress sx={{ mt: 1 }} aria-label={`Building ${pack.title}`} />
        {pack.available && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            Players keep the current version until this one is ready.
          </Typography>
        )}
      </Box>
    );
  }
  if (pack.status === 'failed') {
    return (
      <Box>
        <StatusLabel status="failed" />
        <Alert severity="error" sx={{ mt: 1 }}>
          {packReason(pack.errorCode)}
          {pack.available && ' Players keep the previous version.'}
        </Alert>
      </Box>
    );
  }
  return <StatusLabel status="ready" />;
}

/** "Add from a Git URL" or "Upload a .zip", for one game. */
function AddPackForm({
  type,
  replacing,
  disabled,
  onDone,
  onCancel,
}: {
  type: GamePackType;
  replacing: boolean;
  disabled: boolean;
  onDone: () => Promise<void>;
  onCancel?: () => void;
}) {
  const { api } = usePlatformHost();
  const [mode, setMode] = useState<'git' | 'zip'>('git');
  const [url, setUrl] = useState('');
  const [ref, setRef] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'git') {
        await api.post('/admin/game-packs', { typeId: type.id, url: url.trim(), ...(ref.trim() ? { ref: ref.trim() } : {}) });
      } else {
        if (!file || !api.postFormData) return;
        const form = new FormData();
        form.append('typeId', type.id);
        form.append('file', file, file.name);
        await api.postFormData('/admin/game-packs/upload', form);
      }
      setUrl('');
      setRef('');
      setFile(null);
      await onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const canSubmit = !disabled && !busy && (mode === 'git' ? url.trim().length > 0 : file !== null);
  return (
    <Box component="form" onSubmit={submit} aria-label={`${replacing ? 'Replace' : 'Add'} ${type.defaultTitle}`}>
      <Tabs value={mode} onChange={(_, value: 'git' | 'zip') => setMode(value)} sx={{ mb: 2, '& .MuiTab-root': { textTransform: 'none' } }} variant="fullWidth">
        <Tab value="git" label="From a Git URL" />
        <Tab value="zip" label="Upload a .zip" />
      </Tabs>
      {mode === 'git' ? (
        <Stack spacing={2}>
          <TextField
            label="Repository or .zip address"
            placeholder="https://github.com/owner/repository"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            fullWidth
            size="small"
            type="url"
            inputMode="url"
          />
          <TextField label="Branch or tag (optional)" value={ref} onChange={(e) => setRef(e.target.value)} fullWidth size="small" />
        </Stack>
      ) : (
        <Stack spacing={1}>
          <Button variant="outlined" component="label" sx={{ alignSelf: 'flex-start' }}>
            Choose a .zip
            <input hidden type="file" accept=".zip,application/zip" aria-label="Game files .zip" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </Button>
          <Typography variant="body2" color="text.secondary">
            {file ? `${file.name} (${formatSize(String(file.size))})` : 'The game files as a .zip, up to 256 MB.'}
          </Typography>
        </Stack>
      )}
      {error && (
        <Alert severity="error" sx={{ mt: 2 }}>
          {error}
        </Alert>
      )}
      <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
        <Button type="submit" variant="contained" disabled={!canSubmit} startIcon={busy ? <CircularProgress size={16} /> : undefined}>
          {mode === 'git' ? (replacing ? 'Replace' : 'Add') : 'Upload'}
        </Button>
        {onCancel && (
          <Button onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
      </Stack>
    </Box>
  );
}

/** One game: its pack (if any), with Replace and Remove; or the form to add one. */
function GameCard({ type, pack, canWrite, reload }: { type: GamePackType; pack: AdminGamePack | undefined; canWrite: boolean; reload: () => Promise<void> }) {
  const { api } = usePlatformHost();
  const [replacing, setReplacing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    setConfirming(false);
    setError(null);
    try {
      await api.delete(`/admin/game-packs/${pack!.id}`);
      await reload();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <Card variant="outlined" component="section" aria-label={pack?.title ?? type.defaultTitle} data-pack-type={type.id}>
      <CardContent>
        <Typography variant="h6" component="h2">
          {pack?.title ?? type.defaultTitle}
        </Typography>
        {pack ? (
          <Stack spacing={1.5} sx={{ mt: 1 }}>
            <PackStatus pack={pack} />
            {pack.available && (
              <Typography variant="body2" color="text.secondary">
                Version {pack.contentVersion} · {formatSize(pack.sizeBytes)} · {pack.fileCount ?? 0} files
              </Typography>
            )}
            <Typography variant="body2" color="text.secondary" sx={{ wordBreak: 'break-all' }}>
              {pack.sourceKind === 'git' && pack.sourceUrl ? `From ${pack.sourceUrl}${pack.sourceRef ? ` (${pack.sourceRef})` : ''}` : 'From an uploaded .zip'}
            </Typography>
          </Stack>
        ) : (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1, mb: 2 }}>
            {emptyText(type.id)}
          </Typography>
        )}
        {error && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        )}
        {canWrite && (!pack || replacing) && (
          <Box sx={{ mt: 2 }}>
            <AddPackForm
              type={type}
              replacing={Boolean(pack)}
              disabled={pack?.status === 'processing'}
              onCancel={pack ? () => setReplacing(false) : undefined}
              onDone={async () => {
                setReplacing(false);
                await reload();
              }}
            />
          </Box>
        )}
      </CardContent>
      {canWrite && pack && !replacing && (
        <CardActions>
          <Button onClick={() => setReplacing(true)} disabled={pack.status === 'processing'}>
            Replace
          </Button>
          <Button color="error" onClick={() => setConfirming(true)}>
            Remove
          </Button>
        </CardActions>
      )}
      <Dialog open={confirming} onClose={() => setConfirming(false)}>
        <DialogTitle>Remove {pack?.title}?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            The game files are deleted from the server. Devices that already downloaded them keep playing; {removedText(type.id)}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirming(false)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={() => void remove()}>
            Remove
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
}

/**
 * Administration → Game packs (#163): the owner adds a game's files once, from a
 * Git address or a .zip, and every invited player's devices download them.
 * Read with `game_packs:read`; every change needs `game_packs:write`.
 */
export function GamePacksPage() {
  const { api, viewer } = usePlatformHost();
  const [list, setList] = useState<PackList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canWrite = viewer.hasPermission('game_packs:write');
  const mounted = useRef(true);

  const load = useCallback(async () => {
    try {
      const next = await api.get<PackList>('/admin/game-packs');
      if (mounted.current) {
        setList(next);
        setError(null);
      }
    } catch (e) {
      if (mounted.current) setError(errorText(e));
    }
  }, [api]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  // While a pack is being built, check again every few seconds.
  const building = list?.packs.some((pack) => pack.status === 'processing') ?? false;
  useEffect(() => {
    if (!building) return undefined;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [building, load]);

  return (
    <Container maxWidth="md" sx={{ py: { xs: 2, sm: 4 } }}>
      <Typography variant="h4" component="h1" gutterBottom>
        Game packs
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 1 }}>
        Add a game’s files once: every player’s devices download them, then play offline.
      </Typography>
      <Alert severity="info" sx={{ mb: 3 }}>
        Use only game files you’re entitled to use.
      </Alert>
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}
      {list === null && !error && <LinearProgress aria-label="Loading game packs" />}
      <Stack spacing={2}>
        {list?.types.map((type) => (
          <GameCard key={type.id} type={type} pack={list.packs.find((pack) => pack.typeId === type.id)} canWrite={canWrite} reload={load} />
        ))}
      </Stack>
    </Container>
  );
}

export default GamePacksPage;
