import { describe, expect, it } from 'vitest';

import { BUILD_INFO_FILE, buildInfoPlugin, createBuildInfo, readGitSha } from '../../build-config/build-info';

// The stamp apps/android's copyWebBuild reads before it packages dist/ (#10).
describe('build info', () => {
  it('records the version, the build start in UTC and the commit', () => {
    const info = createBuildInfo({ version: '1.2.3', now: new Date(Date.UTC(2026, 0, 2, 3, 4, 5)), gitSha: 'a'.repeat(40) });
    expect(info).toEqual({ schema: 1, version: '1.2.3', builtAt: '2026-01-02T03:04:05.000Z', gitSha: 'a'.repeat(40) });
  });

  it('has no commit outside a Git checkout', () => {
    expect(readGitSha('/')).toBeNull();
  });

  it('is emitted by the production build only, as build-info.json', () => {
    const plugin = buildInfoPlugin(process.cwd());
    expect(plugin.apply).toBe('build');
    expect(BUILD_INFO_FILE).toBe('build-info.json');
  });
});
