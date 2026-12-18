// The Android sign-in, as the page sees it (#14, docs/accounts.md, "Android"):
// Settings → Account signs in through the system browser and the native
// bridge; signing out keeps every local profile and result; an expired,
// revoked or unreachable session never stops a game (OFF-05) and only Settings
// says so; the page never fetches and never sees a token.
import 'fake-indexeddb/auto';

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PROFILE_ACCOUNTS_KEY, syncMetaKeys } from '@ludexa/cloud-sync';
import type { DexieLocalStore } from '@ludexa/local-storage';

import { setLocalStoreFactory } from '../../services/appStore';
import { DEVICE_ACCOUNT_KEY, readDeviceAccount, resetBackupView } from '../../services/backup';
import { stopSyncRuntime } from '../../sync/runtime';
import { freshStore, renderConsumer } from '../consumerHarness';
import { installFakeNative, PLAYER_A, type FakeNative, type FakeNetwork } from './fakeNative';

let fake: FakeNative;
const fetchSpy = vi.fn(async () => {
  throw new TypeError('the Android page never fetches');
});

beforeEach(() => vi.stubGlobal('fetch', fetchSpy));
afterEach(() => {
  stopSyncRuntime();
  resetBackupView();
  fake?.uninstall();
  vi.unstubAllGlobals();
  fetchSpy.mockClear();
  setLocalStoreFactory(null);
});

async function deviceSignedIn(): Promise<DexieLocalStore> {
  const store = await freshStore({ signedIn: false });
  const profile = await store.ensureDefaultProfile();
  await store.setSyncMeta(DEVICE_ACCOUNT_KEY, PLAYER_A);
  await store.setSyncMeta(PROFILE_ACCOUNTS_KEY, { [profile.id]: PLAYER_A.accountId });
  await store.setSyncMeta(syncMetaKeys(PLAYER_A.accountId).profiles, [profile.id]);
  return store;
}

async function playToTheEnd(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const tally = await screen.findByRole('region', { name: 'Tally' });
  for (let i = 0; i < 25; i += 1) {
    const take = within(tally).queryByRole('button', { name: 'Take' });
    if (!take) break;
    await user.click(take);
  }
  expect(await within(tally).findByText(/You hit the target|Over or out of numbers/)).toBeInTheDocument();
}

const syncAttempted = () => waitFor(() => expect(fake.messages.some((m) => m.type === 'session.state')).toBe(true), { timeout: 6000 });

describe('sign-in on Android', () => {
  it('opens the system browser, waits for approval, then backs up', async () => {
    const store = await freshStore({ signedIn: false });
    await store.ensureDefaultProfile();
    fake = installFakeNative({ state: 'signed-out' });
    const user = userEvent.setup();
    renderConsumer('/account');
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(await screen.findByLabelText('Sign-in code')).toHaveTextContent('ABCD-1234');
    expect(fake.opened).toEqual(['https://api.example.test/activate?code=ABCD-1234']);
    fake.approve();
    expect(await screen.findByText('Signed in as Player A.', {}, { timeout: 5000 })).toBeInTheDocument();
    await waitFor(async () => expect(await readDeviceAccount(store)).toEqual(PLAYER_A));
    expect(await screen.findByRole('heading', { name: 'Backup' })).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(JSON.stringify(fake.messages)).not.toMatch(/pat_|token/i);
  });

  it('offline, says so quietly and lets the player try again', async () => {
    await freshStore({ signedIn: false });
    fake = installFakeNative({ state: 'signed-out' });
    fake.network = 'dns-failure';
    const user = userEvent.setup();
    renderConsumer('/account');
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText(/could not be reached/)).toBeInTheDocument();
    fake.network = 'up';
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByLabelText('Sign-in code')).toBeInTheDocument();
  });

  it('cancels a sign-in in progress', async () => {
    await freshStore({ signedIn: false });
    fake = installFakeNative({ state: 'pending', userCode: 'ABCD-1234' });
    const user = userEvent.setup();
    renderConsumer('/account');
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('a device with no sign-in shows only the sign-in screen, naming the server the app signs in to (#140)', async () => {
    await freshStore({ signedIn: false });
    fake = installFakeNative({ state: 'signed-out' });
    const user = userEvent.setup();
    renderConsumer('/');
    expect(await screen.findByRole('heading', { name: 'Sign in to play' })).toBeInTheDocument();
    expect(await screen.findByText('Signs in to ludexa.example.test.')).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Tally' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Sign in' }));
    expect(await screen.findByText('Signs in to ludexa.example.test.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('says when this build has no server to sign in to', async () => {
    await freshStore({ signedIn: false });
    fake = installFakeNative({ state: 'unavailable' });
    renderConsumer('/account');
    expect(await screen.findByText('This copy of Ludexa was built without a server to sign in to, so nobody can sign in with it.')).toBeInTheDocument();
  });

  it('never opens the EAB sign-in pages: every account path comes back to Settings → Account', async () => {
    await freshStore({ signedIn: false });
    fake = installFakeNative({ state: 'signed-out' });
    const { router } = renderConsumer('/login');
    await waitFor(() => expect(router.state.location.pathname).toBe('/account'));
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });
});

