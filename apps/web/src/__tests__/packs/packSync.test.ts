// E04 (#164): one pass of the server game pack sync, driven with fakes.
import type { GamePackInstaller } from '@ludexa/game-sdk';
import { describe, expect, it, vi } from 'vitest';

import { runPackSync, sha256Hex, type PackSyncDeps, type ServerPack } from '../../packs/sync';

const bytes = new TextEncoder().encode('a game pack');

function fakeInstaller(initial: string | null) {
  let have = initial;
  const installer: GamePackInstaller & { installs: number; removes: number } = {
    installs: 0,
    removes: 0,
    installed: async () => (have ? { sha256: have } : null),
    install: async (_archive, info) => {
      installer.installs += 1;
      have = info.sha256;
    },
    remove: async () => {
      installer.removes += 1;
      have = null;
    },
  };
  return installer;
}

async function setup(
  options: {
    have?: string | null;
    listed?: boolean;
    download?: () => Promise<Uint8Array>;
    listSha?: string;
  } = {},
) {
  const sha = await sha256Hex(bytes);
  const installer = fakeInstaller(options.have ?? null);
  const pack: ServerPack = {
    id: 'p1',
    typeId: 'retro-adventure',
    title: 'Pack',
    version: 1,
    sha256: options.listSha ?? sha,
    sizeBytes: bytes.length,
  };
  const events: string[] = [];
  const deps: PackSyncDeps = {
    games: [
      {
        manifest: { id: 'retro-adventure' },
        packs: { typeId: 'retro-adventure', load: async () => installer },
      },
      { manifest: { id: 'solitaire' } },
    ],
    list: async () => (options.listed === false ? [] : [pack]),
    download: vi.fn(options.download ?? (async () => bytes)),
    sha256: sha256Hex,
    untilNoGameOpen: async () => void events.push('free'),
    onPending: (id, p) => void events.push(`${id}:${p}`),
    onChanged: (id) => void events.push(`changed:${id}`),
  };
  return { sha, installer, deps, events };
}

describe('runPackSync (#164)', () => {
  it('downloads, checks and installs a pack the device does not have, after no game is open', async () => {
    const { sha, installer, deps, events } = await setup();
    const report = await runPackSync(deps);
    expect(report).toEqual({
      installed: ['retro-adventure'],
      removed: [],
      failed: [],
    });
    expect(installer.installs).toBe(1);
    expect(await installer.installed()).toEqual({ sha256: sha });
    expect(events).toEqual(['retro-adventure:true', 'free', 'changed:retro-adventure', 'retro-adventure:false']);
  });

  it('does nothing when the device has the listed pack', async () => {
    const { sha } = await setup();
    const { installer, deps } = await setup({ have: sha });
    expect(await runPackSync(deps)).toEqual({
      installed: [],
      removed: [],
      failed: [],
    });
    expect(deps.download).not.toHaveBeenCalled();
    expect(installer.installs).toBe(0);
  });

  it('replaces a pack the server changed', async () => {
    const { installer, deps } = await setup({ have: 'f'.repeat(64) });
    expect((await runPackSync(deps)).installed).toEqual(['retro-adventure']);
    expect(installer.installs).toBe(1);
  });

  it('removes a server pack the server no longer lists, and leaves an own import alone', async () => {
    const { installer, deps } = await setup({
      have: 'f'.repeat(64),
      listed: false,
    });
    expect((await runPackSync(deps)).removed).toEqual(['retro-adventure']);
    expect(installer.removes).toBe(1);
    const none = await setup({ have: null, listed: false });
    expect(await runPackSync(none.deps)).toEqual({
      installed: [],
      removed: [],
      failed: [],
    });
    expect(none.installer.removes).toBe(0);
  });

  it('refuses bytes whose sha256 does not match the list, and keeps what it had', async () => {
    const { installer, deps, events } = await setup({
      listSha: '0'.repeat(64),
    });
    expect((await runPackSync(deps)).failed).toEqual([{ gameId: 'retro-adventure', reason: 'checksum' }]);
    expect(installer.installs).toBe(0);
    expect(events.at(-1)).toBe('retro-adventure:false');
  });

  it('a failed download is reported, never thrown', async () => {
    const { installer, deps } = await setup({
      download: async () => Promise.reject(new Error('offline')),
    });
    expect((await runPackSync(deps)).failed).toEqual([{ gameId: 'retro-adventure', reason: 'download' }]);
    expect(installer.installs).toBe(0);
  });

  it('a pack the game refuses is reported as an install failure', async () => {
    const { installer, deps } = await setup();
    installer.install = async () => Promise.reject(new Error('bad archive'));
    expect((await runPackSync(deps)).failed).toEqual([{ gameId: 'retro-adventure', reason: 'install' }]);
  });

  it('throws when the list cannot be read (the caller retries later)', async () => {
    const { deps } = await setup();
    await expect(
      runPackSync({
        ...deps,
        list: async () => Promise.reject(new Error('401')),
      }),
    ).rejects.toThrow('401');
  });
});
