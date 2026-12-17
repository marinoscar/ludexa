/**
 * Export and import: a versioned JSON document, validated in full before
 * anything is written. See the README, "Export and import".
 */
import { z } from 'zod';
import type { ImportMode, ImportSummary, LocalStore, StoreSnapshot } from './contract.js';
import { StorageError } from './errors.js';
import {
  achievementSchema,
  idSchema,
  jsonSchema,
  profileSchema,
  resultSchema,
  sessionStatusSchema,
  settingSchema,
  timestampSchema,
} from './core/schemas.js';
import { scopeKey } from './core/store.js';

export const EXPORT_FORMAT = 'ludexa-export';
export const EXPORT_VERSION = 1;

const exportSessionSchema = z
  .object({
    id: idSchema,
    profileId: idSchema,
    gameId: idSchema,
    saveSchemaVersion: z.number().int().nonnegative(),
    mode: z.string(),
    seed: z.number().finite(),
    state: jsonSchema.optional(),
    rawState: z.string().optional(),
    revision: z.number().int().positive(),
    status: sessionStatusSchema,
    quarantineReason: z.string().optional(),
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .refine((s) => (s.state === undefined) !== (s.rawState === undefined), {
    message: 'A session carries exactly one of state or rawState',
  });

function duplicates(values: readonly string[]): boolean {
  return new Set(values).size !== values.length;
}

export const exportDocumentSchema = z
  .object({
    format: z.literal(EXPORT_FORMAT),
    version: z.literal(EXPORT_VERSION),
    exportedAt: timestampSchema,
    profiles: z.array(profileSchema),
    sessions: z.array(exportSessionSchema),
    results: z.array(resultSchema),
    achievements: z.array(achievementSchema),
    settings: z.array(settingSchema),
  })
  .superRefine((doc, ctx) => {
    const profileIds = new Set(doc.profiles.map((p) => p.id));
    const fail = (message: string, path: (string | number)[]) => ctx.addIssue({ code: 'custom', message, path });
    if (duplicates(doc.profiles.map((p) => p.id))) fail('Duplicate profile id', ['profiles']);
    if (duplicates(doc.sessions.map((s) => s.id))) fail('Duplicate session id', ['sessions']);
    if (duplicates(doc.results.map((r) => r.id))) fail('Duplicate result id', ['results']);
    if (duplicates(doc.results.map((r) => r.sessionId))) fail('Two results for one session', ['results']);
    if (duplicates(doc.achievements.map((a) => a.id))) fail('Duplicate achievement id', ['achievements']);
    if (duplicates(doc.achievements.map((a) => `${a.profileId}\u0000${a.gameId}\u0000${a.achievementId}`))) {
      fail('Duplicate achievement unlock', ['achievements']);
    }
    if (duplicates(doc.settings.map((s) => s.id))) fail('Duplicate setting id', ['settings']);
    if (duplicates(doc.settings.map((s) => `${scopeKey(s.scope)}\u0000${s.key}`))) fail('Duplicate setting', ['settings']);
    const owned = (kind: string, items: readonly { profileId: string }[]) =>
      items.forEach((item, index) => {
        if (!profileIds.has(item.profileId)) fail(`A ${kind} belongs to a profile that is not in the file`, [kind, index, 'profileId']);
      });
    owned('sessions', doc.sessions);
    owned('results', doc.results);
    owned('achievements', doc.achievements);
    doc.settings.forEach((s, index) => {
      if (s.scope.kind !== 'global' && !profileIds.has(s.scope.profileId)) {
        fail('A setting belongs to a profile that is not in the file', ['settings', index, 'scope']);
      }
    });
  });

export type ExportDocument = z.infer<typeof exportDocumentSchema>;

export interface ExportOptions {
  /** Export only these profiles (and no global settings). Default: everything. */
  readonly profileIds?: readonly string[];
  readonly now?: () => Date;
}

/** Builds the export document. Write it with `JSON.stringify(doc)`. */
export async function exportAll(store: LocalStore, options: ExportOptions = {}): Promise<ExportDocument> {
  const snapshot = await store.snapshot(options.profileIds);
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: (options.now ?? (() => new Date()))().toISOString(),
    ...structuredClone(snapshot),
  } as ExportDocument;
}

/**
 * Validates an export document (already parsed from JSON). Throws
 * `StorageError('invalid_import')` naming the first problem's location; never
 * echoes the file's content.
 */
export function parseExport(doc: unknown): ExportDocument {
  const parsed = exportDocumentSchema.safeParse(doc);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? issue.path.join('.') : 'document';
    throw new StorageError('invalid_import', `This file is not a valid Ludexa export (${where}: ${issue?.message ?? 'invalid'}). Nothing was imported.`, {
      reason: where,
    });
  }
  return parsed.data;
}

export interface ImportOptions {
  readonly mode: ImportMode;
  /** Queue imported results, achievements and profile settings for sync. Default: the store's option. */
  readonly outbox?: boolean;
}

/**
 * Imports a document into the store in one transaction, after validating all
 * of it. `merge` adds what is missing and keeps the newer copy of what exists;
 * `replace` first clears the imported profiles' data. Importing the same file
 * twice changes nothing the second time.
 */
export async function importData(store: LocalStore, doc: unknown, options: ImportOptions): Promise<ImportSummary> {
  if (options.mode !== 'merge' && options.mode !== 'replace') throw new TypeError('Import mode must be merge or replace');
  const valid = parseExport(typeof doc === 'string' ? safeJson(doc) : doc);
  const { format: _f, version: _v, exportedAt: _e, ...snapshot } = valid;
  return store.applySnapshot(snapshot as StoreSnapshot, options.mode, options.outbox === undefined ? undefined : { outbox: options.outbox });
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new StorageError('invalid_import', 'This file is not valid JSON. Nothing was imported.', { reason: 'json' });
  }
}
