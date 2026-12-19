#!/usr/bin/env node
// Which CI jobs a change needs (#132). Reads changed file paths (one per line) on stdin and
// prints `<job>=true|false` lines for $GITHUB_OUTPUT:
//
//   git diff --name-only A B | node scripts/ci/changed-areas.mjs           # one line per job
//   node scripts/ci/changed-areas.mjs --all                                # everything (no file list)
//
// Safe by default: a path no rule knows runs every job, and so does a change to CI itself, the
// root manifests or the lockfile. Only paths a rule names can narrow the run.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The jobs and e2e shards of .github/workflows/ci.yml that can be skipped. */
export const JOBS = [
  'static',
  'unit',
  'build',
  'db',
  'e2e-retro-library',
  'e2e-retro-runtime',
  'e2e-solitaire',
  'e2e-solitaire-play',
  'e2e-shell',
];

const E2E = JOBS.filter((j) => j.startsWith('e2e-'));
const CODE = ['static', 'unit', 'build'];
const ALL = JOBS;

/**
 * First match wins. `jobs` is what a change to a matching path needs; ALL for anything that can
 * change every result (toolchain, dependencies, CI itself).
 * @type {{ test: RegExp, jobs: string[] }[]}
 */
export const RULES = [
  // CI itself, the toolchain and the dependency set: everything.
  { test: /^\.github\//, jobs: ALL },
  { test: /^(package\.json|package-lock\.json|\.nvmrc|\.npmrc|tsconfig[^/]*\.json|eslint\.config\.[^/]+)$/, jobs: ALL },

  // Docs the CLI docs check reads (#126): the build job runs it.
  { test: /^(apps\/cli\/README\.md|docs\/runbooks\/deploy\.md)$/, jobs: ['build'] },
  // The agent rules: check:agents (static).
  { test: /^(AGENTS\.md|CLAUDE\.md|\.claude\/|\.opencode\/)/, jobs: ['static'] },
  // Any other Markdown (any case: VISION.MD) and docs/: nothing to build or test.
  { test: /(^docs\/|\.md$)/i, jobs: [] },

  // The Android project is the Android workflow's (android.yml), not this one's.
  { test: /^apps\/android\//, jobs: [] },
  // Android-only CI scripts; the two this workflow runs are matched first.
  { test: /^scripts\/ci\/check-retro-adventure-build/, jobs: ['build'] },
  { test: /^scripts\/ci\/(android-|check-android|check-apk|check-off|check-upgrade|instrumentation-)/, jobs: [] },
  { test: /^scripts\/ci\/changed-areas/, jobs: ALL },
  { test: /^scripts\/ci\/warm-chromium/, jobs: E2E },
  { test: /^scripts\/check-cli-docs\.mjs$/, jobs: ['build'] },
  { test: /^scripts\/check-agent-sync\.mjs$/, jobs: ['static'] },
  { test: /^scripts\/check-retro-rights/, jobs: ['static', 'build'] },

  // The API and its database.
  { test: /^apps\/api\//, jobs: [...CODE, 'db'] },
  { test: /^infra\//, jobs: ['static', 'db'] },
  // Shared identity and slice manifest: read by the API and the web app.
  { test: /^packages\/shared\//, jobs: [...CODE, 'db', ...E2E] },

  // The CLI.
  { test: /^apps\/cli\//, jobs: CODE },

  // Games: their own shards, and the shell suites (the library lists every game).
  { test: /^games\/retro-adventure\//, jobs: [...CODE, 'e2e-retro-library', 'e2e-retro-runtime', 'e2e-shell'] },
  { test: /^games\/solitaire\//, jobs: [...CODE, 'e2e-solitaire', 'e2e-solitaire-play', 'e2e-shell'] },
  // DOS Games' end to end runs in the database tier, against the real API (#172).
  { test: /^games\/dos-games\//, jobs: [...CODE, 'db', ...E2E] },
  { test: /^games\/doom\//, jobs: [...CODE, 'db', ...E2E] },
  { test: /^games\/scummvm\//, jobs: [...CODE, 'db', ...E2E] },
  { test: /^games\//, jobs: [...CODE, ...E2E] },

  // The web app and the shared game packages: every browser suite, and the database tier, which
  // runs the players end to end against the real API (#142).
  { test: /^(apps\/web|packages)\//, jobs: [...CODE, 'db', ...E2E] },
];

/**
 * @param {string[]} files changed paths, relative to the repository root
 * @returns {Record<string, boolean>} one flag per job in JOBS
 */
export function classify(files) {
  const need = new Set();
  for (const file of files.map((f) => f.trim()).filter(Boolean)) {
    const rule = RULES.find((r) => r.test.test(file));
    for (const job of rule ? rule.jobs : ALL) need.add(job);
  }
  return Object.fromEntries(JOBS.map((j) => [j, need.has(j)]));
}

export function everything() {
  return Object.fromEntries(JOBS.map((j) => [j, true]));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const all = process.argv.includes('--all');
  const files = all ? [] : readFileSync(0, 'utf8').split('\n').filter((l) => l.trim());
  const flags = all ? everything() : classify(files);
  console.error(all ? 'changed-areas: every job (no file list)' : `changed-areas: ${files.length} changed file(s)`);
  for (const [job, on] of Object.entries(flags)) console.log(`${job}=${on}`);
}
