import { describe, expect, it } from 'vitest';

import { gitRootOf, menuWorkingFolder } from './menu-cwd.js';

/** A fake file system: the paths that exist. */
const fs = (...paths: string[]) => {
  const set = new Set(paths);
  return (path: string) => set.has(path);
};

const CLI = '/home/op/.ludexa/app/apps/cli/dist';
const OWN = fs('/home/op/.ludexa/app/.git', '/home/op/.ludexa/app/infra/compose/.env.example');

describe('menuWorkingFolder (#130)', () => {
  it('moves the menu to the CLI checkout when the working folder has no checkout', () => {
    expect(menuWorkingFolder([], '/home/op', CLI, OWN)).toBe('/home/op/.ludexa/app');
    expect(menuWorkingFolder([], '/', CLI, OWN)).toBe('/home/op/.ludexa/app');
  });

  it('moves the menu when the working folder is a checkout without the template', () => {
    const exists = fs('/srv/other/.git', '/home/op/.ludexa/app/.git', '/home/op/.ludexa/app/infra/compose/.env.example');
    expect(menuWorkingFolder([], '/srv/other/src', CLI, exists)).toBe('/home/op/.ludexa/app');
  });

  it('leaves the menu where it is inside a Ludexa checkout', () => {
    const exists = fs('/work/ludexa/.git', '/work/ludexa/infra/compose/.env.example', '/home/op/.ludexa/app/.git');
    expect(menuWorkingFolder([], '/work/ludexa/apps', CLI, exists)).toBeUndefined();
  });

  it('never moves a subcommand', () => {
    expect(menuWorkingFolder(['deploy', 'install', '--root', 'x'], '/home/op', CLI, OWN)).toBeUndefined();
    expect(menuWorkingFolder(['--version'], '/', CLI, OWN)).toBeUndefined();
  });

  it('changes nothing when the CLI checkout has no template either', () => {
    expect(menuWorkingFolder([], '/home/op', CLI, fs('/home/op/.ludexa/app/.git'))).toBeUndefined();
    expect(menuWorkingFolder([], '/home/op', '/usr/lib/node_modules/x/dist', fs())).toBeUndefined();
  });
});

describe('gitRootOf', () => {
  it('finds the nearest .git and stops at the root', () => {
    expect(gitRootOf('/a/b/c', fs('/a/.git'))).toBe('/a');
    expect(gitRootOf('/a/b', fs())).toBeUndefined();
  });
});
