// Settings → Account (#13, #137, #138, docs/accounts.md): sign in to play,
// "Sign in again" after the session ended, players are accounts (the first
// keeps the device's progress, the next gets their own profile), switching
// player explicitly, and recovery after signing in again. The sign-in itself is the platform's; the session here is a fake
// AuthContext and the API a stubbed fetch (no real provider, no real account).
import 'fake-indexeddb/auto';

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PROFILE_ACCOUNTS_KEY, syncMetaKeys } from '@ludexa/cloud-sync';
import type { DexieLocalStore } from '@ludexa/local-storage';
import { AuthContext, type AuthContextValue, type AuthUser } from '@marinoscar/platform-web/identity/headless';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';

import { api } from '../api';
import { AccountPage, safeNext } from '../account/AccountPage';
import { DEVICE_ACCOUNT_KEY, resetBackupView } from '../services/backup';
import { setLocalStoreFactory } from '../services/appStore';
import { ProfilesProvider } from '../services/profiles';
import { stopSyncRuntime } from '../sync/runtime';
import { ThemeRoot } from '../theme';
import { freshStore, installMatchMedia } from './consumerHarness';

function tokenFor(sub: string): string {
  const payload = btoa(JSON.stringify({ sub })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `header.${payload}.signature`;
}

const userA: AuthUser = { id: 'account-a', email: 'player-a@example.test', displayName: 'Player A', profileImageUrl: null } as AuthUser;
const userB: AuthUser = { id: 'account-b', email: 'player-b@example.test', displayName: 'Player B', profileImageUrl: null } as AuthUser;

function auth(user: AuthUser | null, overrides: Partial<AuthContextValue> = {}): AuthContextValue {
  return {
    user,
    isLoading: false,
    isAuthenticated: user !== null,
    providers: [],
    sessionExpired: false,
    login: () => undefined,
    logout: async () => undefined,
    refreshUser: async () => undefined,
    setAccessToken: () => undefined,
    activeOrg: null,
    memberships: [],
    switchOrg: async () => undefined,
    ...overrides,
  } as AuthContextValue;
}

interface Pushed {
  ops: Array<{ opId: string; entity: string; entityId: string; profileKey: string }>;
}
let pushes: Pushed[];

/** A working API for `sub`: refresh, push (acknowledges everything), pull (nothing new). */
function serveFor(sub: string, refreshStatus = 200): void {
  pushes = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(String(url), 'http://localhost').pathname;
      if (path === '/api/auth/refresh') {
        return refreshStatus === 200
          ? new Response(JSON.stringify({ data: { accessToken: tokenFor(sub), expiresIn: 900 } }))
          : new Response('{}', { status: refreshStatus });
      }
      if (path === '/api/sync/push') {
        const body = JSON.parse(String(init?.body)) as Pushed;
        pushes.push(body);
        return new Response(JSON.stringify({ data: { acked: body.ops.map((op) => op.opId), rejected: [], serverRevision: pushes.length } }));
      }
      if (path === '/api/sync/pull') return new Response(JSON.stringify({ data: { records: [], nextSince: 0, hasMore: false, serverRevision: 0 } }));
      return new Response('{}', { status: 404 });
    }),
  );
}

function renderAccount(value: AuthContextValue, entry = '/account') {
  installMatchMedia();
  const router = createMemoryRouter(
    [
      {
        path: '/account',
        element: (
          <AuthContext.Provider value={value}>
            <ProfilesProvider>
              <AccountPage />
            </ProfilesProvider>
          </AuthContext.Provider>
        ),
      },
      { path: '/login', element: <p>Sign-in page</p> },
      { path: '/', element: <p>The library</p> },
    ],
    { initialEntries: [entry] },
  );
  return { router, ...render(<ThemeRoot><RouterProvider router={router} /></ThemeRoot>) };
}

async function finishedGame(store: DexieLocalStore, profileId: string): Promise<string> {
  const session = await store.createSession({ profileId, gameId: 'test-game', saveSchemaVersion: 2, mode: 'classic', seed: 1, state: {} });
  const outcome = await store.recordResult({ profileId, sessionId: session.id, gameId: 'test-game', mode: 'classic', seed: 1, outcome: 'won', score: 15, data: null });
  return outcome.result.id;
}

beforeEach(() => api.setAccessToken(null));
afterEach(() => {
  stopSyncRuntime();
  resetBackupView();
  api.setAccessToken(null);
  vi.unstubAllGlobals();
  setLocalStoreFactory(null);
});

