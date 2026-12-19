/**
 * The keys the game passes to ScummVM (#171). The engine's frame takes the keyboard
 * itself while it has focus; these are the keys the page forwards when the focus is
 * elsewhere on the page, and the ones the on-screen controls press. A key not listed
 * here is never sent. ScummVM's own keys apply: Esc skips a scene, Space pauses, the
 * period skips a line of speech, Enter confirms; the menu (save, load, options, quit)
 * is its own message, not a key.
 */
export const SCUMMVM_KEYS: readonly string[] = ['Escape', 'Enter', 'Space', 'Period', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'F5'];

const ALLOWED = new Set(SCUMMVM_KEYS);

/** Whether the engine takes this `KeyboardEvent.code` from the page. */
export const isScummvmKey = (code: string): boolean => ALLOWED.has(code);

/** What the on-screen controls press. */
export const CONTROLS = {
  skip: 'Escape',
  line: 'Period',
  pause: 'Space',
  enter: 'Enter',
} as const;
