import { useSyncExternalStore } from 'react';

import { useProfiles } from './profiles';

/**
 * A value another part of the app provides later: the PWA's precache (#9),
 * cloud sync's pending count (#22). Until a source is set, the hooks report
 * "unknown" and the shell says nothing about it.
 */
export interface StatusSource<T> {
  get(): T;
  subscribe(onChange: () => void): () => void;
}

/** A settable source, for the providers and for tests. */
export function createStatusSource<T>(initial: T): StatusSource<T> & { set(value: T): void } {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
  };
}

/** `true` when every asset is cached for offline use, `false` while it is not, `null` when nobody knows (no PWA). */
export type PrecacheState = boolean | null;

const unknownPrecache: StatusSource<PrecacheState> = { get: () => null, subscribe: () => () => undefined };
const precacheSources = createStatusSource<StatusSource<PrecacheState>>(unknownPrecache);

/** The PWA (#9) plugs its precache state in here; `null` restores "unknown". */
export function setPrecacheSource(source: StatusSource<PrecacheState> | null): void {
  precacheSources.set(source ?? unknownPrecache);
}

export type OfflineStatusKind = 'offline-ready' | 'saved-on-device' | 'not-saved';

export interface OfflineStatus {
  readonly kind: OfflineStatusKind;
  /** The quiet chip's text. */
  readonly label: string;
  /** A longer explanation (the chip's tooltip and accessible description). */
  readonly description: string;
}

/** What the status chip says. "Offline ready" only when storage works AND the precache is complete. */
export function offlineStatusOf(storageOk: boolean, precache: PrecacheState): OfflineStatus {
  if (!storageOk) {
    return { kind: 'not-saved', label: 'Not saving', description: "Progress can't be saved on this device right now. Games still play." };
  }
  if (precache === true) return { kind: 'offline-ready', label: 'Offline ready', description: 'Every game plays without a connection, and progress is saved on this device.' };
  return { kind: 'saved-on-device', label: 'Saved on this device', description: 'Your progress is saved on this device.' };
}

function usePrecache(): PrecacheState {
  const source = useSyncExternalStore(precacheSources.subscribe, precacheSources.get, precacheSources.get);
  return useSyncExternalStore(source.subscribe, source.get, source.get);
}

/** The shell's quiet status: never a loud offline error. */
export function useOfflineStatus(): OfflineStatus {
  const { health } = useProfiles();
  return offlineStatusOf(health === 'ok', usePrecache());
}

/** Pending sync operations, or `null` when the player is not signed in (no sync, so nothing to show). */
export type PendingSync = number | null;

const noSync: StatusSource<PendingSync> = { get: () => null, subscribe: () => () => undefined };
const syncSources = createStatusSource<StatusSource<PendingSync>>(noSync);

/** Cloud sync (#22) plugs its pending count in here once the player is signed in (#13); `null` removes it. */
export function setPendingSyncSource(source: StatusSource<PendingSync> | null): void {
  syncSources.set(source ?? noSync);
}

/** How many changes wait to sync, or `null` (signed out: the shell shows nothing). */
export function usePendingSync(): PendingSync {
  const source = useSyncExternalStore(syncSources.subscribe, syncSources.get, syncSources.get);
  return useSyncExternalStore(source.subscribe, source.get, source.get);
}
