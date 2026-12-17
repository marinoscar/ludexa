import { createGameServices, createRng } from '@ludexa/game-sdk';
import { InMemorySettings } from '@ludexa/game-sdk/testing';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createGame, play, solitaireManifest, type SolitaireGame } from '../../src';
import SolitaireView from '../../src/view';
import { DEFAULT_APPEARANCE, FOUR_COLOR, FELT } from '../../src/view/appearance';
import { Board } from '../../src/view/Board';
import { CardView } from '../../src/view/Card';
import { computeLayout, cardMetrics } from '../../src/view/layout';
import { board } from '../helpers/board';
import { longestColumn } from '../helpers/longest';

const metrics = cardMetrics(45);
const back = DEFAULT_APPEARANCE.back;

describe('card art', () => {
  it('prints rank and suit in the top strip and a large suit on the face', () => {
    const html = renderToStaticMarkup(<CardView card={{ suit: 'H', rank: 10, faceUp: true }} metrics={metrics} back={back} fourColor={false} />);
    expect(html).toContain('data-card="10H"');
    expect(html).toContain('>10</span>');
    expect(html).toContain(`font-size:${metrics.rankFont}px`);
    expect(html.match(/<svg/g)).toHaveLength(2); // the index suit and the face suit
    expect(html).toContain(`fill="${FELT.suitRed}"`);
    expect(html).toContain(`width:${metrics.width}px;height:${metrics.height}px`);
  });

  it('draws each suit as its own shape, not only a colour (A1)', () => {
    const paths = (['C', 'D', 'H', 'S'] as const).map((suit) => {
      const html = renderToStaticMarkup(<CardView card={{ suit, rank: 1, faceUp: true }} metrics={metrics} back={back} fourColor={false} />);
      return /<path d="([^"]+)"/.exec(html)?.[1];
    });
    expect(new Set(paths).size).toBe(4);
  });

  it('uses the four-colour deck when chosen (A3)', () => {
    const html = renderToStaticMarkup(<CardView card={{ suit: 'D', rank: 7, faceUp: true }} metrics={metrics} back={back} fourColor />);
    expect(html).toContain(`fill="${FOUR_COLOR.D}"`);
  });

  it('draws the back with the Ludexa mark and the Card face outline', () => {
    const html = renderToStaticMarkup(<CardView card={{ suit: 'D', rank: 7, faceUp: false }} metrics={metrics} back={back} fourColor={false} />);
    expect(html).toContain('data-card="back"');
    expect(html).not.toMatch(/>7<|data-part="index"/);
    expect(html).toContain('M36 28V84H84');
    expect(html).toContain(`1.5px solid ${FELT.cardFace}`);
  });

  it('can put the index in the top-right corner (a left-handed waste fan)', () => {
    const html = renderToStaticMarkup(<CardView card={{ suit: 'S', rank: 12, faceUp: true }} metrics={metrics} back={back} fourColor={false} indexCorner="right" />);
    expect(html).toMatch(/data-part="index" style="[^"]*right:/);
  });
});

describe('the board', () => {
  const layout = computeLayout({ width: 360, height: 495 });

  it('draws a fresh deal: the stock top, 28 tableau cards, labelled piles', () => {
    const game = createGame({ seed: 42 });
    const html = renderToStaticMarkup(<Board state={game.board} layout={layout} appearance={DEFAULT_APPEARANCE} />);
    expect(html.match(/data-card="/g)).toHaveLength(1 + 28);
    expect(html.match(/data-card="back"/g)).toHaveLength(1 + 21);
    for (const id of ['stock', 'waste', 'F0', 'F1', 'F2', 'F3', 'T0', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6']) expect(html).toContain(`data-pile="${id}"`);
    expect(html).toContain('aria-label="Stock, 24 cards"');
    expect(html).toContain('aria-label="Column 7: 6 face-down cards, face up');
  });

  it('fans the latest draw-3 cards on the waste (R10)', () => {
    let game: SolitaireGame = createGame({ seed: 7, drawMode: 3 });
    const r = play(game, { type: 'draw' });
    if ('error' in r) throw new Error(r.error);
    game = r.game;
    const html = renderToStaticMarkup(<Board state={game.board} layout={layout} appearance={DEFAULT_APPEARANCE} />);
    const waste = /data-pile="waste"[\s\S]*?data-pile="F0"/.exec(html)![0];
    expect(waste.match(/data-card="/g)).toHaveLength(3);
  });

  it('marks the empty stock: recycle, or no more passes (R12)', () => {
    expect(renderToStaticMarkup(<Board state={board('waste: QD')} layout={layout} appearance={DEFAULT_APPEARANCE} />)).toContain('data-mark="recycle"');
    expect(renderToStaticMarkup(<Board state={board('waste: QD\nmode: vegas draw1 pass1')} layout={layout} appearance={DEFAULT_APPEARANCE} />)).toContain('data-mark="no-passes"');
  });

  it('draws the hint ring and the target outline', () => {
    const html = renderToStaticMarkup(
      <Board state={longestColumn()} layout={layout} appearance={DEFAULT_APPEARANCE} highlight={{ source: { pile: 'T6', index: 18 }, target: 'T3' }} />,
    );
    expect(html).toContain('data-ring="hint"');
    expect(html).toContain('data-ring="target"');
  });
});

describe('the view', () => {
  const services = (values: Record<string, unknown> = {}) => {
    const settings = new InMemorySettings();
    for (const [k, v] of Object.entries(values)) void settings.set(`game.solitaire.${k}`, v);
    return createGameServices({ gameId: 'solitaire', settings, rng: createRng(1) });
  };
  const render = (game: SolitaireGame, extra: { activeMs?: () => number; values?: Record<string, unknown> } = {}) =>
    renderToStaticMarkup(
      <SolitaireView state={game} dispatch={() => undefined} services={services(extra.values)} theme={solitaireManifest.theme} manifest={solitaireManifest} activeMs={extra.activeMs} />,
    );

  it('shows score, time and moves, Undo (off before any move), Hint and Menu', () => {
    const html = render(createGame({ seed: 1 }), { activeMs: () => 65_000 });
    expect(html).toContain('Score');
    expect(html).toContain('1:05');
    expect(html).toContain('Moves');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>.*?Undo<\/button>/);
    expect(html).toContain('Hint');
    expect(html).toContain('Menu');
  });

  it('hides the timer without a session clock and the score in None scoring', () => {
    const html = render(createGame({ seed: 1, scoring: 'none' }));
    expect(html).not.toContain('Time');
    expect(html).not.toContain('Score');
  });

  it('uses the chosen table colour', () => {
    expect(render(createGame({ seed: 1 }), { values: { tableColor: 'wine' } })).toContain('background:#5C1E33');
  });
});
