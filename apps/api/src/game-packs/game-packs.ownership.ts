import type { ModelOwnershipDef, UserOwnedModelDef } from '@marinoscar/platform-api/core';

/**
 * A game pack is the deployment's, not a user's: `createdBy` only records which
 * administrator added it. Deleting that user keeps the pack (`detach`, the
 * relation's `onDelete: SetNull`), and a user's data export leaves it out.
 */
export const GAME_PACKS_USER_OWNED_MODELS: readonly UserOwnedModelDef<'GamePack'>[] = [
  {
    model: 'GamePack',
    ownerField: 'createdById',
    purge: 'detach',
    export: 'exclude',
    rationale: 'A deployment-wide game pack; createdBy only names the administrator who added it, and is cleared with them.',
  },
];

export const GAME_PACKS_MODEL_OWNERSHIP: readonly ModelOwnershipDef<'GamePack'>[] = [
  { model: 'GamePack', kind: 'system', rationale: "The deployment's game files, served to every invited player; no organization." },
];
