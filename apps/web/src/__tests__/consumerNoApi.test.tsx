// VISION §4.3, #6 and #137: launching Ludexa on a signed-in device sends nothing
// to the API before the library shows (the sign-in record is read locally;
// backup sync starts later, in the background). The account module (the EAB
// AuthProvider and the API client) loads only when the player opens Settings →
// Account; until then neither module is even imported.
import 'fake-indexeddb/auto';

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const loaded = vi.hoisted(() => ({ accountApp: false, api: false }));

vi.mock('../account/AccountApp', () => {
  loaded.accountApp = true;
  return { default: () => <p>Account module</p> };
});
vi.mock('../api', () => {
  loaded.api = true;
  return { api: {}, platformApi: {} };
});

import { setLocalStoreFactory } from '../services/appStore';
import { freshStore, renderConsumer } from './consumerHarness';

let fetchSpy: ReturnType<typeof vi.fn>;
let xhrOpen: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  fetchSpy = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', fetchSpy);
  xhrOpen = vi.spyOn(XMLHttpRequest.prototype, 'open');
});
afterEach(() => {
  vi.unstubAllGlobals();
  xhrOpen.mockRestore();
  setLocalStoreFactory(null);
});

const expectNoRequest = () => {
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(xhrOpen).not.toHaveBeenCalled();
  expect(loaded).toEqual({ accountApp: false, api: false });
};

describe('no request to the API before Settings → Account', () => {
  it.each([
    ['/', () => screen.findByRole('article', { name: 'Tally' })],
    ['/settings', () => screen.findByRole('link', { name: /Account/ })],
    ['/play/test-game', () => screen.findByRole('button', { name: 'Take' })],
    ['/stats', () => screen.findByText('Games finished')],
    ['/profiles', () => screen.findByRole('heading', { name: 'Player 1' })],
  ])('%s renders without a request and without loading the account module', async (path, ready) => {
    await freshStore();
    renderConsumer(path);
    await ready();
    expectNoRequest();
  });

  it('plays a game without a request', async () => {
    await freshStore();
    const user = userEvent.setup();
    renderConsumer('/play/test-game');
    await user.click(await screen.findByRole('button', { name: 'Take' }));
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    expectNoRequest();
  });

  it('loads the account module only when the player opens Settings → Account', async () => {
    await freshStore();
    const user = userEvent.setup();
    renderConsumer('/settings');
    const account = await screen.findByRole('link', { name: /Account/ });
    expectNoRequest();
    await user.click(account);
    expect(await screen.findByText('Account module')).toBeInTheDocument();
    await waitFor(() => expect(loaded.accountApp).toBe(true));
  });
});
