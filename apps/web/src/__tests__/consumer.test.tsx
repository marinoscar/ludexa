import 'fake-indexeddb/auto';

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PROFILE_ACCOUNTS_KEY } from '@ludexa/cloud-sync';

import { setLocalStoreFactory } from '../services/appStore';
import { freshStore, renderConsumer, seedTallySession } from './consumerHarness';

afterEach(() => setLocalStoreFactory(null));

describe('the library', () => {
  it('lists every game as a card in its own theme, and the game in progress with Resume first', async () => {
    const store = await freshStore();
    const profile = await store.ensureDefaultProfile();
    await seedTallySession(store, profile.id);
    renderConsumer('/');

    const resume = await screen.findByRole('link', { name: 'Resume Tally, Classic' });
    expect(resume).toHaveAttribute('href', '/play/test-game?mode=classic');
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(['Pick up where you left off', 'All games']);
    expect(screen.getByText(/Classic · last played just now/)).toBeInTheDocument();

    const card = screen.getByRole('article', { name: 'Tally' });
    expect(card).toHaveStyle({ backgroundColor: '#252A4A', color: '#F2F3FA' });
    expect(within(card).getByRole('link', { name: 'Play Tally' })).toHaveAttribute('href', '/play/test-game');
    expect(within(card).getByRole('link', { name: 'About Tally' })).toHaveAttribute('href', '/games/test-game');
    expect(within(card).getByText('Reach the target exactly by taking or skipping dealt numbers.')).toBeInTheDocument();
  });

  it('shows no resume section on a first launch, and a quiet storage status', async () => {
    await freshStore();
    renderConsumer('/');
    expect(await screen.findByRole('article', { name: 'Tally' })).toBeInTheDocument();
    expect(screen.queryByText('Pick up where you left off')).not.toBeInTheDocument();
    expect(screen.getByRole('status', { name: /Saved on this device/ })).toBeInTheDocument();
  });

  it('sets a save it cannot read aside, calmly, and keeps it', async () => {
    const store = await freshStore();
    const profile = await store.ensureDefaultProfile();
    const id = await seedTallySession(store, profile.id);
    await store.db.table('sessions').update(id, { stateJson: '{not json' });
    renderConsumer('/');
    expect(await screen.findByText("A saved game couldn't be opened and was set aside.")).toBeInTheDocument();
    const { sessions } = await store.listSessions(profile.id);
    expect(sessions).toEqual([]);
    expect(await store.db.table('sessions').get(id)).toMatchObject({ status: 'corrupt', stateJson: '{not json' });
  });
});

