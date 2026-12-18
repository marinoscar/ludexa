// The Android app's pack calls (#165): the page lists and downloads through the native
// bridge, reads the verified file once from the app-local origin, then clears it.
import { describe, expect, it, vi } from 'vitest';
import type { BridgeReply, NativeBridge } from '../../native/bridge';
import { NativePackError, nativePackCalls } from '../../packs/native';

const PACK = { id: 'pack-1', typeId: 'retro-adventure', title: 'Fixture', version: 1, sha256: 'a'.repeat(64), sizeBytes: 3 };
const SIGNED_IN = { type: 'session', available: true, state: 'signed-in', account: { accountId: 'account-a', displayName: 'Player A' } };

function bridge(answers: Record<string, BridgeReply>, session: BridgeReply = SIGNED_IN) {
  const sent: Record<string, unknown>[] = [];
  const b: NativeBridge = {
    request: vi.fn(async (message) => {
      sent.push(message);
      if (message.type === 'session.state') return session;
      return answers[message.type] ?? { type: 'error', kind: 'unknown' };
    }),
  };
  return { b, sent };
}

describe('native pack calls', () => {
  it('lists the server packs through the bridge', async () => {
    const { b, sent } = bridge({ 'packs.list': { type: 'packs', ok: true, data: { packs: [PACK] } } });
    expect(await nativePackCalls(b).list()).toEqual([PACK]);
    expect(sent.map((m) => m.type)).toContain('packs.list');
  });

  it('downloads natively, reads the local file once and clears it', async () => {
    const { b, sent } = bridge({
      'packs.fetch': { type: 'packs', ok: true, data: { url: `/__packs/${PACK.sha256}.zip` } },
      'packs.clear': { type: 'packs', ok: true, data: {} },
    });
    const fetchLocal = vi.fn(async () => new Response(new Uint8Array([1, 2, 3])));
    const bytes = await nativePackCalls(b, fetchLocal).download(PACK);
    expect(Array.from(bytes)).toEqual([1, 2, 3]);
    expect(fetchLocal).toHaveBeenCalledWith(`/__packs/${PACK.sha256}.zip`);
    expect(sent.find((m) => m.type === 'packs.fetch')).toMatchObject({ packId: 'pack-1', sha256: PACK.sha256 });
    await vi.waitFor(() => expect(sent.map((m) => m.type)).toContain('packs.clear'));
  });

  it('refuses a url outside the local pack folder', async () => {
    const { b } = bridge({ 'packs.fetch': { type: 'packs', ok: true, data: { url: 'https://example.test/x.zip' } } });
    const fetchLocal = vi.fn();
    await expect(nativePackCalls(b, fetchLocal).download(PACK)).rejects.toBeInstanceOf(NativePackError);
    expect(fetchLocal).not.toHaveBeenCalled();
  });

  it('passes on the native failure kind (a checksum mismatch)', async () => {
    const { b } = bridge({ 'packs.fetch': { type: 'packs', ok: false, kind: 'checksum' } });
    await expect(nativePackCalls(b).download(PACK)).rejects.toMatchObject({ kind: 'checksum' });
  });

  it('asks nothing of the server when the device is not signed in', async () => {
    const { b, sent } = bridge({}, { type: 'session', available: true, state: 'signed-out' });
    await expect(nativePackCalls(b).list()).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(sent.map((m) => m.type)).not.toContain('packs.list');
  });
});
