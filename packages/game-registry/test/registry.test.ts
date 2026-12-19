import { describe, expect, it } from 'vitest';
import type { AnyGameModule } from '../src';
import { RegistryError, defineRegistry, getGame, listGames } from '../src';
import { tallyModule } from '@ludexa/game-test-game';
import { createGameSettings } from '@ludexa/game-sdk';
import { InMemorySettings } from '@ludexa/game-sdk/testing';

const withManifest = (patch: Record<string, unknown>): AnyGameModule => ({
  ...tallyModule,
  manifest: { ...tallyModule.manifest, ...patch } as AnyGameModule['manifest'],
});

describe('the build registry', () => {
  it('registers Solitaire, Retro Adventure and the test game', () => {
    expect(listGames().map((g) => g.manifest.id)).toEqual(['solitaire', 'retro-adventure', 'dos-games', 'doom', 'scummvm', 'test-game']);
    expect(getGame('retro-adventure')?.manifest.name).toBe('Retro Adventure');
    expect(getGame('solitaire')?.manifest.name).toBe('Solitaire');
    expect(getGame('test-game')?.manifest.name).toBe('Tally');
    expect(getGame('nope')).toBeUndefined();
  });

  it('loads the Solitaire view from the bundle', async () => {
    const view = await getGame('solitaire')!.loadView();
    expect(typeof view.default).toBe('function');
  });

  it('gives Solitaire its new-game options and its save summary', () => {
    const solitaire = getGame('solitaire')!;
    const none = createGameSettings('solitaire', new InMemorySettings());
    expect(solitaire.defaultOptions?.('draw-3', none)).toMatchObject({ drawMode: 3, scoring: 'standard' });
    expect(solitaire.defaultOptions?.('draw-1', none)).toMatchObject({ drawMode: 1 });
    expect(typeof solitaire.summarizeSave).toBe('function');
  });

  it('gives Solitaire a preferred mode and options from the player\'s settings, and its settings sheet (#26)', async () => {
    const solitaire = getGame('solitaire')!;
    const saved = createGameSettings('solitaire', new InMemorySettings({ 'game.solitaire.drawMode': 'draw-3', 'game.solitaire.scoring': 'vegas' }));
    expect(solitaire.defaultMode?.(saved)).toBe('draw-3');
    expect(solitaire.defaultOptions?.('draw-1', saved)).toMatchObject({ drawMode: 1, scoring: 'vegas' });
    const sheet = await solitaire.loadSettingsView!();
    expect(typeof sheet.default).toBe('function');
  });
});

describe('defineRegistry', () => {
  it('accepts valid modules in order', () => {
    const other = withManifest({ id: 'other-game' });
    const registry = defineRegistry([tallyModule, other]);
    expect(registry.listGames().map((g) => g.manifest.id)).toEqual(['test-game', 'other-game']);
  });

  it('rejects a duplicate id', () => {
    expect(() => defineRegistry([tallyModule, tallyModule])).toThrow(/registered twice/);
  });

  it.each([
    [{ offline: false }, /offline/],
    [{ id: 'Not Kebab' }, /manifest.id must be kebab-case/],
    [{ version: '1.0' }, /semantic version/],
    [{ saveSchemaVersion: 0 }, /saveSchemaVersion/],
    [{ modes: [] }, /manifest.modes/],
    [{ modes: [{ id: 'a', label: 'A' }, { id: 'a', label: 'B' }] }, /mode ids must be unique/],
  ])('rejects an invalid manifest %o', (patch, message) => {
    expect(() => defineRegistry([withManifest(patch)])).toThrow(RegistryError);
    expect(() => defineRegistry([withManifest(patch)])).toThrow(message);
  });

  it('requires a tile picture for every game (E06.3, #189)', () => {
    for (const game of listGames()) {
      expect(game.manifest.tile.svg.startsWith('<svg')).toBe(true);
      expect(game.manifest.tile.alt.trim().length).toBeGreaterThan(0);
    }
    expect(() => defineRegistry([withManifest({ tile: undefined })])).toThrow(/manifest.tile/);
    expect(() => defineRegistry([withManifest({ tile: { svg: '<img src=x>', alt: 'A tile' } })])).toThrow(/tile/);
    expect(() => defineRegistry([withManifest({ tile: { ...tallyModule.manifest.tile, alt: ' ' } })])).toThrow(/tile/);
    const remote = '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.test/a.png"/></svg>';
    expect(() => defineRegistry([withManifest({ tile: { svg: remote, alt: 'A tile' } })])).toThrow(/tile/);
  });

  it('rejects a theme with a failing contrast pair', () => {
    const theme = tallyModule.manifest.theme;
    const lowContrast = withManifest({ theme: { ...theme, colors: { ...theme.colors, text: '#3F4675' } } });
    expect(() => defineRegistry([lowContrast])).toThrow(/Contrast text\/ground/);
  });

  it('checks a game pack slot (E04): a kebab-case type id and a loader', () => {
    const ok = { ...tallyModule, packs: { typeId: 'retro-adventure', load: async () => ({}) } } as unknown as AnyGameModule;
    expect(() => defineRegistry([ok])).not.toThrow();
    const bad = { ...tallyModule, packs: { typeId: 'Retro Adventure' } } as unknown as AnyGameModule;
    expect(() => defineRegistry([bad])).toThrow(/packs.typeId must be a kebab-case id[\s\S]*packs.load is missing/);
  });

  it('rejects an incomplete engine and a missing view', () => {
    const broken = { ...tallyModule, engine: { ...tallyModule.engine, reduce: undefined }, loadView: undefined } as unknown as AnyGameModule;
    expect(() => defineRegistry([broken])).toThrow(/engine.reduce is missing[\s\S]*loadView is missing/);
  });
});
