import { listGames, type AnyGameModule } from '@ludexa/game-registry';
import type { GameViewProps, ViewComponent } from '@ludexa/game-sdk';

export type AnyGameView = ViewComponent<GameViewProps<unknown, unknown>>;

const views = new Map<string, Promise<AnyGameView>>();

/** A game's view, loaded once (it is in the bundle; only its loading is deferred). A failed load can be retried. */
export function loadGameView(game: AnyGameModule): Promise<AnyGameView> {
  const id = game.manifest.id;
  let view = views.get(id);
  if (!view) {
    view = game.loadView().then((m) => m.default as AnyGameView);
    views.set(id, view);
    view.catch(() => views.delete(id));
  }
  return view;
}

/**
 * Loads every game's view once the library is idle, so a game opens at once
 * and still opens if the connection drops after the first load (before the
 * PWA's precache, #9, exists). Same-origin assets only; never the API.
 */
export function preloadGameViews(): void {
  const run = () => {
    for (const game of listGames()) void loadGameView(game).catch(() => undefined);
    preloadLatinFonts();
  };
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run, { timeout: 2000 });
  else setTimeout(run, 200);
}

/**
 * Loads every bundled font face that covers basic Latin (each weight the app
 * declares), so text keeps its font if the connection drops before a weight is
 * first used. Other scripts' subsets load on demand as usual.
 */
function preloadLatinFonts(): void {
  if (typeof document === 'undefined' || !document.fonts) return;
  document.fonts.forEach((face) => {
    if (face.status === 'unloaded' && /U\+0+-0*FF\b/i.test(face.unicodeRange)) void face.load().catch(() => undefined);
  });
}
