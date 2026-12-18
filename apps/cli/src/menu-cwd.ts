import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The environment template the platform's install screen reads, relative to a checkout. */
const TEMPLATE = join('infra', 'compose', '.env.example');

/** The nearest folder at or above `start` holding `.git` (a folder in a clone, a file in a worktree). */
export function gitRootOf(start: string, exists: (path: string) => boolean = existsSync): string | undefined {
  let current = resolve(start);
  for (;;) {
    if (exists(join(current, '.git'))) return current;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

/**
 * Where the terminal menu should run from (issue #130).
 *
 * The platform's Deploy → Install screen builds its environment questions from
 * `infra/compose/.env.example`. On a first install it can only find that file
 * in the git checkout around the working folder. Run from `$HOME` or `/` (the
 * normal case on a server, with the CLI installed by `install.sh`), it finds
 * none and asks no environment question at all: no database, JWT, cookie,
 * Google sign-in or admin email.
 *
 * The CLI itself runs from a Ludexa checkout (`~/.ludexa/app`). So in menu mode
 * only, when the working folder's checkout has no template, return the CLI's
 * own checkout if it has one. Otherwise return undefined: change nothing.
 * Subcommands never move, because their paths are relative to where the
 * operator typed them.
 *
 * Remove once the platform reads the template without a checkout (upstream:
 * marinoscar/EnterpriseAppBase, the install screen's `loadSpecs`).
 */
export function menuWorkingFolder(
  argv: readonly string[],
  cwd: string,
  cliCheckout: string,
  exists: (path: string) => boolean = existsSync,
): string | undefined {
  if (argv.length !== 0) return undefined;
  const here = gitRootOf(cwd, exists);
  if (here !== undefined && exists(join(here, TEMPLATE))) return undefined;
  const own = gitRootOf(cliCheckout, exists);
  if (own === undefined || !exists(join(own, TEMPLATE))) return undefined;
  return own;
}

/** The folder this CLI's code runs from (`apps/cli/dist` or `apps/cli/src`). */
export function cliCodeFolder(): string {
  return dirname(fileURLToPath(import.meta.url));
}
