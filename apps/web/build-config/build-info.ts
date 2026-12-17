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
}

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

export function createBuildInfo(input: { version: string; now: Date; gitSha: string | null }): BuildInfo {
  return { schema: 1, version: input.version, builtAt: input.now.toISOString(), gitSha: input.gitSha };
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
      const info = createBuildInfo({ version, now: startedAt, gitSha: readGitSha(webDir) });
      this.emitFile({ type: 'asset', fileName: BUILD_INFO_FILE, source: `${JSON.stringify(info, null, 2)}\n` });
    },
  };
}
