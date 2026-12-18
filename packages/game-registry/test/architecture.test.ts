import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkArchitecture } from './architecture/check-imports';

const here = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = join(here, '../../..');

describe('dependency rules (VISION §5.1)', () => {
  it('the repository has no forbidden import', () => {
    expect(checkArchitecture(repoRoot)).toEqual([]);
  });

  it('the checker reports every forbidden import in a fixture tree', () => {
    const found = checkArchitecture(join(here, 'fixtures/arch-violations'));
    const pairs = found.map((v) => `${v.file} | ${v.specifier} | ${v.rule}`).sort();
    expect(pairs).toEqual(
      [
        'games/alpha/src/index.ts | ../../beta/src/index | games do not import each other',
        'games/alpha/src/index.ts | @ludexa/game-beta | games do not import each other',
        'games/alpha/src/index.ts | @ludexa/game-registry | a game never imports the registry',
        'games/beta/src/index.ts | new WebSocket | no network call',
        'games/retro-adventure/src/runtime/local-asset.ts | new WebSocket | no network call',
        'games/retro-adventure/src/view/remote.ts | fetch( | no network call',
        'packages/game-sdk/src/bad.ts | ../../../apps/web/src/bridge | no import from apps/',
        'packages/game-sdk/src/bad.ts | ../../../apps/web/src/bridge | the SDK imports nothing outside itself by path',
        'packages/game-sdk/src/bad.ts | ../../../games/alpha/src/index | the SDK imports nothing outside itself by path',
        'packages/game-sdk/src/bad.ts | @app/shared | no app package',
        'packages/game-sdk/src/bad.ts | @capacitor/core | no Android code',
        'packages/game-sdk/src/bad.ts | @ludexa/game-solitaire | the SDK imports no Ludexa package or game',
        'packages/game-sdk/src/bad.ts | @marinoscar/platform-web | no platform or API client package',
        'packages/game-sdk/src/bad.ts | axios | no HTTP client',
        'packages/game-sdk/src/bad.ts | fetch( | no network call',
      ].sort(),
    );
  });

  it('allows the SDK, shared game UI, own files and bundled libraries; ignores words in comments and strings', () => {
    expect(checkArchitecture(join(here, 'fixtures/arch-clean'))).toEqual([]);
  });
});
