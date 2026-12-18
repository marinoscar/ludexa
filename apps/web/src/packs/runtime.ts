/**
 * Keeps this browser's server game packs current (E04, #164). Started by SyncBoot on a
 * device where a player signed in, after the library rendered and the browser was idle:
 * never on the launch path. It runs once at start, again when the device comes back
 * online or the app comes back to the front (at most every 10 minutes), and after a
 * failure with a growing pause (30 s up to 30 min). Nothing it does appears in front of a
 * game: it asks the server, installs and removes only while no game is open, and a
 * failure only waits.
 * In the Android app the server calls go through the native bridge (#165, `native.ts`).
 */
import { listGames } from '@ludexa/game-registry';

import { api } from '../api';
import { getNativeBridge, type NativeBridge } from '../native/bridge';
import { nativePackCalls } from './native';
import { isAnyGameOpen, notePackChanged, setPackPending } from './state';
import { runPackSync, sha256Hex, type PackSyncDeps, type PackSyncReport, type ServerPack } from './sync';

export const PACK_REFRESH_MS = 10 * 60_000;
const RETRY_MS = [30_000, 60_000, 120_000, 300_000, 900_000, 1_800_000];
const FREE_POLL_MS = 2000;

export function untilNoGameOpen(isOpen: () => boolean = isAnyGameOpen, pollMs = FREE_POLL_MS): Promise<void> {
  return new Promise((resolve) => {
    const check = () => (isOpen() ? setTimeout(check, pollMs) : resolve());
    check();
  });
}

export function defaultPackSyncDeps(bridge: NativeBridge | null = getNativeBridge()): PackSyncDeps {
  // The Android app downloads natively (#165); the web and the PWA with the session.
  const calls = bridge
    ? nativePackCalls(bridge)
    : {
        list: async () => (await api.get<{ packs: ServerPack[] }>('/game-packs')).packs,
        download: async (pack: ServerPack) => new Uint8Array(await (await api.getBlob(`/game-packs/${encodeURIComponent(pack.id)}/download`)).arrayBuffer()),
      };
  return {
    games: listGames(),
    ...calls,
    sha256: sha256Hex,
    untilNoGameOpen: () => untilNoGameOpen(),
    onPending: setPackPending,
    onChanged: () => notePackChanged(),
  };
}

export interface PackSyncRuntime {
  runNow(): Promise<PackSyncReport | null>;
  stop(): void;
}

let running: PackSyncRuntime | null = null;

export function startPackSync(
  options: {
    readonly deps?: PackSyncDeps;
    readonly target?: Window;
    readonly doc?: Document;
  } = {},
): PackSyncRuntime {
  if (running) return running;
  const deps = options.deps ?? defaultPackSyncDeps();
  const target = options.target ?? window;
  const doc = options.doc ?? document;
  let inFlight: Promise<PackSyncReport | null> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let failures = 0;
  let lastRun = 0;
  let stopped = false;

  const schedule = () => {
    if (stopped) return;
    const delay = RETRY_MS[Math.min(failures - 1, RETRY_MS.length - 1)]!;
    retryTimer = setTimeout(() => void runNow(), delay);
  };

  const runNow = (): Promise<PackSyncReport | null> => {
    if (stopped) return Promise.resolve(null);
    if (inFlight) return inFlight;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    lastRun = Date.now();
    // The server is asked only while no game is open: a game never shares the network with it.
    inFlight = deps
      .untilNoGameOpen()
      .then(() => (stopped ? null : runPackSync(deps)))
      .then((report) => {
        if (report) failures = report.failed.length > 0 ? failures + 1 : 0;
        return report;
      })
      .catch(() => {
        failures += 1;
        return null;
      })
      .finally(() => {
        inFlight = null;
        if (failures > 0) schedule();
      });
    return inFlight;
  };

  const onOnline = () => void runNow();
  const onVisible = () => {
    if (doc.visibilityState === 'visible' && Date.now() - lastRun >= PACK_REFRESH_MS) void runNow();
  };
  target.addEventListener('online', onOnline);
  doc.addEventListener('visibilitychange', onVisible);

  running = {
    runNow,
    stop() {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      target.removeEventListener('online', onOnline);
      doc.removeEventListener('visibilitychange', onVisible);
      running = null;
    },
  };
  void runNow();
  return running;
}

export function getPackSync(): PackSyncRuntime | null {
  return running;
}
