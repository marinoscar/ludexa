// `ludexa android`: EAB's Android command group (@marinoscar/platform-cli/android: doctor,
// keystore, version, build, publish, release, releases) with Ludexa's bundled-runtime build
// step, and `setup`. Runbook: docs/runbooks/android-release.md.
//
// Ludexa's APK packages the web app's production build (apps/android, #10): `build` and
// `release` therefore build the web app first (`npm run build --workspace=web`), unless
// `--skip-web-build`; the Gradle build still refuses a missing or stale web build. Nothing here
// needs a server or a sign-in: only `publish`, `release` and `releases` talk to one.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { ANDROID_IDENTITY_SOURCE, CLI_NAME } from '@app/shared';
import { androidCommand } from '@marinoscar/platform-cli/android';
import type { CliCommandRegistration } from '@marinoscar/platform-cli/core';
import type { Command } from 'commander';

/** EAB's upload limit for one APK (`MAX_APK_BYTES` of @marinoscar/platform-contract/android-app). */
export const MAX_APK_BYTES = 150 * 1024 * 1024;

/** What the Ludexa additions run; tests replace it. */
export interface AndroidCliDeps {
  /** Runs a command to completion, streaming its output; resolves to its exit code. */
  run(command: string, args: readonly string[], options: { cwd: string; capture?: boolean }): Promise<{ code: number; stdout: string }>;
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
  /** How to call this CLI again (`setup` runs `android doctor` through it). */
  readonly self: readonly string[];
  log(line: string): void;
}

export const defaultAndroidCliDeps = (): AndroidCliDeps => ({
  run: (command, args, options) =>
    new Promise((done, fail) => {
      const child = spawn(command, [...args], {
        cwd: options.cwd,
        stdio: options.capture === true ? ['inherit', 'pipe', 'inherit'] : 'inherit',
      });
      let stdout = '';
      child.stdout?.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });
      child.on('error', fail);
      child.on('close', (code) => done({ code: code ?? 1, stdout }));
    }),
  env: process.env,
  cwd: process.cwd(),
  self: [process.execPath, ...(process.argv[1] !== undefined ? [process.argv[1]] : [])],
  log: (line) => process.stderr.write(`${line}\n`),
});

