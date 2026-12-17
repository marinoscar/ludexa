/**
 * `dist/build-info.json`: the stamp of one production build of the web app (#10).
 *
 * The Android build (`apps/android`, Gradle task `copyWebBuild`) packages
 * `apps/web/dist` into the APK and refuses a build whose stamp is missing or
 * older than the newest web source file, so an APK never ships a stale or
 * partial web app. The stamp is also how a bug report names the web build an
 * APK carries.
 *
 * Config-side code, like `oauth-well-known.ts`: the React tree never imports it.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Plugin } from 'vite';

/** The shape of `dist/build-info.json`; `schema` changes only with an incompatible shape. */
export interface BuildInfo {
  schema: 1;
  /** `version` of `apps/web/package.json`. */
  version: string;
  /** ISO-8601 UTC time the build started; the Android build compares it with source mtimes. */
  builtAt: string;
  /** The commit the build came from, or `null` outside a Git checkout. */
  gitSha: string | null;
  /**
   * The ids of the games this build registers (`packages/game-registry/src/games.ts`), in
   * registration order. The Android offline acceptance tests (#11, OFF-02) start each one.
   */
  games: string[];
  /**
   * Which shell the web app mounts: `starter` (EnterpriseAppBase's starter pages) or `ludexa`
   * (the game-first shell, #6). The offline acceptance tests run their game halves only on
   * `ludexa`, and check the build says what the test run expects (`ludexa.expectShell`).
   */
  shell: WebShell;
}

export type WebShell = 'starter' | 'ludexa';

/**
 * The shell this web app mounts: `ludexa`, the game-first shell (#6); `starter` was EAB's
 * starter pages, before #6. It changes only together with the Android tests' expected shell,
 * `Acceptance.DEFAULT_EXPECT_SHELL` (apps/android/app/src/androidTest/.../Acceptance.kt).
 */
export const WEB_SHELL: WebShell = 'ludexa';

export const BUILD_INFO_FILE = 'build-info.json';

/** The current commit, or `null` when Git or the repository is not there. */
export function readGitSha(cwd: string): string | null {
  try {
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
  } catch {
    return null;
  }
}

export function createBuildInfo(input: {
  version: string;
  now: Date;
  gitSha: string | null;
  games: string[];
  shell: WebShell;
}): BuildInfo {
  return {
    schema: 1,
    version: input.version,
    builtAt: input.now.toISOString(),
    gitSha: input.gitSha,
    games: [...input.games],
    shell: input.shell,
  };
}

/**
 * The game ids the registry's source registers, read statically (the Vite config cannot run
 * the TypeScript game modules). By convention a game lives in `games/<id>` as the workspace
 * `@ludexa/game-<id>` (packages/game-registry/README.md), so the id is the import's suffix;
 * the order is the `GAME_MODULES` array's. A test compares the result with `listGames()`.
 */
export function parseRegisteredGames(gamesSource: string): string[] {
  const idByBinding = new Map<string, string>();
  for (const match of gamesSource.matchAll(/^import\s+(\w+)\s+from\s+['"]@ludexa\/game-([a-z0-9-]+)['"]/gm)) {
    idByBinding.set(match[1]!, match[2]!);
  }
  const list = /GAME_MODULES[^=]*=\s*\[([^\]]*)\]/.exec(gamesSource);
  if (!list) throw new Error('games.ts has no GAME_MODULES array');
  const ids: string[] = [];
  for (const binding of list[1]!.split(',').map((item) => item.trim()).filter(Boolean)) {
    const id = idByBinding.get(binding);
    if (id === undefined) throw new Error(`GAME_MODULES lists ${binding}, which is not a default import of @ludexa/game-<id>`);
    ids.push(id);
  }
  return ids;
}

/** The registered game ids of the repository at `repoRoot`. */
export function readRegisteredGames(repoRoot: string): string[] {
  return parseRegisteredGames(readFileSync(join(repoRoot, 'packages', 'game-registry', 'src', 'games.ts'), 'utf8'));
}

/** Emits `build-info.json` next to `index.html` in every production build. */
export function buildInfoPlugin(webDir: string): Plugin {
  let startedAt = new Date();
  return {
    name: 'ludexa-build-info',
    apply: 'build',
    buildStart() {
      // The start, not the end: a source edited during the build makes the stamp stale.
      startedAt = new Date();
    },
    generateBundle() {
      const { version } = JSON.parse(readFileSync(join(webDir, 'package.json'), 'utf8')) as { version: string };
      const games = readRegisteredGames(join(webDir, '..', '..'));
      const info = createBuildInfo({ version, now: startedAt, gitSha: readGitSha(webDir), games, shell: WEB_SHELL });
      this.emitFile({ type: 'asset', fileName: BUILD_INFO_FILE, source: `${JSON.stringify(info, null, 2)}\n` });
    },
  };
}
