// node --test scripts/ci/check-android-version.test.mjs
// #12: the APK's versionCode only moves forward.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { VERSION_FILE, checkVersion, parseVersion } from './check-android-version.mjs';

describe('check-android-version', () => {
  it('reads version.properties, comments included', () => {
    assert.deepEqual(parseVersion('# a comment\nversionName=1.2.3\nversionCode=12\n'), { versionName: '1.2.3', versionCode: 12 });
    assert.ok(Number.isNaN(parseVersion('versionName=1.0.0\nversionCode=1.5\n').versionCode));
  });

  it('accepts the committed file', () => {
    assert.deepEqual(checkVersion(parseVersion(readFileSync(VERSION_FILE, 'utf8'))), []);
  });

  it('accepts a step forward and no change', () => {
    const base = { versionName: '0.1.0', versionCode: 1 };
    assert.deepEqual(checkVersion({ versionName: '0.1.1', versionCode: 2 }, base), []);
    assert.deepEqual(checkVersion(base, base), []);
  });

  it('refuses a versionCode that goes down', () => {
    assert.match(checkVersion({ versionName: '0.2.0', versionCode: 4 }, { versionName: '0.1.9', versionCode: 5 }).join(), /went down \(5 → 4\)/);
  });

  it('refuses a new versionName on the same versionCode', () => {
    assert.match(checkVersion({ versionName: '0.2.0', versionCode: 5 }, { versionName: '0.1.9', versionCode: 5 }).join(), /versionCode did not/);
  });

  it('refuses an invalid versionCode', () => {
    assert.match(checkVersion({ versionName: '1.0.0', versionCode: 0 }).join(), /whole number from 1/);
    assert.match(checkVersion({ versionName: '1.0.0', versionCode: 2_100_000_001 }).join(), /whole number from 1/);
  });
});