/** `LUDEXA_REPO_ROOT` (the platform's `<PREFIX>REPO_ROOT`), else the nearest ancestor holding apps/android and apps/web. */
export function findRepoRoot(cwd: string, env: NodeJS.ProcessEnv): string | undefined {
  const isRoot = (dir: string) => existsSync(join(dir, 'apps', 'android')) && existsSync(join(dir, 'apps', 'web', 'package.json'));
  const explicit = env[`${CLI_NAME.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_REPO_ROOT`]?.trim();
  if (explicit) return isRoot(resolve(explicit)) ? resolve(explicit) : undefined;
  let dir = resolve(cwd);
  for (;;) {
    if (isRoot(dir)) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function requireRoot(deps: AndroidCliDeps): string {
  const root = findRepoRoot(deps.cwd, deps.env);
  if (root === undefined) throw new Error(`Run \`${CLI_NAME} android\` inside the repository (apps/android and apps/web), or set ${CLI_NAME.toUpperCase()}_REPO_ROOT.`);
  return root;
}

/** The bundled-runtime build step: the web app's production build, which the APK packages. */
export async function buildWeb(deps: AndroidCliDeps): Promise<void> {
  const root = requireRoot(deps);
  deps.log('Building the web app the APK packages (npm run build --workspace=web)…');
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const { code } = await deps.run(npm, ['run', 'build', '--workspace=web'], { cwd: root });
  if (code !== 0) throw new Error(`The web build failed (exit ${code}); the APK was not built.`);
}

/** The newest APK in dist/android, with its size against the upload limit. */
export function reportApkSize(root: string, log: (line: string) => void): { path: string; sizeBytes: number } | undefined {
  const dist = join(root, 'dist', 'android');
  if (!existsSync(dist)) return undefined;
  const newest = readdirSync(dist)
    .filter((name) => name.endsWith('.apk'))
    .map((name) => ({ path: join(dist, name), sizeBytes: statSync(join(dist, name)).size, mtime: statSync(join(dist, name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)[0];
  if (newest === undefined) return undefined;
  const mib = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  log(`APK size: ${mib(newest.sizeBytes)} of the server's ${mib(MAX_APK_BYTES)} upload limit (${((newest.sizeBytes / MAX_APK_BYTES) * 100).toFixed(1)}%).`);
  if (newest.sizeBytes > MAX_APK_BYTES) throw new Error(`${newest.path} is over the ${mib(MAX_APK_BYTES)} upload limit: the server would refuse it (413 RELEASE_TOO_LARGE).`);
  return { path: newest.path, sizeBytes: newest.sizeBytes };
}

/**
 * `setup`: the toolchain (EAB's `android doctor --fix`: SDK command-line tools, licences,
 * platform and build-tools; never a JDK), then `apps/android/local.properties` pointing Gradle
 * at that SDK when neither ANDROID_HOME nor the file names one, then the doctor's report. It
 * never creates the release key: that is a deliberate, one-time act (`keystore init`).
 */
export async function setup(deps: AndroidCliDeps, options: { dryRun?: boolean }): Promise<void> {
  const root = requireRoot(deps);
  const doctor = (args: string[], capture = false) => deps.run(deps.self[0]!, [...deps.self.slice(1), 'android', 'doctor', ...args], { cwd: root, capture });
  const fixed = await doctor(['--fix', ...(options.dryRun === true ? ['--dry-run'] : [])]);
  if (options.dryRun === true) return;
  const report = await doctor(['--json'], true);
  let parsed: { sdk?: { root?: string; exists?: boolean }; checks?: { id: string; status: string }[] } = {};
  try {
    parsed = JSON.parse(report.stdout) as typeof parsed;
  } catch {
    // The doctor printed no JSON; its own output already said why.
  }
  const localProperties = join(root, 'apps', 'android', 'local.properties');
  const sdkRoot = parsed.sdk?.root;
  if (!deps.env.ANDROID_HOME && !deps.env.ANDROID_SDK_ROOT && !existsSync(localProperties) && sdkRoot && parsed.sdk?.exists !== false) {
    writeFileSync(localProperties, `# Written by \`${CLI_NAME} android setup\` (not committed).\nsdk.dir=${sdkRoot.replace(/\\/g, '\\\\')}\n`);
    deps.log(`Wrote ${localProperties} (sdk.dir=${sdkRoot}): ./gradlew finds the SDK.`);
  }
  const keystore = parsed.checks?.find((check) => check.id === 'keystore');
  if (keystore !== undefined && keystore.status !== 'ok') {
    deps.log(`No release key yet. A debug build needs none (\`${CLI_NAME} android build --debug\`); for a release run \`${CLI_NAME} android keystore init\` once and back it up.`);
  }
  if (fixed.code !== 0 || report.code !== 0) throw new Error(`\`${CLI_NAME} android doctor\` still reports a failing check (above).`);
  deps.log('Android toolchain ready.');
}

function sub(group: Command, name: string): Command {
  const found = group.commands.find((command) => command.name() === name);
  if (found === undefined) throw new Error(`The platform's android group has no \`${name}\` command.`);
  return found;
}

/**
 * The `android` group for `createCli({ extraCommands })`: EAB's group plus the bundled-runtime
 * build step on `build` and `release`, the APK size line after `build`, and `setup`.
 */
export function ludexaAndroidCommand(deps: AndroidCliDeps = defaultAndroidCliDeps()): CliCommandRegistration {
  const platform = androidCommand({ identity: ANDROID_IDENTITY_SOURCE });
  return (program) => {
    platform(program);
    const android = sub(program, 'android');
    android.description('Build, sign and publish the Android app (the APK bundles the web app; play never needs a server)');
    for (const name of ['build', 'release']) {
      sub(android, name)
        .option('--skip-web-build', 'Package the existing apps/web/dist (the Android build still refuses a missing or stale one)')
        .hook('preAction', async (command) => {
          if (command.opts<{ skipWebBuild?: boolean }>().skipWebBuild !== true) await buildWeb(deps);
        });
    }
    sub(android, 'build').hook('postAction', () => {
      reportApkSize(requireRoot(deps), deps.log);
    });
    android
      .command('setup')
      .description('Install the Android SDK pieces (doctor --fix), point Gradle at them, and report what is left')
      .option('--dry-run', 'Print the plan and execute nothing')
      .action(async (options: { dryRun?: boolean }) => setup(deps, options));
  };
}
