#!/usr/bin/env node
// The Android version only moves forward (#12; docs/runbooks/android-release.md, "Versions").
//
//   node scripts/ci/check-android-version.mjs [<base git ref>]
//
// apps/android/version.properties is the one source of the APK's versionName and versionCode
// (`ludexa android version --bump` changes both). Compared with the same file at <base ref>
// (the pull request's base, or the commit before a push), this fails when:
//   - versionCode is not a whole number from 1 to 2100000000 (Android's and Gradle's range);
//   - versionCode went down (a phone with the newer build could never take the next release);
//   - versionName changed while versionCode stayed the same (two builds one code apart in name only).
// With no base ref, or a base without the file, it only checks the current file.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION_FILE = 'apps/android/version.properties';
export const MAX_VERSION_CODE = 2_100_000_000;

/** `versionName` and `versionCode` of a .properties text. */
export function parseVersion(text) {
  const value = (key) => new RegExp(`^\\s*${key}\\s*[=:]\\s*(.*?)\\s*$`, 'm').exec(text)?.[1];
  const raw = value('versionCode');
  const code = raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : NaN;
  return { versionName: value('versionName') ?? null, versionCode: code };
}

/** @returns {string[]} the problems; empty when `current` is a valid step forward from `base`. */
export function checkVersion(current, base) {
  const problems = [];
  if (!Number.isInteger(current.versionCode) || current.versionCode < 1 || current.versionCode > MAX_VERSION_CODE) {
    problems.push(`versionCode must be a whole number from 1 to ${MAX_VERSION_CODE} (got ${current.versionCode})`);
  }
  if (!current.versionName) problems.push('versionName is missing');
  if (base && Number.isInteger(base.versionCode) && Number.isInteger(current.versionCode)) {
    if (current.versionCode < base.versionCode) {
      problems.push(`versionCode went down (${base.versionCode} → ${current.versionCode}): installed phones could never update again`);
    } else if (current.versionCode === base.versionCode && current.versionName !== base.versionName) {
      problems.push(`versionName changed (${base.versionName} → ${current.versionName}) but versionCode did not: run \`ludexa android version --set ${current.versionName}\``);
    }
  }
  return problems;
}

function fileAt(ref) {
  try {
    return execFileSync('git', ['show', `${ref}:${VERSION_FILE}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return undefined;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ref = process.argv[2]?.trim();
  const current = parseVersion(readFileSync(VERSION_FILE, 'utf8'));
  const baseText = ref && !/^0+$/.test(ref) ? fileAt(ref) : undefined;
  const base = baseText === undefined ? undefined : parseVersion(baseText);
  const problems = checkVersion(current, base);
  const from = base ? `${base.versionName} (${base.versionCode}) at ${ref}` : 'no base';
  if (problems.length > 0) {
    console.error(`check-android-version: ${current.versionName} (${current.versionCode}), from ${from}`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`check-android-version: ok, ${current.versionName} (${current.versionCode}), from ${from}`);
}
