import { useTheme } from '@mui/material/styles';
import { act, fireEvent, render, screen } from '@testing-library/react';

import { SHELL_TOKENS, THEME_MODE_STORAGE_KEY, ThemeModeSetting, ThemeRoot } from '../theme';

/** Shows what the MUI theme in context resolved to. */
function Probe() {
  const theme = useTheme();
  return <output data-testid="probe">{`${theme.palette.mode} ${theme.palette.background.default}`}</output>;
}

/** A controllable `prefers-color-scheme: dark` for jsdom. */
function mockColorScheme(initialDark: boolean) {
  let dark = initialDark;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => {
    const isDarkQuery = query.includes('prefers-color-scheme: dark');
    return {
      get matches() {
        return isDarkQuery && dark;
      },
      media: query,
      onchange: null,
      addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
      addListener: (listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
      removeListener: (listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
      dispatchEvent: () => true,
    } as unknown as MediaQueryList;
  }) as typeof window.matchMedia;
  return {
    setDark(next: boolean) {
      dark = next;
      for (const listener of [...listeners]) listener({ matches: next, media: '(prefers-color-scheme: dark)' } as MediaQueryListEvent);
    },
    restore() {
      window.matchMedia = original;
    },
  };
}

const app = () => (
  <ThemeRoot>
    <ThemeModeSetting />
    <Probe />
  </ThemeRoot>
);
const probe = () => screen.getByTestId('probe').textContent;
const LIGHT = `light ${SHELL_TOKENS.light.background}`;
const DARK = `dark ${SHELL_TOKENS.dark.background}`;

describe('the theme setting', () => {
  let scheme: ReturnType<typeof mockColorScheme>;
  beforeEach(() => {
    localStorage.clear();
    scheme = mockColorScheme(false);
  });
  afterEach(() => scheme.restore());

  it('defaults to System and follows the device', () => {
    render(app());
    expect(screen.getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'true');
    expect(probe()).toBe(LIGHT);
    act(() => scheme.setDark(true));
    expect(probe()).toBe(DARK);
  });

  it('switches light and dark without a reload and keeps the choice on this device', () => {
    const { unmount } = render(app());
    const before = screen.getByTestId('probe');

    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    expect(probe()).toBe(DARK);
    // The same element re-rendered: no remount, no navigation.
    expect(screen.getByTestId('probe')).toBe(before);
    expect(localStorage.getItem(THEME_MODE_STORAGE_KEY)).toBe('dark');

    fireEvent.click(screen.getByRole('button', { name: 'Light' }));
    expect(probe()).toBe(LIGHT);
    expect(localStorage.getItem(THEME_MODE_STORAGE_KEY)).toBe('light');

    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    unmount();

    // A new visit (a fresh mount) restores the stored choice.
    render(app());
    expect(probe()).toBe(DARK);
    expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('goes back to System and follows the device again', () => {
    localStorage.setItem(THEME_MODE_STORAGE_KEY, 'light');
    render(app());
    act(() => scheme.setDark(true));
    expect(probe()).toBe(LIGHT);
    fireEvent.click(screen.getByRole('button', { name: 'System' }));
    expect(probe()).toBe(DARK);
    expect(localStorage.getItem(THEME_MODE_STORAGE_KEY)).toBe('system');
  });

  it('recovers from a stored value it does not know by falling back to System', () => {
    localStorage.setItem(THEME_MODE_STORAGE_KEY, 'neon');
    render(app());
    expect(screen.getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'true');
    expect(probe()).toBe(LIGHT);
  });

  it('still switches when storage is blocked (the choice lasts for the page)', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    try {
      render(app());
      fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
      expect(probe()).toBe(DARK);
    } finally {
      setItem.mockRestore();
    }
  });
});
