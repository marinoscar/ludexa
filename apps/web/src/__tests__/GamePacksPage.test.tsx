// #163: Administration → Game packs. The owner adds a game's files from a Git address or a .zip,
// sees the build's status in plain words, replaces it and removes it (after a confirm). The API
// is the platform test host: every request the page makes is recorded.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { PlatformHostProvider } from '@marinoscar/platform-web/core';
import { createTestApiError, createTestPlatformHost, type TestApiRequest } from '@marinoscar/platform-web/testing';

import { GamePacksPage, POLL_MS, type AdminGamePack } from '../pages/admin/GamePacksPage';
import { packReason } from '../pages/admin/gamePackReasons';

const types = [{ id: 'retro-adventure', defaultTitle: 'Prince of Persia' }];
const pack = (over: Partial<AdminGamePack> = {}): AdminGamePack => ({
  id: 'p1',
  typeId: 'retro-adventure',
  title: 'Prince of Persia',
  status: 'ready',
  errorCode: null,
  sourceKind: 'git',
  sourceUrl: 'https://github.com/owner-a/game-files',
  sourceRef: null,
  available: true,
  sizeBytes: String(3 * 1024 * 1024),
  contentVersion: 2,
  fileCount: 120,
  builtAt: '2026-12-18T10:00:00.000Z',
  ...over,
});

function renderPage(responses: Record<string, unknown>, permissions = ['game_packs:read', 'game_packs:write']) {
  const host = createTestPlatformHost({ permissions, responses });
  render(
    <PlatformHostProvider host={host}>
      <GamePacksPage />
    </PlatformHostProvider>,
  );
  return host;
}
const calls = (requests: TestApiRequest[]) => requests.map((r) => `${r.method} ${r.path}`);

describe('GamePacksPage (#163)', () => {
  it('offers both ways to add a game with no pack, and the entitlement line', async () => {
    renderPage({ 'GET /admin/game-packs': { packs: [], types } });
    expect(await screen.findByRole('heading', { name: 'Prince of Persia' })).toBeInTheDocument();
    expect(screen.getByText('Use only game files you’re entitled to use.')).toBeInTheDocument();
    expect(screen.getByText('No game files yet: players see the practice levels only.')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'From a Git URL' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Upload a .zip' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
  });

  it('adds from a Git URL with a branch, then shows Processing and polls until Ready', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let state: AdminGamePack[] = [];
    const host = renderPage({
      'GET /admin/game-packs': () => ({ packs: state, types }),
      'POST /admin/game-packs': () => {
        state = [pack({ status: 'processing', available: false, contentVersion: 0, sizeBytes: null, fileCount: null })];
        return state[0];
      },
    });
    fireEvent.change(await screen.findByLabelText('Repository or .zip address'), { target: { value: ' https://github.com/owner-a/game-files ' } });
    fireEvent.change(screen.getByLabelText('Branch or tag (optional)'), { target: { value: 'v1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    expect(await screen.findByText('Processing')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Building Prince of Persia' })).toBeInTheDocument();
    expect(host.requests.find((r) => r.method === 'POST')?.body).toEqual({ typeId: 'retro-adventure', url: 'https://github.com/owner-a/game-files', ref: 'v1' });

    state = [pack({ contentVersion: 1 })];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS + 10);
    });
    expect(await screen.findByText('Ready')).toBeInTheDocument();
    expect(screen.getByText('Version 1 · 3.0 MB · 120 files')).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('uploads a .zip as multipart with the game type', async () => {
    let state: AdminGamePack[] = [];
    const host = renderPage({
      'GET /admin/game-packs': () => ({ packs: state, types }),
      'POST /admin/game-packs/upload': () => {
        state = [pack({ status: 'processing', sourceKind: 'zip', sourceUrl: null })];
        return state[0];
      },
    });
    fireEvent.click(await screen.findByRole('tab', { name: 'Upload a .zip' }));
    const file = new File([new Uint8Array([0x50, 0x4b, 3, 4])], 'game.zip', { type: 'application/zip' });
    fireEvent.change(screen.getByLabelText('Game files .zip'), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    expect(await screen.findByText('Processing')).toBeInTheDocument();
    const body = host.requests.find((r) => r.path === '/admin/game-packs/upload')?.body as FormData;
    expect(body.get('typeId')).toBe('retro-adventure');
    expect((body.get('file') as File).name).toBe('game.zip');
    expect(screen.getByText('From an uploaded .zip')).toBeInTheDocument();
  });

  it('shows a refused address in plain words and keeps what was typed (recovery)', async () => {
    renderPage({
      'GET /admin/game-packs': { packs: [], types },
      'POST /admin/game-packs': () => {
        throw createTestApiError(400, 'Bad source', undefined, { reason: 'GAME_PACK_BAD_SOURCE', code: 'not_https' });
      },
    });
    fireEvent.change(await screen.findByLabelText('Repository or .zip address'), { target: { value: 'http://github.com/owner-a/game-files' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText(packReason('not_https'))).toBeInTheDocument();
    expect(screen.getByLabelText('Repository or .zip address')).toHaveValue('http://github.com/owner-a/game-files');
  });

  it('shows a failed build’s plain reason, and that players keep the previous version', async () => {
    renderPage({ 'GET /admin/game-packs': { packs: [pack({ status: 'failed', errorCode: 'not_game_files' })], types } });
    expect(await screen.findByText('Failed')).toBeInTheDocument();
    expect(screen.getByText(/These are not this game's files/)).toHaveTextContent('Players keep the previous version.');
  });

  it('replaces a pack from the card', async () => {
    let state = [pack()];
    const host = renderPage({
      'GET /admin/game-packs': () => ({ packs: state, types }),
      'POST /admin/game-packs': () => {
        state = [pack({ status: 'processing' })];
        return state[0];
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Replace' }));
    fireEvent.change(screen.getByLabelText('Repository or .zip address'), { target: { value: 'https://gitlab.com/group-a/game-files' } });
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(await screen.findByText('Processing')).toBeInTheDocument();
    expect(screen.getByText('Players keep the current version until this one is ready.')).toBeInTheDocument();
    expect(calls(host.requests)).toContain('POST /admin/game-packs');
    // Nothing more can be changed while it builds.
    expect(screen.getByRole('button', { name: 'Replace' })).toBeDisabled();
  });

  it('asks before removing; Cancel keeps the pack, Remove deletes it', async () => {
    let state = [pack()];
    const host = renderPage({
      'GET /admin/game-packs': () => ({ packs: state, types }),
      'DELETE /admin/game-packs/p1': () => {
        state = [];
        return null;
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove Prince of Persia?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls(host.requests)).not.toContain('DELETE /admin/game-packs/p1');

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('No game files yet: players see the practice levels only.')).toBeInTheDocument();
    expect(calls(host.requests)).toContain('DELETE /admin/game-packs/p1');
  });

  it('shows a reader the packs without any control', async () => {
    renderPage({ 'GET /admin/game-packs': { packs: [pack()], types } }, ['game_packs:read']);
    expect(await screen.findByText('Ready')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Replace' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'From a Git URL' })).not.toBeInTheDocument();
  });

  it('explains a missing storage setup', async () => {
    renderPage({
      'GET /admin/game-packs': () => {
        throw createTestApiError(503, 'Storage is not configured', undefined, { reason: 'STORAGE_NOT_CONFIGURED' });
      },
    });
    expect(await screen.findByText('Set up object storage first (Administration → Storage).')).toBeInTheDocument();
  });
});
