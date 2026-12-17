import type { AnyGameModule } from '@ludexa/game-registry';
import type { GameSession } from '@ludexa/local-storage';

import { toStoredSave } from './saveStore';

/**
 * The game's own line for a saved game in progress (`GameModule.resumeLine`), for the
 * library's Resume card and the game's page (#91: "Classic · Level 2 · 3:05 · Resume
 * from start of level"). Null when the game has none or cannot read the save; the card
 * then shows the mode alone. Pure: reads nothing but the session.
 */
export function savedGameLine(game: AnyGameModule, session: GameSession): string | null {
  if (!game.resumeLine) return null;
  try {
    // The stored state is the host's envelope (game state plus play metadata); the game reads its own.
    const save = toStoredSave(session);
    return game.resumeLine({ state: save.state, saveSchemaVersion: save.saveSchemaVersion, mode: save.mode });
  } catch {
    return null;
  }
}
