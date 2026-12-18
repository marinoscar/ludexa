/**
 * The controls guide (#95): what each move is on the player's own device and
 * bindings, for the Help panel's diagram and the training room's lessons. Pure:
 * the names come from the player's keyboard bindings (with the keyboard's own
 * labels), the controller's bindings, or the touch controller's fixed buttons,
 * so a remap changes the guide at once.
 */
import { ACTION_LABELS, type KeyBindings } from './bindings';
import { buttonLabel, type PadBindings } from './gamepad-bindings';
import { LESSONS } from '../campaign/training';

export type GuideDevice = 'keyboard' | 'touch' | 'gamepad';
export const GUIDE_DEVICES: readonly { readonly id: GuideDevice; readonly label: string }[] = [
  { id: 'keyboard', label: 'Keyboard' },
  { id: 'touch', label: 'Touch' },
  { id: 'gamepad', label: 'Controller' },
];

export type GuideControl = 'left' | 'right' | 'up' | 'down' | 'action' | 'info' | 'pause';
export type ControlNames = Readonly<Record<GuideControl, string>>;

const TOUCH_NAMES: ControlNames = {
  left: 'left on the direction pad',
  right: 'right on the direction pad',
  up: 'Jump (or up on the pad)',
  down: 'down on the direction pad',
  action: 'Action',
  info: 'the Time button',
  pause: 'the Pause button',
};

const STICK: Partial<Record<GuideControl, string>> = { left: 'left stick left', right: 'left stick right', up: 'left stick up', down: 'left stick down' };

const or = (names: readonly string[], none: string) => (names.length === 0 ? none : names.join(' or '));

export interface GuideInput {
  readonly keys: KeyBindings;
  readonly pad: PadBindings;
  /** The keyboard's label for a key code (the player's layout). */
  readonly keyLabel: (code: string) => string;
}

/** What each control is called on `device`, from the player's bindings. */
export function controlNames(device: GuideDevice, input: GuideInput): ControlNames {
  if (device === 'touch') return TOUCH_NAMES;
  const controls: GuideControl[] = ['left', 'right', 'up', 'down', 'action', 'info', 'pause'];
  const names = {} as Record<GuideControl, string>;
  for (const control of controls) {
    if (device === 'keyboard') names[control] = or(input.keys[control].map(input.keyLabel), 'no key (set one in Controls)');
    else {
      const buttons = input.pad[control].map(buttonLabel);
      const stick = STICK[control];
      names[control] = or(stick ? [...buttons, stick] : buttons, 'no button (set one in Controls)');
    }
  }
  return names;
}

export interface GuideRow {
  readonly move: string;
  readonly how: string;
}

/** Fill `{left}`-style placeholders from the names. */
export function fillControls(text: string, names: ControlNames): string {
  return text.replace(/\{(left|right|up|down|action|info|pause)\}/g, (_, k: GuideControl) => names[k]);
}

/** The diagram's rows: every move, then the time and pause. */
export function guideRows(device: GuideDevice, input: GuideInput): GuideRow[] {
  const names = controlNames(device, input);
  const rows: GuideRow[] = LESSONS.map((l) => ({ move: l.title, how: fillControls(l.how, names) }));
  rows.push({ move: ACTION_LABELS.info, how: fillControls('Press {info}.', names) });
  rows.push({ move: ACTION_LABELS.pause, how: fillControls(device === 'keyboard' ? 'Press {pause}, or leave the window.' : 'Press {pause}.', names) });
  return rows;
}

/** What Help says plainly about the game's limits (the spec's honest-copy rule). */
export const GUIDE_LIMITS: readonly string[] = [
  'Continue starts again at the beginning of the level you were on: the exact spot is not saved.',
  'Touch reads up to three fingers at once: one on the pad and two on the buttons.',
  'Controllers work when the browser reports them with the standard layout; others may not work.',
  'The training room has no guard and no ledge: practise the sword and climbing in Relaxed, with gentle guards.',
];
