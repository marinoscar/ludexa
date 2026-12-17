import { describe, expect, it } from 'vitest';

import { join } from 'node:path';

import { listGames } from '@ludexa/game-registry';

import {
  BUILD_INFO_FILE,
  WEB_SHELL,
  buildInfoPlugin,
  createBuildInfo,
  parseRegisteredGames,
  readGitSha,
  readRegisteredGames,
} from '../../build-config/build-info';

// The stamp apps/android's copyWebBuild reads before it packages dist/ (#10).
describe('build info', () => {
  it('records the version, the build start in UTC and the commit', () => {
    const info = createBuildInfo({
      version: '1.2.3',
      now: new Date(Date.UTC(2026, 0, 2, 3, 4, 5)),
      gitSha: 'a'.repeat(40),
      games: ['game-a'],
      shell: 'starter',
    });
    expect(info).toEqual({
      schema: 1,
      version: '1.2.3',
      builtAt: '2026-01-02T03:04:05.000Z',
      gitSha: 'a'.repeat(40),
      games: ['game-a'],
      shell: 'starter',
    });
  });

  it('has no commit outside a Git checkout', () => {
    expect(readGitSha('/')).toBeNull();
  });

  it('is emitted by the production build only, as build-info.json', () => {
    const plugin = buildInfoPlugin(process.cwd());
    expect(plugin.apply).toBe('build');
    expect(BUILD_INFO_FILE).toBe('build-info.json');
  });

  // The Android offline acceptance tests (#11, OFF-02) start every game the stamp lists.
  it('lists exactly the games the registry registers, in order', () => {
    const repoRoot = join(process.cwd(), '..', '..');
    expect(readRegisteredGames(repoRoot)).toEqual(listGames().map((game) => game.manifest.id));
    expect(readRegisteredGames(repoRoot).length).toBeGreaterThan(0);
  });

  it('reads the registration order and refuses a binding it cannot name', () => {
    const source = [
      "import beta from '@ludexa/game-beta';",
      "import alpha from '@ludexa/game-alpha-two';",
      "import type { AnyGameModule } from './define';",
      'export const GAME_MODULES: readonly AnyGameModule[] = [alpha, beta];',
    ].join('\n');
    expect(parseRegisteredGames(source)).toEqual(['alpha-two', 'beta']);
    expect(() => parseRegisteredGames(source.replace('[alpha, beta]', '[alpha, gamma]'))).toThrow(/gamma/);
    expect(() => parseRegisteredGames('export const x = 1;')).toThrow(/GAME_MODULES/);
  });

  it('names the shell the web app mounts', () => {
    expect(['starter', 'ludexa']).toContain(WEB_SHELL);
  });
});
