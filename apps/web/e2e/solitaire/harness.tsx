/**
 * A test page for the Solitaire board (issue #22), served by the Vite dev server only
 * (never built into the app): `/e2e/solitaire/harness.html?...`. It renders the real view
 * (the registry's `loadView`) on a fixed position, so the e2e can check positions the
 * play route only reaches by chance, such as the longest column.
 *
 *   ?seed=42            the deal (default 42)
 *   &draw=3             draw mode
 *   &play=12            play the first ranked hint this many times
 *   &position=longest   the acceptance criterion's 13-card run under six face-down cards
 *   &header=57          a bar of that height above the view, like the shell's play header
 *   &tableColor=ocean&cardBack=ruby&fourColorDeck=1&leftHanded=1   appearance settings
 *   &tapToMove=0&reducedMotion=1&letterShortcuts=0                  interaction settings (#23)
 *   &position=finish    the scripted win (test/fixtures/winning-game.json) up to where auto-finish is offered (#24)
 *   &autoFinish=always  the auto-finish setting (ask, always, off)
 *   &past=1             earlier results for the results screen (a best of 650, two wins in a row)
 *
 * `window.__solitaire` holds the current game, `dispatch`, and the view's pure input
 * rules (`tapAction`, `unitAt`), so the play e2e (#23) can check what an input did.
 */
import { getGame } from '@ludexa/game-registry';
import { createGameServices, createRng, type GameViewProps } from '@ludexa/game-sdk';
import { InMemorySettings } from '@ludexa/game-sdk/testing';
import type { GameResultRecord } from '@ludexa/game-sdk';
import {
  canAutoFinish,
  createGame,
  gameFromBoard,
  lastAction,
  play,
  rankHints,
  solitaireManifest,
  type SolitaireAction,
  type SolitaireGame,
  type SolitaireGameAction,
} from '@ludexa/game-solitaire';
import { useRef, useState, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';

import '../../src/theme/fonts';
import { longestColumn } from '../../../../games/solitaire/test/helpers/longest';
import winning from '../../../../games/solitaire/test/fixtures/winning-game.json';

const q = new URLSearchParams(location.search);

function initialGame(): SolitaireGame {
  if (q.get('position') === 'longest') return gameFromBoard(longestColumn());
  if (q.get('position') === 'finish') {
    let g = createGame({ seed: winning.seed, drawMode: 1 });
    for (const action of winning.actions as SolitaireAction[]) {
      if (canAutoFinish(g.board)) break;
      const r = play(g, action);
      if ('error' in r) break;
      g = r.game;
    }
    return g;
  }
  let game = createGame({ seed: Number(q.get('seed') ?? 42), drawMode: q.get('draw') === '3' ? 3 : 1 });
  for (let i = 0; i < Number(q.get('play') ?? 0); i += 1) {
    const hint = rankHints(game.board, { previous: lastAction(game) })[0];
    if (!hint) break;
    const r = play(game, hint.action);
    if ('error' in r) break;
    game = r.game;
  }
  return game;
}

const settings = new InMemorySettings();
for (const key of ['tableColor', 'cardBack']) if (q.get(key)) settings.set(`game.solitaire.${key}`, q.get(key));
for (const key of ['fourColorDeck', 'leftHanded', 'reducedMotion']) if (q.get(key) === '1') settings.set(`game.solitaire.${key}`, true);
for (const key of ['tapToMove', 'letterShortcuts']) if (q.get(key) === '0') settings.set(`game.solitaire.${key}`, false);
if (q.get('autoFinish')) settings.set('game.solitaire.autoFinish', q.get('autoFinish'));

/** Two earlier wins of draw 1, Standard (a best of 650): the results screen's best and streak. */
function pastRecord(n: number, moveScore: number): GameResultRecord {
  const result = { won: true, outcome: 'won', cardsOnFoundations: 52, seed: n, dealAlgorithm: 1, drawMode: 1, scoring: 'standard', timed: false, pass: 1, recycles: 0, moves: 120, moveScore, hintsUsed: 0, undosUsed: 0, redosUsed: 0 };
  return { id: `r${n}`, sessionId: `s${n}`, profileId: 'player-a', gameId: 'solitaire', gameVersion: '0.1.0', mode: 'draw-1', seed: n, result, activeMs: 200_000, finishedAt: n };
}
const pastResults = q.get('past') === '1' ? async () => [pastRecord(1, 650), pastRecord(2, 480)] : undefined;
const services = createGameServices({ gameId: 'solitaire', settings, rng: createRng(1) });

function Harness({ View }: { View: ComponentType<GameViewProps<SolitaireGame, SolitaireGameAction>> }) {
  const [game, setGame] = useState(initialGame);
  // Like the controller: every action applies to the latest state, however fast they come.
  const latest = useRef(game);
  latest.current = game;
  const header = Number(q.get('header') ?? 0);
  const dispatch = (action: SolitaireGameAction) => {
    const r = play(latest.current, action);
    if ('error' in r) return;
    latest.current = r.game;
    setGame(r.game);
  };
  const w = window as unknown as { __solitaire: Record<string, unknown> };
  /** Play the first ranked hint (a deterministic way for a test to move the game on). */
  const playHint = () => {
    const hint = rankHints(latest.current.board, { previous: lastAction(latest.current) })[0];
    if (hint) dispatch(hint.action);
    return hint !== undefined;
  };
  w.__solitaire = { ...w.__solitaire, game, dispatch, playHint, newGames: (w.__solitaire?.newGames as number) ?? 0, restarts: (w.__solitaire?.restarts as unknown[]) ?? [], exits: (w.__solitaire?.exits as number) ?? 0 };
  return (
    <div style={{ height: '100dvh', display: 'flex', flexDirection: 'column' }}>
      {header > 0 && <div style={{ height: header, flex: 'none', background: '#0B4638' }} />}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <View
          state={game}
          dispatch={dispatch}
          services={services}
          theme={solitaireManifest.theme}
          manifest={solitaireManifest}
          activeMs={() => 83_000}
          onNewGame={() => {
            w.__solitaire.newGames = (w.__solitaire.newGames as number) + 1;
            latest.current = createGame({ seed: 7 });
            setGame(latest.current);
          }}
          onRestart={(request) => {
            (w.__solitaire.restarts as unknown[]).push(request);
          }}
          onExit={() => {
            w.__solitaire.exits = (w.__solitaire.exits as number) + 1;
          }}
          pastResults={pastResults}
        />
      </div>
    </div>
  );
}

void getGame('solitaire')!
  .loadView()
  .then((view) => {
    const { default: View } = view;
    const rules = view as unknown as Record<string, unknown>;
    (window as unknown as { __solitaire: Record<string, unknown> }).__solitaire = { tapAction: rules.tapAction, unitAt: rules.unitAt, newGames: 0, restarts: [], exits: 0 };
    createRoot(document.getElementById('root')!).render(<Harness View={View as ComponentType<GameViewProps<SolitaireGame, SolitaireGameAction>>} />);
    document.body.dataset.ready = '1';
  });