describe('sign-out (unpair) on Android', () => {
  it('forgets the session natively and keeps every local profile and result', async () => {
    const store = await deviceSignedIn();
    const profile = await store.ensureDefaultProfile();
    fake = installFakeNative({ state: 'signed-in', account: PLAYER_A });
    const user = userEvent.setup();
    renderConsumer('/account');
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(fake.session.state).toBe('signed-out');
    expect(await readDeviceAccount(store)).toBeNull();
    expect((await store.listProfiles()).map((p) => p.id)).toContain(profile.id);
  });
});

describe('an expired session on Android', () => {
  it('says "Sign in again" in Settings → Account and recovers after signing in', async () => {
    await deviceSignedIn();
    fake = installFakeNative({ state: 'expired', account: PLAYER_A });
    const user = userEvent.setup();
    renderConsumer('/account');
    expect(await screen.findByText('Sign in again as Player A to keep playing and backing up.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign in again' }));
    fake.approve();
    expect(await screen.findByText('Signed in as Player A.', {}, { timeout: 5000 })).toBeInTheDocument();
    await waitFor(() => expect(fake.messages.some((m) => m.type === 'sync.push' || m.type === 'sync.pull')).toBe(true), { timeout: 5000 });
  });
});

describe.each<[string, (f: FakeNative) => void, string]>([
  ['expired', (f) => (f.session = { state: 'expired', account: PLAYER_A }), 'Sign in again to keep playing'],
  ['revoked', (f) => (f.revoked = true), 'Sign in again to keep playing'],
  ['DNS failure', (f) => (f.network = 'dns-failure' as FakeNetwork), 'Backup paused: no connection. Games play as usual.'],
  ['backend down', (f) => (f.network = 'server-down' as FakeNetwork), 'Backup will try again later'],
])('OFF-05 on Android with %s', (_, breakIt, quietLine) => {
  it('plays a whole game, saves the result and shows no dialog', async () => {
    const store = await deviceSignedIn();
    fake = installFakeNative({ state: 'signed-in', account: PLAYER_A });
    breakIt(fake);
    const user = userEvent.setup();
    const { router } = renderConsumer('/play/test-game');
    await playToTheEnd(user);
    await syncAttempted();
    const profile = await store.ensureDefaultProfile();
    await waitFor(async () => expect(await store.listResults(profile.id)).toHaveLength(1));
    expect((await store.listOutbox({ profileId: profile.id })).length).toBeGreaterThan(0);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/play/test-game');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('says so quietly in Settings, and only there', async () => {
    await deviceSignedIn();
    fake = installFakeNative({ state: 'signed-in', account: PLAYER_A });
    breakIt(fake);
    renderConsumer('/settings');
    await syncAttempted();
    expect(await screen.findByText(quietLine, {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
