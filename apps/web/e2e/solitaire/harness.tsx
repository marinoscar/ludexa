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
 */
import { getGame } from '@ludexa/game-registry';
import { createGameServices, createRng, type GameViewProps } from '@ludexa/game-sdk';
import { InMemorySettings } from '@ludexa/game-sdk/testing';
import { createGame, gameFromBoard, lastAction, play, rankHints, solitaireManifest, type SolitaireGame, type SolitaireGameAction } from '@ludexa/game-solitaire';
import { useState, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';

import '../../src/theme/fonts';
import { longestColumn } from '../../../../games/solitaire/test/helpers/longest';

const q = new URLSearchParams(location.search);

function initialGame(): SolitaireGame {
  if (q.get('position') === 'longest') return gameFromBoard(longestColumn());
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
for (const key of ['fourColorDeck', 'leftHanded']) if (q.get(key) === '1') settings.set(`game.solitaire.${key}`, true);
const services = createGameServices({ gameId: 'solitaire', settings, rng: createRng(1) });

function Harness({ View }: { View: ComponentType<GameViewProps<SolitaireGame, SolitaireGameAction>> }) {
  const [game, setGame] = useState(initialGame);
  const header = Number(q.get('header') ?? 0);
  const dispatch = (action: SolitaireGameAction) => {
    const r = play(game, action);
    if (!('error' in r)) setGame(r.game);
  };
  (window as unknown as { __solitaire: unknown }).__solitaire = { game, dispatch };
  return (
    <div style={{ height: '100dvh', display: 'flex', flexDirection: 'column' }}>
      {header > 0 && <div style={{ height: header, flex: 'none', background: '#0B4638' }} />}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <View state={game} dispatch={dispatch} services={services} theme={solitaireManifest.theme} manifest={solitaireManifest} activeMs={() => 83_000} />
      </div>
    </div>
  );
}

void getGame('solitaire')!
  .loadView()
  .then(({ default: View }) => {
    createRoot(document.getElementById('root')!).render(<Harness View={View as ComponentType<GameViewProps<SolitaireGame, SolitaireGameAction>>} />);
    document.body.dataset.ready = '1';
  });
