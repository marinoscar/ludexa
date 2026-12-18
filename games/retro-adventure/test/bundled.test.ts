import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { PRACTICE_PACK_URLS } from '../src/content/bundled';
import { readBundledAsset } from '../src/runtime/local-asset';

const require = createRequire(import.meta.url);

describe('bundled practice pack', () => {
  it('has a build URL for every file its manifest lists, and nothing else', () => {
    const manifest = JSON.parse(readFileSync(require.resolve('../fixtures/pack-original/pack.json'), 'utf8')) as { files: { path: string }[] };
    expect(Object.keys(PRACTICE_PACK_URLS).sort()).toEqual(manifest.files.map((f) => f.path).sort());
  });

  it('decodes an inlined base64 data URL without a request', async () => {
    expect([...(await readBundledAsset('data:application/json;base64,e30='))]).toEqual([123, 125]);
    await expect(readBundledAsset('https://cdn.example.test/a.png')).rejects.toMatchObject({ code: 'not_local' });
  });
});
