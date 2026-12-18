/**
 * The training room's lessons (#95). A lesson is done when the hero performs
 * its move once, read from the action the engine reports (never a timer, never
 * a penalty). Completion is stored per profile in the game's settings, on the
 * device only. Moves this room cannot offer (a guard to fight) are taught with
 * their diagram and are not required (no guard, no ledge here): Help says so.
 */
export interface Lesson {
  readonly id: string;
  readonly title: string;
  /** What to do, with `{left}`-style placeholders the view fills from the player's controls. */
  readonly how: string;
  /** Engine actions that count as doing it. */
  readonly actions: readonly string[];
  /** Action prefixes that count (the careful step is `step1` … `step14`). */
  readonly prefixes?: readonly string[];
  /** False: read only here (no guard in the room); never blocks completion. */
  readonly required: boolean;
}

export const LESSONS: readonly Lesson[] = [
  { id: 'run', title: 'Run', how: 'Hold {left} or {right}.', actions: ['startrun', 'running', 'runstop', 'turnrun', 'runturn'], required: true },
  { id: 'step', title: 'Careful step', how: 'Hold {action} and press {right} (or {left}): one safe step, never over an edge.', actions: ['testfoot'], prefixes: ['step'], required: true },
  { id: 'crouch', title: 'Crouch', how: 'Press {down}.', actions: ['stoop', 'crawl', 'standup'], required: true },
  { id: 'jumpup', title: 'Jump up', how: 'Press {up} while standing.', actions: ['jumpup', 'highjump', 'superhighjump'], required: true },
  { id: 'runjump', title: 'Running jump', how: 'Run, then press {up}.', actions: ['runjump'], required: true },
  { id: 'climb', title: 'Climb', how: 'Under a ledge, press {up} to grab it and climb; hold {action} to hold on to a ledge you jump to. This room has no ledge: the first level has one.', actions: ['climbstairs', 'climbup', 'hang', 'hangstraight', 'jumphanglong'], required: false },
  { id: 'sword', title: 'Strike and block', how: 'Near a guard, press {action} to strike and {up} to block. This room has no guard: practise in Relaxed at a gentle strength.', actions: ['strike', 'block', 'striketoblock', 'engarde'], required: false },
];

export const TRAINING_LESSONS_SETTING = 'training.lessons';
export const TRAINING_DONE_SETTING = 'training.completed';

export function lessonFor(action: string | null | undefined): Lesson | null {
  if (!action) return null;
  return LESSONS.find((l) => l.actions.includes(action) || (l.prefixes ?? []).some((p) => action.startsWith(p) && /\d/.test(action.slice(p.length)))) ?? null;
}

/** The lessons done, from settings (unknown ids are dropped). */
export function readLessons(settings: { get<T>(key: string, fallback: T): T }): ReadonlySet<string> {
  const raw = settings.get<unknown>(TRAINING_LESSONS_SETTING, null);
  const ids = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string' && LESSONS.some((l) => l.id === x)) : [];
  return new Set(ids);
}

export function trainingComplete(done: ReadonlySet<string>): boolean {
  return LESSONS.every((l) => !l.required || done.has(l.id));
}
