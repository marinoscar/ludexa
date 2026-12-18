// OFF-05 on the web (#13, #137, docs/accounts.md): on a device signed in with an
// account whose session expired, was revoked, or whose server cannot be
// reached, a running game still plays and saves with no dialog. An unreachable
// server only pauses backup quietly. A refused session locks the device at the
// next visit to the library (the sign-in screen, "Sign in again"), never in
// front of a running game, and keeps every local record.
import { getPackSync } from '../packs/runtime';
import 'fake-indexeddb/auto';

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PROFILE_ACCOUNTS_KEY, syncMetaKeys } from '@ludexa/cloud-sync';
import type { DexieLocalStore } from '@ludexa/local-storage';

import { DEVICE_ACCOUNT_KEY, resetBackupView } from '../services/backup';
import { setLocalStoreFactory } from '../services/appStore';
import { stopSyncRuntime } from '../sync/runtime';
import { freshStore, renderConsumer } from './consumerHarness';

const ACCOUNT = { accountId: 'account-a', displayName: 'Player A' };

async function deviceSignedIn(): Promise<DexieLocalStore> {
  const store = await freshStore();
  const profile = await store.ensureDefaultProfile();
  await store.setSyncMeta(DEVICE_ACCOUNT_KEY, ACCOUNT);
  await store.setSyncMeta(PROFILE_ACCOUNTS_KEY, { [profile.id]: ACCOUNT.accountId });
  await store.setSyncMeta(syncMetaKeys(ACCOUNT.accountId).profiles, [profile.id]);
  return store;
}

type Server = 'revoked' | 'unreachable';
let fetchSpy: ReturnType<typeof vi.fn>;

function serve(server: Server): void {
  fetchSpy = vi.fn(async () => {
    if (server === 'unreachable') throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify({ message: 'Refresh token has been revoked' }), { status: 401 });
  });
  vi.stubGlobal('fetch', fetchSpy);
}

const refreshAttempted = () =>
  waitFor(() => expect(fetchSpy.mock.calls.some(([url]) => String(url).endsWith('/auth/refresh'))).toBe(true), { timeout: 6000 });

afterEach(() => {
  stopSyncRuntime();
  getPackSync()?.stop();
  resetBackupView();
  vi.unstubAllGlobals();
  setLocalStoreFactory(null);
});

/** Plays Tally to its end: Take until the game is over. */
async function playToTheEnd(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const tally = await screen.findByRole('region', { name: 'Tally' });
  for (let i = 0; i < 25; i += 1) {
    const take = within(tally).queryByRole('button', { name: 'Take' });
    if (!take) break;
    await user.click(take);
  }
  expect(await within(tally).findByText(/You hit the target|Over or out of numbers/)).toBeInTheDocument();
}

describe.each<Server>(['revoked', 'unreachable'])('with a %s session', (server) => {
  it('plays a whole game, saves the result and shows no dialog', async () => {
    const store = await deviceSignedIn();
    serve(server);
    const user = userEvent.setup();
    const { router } = renderConsumer('/play/test-game');
    await playToTheEnd(user);
    await refreshAttempted();
    const profile = await store.ensureDefaultProfile();
    await waitFor(async () => expect(await store.listResults(profile.id)).toHaveLength(1));
    // The result waits in the outbox; nothing is lost.
    expect((await store.listOutbox({ profileId: profile.id })).length).toBeGreaterThan(0);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/play/test-game');
    // No sync request was even sent: the refresh failed first.
    expect(fetchSpy.mock.calls.every(([url]) => String(url).endsWith('/auth/refresh'))).toBe(true);
  });

  it(server === 'revoked' ? 'locks the library with "Sign in again"' : 'says so quietly in Settings, and only there', async () => {
    await deviceSignedIn();
    serve(server);
    const { container } = renderConsumer('/settings');
    await refreshAttempted();
    if (server === 'revoked') {
      expect(await screen.findByRole('heading', { name: 'Sign in again to keep playing' }, { timeout: 4000 })).toBeInTheDocument();
      expect(container.querySelector('[data-sign-in-required="again"]')).not.toBeNull();
      expect(screen.getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/account?next=%2F');
    } else {
      expect(await screen.findByText('Backup paused: no connection. Games play as usual.', {}, { timeout: 4000 })).toBeInTheDocument();
    }
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('a refused session locks at the next library visit, never during play', () => {
  it.each(['/', '/games/test-game', '/stats', '/achievements', '/profiles', '/settings'])('%s shows the sign-in screen in place, keeping every record', async (path) => {
    const store = await deviceSignedIn();
    const profile = await store.ensureDefaultProfile();
    serve('revoked');
    const { router, container } = renderConsumer(path);
    await refreshAttempted();
    await waitFor(() => expect(container.querySelector('[data-sign-in-required="again"]')).not.toBeNull(), { timeout: 4000 });
    expect(router.state.location.pathname).toBe(path);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await store.getSyncMeta(DEVICE_ACCOUNT_KEY)).toEqual(ACCOUNT);
    expect((await store.listProfiles()).map((p) => p.id)).toContain(profile.id);
  });

  it('/play/test-game keeps playing', async () => {
    await deviceSignedIn();
    serve('revoked');
    const { router, container } = renderConsumer('/play/test-game');
    await refreshAttempted();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(router.state.location.pathname).toBe('/play/test-game');
    expect(container.querySelector('[data-sign-in-required]')).toBeNull();
    expect(await screen.findByRole('region', { name: 'Tally' })).toBeInTheDocument();
  });
});

describe('a device that never signed in', () => {
  it.each(['/', '/settings', '/play/test-game'])('%s shows only the sign-in screen and sends nothing', async (path) => {
    await freshStore({ signedIn: false });
    serve('revoked');
    const { container } = renderConsumer(path);
    expect(await screen.findByRole('heading', { name: 'Sign in to play' })).toBeInTheDocument();
    expect(container.querySelector('[data-sign-in-required="first"]')).not.toBeNull();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/account?next=%2F');
    expect(screen.queryByRole('region', { name: 'Tally' })).not.toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 2000));
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
