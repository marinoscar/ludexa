/**
 * What the library shows about server game packs (E04, #164): which games are getting
 * their files now, and a counter bumped after a pack is installed or removed so a card
 * reads its availability again. In memory only; the pack sync writes it, cards read it.
 */
import { useSyncExternalStore } from 'react';

let pending: ReadonlySet<string> = new Set();
let version = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function setPackPending(gameId: string, isPending: boolean): void {
  if (pending.has(gameId) === isPending) return;
  const next = new Set(pending);
  if (isPending) next.add(gameId);
  else next.delete(gameId);
  pending = next;
  emit();
}

export function notePackChanged(): void {
  version += 1;
  emit();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Whether this game's files are being fetched from the server now. */
export function usePackPending(gameId: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => pending.has(gameId),
    () => false,
  );
}

/** Bumped whenever a server pack was installed or removed on this device. */
export function usePackVersion(): number {
  return useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );
}

let openGames = 0;

/**
 * The play page marks a game open while it is mounted (E04): the pack sync asks the
 * server, installs and removes only while none is. Returns the release.
 */
export function markGameOpen(): () => void {
  openGames += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    openGames -= 1;
  };
}

export function isAnyGameOpen(): boolean {
  return openGames > 0;
}

/** Tests only. */
export function resetPackState(): void {
  openGames = 0;
  pending = new Set();
  version = 0;
  emit();
}
