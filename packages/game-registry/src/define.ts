import type { GameModule } from '@ludexa/game-sdk';
import { themeProblems } from '@ludexa/game-sdk';
import { z } from 'zod';

/** Any game module, whatever its state, action, options and result types. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyGameModule = GameModule<any, any, any, any>;

const kebab = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'must be a #RRGGBB color');

/** The manifest shape the registry accepts. */
export const gameManifestSchema = z.object({
  id: z.string().regex(kebab, 'must be kebab-case'),
  name: z.string().trim().min(1),
  version: z.string().regex(semver, 'must be a semantic version'),
  saveSchemaVersion: z.number().int().min(1),
  category: z.string().trim().min(1),
  modes: z
    .array(z.object({ id: z.string().regex(kebab, 'must be kebab-case'), label: z.string().trim().min(1) }))
    .min(1)
    .refine((modes) => new Set(modes.map((m) => m.id)).size === modes.length, 'mode ids must be unique'),
  offline: z.literal(true),
  theme: z.object({
    id: z.string().min(1),
    mode: z.enum(['light', 'dark']),
    colors: z.object({
      ground: hex,
      surface: hex,
      raised: hex,
      divider: hex,
      text: hex,
      muted: hex,
      primary: hex,
      onPrimary: hex,
      accent: hex,
    }),
  }),
  description: z.string().trim().min(1),
  // #189: every game has a tile on the home page: inline SVG, bundled, nothing remote.
  tile: z.object({
    svg: z
      .string()
      .trim()
      .startsWith('<svg', 'must be inline SVG markup')
      .max(32_000)
      .refine((svg) => !/(?:href|src)\s*=\s*["']\s*(?:https?:|\/\/)/i.test(svg), 'must not link to anything remote'),
    alt: z.string().trim().min(1),
  }),
  minPlayers: z.number().int().min(1).optional(),
});

const ENGINE_METHODS = ['create', 'reduce', 'validate', 'serialize', 'deserialize', 'isFinished', 'getResult'] as const;

export class RegistryError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Invalid game registry:\n- ${problems.join('\n- ')}`);
    this.name = 'RegistryError';
  }
}

export interface GameRegistry {
  /** The module with this id, or undefined. */
  getGame(id: string): AnyGameModule | undefined;
  /** Every registered game, in registration order. */
  listGames(): readonly AnyGameModule[];
}

/** Problems with one module (empty when valid). */
export function moduleProblems(module: AnyGameModule): string[] {
  const label = (module as { manifest?: { id?: unknown } })?.manifest?.id ?? '(no id)';
  const at = `game ${String(label)}`;
  const problems: string[] = [];
  const parsed = gameManifestSchema.safeParse(module?.manifest);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) problems.push(`${at}: manifest.${issue.path.join('.')} ${issue.message}`);
  } else {
    for (const p of themeProblems(module.manifest.theme)) problems.push(`${at}: ${p}`);
  }
  for (const method of ENGINE_METHODS) {
    if (typeof module?.engine?.[method] !== 'function') problems.push(`${at}: engine.${method} is missing`);
  }
  if (typeof module?.loadView !== 'function') problems.push(`${at}: loadView is missing`);
  const packs = (module as { packs?: { typeId?: unknown; load?: unknown } })?.packs;
  if (packs !== undefined) {
    if (typeof packs?.typeId !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(packs.typeId)) problems.push(`${at}: packs.typeId must be a kebab-case id`);
    if (typeof packs?.load !== 'function') problems.push(`${at}: packs.load is missing`);
  }
  return problems;
}

/**
 * Validate and freeze the build-time list of games: unique ids, a valid
 * manifest (`offline: true`, semver, kebab ids, modes), a theme that passes the
 * brand's contrast rule, and a complete engine. Throws `RegistryError`.
 */
export function defineRegistry(modules: readonly AnyGameModule[]): GameRegistry {
  const problems: string[] = [];
  const byId = new Map<string, AnyGameModule>();
  for (const module of modules) {
    problems.push(...moduleProblems(module));
    const id = module?.manifest?.id;
    if (typeof id === 'string') {
      if (byId.has(id)) problems.push(`game ${id}: the id is registered twice`);
      else byId.set(id, module);
    }
  }
  if (problems.length > 0) throw new RegistryError(problems);
  const list = Object.freeze([...modules]);
  return {
    getGame: (id) => byId.get(id),
    listGames: () => list,
  };
}
