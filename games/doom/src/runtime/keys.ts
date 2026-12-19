/**
 * The keys the game passes to the engine (#170). The engine's frame takes the
 * keyboard itself while it has focus; these are the keys the page forwards when the
 * focus is elsewhere on the page, and the ones the on-screen controls and a gamepad
 * press. A key not listed here is never sent. The engine's own bindings (its
 * `default.cfg`, engine/default.cfg) are the classic ones: the arrows move and turn,
 * Ctrl fires, Space uses, Shift runs, Alt strafes, A and D sidestep, ] and [ change
 * weapon, Tab shows the map, Esc opens the menu.
 */
export const DOOM_KEYS: readonly string[] = [
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight',
  'Space', 'Enter', 'Escape', 'Tab', 'Backspace', 'KeyY', 'KeyN', 'KeyA', 'KeyD', 'KeyW', 'KeyS', 'KeyE',
  'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'BracketLeft', 'BracketRight',
];

const ALLOWED = new Set(DOOM_KEYS);

/** Whether the engine takes this `KeyboardEvent.code`. */
export const isDoomKey = (code: string): boolean => ALLOWED.has(code);

/** What each on-screen control presses. */
export const CONTROLS = {
  forward: 'ArrowUp',
  back: 'ArrowDown',
  turnLeft: 'ArrowLeft',
  turnRight: 'ArrowRight',
  fire: 'ControlLeft',
  use: 'Space',
  run: 'ShiftLeft',
  strafeLeft: 'KeyA',
  strafeRight: 'KeyD',
  weapon: 'BracketRight',
  map: 'Tab',
  menu: 'Escape',
  enter: 'Enter',
  yes: 'KeyY',
} as const;

/**
 * The standard gamepad's buttons to keys: A fires (and confirms a menu), B uses, X runs,
 * Y changes weapon, the shoulders sidestep, Back shows the map, Start opens the menu,
 * the d-pad moves and turns.
 */
export const PAD_BUTTONS: Readonly<Record<number, readonly string[]>> = {
  0: [CONTROLS.fire, CONTROLS.enter],
  1: [CONTROLS.use],
  2: [CONTROLS.run],
  3: [CONTROLS.weapon],
  4: [CONTROLS.strafeLeft],
  5: [CONTROLS.strafeRight],
  8: [CONTROLS.map],
  9: [CONTROLS.menu],
  12: [CONTROLS.forward],
  13: [CONTROLS.back],
  14: [CONTROLS.turnLeft],
  15: [CONTROLS.turnRight],
};

/** The keys the left stick holds, with a dead zone: up and down move, left and right turn. */
export function stickKeys(x: number, y: number, dead = 0.5): string[] {
  const keys: string[] = [];
  if (x <= -dead) keys.push(CONTROLS.turnLeft);
  if (x >= dead) keys.push(CONTROLS.turnRight);
  if (y <= -dead) keys.push(CONTROLS.forward);
  if (y >= dead) keys.push(CONTROLS.back);
  return keys;
}

/** The keys a gamepad holds now. */
export function padKeys(pad: Pick<Gamepad, 'buttons' | 'axes'> | null | undefined): Set<string> {
  const now = new Set<string>();
  if (!pad) return now;
  pad.buttons.forEach((b, i) => {
    if (b.pressed) for (const key of PAD_BUTTONS[i] ?? []) now.add(key);
  });
  for (const key of stickKeys(pad.axes[0] ?? 0, pad.axes[1] ?? 0)) now.add(key);
  return now;
}
