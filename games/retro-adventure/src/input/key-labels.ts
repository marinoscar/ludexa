/**
 * Labels for bound keys (#86): what the player sees in the controls editor,
 * the pause menu and the help. A binding is a physical key (`KeyboardEvent.code`),
 * so a letter or symbol key is named by what it types on the player's layout:
 * `navigator.keyboard.getLayoutMap()` where the browser has it (Chromium,
 * Android WebView), otherwise the US name of the key. Named keys (arrows,
 * Shift, Enter) have fixed words.
 */

export type LayoutMap = Pick<ReadonlyMap<string, string>, 'get'>;

const NAMED: Readonly<Record<string, string>> = {
  ArrowLeft: 'Left arrow',
  ArrowRight: 'Right arrow',
  ArrowUp: 'Up arrow',
  ArrowDown: 'Down arrow',
  ShiftLeft: 'Left Shift',
  ShiftRight: 'Right Shift',
  Space: 'Space',
  Enter: 'Enter',
  NumpadEnter: 'Keypad Enter',
  Escape: 'Esc',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
};

const US: Readonly<Record<string, string>> = {
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  IntlBackslash: '\\',
};

/** A key's label: the layout's character for a printable key, a word for a named key. */
export function keyLabel(code: string, layout?: LayoutMap | null): string {
  const named = NAMED[code];
  if (named) return named;
  const typed = layout?.get(code);
  if (typed && typed.trim()) return typed.length === 1 ? typed.toUpperCase() : typed;
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1]!;
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(code);
  if (digit) return code.startsWith('Numpad') ? `Keypad ${digit[1]}` : digit[1]!;
  if (US[code]) return US[code]!;
  return code.replace(/([a-z])([A-Z0-9])/g, '$1 $2');
}

interface KeyboardWithLayout {
  getLayoutMap?: () => Promise<LayoutMap>;
}

/** The player's layout map, or null where the browser has none (or refuses, as in a frame). */
export async function loadLayoutMap(nav: object | undefined = typeof navigator === 'undefined' ? undefined : navigator): Promise<LayoutMap | null> {
  const keyboard = (nav as { keyboard?: KeyboardWithLayout } | undefined)?.keyboard;
  if (!keyboard || typeof keyboard.getLayoutMap !== 'function') return null;
  try {
    return await keyboard.getLayoutMap();
  } catch {
    return null;
  }
}
