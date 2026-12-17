import { mkdirSync, mkdtempSync, readFileSync, truncateSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { resetCliForTests } from '@marinoscar/platform-cli/testing';
import { Command } from 'commander';
import { beforeAll, describe, expect, it } from 'vitest';

import { APP_CLI_OPTIONS } from './app.js';
import { MAX_APK_BYTES, buildWeb, findRepoRoot, ludexaAndroidCommand, reportApkSize, setup, type AndroidCliDeps } from './android.js';

/** A throwaway checkout: apps/android and apps/web/package.json. */
function fakeRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'ludexa-cli-android-'));
  mkdirSync(join(root, 'apps', 'android'), { recursive: true });
  mkdirSync(join(root, 'apps', 'web'), { recursive: true });
  writeFileSync(join(root, 'apps', 'web', 'package.json'), '{}');
  return root;
}

type Call = { command: string; args: readonly string[]; cwd: string };

function fakeDeps(root: string, answers: (call: Call) => { code: number; stdout?: string } = () => ({ code: 0 }), env: NodeJS.ProcessEnv = {}) {
  const calls: Call[] = [];
  const lines: string[] = [];
  const deps: AndroidCliDeps = {
    run: async (command, args, options) => {
      const call = { command, args, cwd: options.cwd };
      calls.push(call);
      const answer = answers(call);
      return { code: answer.code, stdout: answer.stdout ?? '' };
    },
    env,
    cwd: join(root, 'apps', 'android'),
    self: ['node', '/cli.js'],
    log: (line) => lines.push(line),
  };
  return { deps, calls, lines };
}

/** The group on a bare program, with the platform's build and release actions replaced by spies. */
function program(deps: AndroidCliDeps) {
  const prog = new Command().exitOverride();
  ludexaAndroidCommand(deps)(prog);
  const android = prog.commands.find((c) => c.name() === 'android')!;
  const ran: string[] = [];
  for (const name of ['build', 'release']) android.commands.find((c) => c.name() === name)!.action(() => void ran.push(name));
  return { prog, android, ran };
}

describe('ludexa android', () => {
  beforeAll(async () => {
    // The platform's commands read the CLI identity (~/.ludexa, LUDEXA_*): set it as the CLI does.
    resetCliForTests();
    (await import('@marinoscar/platform-cli')).setCliIdentity(APP_CLI_OPTIONS.identity, APP_CLI_OPTIONS.version);
  });

  it("is EAB's group plus setup, with --skip-web-build on build and release", () => {
    const { android } = program(fakeDeps(fakeRepo()).deps);
    const names = android.commands.map((c) => c.name());
    expect(names).toEqual(expect.arrayContaining(['doctor', 'keystore', 'version', 'build', 'publish', 'release', 'releases', 'setup']));
    for (const name of ['build', 'release']) {
      expect(android.commands.find((c) => c.name() === name)!.options.map((o) => o.long)).toContain('--skip-web-build');
    }
  });

  it('builds the web app before the APK (the bundled runtime), from the repository root', async () => {
    const root = fakeRepo();
    const { deps, calls } = fakeDeps(root);
    const { prog, ran } = program(deps);
    await prog.parseAsync(['android', 'build', '--debug'], { from: 'user' });
    expect(calls).toEqual([{ command: expect.stringMatching(/^npm/), args: ['run', 'build', '--workspace=web'], cwd: root }]);
    expect(ran).toEqual(['build']);
  });

  it('skips the web build with --skip-web-build', async () => {
    const { deps, calls } = fakeDeps(fakeRepo());
    const { prog, ran } = program(deps);
    await prog.parseAsync(['android', 'release', '--skip-web-build'], { from: 'user' });
    expect(calls).toEqual([]);
    expect(ran).toEqual(['release']);
  });

  it('stops before Gradle when the web build fails', async () => {
    const { deps } = fakeDeps(fakeRepo(), () => ({ code: 2 }));
    const { prog, ran } = program(deps);
    await expect(prog.parseAsync(['android', 'build'], { from: 'user' })).rejects.toThrow(/web build failed \(exit 2\)/);
    expect(ran).toEqual([]);
  });

  it('refuses to run outside the repository', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'ludexa-cli-outside-'));
    const { deps } = fakeDeps(outside);
    await expect(buildWeb({ ...deps, cwd: outside })).rejects.toThrow(/inside the repository/);
  });
});

