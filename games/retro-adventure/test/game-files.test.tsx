// @vitest-environment jsdom
// #166: there is no import on the device. The settings sheet only says where the
// game files are; a pack a device imported before still plays until the server's
// pack replaces it (the replacement itself: server-pack.test.ts, "replaces an own import").
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { adventureAvailability, NOT_IMPORTED } from '../src/content/availability';
import type { PackManifest } from '../src/content/manifest';
import type { PackOrigin, PersonalPackStore } from '../src/content/personal-store';
import { adventureTheme } from '../src/manifest';
import { GameFilesSettings } from '../src/view/GameFilesSettings';

const MANIFEST = { title: 'Fixture pack', contentVersion: '1', levels: [{}, {}] } as unknown as PackManifest;

function store(manifest: PackManifest | null, origin: PackOrigin | null): PersonalPackStore {
  return { manifest: async () => manifest, origin: async () => origin } as unknown as PersonalPackStore;
}

describe('game files on the device (#166)', () => {
  afterEach(cleanup);

  it('offers no import: no file input, no button, no import action on the card', async () => {
    render(<GameFilesSettings theme={adventureTheme} store={store(null, null)} />);
    expect(await screen.findByText('Not on this device yet')).toBeTruthy();
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(/Administration → Game packs/)).toBeTruthy();
    expect(await adventureAvailability(async () => false)).toEqual({ label: NOT_IMPORTED, ready: false });
  });

  it('gives the server\'s game files their own name on the card and play screen (#187)', async () => {
    expect(await adventureAvailability(async () => '  Prince of Persia ')).toEqual({ label: 'Prince of Persia · Ready offline on this device', ready: true, title: 'Prince of Persia' });
    expect((await adventureAvailability(async () => true)).title).toBeUndefined();
    expect((await adventureAvailability(async () => false)).title).toBeUndefined();
  });

  it('keeps a pack imported before: it reads as ready offline, until the server replaces it', async () => {
    render(<GameFilesSettings theme={adventureTheme} store={store(MANIFEST, { source: 'import' })} />);
    expect(await screen.findByText('Ready offline: Fixture pack (version 1, 2 levels)')).toBeTruthy();
    expect(screen.getByText(/imported on this device before/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('names the server as the source of a server pack', async () => {
    render(<GameFilesSettings theme={adventureTheme} store={store(MANIFEST, { source: 'server', sha256: 'a'.repeat(64) })} />);
    expect(await screen.findByText(/From your Ludexa server/)).toBeTruthy();
    expect(screen.getAllByRole('status')).toHaveLength(1);
  });

  it('a store it cannot read says "Not on this device yet", never ready', async () => {
    const broken = { manifest: async () => Promise.reject(new Error('storage')), origin: async () => null } as unknown as PersonalPackStore;
    render(<GameFilesSettings theme={adventureTheme} store={broken} />);
    expect(await screen.findByText('Not on this device yet')).toBeTruthy();
  });
});
