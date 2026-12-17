import CloudDoneOutlined from '@mui/icons-material/CloudDoneOutlined';
import CloudOffOutlined from '@mui/icons-material/CloudOffOutlined';
import SaveOutlined from '@mui/icons-material/SaveOutlined';
import SyncOutlined from '@mui/icons-material/SyncOutlined';
import { Chip, Stack, Tooltip } from '@mui/material';
import type { ReactElement } from 'react';

import { useOfflineStatus, usePendingSync } from '../services/status';

const ICONS = {
  'offline-ready': CloudDoneOutlined,
  'saved-on-device': SaveOutlined,
  'not-saved': CloudOffOutlined,
} as const;

/**
 * The header's quiet status: "Offline ready" (precache complete and storage
 * usable), "Saved on this device", or "Not saving". Never an error colour,
 * never a dialog. The pending-sync count shows only while signed in.
 */
export function StatusChip(): ReactElement {
  const status = useOfflineStatus();
  const pending = usePendingSync();
  const Icon = ICONS[status.kind];
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0 }}>
      {pending !== null && pending > 0 && (
        <Chip size="small" variant="outlined" icon={<SyncOutlined aria-hidden />} label={`${pending} to sync`} aria-label={`${pending} changes waiting to sync`} />
      )}
      <Tooltip title={status.description}>
        <Chip
          role="status"
          size="small"
          variant="outlined"
          icon={<Icon aria-hidden />}
          label={status.label}
          aria-label={`${status.label}. ${status.description}`}
          data-status={status.kind}
          // Between 600 and 900 px the top bar also holds the navigation: the chip shows its icon only.
          sx={{
            maxWidth: '100%',
            color: 'text.secondary',
            borderColor: 'divider',
            '& .MuiChip-label': { display: { xs: 'block', sm: 'none', md: 'block' } },
            '& .MuiChip-icon': { mr: { sm: '5px', md: '-6px' } },
          }}
        />
      </Tooltip>
    </Stack>
  );
}
