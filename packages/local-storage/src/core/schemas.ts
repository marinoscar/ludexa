/**
 * zod schemas for records: used to detect a damaged stored record and to
 * validate an import file before anything is written.
 */
import { z } from 'zod';

export const idSchema = z.string().min(1).max(200);
export const timestampSchema = z.iso.datetime({ offset: true });
export const jsonSchema = z.json();

export const sessionStatusSchema = z.enum(['active', 'finished', 'abandoned', 'corrupt']);
export const outcomeSchema = z.enum(['won', 'lost', 'abandoned']);

export const profileSchema = z.object({
  id: idSchema,
  name: z.string().min(1).max(200),
  avatar: z.string().max(2000).optional(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  isDefault: z.boolean(),
});

/** The shape of a stored session (state as JSON text). Timestamps are only checked to be strings here. */
export const storedSessionSchema = z.object({
  id: idSchema,
  profileId: idSchema,
  gameId: idSchema,
  saveSchemaVersion: z.number().int().nonnegative(),
  mode: z.string(),
  seed: z.number().finite(),
  stateJson: z.string(),
  revision: z.number().int().positive(),
  status: sessionStatusSchema,
  quarantineReason: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const resultSchema = z.object({
  id: idSchema,
  profileId: idSchema,
  gameId: idSchema,
  sessionId: idSchema,
  mode: z.string(),
  seed: z.number().finite(),
  outcome: outcomeSchema,
  score: z.number().finite().optional(),
  moves: z.number().int().nonnegative().optional(),
  activeTimeMs: z.number().nonnegative().optional(),
  data: jsonSchema,
  finishedAt: timestampSchema,
});

export const achievementSchema = z.object({
  id: idSchema,
  profileId: idSchema,
  gameId: idSchema,
  achievementId: idSchema,
  unlockedAt: timestampSchema,
});

export const settingScopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('global') }),
  z.object({ kind: z.literal('profile'), profileId: idSchema }),
  z.object({ kind: z.literal('game'), profileId: idSchema, gameId: idSchema }),
]);

export const settingSchema = z.object({
  id: idSchema,
  scope: settingScopeSchema,
  key: z.string().min(1).max(200),
  value: jsonSchema,
  updatedAt: timestampSchema,
});
