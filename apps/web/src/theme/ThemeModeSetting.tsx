import DarkModeOutlined from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlined from '@mui/icons-material/LightModeOutlined';
import SettingsBrightnessOutlined from '@mui/icons-material/SettingsBrightnessOutlined';
import { Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useShellTheme } from '@marinoscar/platform-web/shell/headless';
import type { ReactElement } from 'react';

const OPTIONS = [
  { mode: 'light', label: 'Light', Icon: LightModeOutlined },
  { mode: 'dark', label: 'Dark', Icon: DarkModeOutlined },
  { mode: 'system', label: 'System', Icon: SettingsBrightnessOutlined },
] as const;

/**
 * The theme setting: light, dark or system (follows the device). The change
 * applies at once and is remembered on this device; it needs no account and
 * no network. Mount it inside `ThemeRoot`.
 */
export function ThemeModeSetting({ label = 'Theme' }: { label?: string }): ReactElement {
  const { mode, setMode } = useShellTheme();
  const current = OPTIONS.some((option) => option.mode === mode) ? mode : 'system';
  return (
    <Stack spacing={1} sx={{ alignItems: 'flex-start' }}>
      <Typography id="ludexa-theme-mode-label" variant="subtitle2" color="text.secondary">
        {label}
      </Typography>
      <ToggleButtonGroup
        exclusive
        size="small"
        color="primary"
        value={current}
        aria-labelledby="ludexa-theme-mode-label"
        onChange={(_event, next: string | null) => {
          if (next !== null) setMode(next);
        }}
      >
        {OPTIONS.map(({ mode: value, label: text, Icon }) => (
          <ToggleButton key={value} value={value} sx={{ gap: 0.75, px: 1.5, minHeight: 48, textTransform: 'none' }}>
            <Icon fontSize="small" aria-hidden />
            {text}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
    </Stack>
  );
}