describe('signed out', () => {
  it('asks for sign-in to play, and returns here after it', async () => {
    await freshStore({ signedIn: false });
    serveFor('account-a');
    const user = userEvent.setup();
    const { router } = renderAccount(auth(null));
    expect(await screen.findByText('Ludexa is for invited players. Sign in with the account you were invited with.')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Sign in' }));
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.state).toEqual({ from: { pathname: '/account', search: '' } });
  });

  it('says "Sign in again" when the session of this device ended, and can sign out (keeping everything local)', async () => {
    const store = await freshStore({ signedIn: false });
    const profile = await store.ensureDefaultProfile();
    await finishedGame(store, profile.id);
    await store.setSyncMeta(DEVICE_ACCOUNT_KEY, { accountId: 'account-a', displayName: 'Player A' });
    serveFor('account-a', 401);
    const user = userEvent.setup();
    renderAccount(auth(null));
    expect(await screen.findByText('Sign in again as Player A to keep playing and backing up.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/login');
    await user.click(screen.getByRole('button', { name: 'Sign out on this device' }));
    expect(await screen.findByText('Ludexa is for invited players. Sign in with the account you were invited with.')).toBeInTheDocument();
    expect(await store.getSyncMeta(DEVICE_ACCOUNT_KEY)).toBeNull();
    expect(await store.listResults(profile.id)).toHaveLength(1);
  });
});

describe('signed in', () => {
  it('the first player keeps the progress already on this device, and all of it is backed up to their account', async () => {
    const store = await freshStore({ signedIn: false });
    const profile = await store.ensureDefaultProfile();
    const resultId = await finishedGame(store, profile.id);
    serveFor('account-a');
    renderAccount(auth(userA));
    expect(await screen.findByText('Signed in as Player A.')).toBeInTheDocument();
    await waitFor(async () => expect(await store.getSyncMeta(DEVICE_ACCOUNT_KEY)).toEqual({ accountId: 'account-a', displayName: 'Player A' }), { timeout: 3000 });

    // Nothing to link: the player's profiles are theirs and backed up.
    const row = await screen.findByRole('listitem', { name: profile.name });
    expect(within(row).getByText('Backed up')).toBeInTheDocument();
    expect(within(row).queryByRole('button')).not.toBeInTheDocument();
    expect(await store.getSyncMeta(PROFILE_ACCOUNTS_KEY)).toEqual({ [profile.id]: 'account-a' });
    await waitFor(() => expect(pushes.flatMap((push) => push.ops).some((op) => op.entity === 'result' && op.entityId === resultId)).toBe(true), { timeout: 4000 });
    await waitFor(async () => expect(await store.listOutbox({ profileId: profile.id })).toEqual([]));
  });

  it('a second player on the same device gets their own profile and never sees the first player’s', async () => {
    const store = await freshStore({ signedIn: false });
    const profile = await store.ensureDefaultProfile();
    await finishedGame(store, profile.id);
    // Player A played here and signed out: the device has no player now.
    await store.setSyncMeta(PROFILE_ACCOUNTS_KEY, { [profile.id]: 'account-a' });
    await store.setSyncMeta(syncMetaKeys('account-a').profiles, [profile.id]);
    serveFor('account-b');
    renderAccount(auth(userB));
    expect(await screen.findByText('Signed in as Player B.')).toBeInTheDocument();
    expect(await screen.findByRole('listitem', { name: 'Player B' })).toBeInTheDocument();
    expect(screen.queryByRole('listitem', { name: profile.name })).not.toBeInTheDocument();
    const owners = (await store.getSyncMeta(PROFILE_ACCOUNTS_KEY)) as Record<string, string>;
    expect(owners[profile.id]).toBe('account-a');
    expect(Object.values(owners).filter((owner) => owner === 'account-b')).toHaveLength(1);
    // Player A's result is never uploaded to Player B.
    await waitFor(async () => expect(await store.getSyncMeta(DEVICE_ACCOUNT_KEY)).toEqual({ accountId: 'account-b', displayName: 'Player B' }));
    expect(pushes.flatMap((push) => push.ops).filter((op) => op.entity === 'result')).toEqual([]);
    expect(await store.listResults(profile.id)).toHaveLength(1);
  });

  it('resumes backup after signing in again (recovery)', async () => {
    const store = await freshStore({ signedIn: false });
    const profile = await store.ensureDefaultProfile();
    await store.setSyncMeta(DEVICE_ACCOUNT_KEY, { accountId: 'account-a', displayName: 'Player A' });
    await store.setSyncMeta(PROFILE_ACCOUNTS_KEY, { [profile.id]: 'account-a' });
    await store.setSyncMeta(syncMetaKeys('account-a').profiles, [profile.id]);
    await finishedGame(store, profile.id);
    serveFor('account-a');
    renderAccount(auth(userA));
    await waitFor(() => expect(pushes.flatMap((push) => push.ops).some((op) => op.entity === 'result')).toBe(true), { timeout: 4000 });
    expect(await screen.findByText(/Last backed up/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveAttribute('data-state', 'idle');
  });

  it('switches player only when the player says so, and the new player never inherits the other one’s profiles', async () => {
    const store = await freshStore({ signedIn: false });
    const profile = await store.ensureDefaultProfile();
    await finishedGame(store, profile.id);
    await store.setSyncMeta(DEVICE_ACCOUNT_KEY, { accountId: 'account-a', displayName: 'Player A' });
    await store.setSyncMeta(PROFILE_ACCOUNTS_KEY, { [profile.id]: 'account-a' });
    await store.setSyncMeta(syncMetaKeys('account-a').profiles, [profile.id]);
    serveFor('account-b');
    const user = userEvent.setup();
    renderAccount(auth(userB));
    expect(await screen.findByText('Player A plays on this device. You signed in as Player B.')).toBeInTheDocument();
    // Nothing is sent until the player chooses.
    expect(pushes).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Play as Player B' }));
    expect(await screen.findByText('Signed in as Player B.')).toBeInTheDocument();
    expect(await screen.findByRole('listitem', { name: 'Player B' })).toBeInTheDocument();
    expect(screen.queryByRole('listitem', { name: profile.name })).not.toBeInTheDocument();
    expect(((await store.getSyncMeta(PROFILE_ACCOUNTS_KEY)) as Record<string, string>)[profile.id]).toBe('account-a');
    expect(pushes.flatMap((push) => push.ops).filter((op) => op.entity === 'result')).toEqual([]);
  });

  it('"Switch player" signs this player out, keeping everything, and goes nowhere else', async () => {
    const store = await freshStore();
    await store.ensureDefaultProfile();
    serveFor('account-player-a');
    const logout = vi.fn(async () => undefined);
    const user = userEvent.setup();
    const { router } = renderAccount(auth({ ...userA, id: 'account-player-a' } as AuthUser, { logout }), '/account?switch=1&next=%2F');
    expect(await screen.findByText(/Player A signs out on this device, then the next player signs in/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/profiles');
    await user.click(screen.getByRole('button', { name: 'Sign out Player A' }));
    expect(logout).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe('/account');
  });

  it('signs out through the platform (which stops backup and keeps local data)', async () => {
    const store = await freshStore({ signedIn: false });
    await store.ensureDefaultProfile();
    serveFor('account-a');
    const logout = vi.fn(async () => undefined);
    const user = userEvent.setup();
    renderAccount(auth(userA, { logout }));
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(logout).toHaveBeenCalledTimes(1);
  });
});

describe('from the sign-in screen (#137)', () => {
  it('keeps `next` through the sign-in page, and returns to it once this device plays as the account', async () => {
    const store = await freshStore({ signedIn: false });
    serveFor('account-a');
    const user = userEvent.setup();
    const first = renderAccount(auth(null), '/account?next=%2F');
    expect(await screen.findByText('Ludexa is for invited players. Sign in with the account you were invited with.')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Sign in' }));
    expect(first.router.state.location.state).toEqual({ from: { pathname: '/account', search: '?next=%2F' } });
    first.unmount();

    const { router } = renderAccount(auth(userA), '/account?next=%2F');
    expect(await screen.findByText('The library')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
    expect(await store.getSyncMeta(DEVICE_ACCOUNT_KEY)).toEqual({ accountId: 'account-a', displayName: 'Player A' });
  });

  it('never leaves the app for a `next` that is not an in-app path', async () => {
    await freshStore({ signedIn: false });
    serveFor('account-a');
    for (const next of ['https://example.test/', '//example.test/', '/\\example.test']) {
      expect(safeNext(next)).toBeNull();
    }
    expect(safeNext('/')).toBe('/');
    const { router } = renderAccount(auth(userA), `/account?next=${encodeURIComponent('//example.test/')}`);
    expect(await screen.findByText('Signed in as Player A.')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/account');
  });
});

describe('a first sign-in on this device (#139)', () => {
  it('shows the download of the player’s games with a Skip that plays now', async () => {
    const store = await freshStore({ signedIn: false });
    serveFor('account-a');
    // The pull never answers: the download is still going when the player skips.
    const served = globalThis.fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => (new URL(String(url), 'http://localhost').pathname === '/api/sync/pull' ? new Promise<Response>(() => undefined) : served(url, init))),
    );
    const user = userEvent.setup();
    const { router } = renderAccount(auth(userA), '/account?next=%2F');
    expect(await screen.findByText('Bringing Player A’s games, stats and achievements to this device.'.replace('’', "'"), {}, { timeout: 5_000 })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: "Getting Player A's games" })).toBeInTheDocument();
    // Not playing as the account yet: the sign-in screen would still show.
    expect(await store.getSyncMeta(DEVICE_ACCOUNT_KEY)).toBeUndefined();
    await user.click(screen.getByRole('button', { name: 'Skip and play now' }));
    expect(await screen.findByText('The library', {}, { timeout: 5_000 })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
    expect(await store.getSyncMeta(DEVICE_ACCOUNT_KEY)).toEqual({ accountId: 'account-a', displayName: 'Player A' });
    // A whole sign-in, restore and Skip: more than the default 5 s on a loaded runner.
  }, 15_000);
});
