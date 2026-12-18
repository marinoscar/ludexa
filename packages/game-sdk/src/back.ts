/**
 * The system Back bridge (#95). On Android the app asks the page first: the
 * shell calls `window.ludexaBack()`, which sends one cancelable `ludexa:back`
 * event; a game that handles Back (closes its menu, leaves full screen, pauses
 * play) cancels it, and only an unhandled Back moves the page back. Pure DOM
 * events: no framework, no network, nothing stored.
 */
export const BACK_EVENT = 'ludexa:back';

/** Ask whoever listens to handle Back; true when one did. */
export function requestBack(target: EventTarget): boolean {
  const event = new Event(BACK_EVENT, { cancelable: true });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

/** Listen for Back; `handler` returns true when it handled it. Returns the way to stop listening. */
export function onBack(target: EventTarget, handler: () => boolean): () => void {
  const listener = (event: Event) => {
    if (!event.defaultPrevented && handler()) event.preventDefault();
  };
  target.addEventListener(BACK_EVENT, listener);
  return () => target.removeEventListener(BACK_EVENT, listener);
}
