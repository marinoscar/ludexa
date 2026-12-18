import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JOBS, classify, everything } from './changed-areas.mjs';

const on = (flags) => Object.keys(flags).filter((k) => flags[k]).sort();

test('docs only runs nothing', () => {
  assert.deepEqual(on(classify(['README.md', 'docs/testing/offline-acceptance.md', 'games/solitaire/README.md'])), []);
});

test('Markdown in any case is docs (VISION.MD)', () => {
  assert.deepEqual(on(classify(['VISION.MD', 'docs/decisions/sign-in-required.md'])), []);
  assert.deepEqual(on(classify(['AGENTS.md', 'VISION.MD'])), ['static']);
});

test('the agent rules run the static job only', () => {
  assert.deepEqual(on(classify(['AGENTS.md'])), ['static']);
});

test('the CLI docs run the build job (the CLI docs check)', () => {
  assert.deepEqual(on(classify(['apps/cli/README.md'])), ['build']);
  assert.deepEqual(on(classify(['docs/runbooks/deploy.md'])), ['build']);
});

test('an API change skips every browser suite', () => {
  assert.deepEqual(on(classify(['apps/api/src/notes/notes.service.ts'])), ['build', 'db', 'static', 'unit']);
});

test('a Solitaire change runs its shards and the shell, not Retro Adventure', () => {
  assert.deepEqual(on(classify(['games/solitaire/src/engine.ts'])), ['build', 'e2e-shell', 'e2e-solitaire', 'e2e-solitaire-play', 'static', 'unit']);
});

test('a Retro Adventure change runs its shards and the shell, not Solitaire', () => {
  assert.deepEqual(on(classify(['games/retro-adventure/src/view.ts'])), ['build', 'e2e-retro-library', 'e2e-retro-runtime', 'e2e-shell', 'static', 'unit']);
});

test('the web app runs every browser suite and the database tier (the players e2e, #142)', () => {
  assert.deepEqual(on(classify(['apps/web/src/routes.tsx'])), [...JOBS].sort());
});

test('an Android-only change runs nothing here', () => {
  assert.deepEqual(on(classify(['apps/android/app/build.gradle.kts', 'scripts/ci/android-offline-acceptance.sh'])), []);
});

test('CI, the lockfile and unknown paths run everything', () => {
  for (const f of ['.github/workflows/ci.yml', 'package-lock.json', 'package.json', 'somewhere/new.txt', 'scripts/ci/changed-areas.mjs']) {
    assert.deepEqual(classify([f]), everything(), f);
  }
});

test('the Chromium warm-up runs the browser suites only', () => {
  assert.deepEqual(on(classify(['scripts/ci/warm-chromium.mjs'])), JOBS.filter((j) => j.startsWith('e2e-')).sort());
});

test('areas add up', () => {
  assert.deepEqual(on(classify(['apps/api/src/x.ts', 'games/solitaire/src/y.ts'])), ['build', 'db', 'e2e-shell', 'e2e-solitaire', 'e2e-solitaire-play', 'static', 'unit']);
});
