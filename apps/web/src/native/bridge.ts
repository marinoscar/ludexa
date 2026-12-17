// The Android app's native bridge, seen from the web layer (#14,
// docs/accounts.md, "Android"). The APK installs `ludexaNative` with
// `WebViewCompat.addWebMessageListener` for the app-local origin only; it
// answers a short list of typed operations (apps/android BridgePolicy.kt) and
// nothing else. On the web, in the PWA and on a WebView too old for the
// feature, it is absent and none of this runs. Games never use it.

/** The object the WebView injects (a `JsReplyProxy`-backed port). */
interface InjectedPort {
  postMessage(message: string): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  addEventListener?(type: 'message', listener: (event: { data: unknown }) => void): void;
}

/** The answers the bridge sends back (`type` `session`, `sync`, `error` or `pong`), with the request's `id`. */
export interface BridgeReply {
  readonly type: string;
  readonly id?: string;
  readonly [key: string]: unknown;
}

export interface NativeBridge {
  /** Sends one typed operation and waits for its answer (rejects after `timeoutMs`). */
  request(message: Record<string, unknown> & { type: string }, timeoutMs?: number): Promise<BridgeReply>;
}

/** A request that got no answer in time: the bridge is treated like an unreachable server. */
export class NativeBridgeTimeout extends Error {
  constructor() {
    super('the native bridge did not answer');
    this.name = 'NativeBridgeTimeout';
  }
}

const DEFAULT_TIMEOUT_MS = 60_000;

function isPort(value: unknown): value is InjectedPort {
  return typeof value === 'object' && value !== null && typeof (value as InjectedPort).postMessage === 'function';
}

/** Wraps a port: one listener, answers matched to requests by id. */
export function createNativeBridge(port: InjectedPort): NativeBridge {
  const waiting = new Map<string, (reply: BridgeReply) => void>();
  let next = 0;
  const onMessage = (event: { data: unknown }) => {
    if (typeof event.data !== 'string') return;
    let reply: BridgeReply;
    try {
      reply = JSON.parse(event.data) as BridgeReply;
    } catch {
      return;
    }
    if (typeof reply !== 'object' || reply === null || typeof reply.id !== 'string') return;
    const resolve = waiting.get(reply.id);
    if (!resolve) return;
    waiting.delete(reply.id);
    resolve(reply);
  };
  if (typeof port.addEventListener === 'function') port.addEventListener('message', onMessage);
  else port.onmessage = onMessage;

  return {
    request(message, timeoutMs = DEFAULT_TIMEOUT_MS) {
      next += 1;
      const id = `r${next}`;
      return new Promise<BridgeReply>((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(new NativeBridgeTimeout());
        }, timeoutMs);
        waiting.set(id, (reply) => {
          clearTimeout(timer);
          resolve(reply);
        });
        try {
          port.postMessage(JSON.stringify({ ...message, id }));
        } catch (error) {
          clearTimeout(timer);
          waiting.delete(id);
          reject(error instanceof Error ? error : new Error('the native bridge refused the message'));
        }
      });
    },
  };
}

let cached: NativeBridge | null | undefined;

/** The Android app's bridge, or `null` everywhere else (the web, the PWA, an old WebView). */
export function getNativeBridge(): NativeBridge | null {
  if (cached !== undefined) return cached;
  const port = typeof globalThis === 'object' ? (globalThis as { ludexaNative?: unknown }).ludexaNative : undefined;
  cached = isPort(port) ? createNativeBridge(port) : null;
  return cached;
}

/** True in the Android app (the bridge is installed). Reads no session and sends nothing. */
export function isNativeApp(): boolean {
  return getNativeBridge() !== null;
}

/** Tests: forget the detected bridge. */
export function resetNativeBridge(): void {
  cached = undefined;
}
