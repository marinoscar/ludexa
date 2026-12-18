/**
 * The pack sync's server calls in the Android app (E04, #165). The WebView never reaches the
 * network (`connect-src 'self'`): the native side lists and downloads the packs with the
 * device token (bridge `packs.list`, `packs.fetch`), checks the sha256, and serves the file on
 * the app-local origin, where this reads it once; then `packs.clear` deletes it. The token
 * never reaches the page. A session that is not this device's player's answers nothing.
 */
import type { BridgeReply, NativeBridge } from '../native/bridge';
import { nativeSessionState } from '../native/session';
import type { PackSyncDeps, ServerPack } from './sync';

export class NativePackError extends Error {
  constructor(readonly kind: string) {
    super(`native pack operation failed (${kind})`);
    this.name = 'NativePackError';
  }
}

function okData(reply: BridgeReply): Record<string, unknown> {
  if (reply.type === 'packs' && reply.ok === true && typeof reply.data === 'object' && reply.data !== null) return reply.data as Record<string, unknown>;
  throw new NativePackError(reply.type === 'packs' && typeof reply.kind === 'string' ? reply.kind : 'invalid');
}

export function nativePackCalls(bridge: NativeBridge, fetchLocal: (url: string) => Promise<Response> = (url) => fetch(url)): Pick<PackSyncDeps, 'list' | 'download'> {
  const signedIn = async () => {
    if ((await nativeSessionState(bridge)).state !== 'signed-in') throw new NativePackError('unauthorized');
  };
  return {
    async list() {
      await signedIn();
      const data = okData(await bridge.request({ type: 'packs.list' }));
      return Array.isArray(data.packs) ? (data.packs as ServerPack[]) : [];
    },
    async download(pack) {
      await signedIn();
      // A pack takes a while to download: the native side answers when the file is ready.
      const data = okData(await bridge.request({ type: 'packs.fetch', packId: pack.id, sha256: pack.sha256 }, 15 * 60_000));
      const url = typeof data.url === 'string' && data.url.startsWith('/__packs/') ? data.url : null;
      if (url === null) throw new NativePackError('invalid');
      try {
        const res = await fetchLocal(url);
        if (!res.ok) throw new NativePackError('storage');
        return new Uint8Array(await res.arrayBuffer());
      } finally {
        void bridge.request({ type: 'packs.clear' }).catch(() => undefined);
      }
    },
  };
}
