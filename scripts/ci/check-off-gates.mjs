#!/usr/bin/env node
// The offline gates ran and passed (#11): "a skipped offline gate fails the job".
//
//   node scripts/ci/check-off-gates.mjs <dir with JUnit XML reports>
//
// Fails when a test named off0* is skipped, ignored, failed or errored, or when one of the
// required OFF gates is absent from the reports (a gate that never ran counts as skipped).
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Every OFF gate, by test method name (docs/testing/offline-acceptance.md). */
export const REQUIRED_GATES = [
  'off01_libraryOpensOfflineAfterOneSignIn',
  'off02_everyRegisteredGameStartsPlaysAndCompletes',
  'off03_seed_saveBeforeForceStop',
  'off03_verify_exactResumeAfterForceStop',
  'off04_seed_profilesAndSavesBeforeReboot',
  'off04_verify_profilesAndSavesAfterReboot',
  // OFF-07 (#12): a signed upgrade, installed offline over the previous release, keeps saves,
  // statistics and settings, and every game still plays.
  'off07_seed_savesStatsAndSettingsBeforeUpgrade',
  'off07_verify_savesStatsAndSettingsAfterUpgrade',
];

/**
 * The test cases of JUnit XML documents.
 *
 * @param {string[]} documents
 * @returns {{ name: string, className: string, status: 'passed'|'failed'|'error'|'skipped' }[]}
 */
export function testCases(documents) {
  const cases = [];
  for (const xml of documents) {
    for (const m of xml.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
      const attr = (name) => new RegExp(`\\b${name}="([^"]*)"`).exec(m[1])?.[1] ?? '';
      const body = m[3] ?? '';
      const status = /<skipped\b/.test(body) ? 'skipped' : /<failure\b/.test(body) ? 'failed' : /<error\b/.test(body) ? 'error' : 'passed';
      cases.push({ name: attr('name'), className: attr('classname'), status });
    }
  }
  return cases;
}

/** @returns {string[]} the problems; empty when every OFF gate ran and passed. */
export function checkGates(cases, required = REQUIRED_GATES) {
  const problems = [];
  for (const c of cases.filter((t) => /^off0/i.test(t.name) && t.status !== 'passed')) {
    problems.push(`${c.className}#${c.name} ${c.status === 'skipped' ? 'was skipped: a skipped offline gate fails the job' : c.status}`);
  }
  for (const gate of required) {
    if (!cases.some((c) => c.name === gate)) problems.push(`${gate} did not run: a gate that never ran counts as skipped`);
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = resolve(process.argv[2] ?? '.');
  const files = readdirSync(dir).filter((f) => f.endsWith('.xml'));
  const cases = testCases(files.map((f) => readFileSync(join(dir, f), 'utf8')));
  const problems = checkGates(cases);
  if (problems.length > 0) {
    console.error(`check-off-gates: ${problems.length} problem(s) in ${files.length} report(s)`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  const off = cases.filter((c) => /^off0/i.test(c.name));
  console.log(`check-off-gates: ok, ${off.length} OFF gates passed (${off.map((c) => c.name).join(', ')}); ${cases.length} tests in ${files.length} report(s)`);
}
