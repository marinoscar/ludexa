/**
 * One pass of the server game pack sync (E04, #164), with everything it touches passed
 * in so tests drive it. For every game that takes a pack type:
 * - the server lists a pack the device does not have (or a changed one): download it,
 *   check its sha256 against the list, wait until no game is open, hand it to the game;
 * - the server lists none and the device has a server pack: remove it (once no game is open).
 * A failure for one game never stops the others; the caller retries later. A pack the
 * server lists is data: the game validates it again and refuses what it cannot use.
 */
import type { GamePackInstaller, GamePackSlot } from '@ludexa/game-sdk';

/** One entry of `GET /api/game-packs` (the player's list). */
export interface ServerPack {
  readonly id: string;
  readonly typeId: string;
  readonly title: string;
  readonly version: number;
  readonly sha256: string;
  readonly sizeBytes: number;
}

export interface PackSyncDeps {
  readonly games: readonly {
    readonly manifest: { readonly id: string };
    readonly packs?: GamePackSlot;
  }[];
  list(): Promise<readonly ServerPack[]>;
  download(pack: ServerPack): Promise<Uint8Array>;
  sha256(bytes: Uint8Array): Promise<string>;
  /** Resolves when no game is open (installs and removals wait for it). */
  untilNoGameOpen(): Promise<void>;
  onPending?(gameId: string, pending: boolean): void;
  onChanged?(gameId: string): void;
}

export type PackFailure = 'checksum' | 'download' | 'install' | 'storage';

export interface PackSyncReport {
  readonly installed: string[];
  readonly removed: string[];
  readonly failed: { readonly gameId: string; readonly reason: PackFailure }[];
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes.slice().buffer as ArrayBuffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Throws only when the list cannot be read (offline, signed out, server error). */
export async function runPackSync(deps: PackSyncDeps): Promise<PackSyncReport> {
  const listed = await deps.list();
  const report: PackSyncReport = { installed: [], removed: [], failed: [] };
  for (const game of deps.games) {
    if (!game.packs) continue;
    const gameId = game.manifest.id;
    const pack = listed.find((p) => p.typeId === game.packs!.typeId) ?? null;
    let installer: GamePackInstaller;
    let have: { sha256: string } | null;
    try {
      installer = await game.packs.load();
      have = await installer.installed();
    } catch {
      report.failed.push({ gameId, reason: 'storage' });
      continue;
    }
    if (pack === null) {
      if (have === null) continue;
      try {
        await deps.untilNoGameOpen();
        await installer.remove();
        report.removed.push(gameId);
        deps.onChanged?.(gameId);
      } catch {
        report.failed.push({ gameId, reason: 'storage' });
      }
      continue;
    }
    if (have?.sha256 === pack.sha256) continue;
    deps.onPending?.(gameId, true);
    try {
      let bytes: Uint8Array;
      try {
        bytes = await deps.download(pack);
      } catch {
        report.failed.push({ gameId, reason: 'download' });
        continue;
      }
      if ((await deps.sha256(bytes)) !== pack.sha256) {
        report.failed.push({ gameId, reason: 'checksum' });
        continue;
      }
      await deps.untilNoGameOpen();
      try {
        await installer.install(bytes, {
          sha256: pack.sha256,
          version: pack.version,
        });
      } catch {
        report.failed.push({ gameId, reason: 'install' });
        continue;
      }
      report.installed.push(gameId);
      deps.onChanged?.(gameId);
    } finally {
      deps.onPending?.(gameId, false);
    }
  }
  return report;
}
