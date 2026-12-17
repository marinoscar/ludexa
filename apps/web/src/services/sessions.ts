import { getGame } from '@ludexa/game-registry';
import type { CorruptSessionInfo, GameSession } from '@ludexa/local-storage';
import { useEffect, useState } from 'react';

import { useProfiles } from './profiles';

/** Saves set aside during this visit, per profile: the notice stays while the app is open. */
const setAsideThisVisit = new Map<string, CorruptSessionInfo[]>();

export interface ActiveSessions {
  readonly loading: boolean;
  /** The active profile's games in progress, newest first (only games in this build). */
  readonly sessions: readonly GameSession[];
  /** Saves that could not be read. They were set aside (quarantined, never deleted). */
  readonly setAside: readonly CorruptSessionInfo[];
}

/**
 * "Pick up where you left off": the active profile's active sessions, newest
 * first. A save that cannot be read is quarantined (kept, no longer offered)
 * and reported once in `setAside`, so the library can say so calmly.
 */
export function useActiveSessions(gameId?: string): ActiveSessions {
  const { store, activeProfile, dataVersion } = useProfiles();
  const [value, setValue] = useState<ActiveSessions>({ loading: true, sessions: [], setAside: [] });
  useEffect(() => {
    let live = true;
    const profileId = activeProfile.id;
    void (async () => {
      try {
        const { sessions, corrupt } = await store.listActiveSessions(profileId, gameId);
        const known = setAsideThisVisit.get(profileId) ?? [];
        for (const info of corrupt) {
          await store.quarantineSession(profileId, info.id, info.reason).catch(() => undefined);
          if (!known.some((k) => k.id === info.id)) known.push(info);
        }
        setAsideThisVisit.set(profileId, known);
        const setAside = known.filter((info) => gameId === undefined || info.gameId === gameId);
        if (live) setValue({ loading: false, sessions: sessions.filter((s) => getGame(s.gameId) !== undefined), setAside });
      } catch {
        if (live) setValue({ loading: false, sessions: [], setAside: [] });
      }
    })();
    return () => {
      live = false;
    };
  }, [store, activeProfile.id, gameId, dataVersion]);
  return value;
}

/** The play route of a game and mode. */
export function playPath(gameId: string, mode?: string, fresh = false): string {
  const base = mode ? `/play/${encodeURIComponent(gameId)}?mode=${encodeURIComponent(mode)}` : `/play/${encodeURIComponent(gameId)}`;
  // A new game the player already confirmed (the game's page, #93): the play page ends the saved one.
  return fresh && mode ? `${base}&new=1` : base;
}
