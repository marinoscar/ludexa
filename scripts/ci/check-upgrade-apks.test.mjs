// node --test scripts/ci/check-upgrade-apks.test.mjs
// #12: an upgrade pair is the same app, the same key, a higher versionCode, under the size limit.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { MAX_APK_BYTES, checkUpgradePair, parseBadging, parseSigner } from './check-upgrade-apks.mjs';

const KEY_A = 'a'.repeat(64);
const KEY_B = 'b'.repeat(64);
const apk = (overrides = {}) => ({
  path: 'x.apk',
  packageName: 'cr.marin.ludexa',
  versionCode: 1,
  versionName: '0.1.0',
  sha256: KEY_A,
  dn: 'CN=Ludexa CI throwaway',
  verified: true,
  sizeBytes: 2_000_000,
  ...overrides,
});

describe('parsers', () => {
  it('reads aapt2 badging', () => {
    const out = "package: name='cr.marin.ludexa' versionCode='42' versionName='1.2.3' platformBuildVersionName='15'\nsdkVersion:'26'\n";
    assert.deepEqual(parseBadging(out), { packageName: 'cr.marin.ludexa', versionCode: 42, versionName: '1.2.3' });
    assert.deepEqual(parseBadging('nothing'), { packageName: null, versionCode: null, versionName: null });
  });

  it('reads apksigner certificates', () => {
    const out = `Signer #1 certificate DN: CN=Ludexa CI throwaway\nSigner #1 certificate SHA-256 digest: ${KEY_A.toUpperCase()}\n`;
    assert.deepEqual(parseSigner(out), { sha256: KEY_A, dn: 'CN=Ludexa CI throwaway' });
    const newer = `Signer (minSdkVersion=24, maxSdkVersion=2147483647) certificate DN: CN=Ludexa CI throwaway\nSigner (minSdkVersion=24, maxSdkVersion=2147483647) certificate SHA-256 digest: ${KEY_A}\n`;
    assert.deepEqual(parseSigner(newer), { sha256: KEY_A, dn: 'CN=Ludexa CI throwaway' });
    const v37 = `V3.0 Signer: certificate DN: CN=Ludexa CI throwaway\nV3.0 Signer: certificate SHA-256 digest: ${KEY_A}\nV3.0 Signer: certificate SHA-1 digest: ${'c'.repeat(40)}\n`;
    assert.deepEqual(parseSigner(v37), { sha256: KEY_A, dn: 'CN=Ludexa CI throwaway' });
    assert.deepEqual(parseSigner('WARNING: nothing'), { sha256: null, dn: null });
  });
});

describe('checkUpgradePair', () => {
  it('accepts the same app and key with a higher versionCode', () => {
    assert.deepEqual(checkUpgradePair(apk(), apk({ versionCode: 2 })), []);
  });

  it('refuses a versionCode that does not increase', () => {
    assert.match(checkUpgradePair(apk({ versionCode: 3 }), apk({ versionCode: 3 })).join('\n'), /versionCode does not increase \(3 → 3\)/);
    assert.match(checkUpgradePair(apk({ versionCode: 3 }), apk({ versionCode: 2 })).join('\n'), /downgrade/);
  });

  it('refuses another signing key', () => {
    assert.match(checkUpgradePair(apk(), apk({ versionCode: 2, sha256: KEY_B })).join('\n'), /signing certificates differ/);
  });

  it('refuses another application id', () => {
    assert.match(checkUpgradePair(apk(), apk({ versionCode: 2, packageName: 'com.other.app' })).join('\n'), /application ids differ/);
  });

  it('refuses an unsigned or debug-signed APK', () => {
    assert.match(checkUpgradePair(apk({ verified: false, sha256: null }), apk({ versionCode: 2 })).join('\n'), /previous APK .* is not signed/);
    assert.match(checkUpgradePair(apk(), apk({ versionCode: 2, dn: 'C=US, O=Android, CN=Android Debug' })).join('\n'), /debug key/);
  });

  it('refuses an APK over the 150 MiB upload limit', () => {
    assert.equal(MAX_APK_BYTES, 150 * 1024 * 1024);
    assert.match(checkUpgradePair(apk(), apk({ versionCode: 2, sizeBytes: MAX_APK_BYTES + 1 })).join('\n'), /over the server's upload limit of 150\.00 MiB/);
    assert.deepEqual(checkUpgradePair(apk(), apk({ versionCode: 2, sizeBytes: MAX_APK_BYTES })), []);
  });
});
