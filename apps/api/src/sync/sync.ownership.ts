import type { ModelOwnershipDef, UserOwnedModelDef } from '@marinoscar/platform-api/core';

type SyncModel = 'SyncResult' | 'SyncAchievement' | 'SyncSetting' | 'SyncOperation' | 'SyncCursor';

/**
 * The backup sync models in core's user-owned data registry (registered after
 * the platform's by `src/platform/registrations.ts`). Each has a cascading
 * foreign key to `User`, so `purge` is `delete`. The synced records are the
 * player's own data and part of their export; the idempotency ledger and the
 * revision counter are bookkeeping and are not.
 */
export const SYNC_USER_OWNED_MODELS: readonly UserOwnedModelDef<SyncModel>[] = [
  {
    model: 'SyncResult',
    ownerField: 'userId',
    purge: 'delete',
    export: 'include',
    rationale: "The user's backed-up game results: deleted with the user, and part of the user's data export.",
  },
  {
    model: 'SyncAchievement',
    ownerField: 'userId',
    purge: 'delete',
    export: 'include',
    rationale: "The user's backed-up achievement unlocks: deleted with the user, and part of the user's data export.",
  },
  {
    model: 'SyncSetting',
    ownerField: 'userId',
    purge: 'delete',
    export: 'include',
    rationale: "The user's backed-up profile and game settings: deleted with the user, and part of the user's data export.",
  },
  {
    model: 'SyncOperation',
    ownerField: 'userId',
    purge: 'delete',
    export: 'exclude',
    rationale: 'The idempotency ledger of the user\'s sync pushes (operation ids only): deleted with the user; bookkeeping, not data.',
  },
  {
    model: 'SyncCursor',
    ownerField: 'userId',
    purge: 'delete',
    export: 'exclude',
    rationale: "The user's sync revision counter: deleted with the user; bookkeeping, not data.",
  },
];

/** The sync models' ownership kinds: personal to the user, never an organization's. */
export const SYNC_MODEL_OWNERSHIP: readonly ModelOwnershipDef<SyncModel>[] = [
  { model: 'SyncResult', kind: 'user', rationale: 'A game result belongs to the player who played it; no organization.' },
  { model: 'SyncAchievement', kind: 'user', rationale: 'An achievement unlock belongs to the player; no organization.' },
  { model: 'SyncSetting', kind: 'user', rationale: "A profile or game setting is the player's own; no organization." },
  { model: 'SyncOperation', kind: 'user', rationale: "The ledger of the player's own pushes; no organization." },
  { model: 'SyncCursor', kind: 'user', rationale: "The player's own revision counter; no organization." },
];
