// node --test scripts/ci/offline-gates.test.mjs
// #11: the instrumentation report and the "a skipped offline gate fails the job" rule.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { REQUIRED_GATES, checkGates, testCases } from './check-off-gates.mjs';
import { parseInstrumentation, toJUnit } from './instrumentation-junit.mjs';

const CLASS = 'app.ludexa.android.OfflineAcceptanceTest';
const status = (name, code, extra = '') =>
  [
    `INSTRUMENTATION_STATUS: class=${CLASS}`,
    'INSTRUMENTATION_STATUS: current=1',
    'INSTRUMENTATION_STATUS: id=AndroidJUnitRunner',
    'INSTRUMENTATION_STATUS: numtests=2',
    ...(extra ? [extra] : []),
    'INSTRUMENTATION_STATUS: stream=',
    `INSTRUMENTATION_STATUS: test=${name}`,
    `INSTRUMENTATION_STATUS_CODE: ${code}`,
  ].join('\n');
const done = 'INSTRUMENTATION_RESULT: stream=\n\nTime: 3.2\n\nOK (2 tests)\n\nINSTRUMENTATION_CODE: -1';

describe('instrumentation-junit', () => {
  it('reads passes, multi-line failures and skips', () => {
    const raw = [
      status('off01_a', 1),
      status('off01_a', 0),
      status('off02_b', 1),
      status('off02_b', -2, 'INSTRUMENTATION_STATUS: stack=java.lang.AssertionError: boom\n\tat app.ludexa.X.y(X.kt:1)'),
      status('off03_c', 1),
      status('off03_c', -3),
      done,
    ].join('\n');
    const parsed = parseInstrumentation(raw);
    assert.deepEqual(
      parsed.tests.map((t) => [t.name, t.status]),
      [
        ['off01_a', 'passed'],
        ['off02_b', 'failed'],
        ['off03_c', 'skipped'],
      ],
    );
    assert.match(parsed.tests[1].message, /boom\n\tat app\.ludexa/);
    assert.deepEqual(parsed.problems, []);
    const xml = toJUnit('suite', parsed);
    assert.match(xml, /tests="3" failures="1" errors="0" skipped="1"/);
    assert.deepEqual(
      testCases([xml]).map((c) => c.status),
      ['passed', 'failed', 'skipped'],
    );
  });

  it('turns a crashed instrumentation into an error', () => {
    const raw = [status('off01_a', 1), 'INSTRUMENTATION_RESULT: shortMsg=Process crashed.', 'INSTRUMENTATION_CODE: 0'].join('\n');
    const parsed = parseInstrumentation(raw);
    assert.equal(parsed.tests[0].status, 'error');
    assert.ok(parsed.problems.some((p) => p.includes('Process crashed')));
    assert.match(toJUnit('s', parsed), /errors="3"/);
  });
});

describe('check-off-gates', () => {
  const xml = (cases) =>
    `<testsuite>${cases.map(([name, body]) => `<testcase classname="C" name="${name}" time="0">${body ?? ''}</testcase>`).join('')}</testsuite>`;

  it('passes when every gate ran and passed', () => {
    assert.deepEqual(checkGates(testCases([xml(REQUIRED_GATES.map((n) => [n]))])), []);
  });

  it('fails a skipped OFF gate', () => {
    const cases = testCases([xml(REQUIRED_GATES.map((n, i) => [n, i === 1 ? '<skipped/>' : '']))]);
    const problems = checkGates(cases);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /off02_.*was skipped/);
  });

  it('fails a gate that never ran, and a failed one', () => {
    const cases = testCases([xml(REQUIRED_GATES.slice(1).map((n, i) => [n, i === 0 ? '<failure message="x">x</failure>' : '']))]);
    const problems = checkGates(cases);
    assert.ok(problems.some((p) => /off01_.*did not run/.test(p)));
    assert.ok(problems.some((p) => /off02_.* failed/.test(p)));
  });

  it('requires OFF-07, the signed upgrade (#12)', () => {
    assert.ok(REQUIRED_GATES.includes('off07_seed_savesStatsAndSettingsBeforeUpgrade'));
    assert.ok(REQUIRED_GATES.includes('off07_verify_savesStatsAndSettingsAfterUpgrade'));
    const withoutUpgrade = testCases([xml(REQUIRED_GATES.filter((n) => !n.startsWith('off07')).map((n) => [n]))]);
    const problems = checkGates(withoutUpgrade);
    assert.equal(problems.length, 2);
    assert.ok(problems.every((p) => /^off07_.*did not run/.test(p)));
  });

  it('ignores a skipped test that is not an OFF gate', () => {
    const cases = testCases([xml([...REQUIRED_GATES.map((n) => [n]), ['someOtherTest', '<skipped/>']])]);
    assert.deepEqual(checkGates(cases), []);
  });
});
