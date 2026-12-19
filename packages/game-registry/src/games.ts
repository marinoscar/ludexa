/**
 * The games bundled into this build. Every module is imported statically, so
 * the bundler puts it in the web bundle, the APK and the precache; only views
 * load lazily (`loadView`). To add a game: one import and one array entry.
 */
import dosGames from '@ludexa/game-dos-games';
import doom from '@ludexa/game-doom';
import scummvm from '@ludexa/game-scummvm';
import retroAdventure from '@ludexa/game-retro-adventure';
import solitaire from '@ludexa/game-solitaire';
import testGame from '@ludexa/game-test-game';
import type { AnyGameModule } from './define';

export const GAME_MODULES: readonly AnyGameModule[] = [solitaire, retroAdventure, dosGames, doom, scummvm, testGame];
