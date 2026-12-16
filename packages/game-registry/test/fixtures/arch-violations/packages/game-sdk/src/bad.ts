// Fixture: every import here breaks a rule. Never compiled.
import { solitaire } from '@ludexa/game-solitaire';
import { api } from '@marinoscar/platform-web';
import axios from 'axios';
import { shared } from '@app/shared';
import { Bridge } from '../../../apps/web/src/bridge';
export const lazy = () => import('@capacitor/core');
export { thing } from '../../../games/alpha/src/index';
export const load = () => fetch('/api/saves');
void [solitaire, api, axios, shared, Bridge];
