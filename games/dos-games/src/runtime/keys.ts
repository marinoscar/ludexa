/**
 * Browser keys to DOSBox's key codes (#172). js-dos takes GLFW key codes; the
 * browser gives `KeyboardEvent.code`, the physical key, so a layout does not move
 * a game's controls. A key not listed here is not sent.
 */
const NAMED: Record<string, number> = {
  Space: 32, Quote: 39, Comma: 44, Minus: 45, Period: 46, Slash: 47, Semicolon: 59, Equal: 61,
  BracketLeft: 91, Backslash: 92, BracketRight: 93, Backquote: 96, IntlBackslash: 348,
  Escape: 256, Enter: 257, Tab: 258, Backspace: 259, Insert: 260, Delete: 261,
  ArrowRight: 262, ArrowLeft: 263, ArrowDown: 264, ArrowUp: 265,
  PageUp: 266, PageDown: 267, Home: 268, End: 269,
  CapsLock: 280, ScrollLock: 281, NumLock: 282, PrintScreen: 283, Pause: 284,
  NumpadDecimal: 330, NumpadDivide: 331, NumpadMultiply: 332, NumpadSubtract: 333, NumpadAdd: 334, NumpadEnter: 335,
  ShiftLeft: 340, ControlLeft: 341, AltLeft: 342, ShiftRight: 344, ControlRight: 345, AltRight: 346,
};

export const KEY = {
  space: 32, enter: 257, escape: 256, tab: 258, backspace: 259,
  right: 262, left: 263, down: 264, up: 265,
  shift: 340, ctrl: 341, alt: 342, y: 89, n: 78, f1: 290,
} as const;

/** The DOSBox key code for a `KeyboardEvent.code`, or null when the key is not sent. */
export function dosKey(code: string): number | null {
  const named = NAMED[code];
  if (named !== undefined) return named;
  let m = /^Key([A-Z])$/.exec(code);
  if (m) return m[1]!.charCodeAt(0);
  m = /^Digit([0-9])$/.exec(code);
  if (m) return 48 + Number(m[1]);
  m = /^Numpad([0-9])$/.exec(code);
  if (m) return 320 + Number(m[1]);
  m = /^F([1-9]|1[0-2])$/.exec(code);
  if (m) return 289 + Number(m[1]);
  return null;
}

/** The key code that types a character from the on-screen keyboard, and whether Shift is needed. */
export function dosKeyForChar(ch: string): { code: number; shift: boolean } | null {
  if (/^[a-z]$/.test(ch)) return { code: ch.toUpperCase().charCodeAt(0), shift: false };
  if (/^[A-Z]$/.test(ch)) return { code: ch.charCodeAt(0), shift: true };
  if (/^[0-9]$/.test(ch)) return { code: ch.charCodeAt(0), shift: false };
  const plain: Record<string, number> = { ' ': 32, "'": 39, ',': 44, '-': 45, '.': 46, '/': 47, ';': 59, '=': 61, '[': 91, '\\': 92, ']': 93, '`': 96, '\n': 257 };
  if (plain[ch] !== undefined) return { code: plain[ch]!, shift: false };
  const shifted: Record<string, number> = { '!': 49, '@': 50, '#': 51, $: 52, '%': 53, '^': 54, '&': 55, '*': 56, '(': 57, ')': 48, '_': 45, '+': 61, ':': 59, '"': 39, '<': 44, '>': 46, '?': 47, '{': 91, '}': 93, '|': 92, '~': 96 };
  if (shifted[ch] !== undefined) return { code: shifted[ch]!, shift: true };
  return null;
}

/**
 * The standard gamepad's buttons to keys: A Enter, B Escape, X Space, Y Ctrl, the
 * shoulders Alt and Shift, Back Escape, Start Enter, the d-pad the arrows.
 */
export const PAD_BUTTONS: Readonly<Record<number, number>> = {
  0: KEY.enter, 1: KEY.escape, 2: KEY.space, 3: KEY.ctrl, 4: KEY.alt, 5: KEY.shift, 8: KEY.escape, 9: KEY.enter,
  12: KEY.up, 13: KEY.down, 14: KEY.left, 15: KEY.right,
};

/** The arrow keys the left stick holds, with a dead zone. */
export function stickKeys(x: number, y: number, dead = 0.5): number[] {
  const keys: number[] = [];
  if (x <= -dead) keys.push(KEY.left);
  if (x >= dead) keys.push(KEY.right);
  if (y <= -dead) keys.push(KEY.up);
  if (y >= dead) keys.push(KEY.down);
  return keys;
}
