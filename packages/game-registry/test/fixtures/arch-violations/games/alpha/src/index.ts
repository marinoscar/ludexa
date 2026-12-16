// Fixture: a game importing another game, by name and by path, and the registry.
import { beta } from '@ludexa/game-beta';
import { other } from '../../beta/src/index';
import { registry } from '@ludexa/game-registry';
import { createRng } from '@ludexa/game-sdk';
export const thing = [beta, other, registry, createRng];
