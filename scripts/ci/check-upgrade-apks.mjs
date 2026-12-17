#!/usr/bin/env node
// OFF-07's build-side checks (#12): the two signed release APKs an upgrade test installs are a
// real upgrade pair, and every release APK fits the server's upload limit.
//
//   node scripts/ci/check-upgrade-apks.mjs <previous.apk> <newer.apk> [--report <file.json>]
//
// Reads each APK with the Android SDK's own tools (aapt2 dump badging, apksigner verify
// --print-certs; ANDROID_HOME or ANDROID_SDK_ROOT, the newest build-tools) and fails when:
//   - an APK is not signed (apksigner does not verify it) or is signed by a debug key;
//   - the application ids differ (Android would install a second app, not an update);
//   - the signing certificates differ (Android refuses the update: the data stays with the old key);
//   - the newer versionCode is not strictly greater (Android refuses a downgrade or a same-code
//     reinstall over a published release; EAB's server refuses it too);
//   - an APK is larger than EAB's upload limit (MAX_APK_BYTES, 150 MiB).
// Prints a summary of both, and writes it as JSON with --report (the size is tracked per release).
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { MAX_APK_BYTES } from '@marinoscar/platform-contract/android-app';

export { MAX_APK_BYTES };

/** The subject of the SDK's debug key (`~/.android/debug.keystore`). */
const DEBUG_DN = /CN=Android Debug\b/;

/** `package: name='…' versionCode='…' versionName='…'` from `aapt2 dump badging`. */
export function parseBadging(output) {
  const line = output.split('\n').find((l) => l.startsWith('package:')) ?? '';
  const attr = (name) => new RegExp(`\\b${name}='([^']*)'`).exec(line)?.[1];
  const versionCode = Number(attr('versionCode'));
  return {
    packageName: attr('name') ?? null,
    versionCode: Number.isInteger(versionCode) && versionCode > 0 ? versionCode : null,
    versionName: attr('versionName') ?? null,
  };
}

/**
 * The first signer's SHA-256 digest and subject from `apksigner verify --print-certs`. Older
 * build-tools print `Signer #1 certificate …`, 37 prints `V3.0 Signer: certificate …`, and a
 * rotated key `Signer (minSdkVersion=…) certificate …`: the first certificate line of any form.
 */
export function parseSigner(output) {
  return {
    sha256: /^[^\n]*\bSigner\b[^\n]*?certificate SHA-256 digest:\s*([0-9a-f]{64})\s*$/im.exec(output)?.[1]?.toLowerCase() ?? null,
    dn: /^[^\n]*\bSigner\b[^\n]*?certificate DN:\s*(.+)$/m.exec(output)?.[1]?.trim() ?? null,
  };
}

/**
 * The problems with an upgrade pair; empty when `next` installs over `previous` as an update.
 *
 * @param {{ path: string, packageName: string|null, versionCode: number|null, versionName: string|null, sha256: string|null, dn: string|null, verified: boolean, sizeBytes: number }} previous
 * @param {typeof previous} next
 * @returns {string[]}
 */
export function checkUpgradePair(previous, next, maxBytes = MAX_APK_BYTES) {
  const problems = [];
  for (const [label, apk] of [
    ['previous', previous],
    ['newer', next],
  ]) {
    if (!apk.verified || apk.sha256 === null) {
      problems.push(`the ${label} APK (${apk.path}) is not signed: apksigner did not verify it${apk.verifyError ? ` (${apk.verifyError})` : ''}`);
    }
    else if (apk.dn !== null && DEBUG_DN.test(apk.dn)) problems.push(`the ${label} APK (${apk.path}) is signed with the SDK's debug key, not a release key`);
    if (apk.packageName === null || apk.versionCode === null) problems.push(`the ${label} APK (${apk.path}) has no readable application id or versionCode`);
    if (apk.sizeBytes > maxBytes) {
      problems.push(`the ${label} APK is ${formatMiB(apk.sizeBytes)}, over the server's upload limit of ${formatMiB(maxBytes)}`);
    }
  }
  if (previous.packageName !== null && next.packageName !== null && previous.packageName !== next.packageName) {
    problems.push(`the application ids differ (${previous.packageName} → ${next.packageName}): Android would install a second app, not an update`);
  }
  if (previous.sha256 !== null && next.sha256 !== null && previous.sha256 !== next.sha256) {
    problems.push(`the signing certificates differ (${previous.sha256} → ${next.sha256}): Android refuses the update`);
  }
  if (previous.versionCode !== null && next.versionCode !== null && next.versionCode <= previous.versionCode) {
    problems.push(`the versionCode does not increase (${previous.versionCode} → ${next.versionCode}): Android refuses a downgrade`);
  }
  return problems;
}

export function formatMiB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

/** The newest `build-tools/<version>` directory of the SDK. */
export function buildToolsDir(env = process.env) {
  const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT;
  if (!sdk) throw new Error('Set ANDROID_HOME (or ANDROID_SDK_ROOT) to the Android SDK.');
  const root = join(sdk, 'build-tools');
  const versions = existsSync(root)
    ? readdirSync(root).filter((v) => /^\d+(\.\d+)*/.test(v) && existsSync(join(root, v, 'aapt2')) && existsSync(join(root, v, 'apksigner')))
    : [];
  if (versions.length === 0) throw new Error(`No build-tools in ${root}.`);
  versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return join(root, versions.at(-1));
}

/** Reads one APK with aapt2 and apksigner. */
export function inspectApk(path, tools = buildToolsDir()) {
  const badging = parseBadging(execFileSync(join(tools, 'aapt2'), ['dump', 'badging', path], { encoding: 'utf8' }));
  let signer = { sha256: null, dn: null };
  let verified = false;
  let verifyError = null;
  try {
    const out = execFileSync(join(tools, 'apksigner'), ['verify', '--print-certs', path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    signer = parseSigner(out);
    verified = true;
    if (signer.sha256 === null) verifyError = `no certificate digest in apksigner's output: ${out.trim().split('\n').slice(0, 4).join(' | ')}`;
  } catch (error) {
    verifyError = String(error.stderr || error.stdout || error.message).trim().split('\n').slice(0, 5).join(' | ');
  }
  return { path, ...badging, ...signer, verified, verifyError, sizeBytes: statSync(path).size };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const reportAt = args.indexOf('--report');
  const report = reportAt >= 0 ? args.splice(reportAt, 2)[1] : undefined;
  if (args.length !== 2) {
    console.error('usage: node scripts/ci/check-upgrade-apks.mjs <previous.apk> <newer.apk> [--report <file.json>]');
    process.exit(2);
  }
  const tools = buildToolsDir();
  console.log(`build-tools: ${tools}`);
  const [previous, next] = args.map((p) => inspectApk(resolve(p), tools));
  for (const [label, apk] of [
    ['previous', previous],
    ['newer', next],
  ]) {
    console.log(
      `${label}: ${apk.packageName} ${apk.versionName} (${apk.versionCode}), ${formatMiB(apk.sizeBytes)} of ${formatMiB(MAX_APK_BYTES)}, signer ${apk.sha256 ?? 'none'}${apk.dn ? ` (${apk.dn})` : ''}`,
    );
  }
  if (report) writeFileSync(report, `${JSON.stringify({ maxApkBytes: MAX_APK_BYTES, previous, newer: next }, null, 2)}\n`);
  const problems = checkUpgradePair(previous, next);
  if (problems.length > 0) {
    console.error(`check-upgrade-apks: ${problems.length} problem(s)`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log('check-upgrade-apks: ok, the newer APK installs over the previous one as an update (same application id and key, higher versionCode)');
}
