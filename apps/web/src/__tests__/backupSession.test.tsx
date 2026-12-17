// OFF-05 on the web (#13, docs/accounts.md): on a device that backs up with an
// account whose session expired, was revoked, or whose server cannot be
// reached, every game still starts, plays and saves; no dialog and no sign-in
// page appears; backup pauses quietly and only Settings says "Sign in again".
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

  it('says so quietly in Settings, and only there', async () => {
    await deviceSignedIn();
    serve(server);
    renderConsumer('/settings');
    await refreshAttempted();
    const expected = server === 'revoked' ? 'Sign in again to resume backup' : 'Backup paused: no connection. Games play as usual.';
    expect(await screen.findByText(expected, {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('no route outside Settings → Account starts a sign-in', () => {
  it.each(['/', '/games/test-game', '/stats', '/achievements', '/profiles', '/settings', '/play/test-game'])(
    '%s stays put with a revoked session',
    async (path) => {
      await deviceSignedIn();
      serve('revoked');
      const { router } = renderConsumer(path);
      await refreshAttempted();
      expect(router.state.location.pathname).toBe(path);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.queryByText(/sign in with/i)).not.toBeInTheDocument();
    },
  );
});

describe('a device that never signed in', () => {
  it('starts no backup and sends nothing', async () => {
    await freshStore();
    serve('revoked');
    renderConsumer('/settings');
    expect(await screen.findByText('Sign in to back up your progress (optional)')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 2000));
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