describe('profiles', () => {
  it('switching the profile switches the resume list (profiles are isolated)', async () => {
    const store = await freshStore();
    const first = await store.ensureDefaultProfile();
    await seedTallySession(store, first.id);
    await store.createProfile({ name: 'Player B' });
    const user = userEvent.setup();
    renderConsumer('/profiles');

    await user.click(await screen.findByRole('button', { name: 'Switch to Player B' }));
    await screen.findByRole('button', { name: 'Switch to Player 1' });
    await user.click(screen.getAllByRole('link', { name: 'Library' })[0]!);
    expect(await screen.findByRole('article', { name: 'Tally' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Pick up where you left off')).not.toBeInTheDocument());

    // Back to Player 1: the game in progress is there again.
    await user.click(screen.getAllByRole('link', { name: 'Profiles' })[0]!);
    await user.click(await screen.findByRole('button', { name: 'Switch to Player 1' }));
    await user.click(screen.getAllByRole('link', { name: 'Library' })[0]!);
    expect(await screen.findByRole('link', { name: 'Resume Tally, Classic' })).toBeInTheDocument();
    // The choice is remembered on the device.
    expect(await store.getSetting({ kind: 'global' }, 'ludexa.activeProfileId')).toBe(first.id);
  });

  it('a player changes their profile’s name, adds no other player’s profile, and can switch player (#138)', async () => {
    const store = await freshStore();
    await store.ensureDefaultProfile();
    const user = userEvent.setup();
    renderConsumer('/profiles');
    expect(await screen.findByText(/Playing as Player A\./)).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Your profiles' })).toBeInTheDocument();
    // Another player is another account: there is no "Add" for them here.
    expect(screen.queryByRole('button', { name: 'Add' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Switch player' })).toHaveAttribute('href', '/account?switch=1&next=%2F');

    await user.click(screen.getByRole('button', { name: 'Change name Player 1' }));
    const field = screen.getByLabelText('Name shown on this device for Player 1');
    await user.clear(field);
    await user.type(field, 'Player D');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('heading', { name: 'Player D' })).toBeInTheDocument();
  });

  it('only the device’s player profiles are listed, never another player’s (#138)', async () => {
    const store = await freshStore();
    const mine = await store.ensureDefaultProfile();
    const theirs = await store.createProfile({ name: 'Player B' });
    await seedTallySession(store, theirs.id);
    await store.setSyncMeta(PROFILE_ACCOUNTS_KEY, { [mine.id]: 'account-player-a', [theirs.id]: 'account-player-b' });
    renderConsumer('/profiles');
    expect(await screen.findByRole('heading', { name: 'Player 1' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Player B' })).not.toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getAllByRole('link', { name: 'Library' })[0]!);
    expect(await screen.findByRole('article', { name: 'Tally' })).toBeInTheDocument();
    expect(screen.queryByText('Pick up where you left off')).not.toBeInTheDocument();
  });
});

describe('the play page', () => {
  it('deals a game, plays it, and resumes it on the next visit', async () => {
    const store = await freshStore();
    const user = userEvent.setup();
    const { unmount } = renderConsumer('/play/test-game');
    await user.click(await screen.findByRole('button', { name: 'Take' }));
    const profile = await store.ensureDefaultProfile();
    await waitFor(async () => expect((await store.listActiveSessions(profile.id)).sessions[0]?.revision).toBeGreaterThanOrEqual(2));
    const total = (await store.listActiveSessions(profile.id)).sessions[0]!.state as { game: { total: number } };
    unmount();

    renderConsumer('/play/test-game?mode=classic');
    const section = await screen.findByRole('region', { name: 'Tally' });
    await waitFor(() => expect(within(section).getByText(String(total.game.total))).toBeInTheDocument());
    expect((await store.listActiveSessions(profile.id)).sessions).toHaveLength(1);
  });

  it('says how to fix a browser that keeps nothing, since a sign-in could not be remembered (#137)', async () => {
    setLocalStoreFactory(() => {
      throw new Error('IndexedDB is not available');
    });
    renderConsumer('/play/test-game');
    expect(await screen.findByRole('heading', { name: "Ludexa can't store anything in this browser" })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Tally' })).not.toBeInTheDocument();
  });

  it('says so for a game that is not in this build', async () => {
    await freshStore();
    renderConsumer('/play/no-such-game');
    expect(await screen.findByRole('heading', { name: 'Game not found' })).toBeInTheDocument();
  });
});

describe('the game details page', () => {
  it('shows the game and Play per mode', async () => {
    await freshStore();
    renderConsumer('/games/test-game');
    expect(await screen.findByRole('heading', { level: 1, name: 'Tally' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Play Tally, Classic' })).toHaveAttribute('href', '/play/test-game?mode=classic');
  });

  it('offers Resume for a mode in progress', async () => {
    const store = await freshStore();
    await seedTallySession(store, (await store.ensureDefaultProfile()).id);
    renderConsumer('/games/test-game');
    expect(await screen.findByRole('link', { name: 'Resume Tally, Classic' })).toHaveAttribute('href', '/play/test-game?mode=classic');
  });
});

describe('keyboard only', () => {
  it('reaches every control of the library with Tab', async () => {
    const store = await freshStore();
    await seedTallySession(store, (await store.ensureDefaultProfile()).id);
    const user = userEvent.setup();
    renderConsumer('/');
    await screen.findByRole('link', { name: 'Resume Tally, Classic' });

    const reached = new Set<Element>();
    for (let i = 0; i < 40; i += 1) {
      await user.tab();
      if (document.activeElement && document.activeElement !== document.body) reached.add(document.activeElement);
    }
    const controls = [
      screen.getByText('Skip to content'),
      screen.getByRole('link', { name: 'Ludexa, library' }),
      ...['Library', 'Stats', 'Achievements', 'Profiles', 'Settings'].flatMap((name) => screen.getAllByRole('link', { name })),
      screen.getByRole('link', { name: 'Resume Tally, Classic' }),
      screen.getByRole('link', { name: 'Play Tally' }),
      screen.getByRole('link', { name: 'About Tally' }),
    ];
    for (const control of controls) expect(reached, control.textContent ?? '').toContain(control);
    // Every interactive element on the page is a tab stop.
    const interactive = [...document.querySelectorAll('a[href], button:not([disabled])')];
    for (const element of interactive) expect(reached, element.outerHTML.slice(0, 80)).toContain(element);
  });
});
