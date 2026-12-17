import { describe, expect, it } from 'vitest';
import { playPath } from '../services/sessions';

describe('playPath', () => {
  it('names the game and the mode', () => {
    expect(playPath('retro-adventure')).toBe('/play/retro-adventure');
    expect(playPath('retro-adventure', 'classic')).toBe('/play/retro-adventure?mode=classic');
  });

  it('carries a new game the player already confirmed on the game’s page (#93), only with a mode', () => {
    expect(playPath('retro-adventure', 'classic', true)).toBe('/play/retro-adventure?mode=classic&new=1');
    expect(playPath('retro-adventure', undefined, true)).toBe('/play/retro-adventure');
  });
});