describe('findRepoRoot', () => {
  it('searches upward, or takes LUDEXA_REPO_ROOT', () => {
    const root = fakeRepo();
    expect(findRepoRoot(join(root, 'apps', 'android'), {})).toBe(root);
    expect(findRepoRoot(tmpdir(), { LUDEXA_REPO_ROOT: root })).toBe(root);
    expect(findRepoRoot(root, { LUDEXA_REPO_ROOT: tmpdir() })).toBeUndefined();
  });
});

describe('reportApkSize', () => {
  it("reports the newest APK against EAB's 150 MiB limit", () => {
    const root = fakeRepo();
    mkdirSync(join(root, 'dist', 'android'), { recursive: true });
    const apk = join(root, 'dist', 'android', 'ludexa-android-0.1.0.apk');
    writeFileSync(apk, '');
    truncateSync(apk, 3 * 1024 * 1024);
    const lines: string[] = [];
    expect(reportApkSize(root, (l) => lines.push(l))).toEqual({ path: apk, sizeBytes: 3 * 1024 * 1024 });
    expect(lines).toEqual(["APK size: 3.00 MiB of the server's 150.00 MiB upload limit (2.0%)."]);
  });

  it('fails an APK over the limit', () => {
    const root = fakeRepo();
    mkdirSync(join(root, 'dist', 'android'), { recursive: true });
    const apk = join(root, 'dist', 'android', 'big.apk');
    writeFileSync(apk, '');
    truncateSync(apk, MAX_APK_BYTES + 1);
    expect(() => reportApkSize(root, () => undefined)).toThrow(/over the 150\.00 MiB upload limit/);
  });
});

describe('setup', () => {
  const doctorJson = (keystore: string) => JSON.stringify({ sdk: { root: '/sdk/example', exists: true }, checks: [{ id: 'keystore', status: keystore }] });

  it("runs EAB's doctor --fix, points Gradle at the SDK and names the missing key", async () => {
    const root = fakeRepo();
    const { deps, calls, lines } = fakeDeps(root, (call) => (call.args.includes('--json') ? { code: 1, stdout: doctorJson('fail') } : { code: 0 }));
    await expect(setup(deps, {})).rejects.toThrow(/still reports a failing check/);
    expect(calls.map((c) => c.args.join(' '))).toEqual(['/cli.js android doctor --fix', '/cli.js android doctor --json']);
    expect(readFileSync(join(root, 'apps', 'android', 'local.properties'), 'utf8')).toContain('sdk.dir=/sdk/example');
    expect(lines.join('\n')).toMatch(/keystore init/);
  });

  it('leaves local.properties alone when ANDROID_HOME names the SDK, and passes when every check does', async () => {
    const root = fakeRepo();
    const { deps, lines } = fakeDeps(root, (call) => (call.args.includes('--json') ? { code: 0, stdout: doctorJson('ok') } : { code: 0 }), { ANDROID_HOME: '/sdk/example' });
    await setup(deps, {});
    expect(existsSync(join(root, 'apps', 'android', 'local.properties'))).toBe(false);
    expect(lines).toEqual(['Android toolchain ready.']);
  });

  it('only prints the plan with --dry-run', async () => {
    const { deps, calls } = fakeDeps(fakeRepo());
    await setup(deps, { dryRun: true });
    expect(calls.map((c) => c.args.join(' '))).toEqual(['/cli.js android doctor --fix --dry-run']);
  });
});
