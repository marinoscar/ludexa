#!/usr/bin/env node
// Turns `adb shell am instrument -r` output into a JUnit XML report (#11).
//
//   node scripts/ci/instrumentation-junit.mjs <raw.txt> <out.xml> [--expect=<n>]
//
// The offline acceptance job runs the instrumented tests with `am instrument` itself (not
// Gradle), so it controls the order: the OFF-01 test is the APK's first launch, and a seed
// and a verify test straddle a force-stop or a reboot. Exit code 1 when a test failed or
// errored, the instrumentation crashed, a test started without finishing, no test ran, or
// fewer than --expect tests ran. Skips are reported; scripts/ci/check-off-gates.mjs fails a
// skipped OFF gate.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** AndroidJUnitRunner's status codes. */
const START = 1;
const CODES = { 0: 'passed', [-1]: 'error', [-2]: 'failed', [-3]: 'skipped', [-4]: 'skipped' };

/**
 * Parses raw instrumentation output.
 *
 * @param {string} text
 * @returns {{ tests: { className: string, name: string, status: string, message: string, stream: string, timeMs: number }[], problems: string[] }}
 */
export function parseInstrumentation(text) {
  const tests = [];
  const problems = [];
  let fields = {};
  let key = null;
  let open = null;
  const result = {};
  let resultKey = null;
  for (const line of text.replace(/\r/g, '').split('\n')) {
    let m;
    if ((m = /^INSTRUMENTATION_STATUS: ([^=]+)=(.*)$/.exec(line))) {
      key = m[1];
      resultKey = null;
      fields[key] = m[2];
    } else if ((m = /^INSTRUMENTATION_STATUS_CODE: (-?\d+)$/.exec(line))) {
      const code = Number(m[1]);
      const at = { className: fields.class ?? '', name: fields.test ?? '' };
      if (code === START) {
        open = { ...at, startedAt: Date.now(), stream: '' };
      } else if (at.name) {
        const status = CODES[code] ?? 'error';
        tests.push({
          ...at,
          status,
          message: (fields.stack ?? '').trim(),
          stream: (fields.stream ?? '').trim(),
          timeMs: 0,
        });
        open = null;
      }
      fields = {};
      key = null;
    } else if ((m = /^INSTRUMENTATION_RESULT: ([^=]+)=(.*)$/.exec(line))) {
      resultKey = m[1];
      key = null;
      result[resultKey] = m[2];
    } else if ((m = /^INSTRUMENTATION_CODE: (-?\d+)$/.exec(line))) {
      result.code = Number(m[1]);
      resultKey = null;
    } else if (key !== null) {
      fields[key] += `\n${line}`;
    } else if (resultKey !== null) {
      result[resultKey] += `\n${line}`;
    }
  }
  if (open) {
    tests.push({ className: open.className, name: open.name, status: 'error', message: 'the test started and never finished (the instrumentation process died)', stream: '', timeMs: 0 });
  }
  if (result.shortMsg) problems.push(`instrumentation: ${result.shortMsg}${result.longMsg ? ` (${result.longMsg.trim()})` : ''}`);
  if (result.code === undefined) problems.push('the instrumentation did not report a result (INSTRUMENTATION_CODE missing)');
  else if (result.code !== -1) problems.push(`the instrumentation ended with code ${result.code}`);
  return { tests, problems };
}

const escapeXml = (s) =>
  String(s)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** A JUnit XML document (one testsuite) for the parsed tests. */
export function toJUnit(suiteName, { tests, problems }) {
  const count = (status) => tests.filter((t) => t.status === status).length;
  const cases = tests.map((t) => {
    const body =
      t.status === 'failed'
        ? `<failure message="${escapeXml(t.message.split('\n')[0])}">${escapeXml(t.message)}</failure>`
        : t.status === 'error'
          ? `<error message="${escapeXml(t.message.split('\n')[0])}">${escapeXml(t.message)}</error>`
          : t.status === 'skipped'
            ? `<skipped message="${escapeXml(t.message.split('\n')[0] || 'ignored')}"/>`
            : '';
    const out = t.stream ? `<system-out>${escapeXml(t.stream)}</system-out>` : '';
    return `    <testcase classname="${escapeXml(t.className)}" name="${escapeXml(t.name)}" time="0">${body}${out}</testcase>`;
  });
  const crash = problems.map(
    (p) => `    <testcase classname="instrumentation" name="run" time="0"><error message="${escapeXml(p)}">${escapeXml(p)}</error></testcase>`,
  );
  const errors = count('error') + problems.length;
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<testsuite name="${escapeXml(suiteName)}" tests="${tests.length + problems.length}" failures="${count('failed')}" errors="${errors}" skipped="${count('skipped')}">\n` +
    `${[...cases, ...crash].join('\n')}\n</testsuite>\n`
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [rawPath, outPath, ...flags] = process.argv.slice(2);
  if (!rawPath || !outPath) {
    console.error('usage: instrumentation-junit.mjs <raw.txt> <out.xml> [--expect=<n>]');
    process.exit(2);
  }
  const expect = Number(flags.find((f) => f.startsWith('--expect='))?.slice('--expect='.length) ?? 1);
  const parsed = parseInstrumentation(readFileSync(rawPath, 'utf8'));
  writeFileSync(outPath, toJUnit(rawPath.replace(/^.*\//, '').replace(/\.txt$/, ''), parsed));
  for (const t of parsed.tests) console.log(`  ${t.status.padEnd(7)} ${t.className}#${t.name}`);
  for (const p of parsed.problems) console.log(`  PROBLEM ${p}`);
  const bad = parsed.tests.filter((t) => t.status === 'failed' || t.status === 'error');
  for (const t of bad) console.log(`\n--- ${t.className}#${t.name}\n${t.message}`);
  const ran = parsed.tests.length;
  const summary = `${ran} tests: ${ran - bad.length - parsed.tests.filter((t) => t.status === 'skipped').length} passed, ${bad.length} failed, ${parsed.tests.filter((t) => t.status === 'skipped').length} skipped`;
  if (bad.length > 0 || parsed.problems.length > 0 || ran < expect) {
    console.error(`instrumentation-junit: FAILED (${summary}${ran < expect ? `; expected at least ${expect}` : ''})`);
    process.exit(1);
  }
  console.log(`instrumentation-junit: ok (${summary})`);
}
