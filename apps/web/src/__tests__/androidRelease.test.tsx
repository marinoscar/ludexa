// #12: the self-hosted Android download page, and no update prompt in front of a game.
import 'fake-indexeddb/auto';

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { captureTwaLaunch } from '@marinoscar/platform-web/android-app/headless';

const releaseState = vi.hoisted(() => ({
  value: { release: null as null | Record<string, unknown>, isLoading: false, error: null as string | null },
  calls: 0,
}));
const loaded = vi.hoisted(() => ({ accountApp: false }));

vi.mock('@marinoscar/platform-web/android-app/headless', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@marinoscar/platform-web/android-app/headless')>()),
  useAndroidRelease: () => {
    releaseState.calls += 1;
    return releaseState.value;
  },
}));
vi.mock('@marinoscar/platform-web/android-app/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@marinoscar/platform-web/android-app/ui')>()),
  DownloadApkButton: ({ release }: { release: { versionName: string } }) => <button type="button">Download {release.versionName}</button>,
}));
vi.mock('../account/AccountApp', () => {
  loaded.accountApp = true;
  return { default: () => <p>Account module</p> };
});

import { ANDROID_IDENTITY } from '../slices/android-app';
import { AndroidDownloadPage } from '../slices/AndroidDownloadPage';
import { androidAppWebSlice } from '../slices/android-app';
import { setLocalStoreFactory } from '../services/appStore';
import { freshStore, installMatchMedia, renderConsumer } from './consumerHarness';

const RELEASE = {
  id: '00000000-0000-4000-8000-000000000001',
  packageName: 'cr.marin.ludexa',
  versionName: '0.2.0',
  versionCode: 2,
  fileSha256: 'a'.repeat(64),
  sizeBytes: String(3 * 1024 * 1024),
  notes: 'Faster start-up.',
  createdAt: '2026-12-01T10:00:00.000Z',
};

afterEach(() => {
  releaseState.value = { release: null, isLoading: false, error: null };
  releaseState.calls = 0;
  vi.unstubAllGlobals();
  setLocalStoreFactory(null);
  sessionStorage.clear();
});

describe('the Android download page', () => {
  beforeAll(installMatchMedia);

  it('offers the current release with its version, size, notes and the download button', () => {
    releaseState.value = { release: RELEASE, isLoading: false, error: null };
    render(<AndroidDownloadPage />);
    expect(screen.getByRole('heading', { name: 'Android app' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: /for Android 0\.2\.0/ })).toBeInTheDocument();
    expect(screen.getByText(/3\.0 MB/)).toBeInTheDocument();
    expect(screen.getByText('Faster start-up.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download 0.2.0' })).toBeInTheDocument();
    expect(screen.getByText(/keeps every save, statistic and setting/)).toBeInTheDocument();
  });

  it('says when nothing is published, and when the release cannot be loaded', () => {
    const { unmount } = render(<AndroidDownloadPage />);
    expect(screen.getByText('No Android release is published on this server yet.')).toBeInTheDocument();
    unmount();
    releaseState.value = { release: null, isLoading: false, error: 'Network error' };
    render(<AndroidDownloadPage />);
    expect(screen.getByRole('alert')).toHaveTextContent('could not be loaded: Network error');
  });

  it('is a signed-in page with a card under Account, at the address the CLI prints', () => {
    const paths = (androidAppWebSlice.routes ?? []).map((r) => [r.path, r.permission]);
    expect(paths).toEqual(
      expect.arrayContaining([
        ['account/settings/android-app', undefined],
        ['settings/android-app', undefined],
      ]),
    );
    const card = androidAppWebSlice.userCards?.flatMap((g) => g.cards).find((c) => c.path === '/account/settings/android-app');
    expect(card?.title).toBe('Android app');
  });
});

describe('no update prompt in front of a game', () => {
  it('a game plays with no update prompt and no release request, even inside a TWA launch with a newer release', async () => {
    // As if the phone had launched an older build through EAB's TWA path, with a newer release hosted.
    captureTwaLaunch('?source=twa&appVersion=0.1.0&appVersionCode=1', ANDROID_IDENTITY.storagePrefix);
    releaseState.value = { release: RELEASE, isLoading: false, error: null };
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ data: RELEASE })));
    vi.stubGlobal('fetch', fetchSpy);
    await freshStore();
    const user = userEvent.setup();
    renderConsumer('/play/test-game');
    await user.click(await screen.findByRole('button', { name: 'Take' }));
    expect(screen.queryByText(/is available/)).toBeNull();
    expect(screen.queryByTestId('android-update-banner')).toBeNull();
    expect(screen.queryByRole('button', { name: /Download/ })).toBeNull();
    expect(releaseState.calls).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(loaded.accountApp).toBe(false);
  });
});
