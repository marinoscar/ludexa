/**
 * Hint cycling (section 5.2): the first press shows hint 0, each further press the next,
 * wrapping to the first. Pass `current = -1` when no hint is shown. Returns -1 when
 * there is no hint (`count` is 0): the UI then shows the "No more useful moves" bar.
 *
 * Bookkeeping is the controller's: each hint shown adds 1 to `hintsUsed` on the game's
 * result (the result field arrives with scoring #19 and statistics #24). Any action,
 * Esc or a tap elsewhere clears the hint, and the next press starts again at 0 on the
 * hints of the new state.
 */
export function nextHintIndex(current: number, count: number): number {
  if (!Number.isInteger(count) || count <= 0) return -1;
  if (!Number.isInteger(current) || current < 0 || current >= count - 1) return 0;
  return current + 1;
}
