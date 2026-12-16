import { ShellRoot } from '@marinoscar/platform-web/shell/ui';
import type { ReactElement, ReactNode } from 'react';

import { LUDEXA_THEMES } from './createLudexaTheme';

/**
 * Where the viewer's theme choice (`light`, `dark` or `system`) is kept in
 * `localStorage`. It is a device preference: no API, no account, no network.
 */
export const THEME_MODE_STORAGE_KEY = 'ludexa.theme-mode';

/**
 * The app's theme root: the platform shell's theme provider (the choice,
 * persisted locally, resolved against `prefers-color-scheme`, switched without
 * a reload) with the Ludexa themes, MUI's `ThemeProvider` and `CssBaseline`.
 * Read or change the choice with `useShellTheme()` or `<ThemeModeSetting />`.
 */
export function ThemeRoot({ children }: { children: ReactNode }): ReactElement {
  return (
    <ShellRoot themes={LUDEXA_THEMES} storageKey={THEME_MODE_STORAGE_KEY}>
      {children}
    </ShellRoot>
  );
}
