/**
 * The end of a won game (issue #24): a short celebration that can be skipped and
 * respects reduced motion, then the results screen.
 *
 * The result is already recorded when either shows: the SDK controller records it at the
 * winning action, before any animation, so closing the app here loses nothing and records
 * nothing twice. Both are visual only.
 */
import { useEffect, useLayoutEffect, useRef, type ReactElement } from 'react';
import type { Suit } from '../engine/types';
import { formatScore, formatTime } from '../format';
import type { SolitaireRecap } from '../results';
import { FELT, type Appearance } from './appearance';
import { FONT_BODY, FONT_DISPLAY, SuitShape } from './Card';

/** How long the celebration lasts before the results screen, unless skipped. */
export const CELEBRATION_MS = 1600;

const SUITS: readonly Suit[] = ['S', 'H', 'D', 'C'];

export interface CelebrationProps {
  readonly onDone: () => void;
  /** The table's colours (the overlay keeps the felt). */
  readonly appearance: Appearance;
}

/**
 * "You won": the headline rises in and suit shapes float up for `CELEBRATION_MS`. Any
 * tap, Enter, Space or Esc, or the Skip button, goes straight to the results. Never shown
 * with reduced motion (the view goes to the still results screen at once, A8).
 */
export function Celebration({ onDone, appearance }: CelebrationProps): ReactElement {
  const root = useRef<HTMLDivElement | null>(null);
  const skip = useRef<HTMLButtonElement | null>(null);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    const t = setTimeout(() => done.current(), CELEBRATION_MS);
    skip.current?.focus();
    const el = root.current;
    const animations: Animation[] = [];
    if (el) {
      el.querySelectorAll<HTMLElement>('[data-float]').forEach((node, i) => {
        if (typeof node.animate !== 'function') return;
        animations.push(
          node.animate(
            [
              { transform: 'translateY(40px) scale(0.6)', opacity: 0 },
              { transform: 'translateY(-10px) scale(1)', opacity: 1, offset: 0.4 },
              { transform: 'translateY(-90px) scale(0.9)', opacity: 0 },
            ],
            { duration: CELEBRATION_MS - 100, delay: (i % 8) * 60, easing: 'ease-out', fill: 'both' },
          ),
        );
      });
      const title = el.querySelector<HTMLElement>('[data-title]');
      if (title && typeof title.animate === 'function') {
        animations.push(title.animate([{ transform: 'scale(0.7)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 300, easing: 'ease-out', fill: 'both' }));
      }
    }
    return () => {
      clearTimeout(t);
      for (const a of animations) a.cancel();
    };
  }, []);

  return (
    <div
      ref={root}
      data-celebration
      onPointerDown={(e) => {
        e.preventDefault();
        onDone();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onDone();
        }
      }}
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 6,
        display: 'grid',
        placeItems: 'center',
        background: `${appearance.table.table}b3`,
        overflow: 'hidden',
        cursor: 'pointer',
      }}
    >
      <div aria-hidden="true" style={{ position: 'absolute', inset: 0, display: 'flex', justifyContent: 'space-around', alignItems: 'center' }}>
        {Array.from({ length: 8 }, (_, i) => (
          <span key={i} data-float style={{ display: 'block', opacity: 0 }}>
            <SuitShape suit={SUITS[i % 4]!} size={28} color={i % 2 === 0 ? FELT.cardFace : FELT.token} />
          </span>
        ))}
      </div>
      <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
        <p data-title style={{ margin: 0, color: FELT.text, font: `800 40px/1.1 ${FONT_DISPLAY}`, textShadow: '0 2px 8px rgba(0, 0, 0, 0.35)' }}>
          You won!
        </p>
        <button
          ref={skip}
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onDone}
          style={{ minWidth: 96, minHeight: 48, padding: '0 20px', borderRadius: 24, border: `1px solid ${FELT.muted}`, background: appearance.table.bar, color: FELT.text, font: `600 15px/1 ${FONT_BODY}`, cursor: 'pointer' }}
        >
          Skip
        </button>
      </div>
    </div>
  );
}

export interface ResultsScreenProps {
  readonly recap: SolitaireRecap;
  /** False until the earlier results are read (or when the host has none): no best or streak then. */
  readonly history: boolean;
  /** "Deal 123456789 · Draw 1 · Standard". */
  readonly details: string;
  readonly appearance: Appearance;
  readonly onNewGame?: () => void;
  readonly onRestart?: () => void;
  readonly onExit?: () => void;
}

function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }): ReactElement {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, padding: '6px 0', borderBottom: `1px solid ${FELT.muted}33` }}>
      <dt style={{ color: FELT.muted, font: `500 14px/1.3 ${FONT_BODY}` }}>{label}</dt>
      <dd style={{ margin: 0, color: FELT.text, font: `${strong ? 800 : 700} ${strong ? 17 : 15}px/1.3 ${FONT_DISPLAY}`, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>{value}</dd>
    </div>
  );
}

function ActionButton({ label, onClick, primary = false }: { label: string; onClick: () => void; primary?: boolean }): ReactElement {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        flex: '1 1 140px',
        minHeight: 48,
        padding: '0 16px',
        borderRadius: 24,
        border: primary ? 0 : `1px solid ${FELT.muted}`,
        background: primary ? FELT.token : 'transparent',
        color: primary ? FELT.suitBlack : FELT.text,
        font: `700 15px/1.2 ${FONT_BODY}`,
        cursor: 'pointer',
      }}
    >
      {label}
    </button>
  );
}

/**
 * The results screen of a won game: outcome, score with its breakdown, time, moves (each
 * flagged when it beat the fastest win or the fewest moves, #27), hints and undos used,
 * personal best (and whether this game beat it), current streak,
 * achievements earned; New game, Restart this deal, Back to library. A dialog: focus
 * moves to its heading, every value is text a screen reader reads in order, and it
 * scrolls inside the table at 360 px.
 */
export function ResultsScreen({ recap, history, details, appearance, onNewGame, onRestart, onExit }: ResultsScreenProps): ReactElement {
  const heading = useRef<HTMLHeadingElement | null>(null);
  useLayoutEffect(() => heading.current?.focus(), []);
  const r = recap.result;
  const scoreText = formatScore(r.scoring, r.score);
  const best =
    !history || r.score === null
      ? null
      : recap.newBest
        ? recap.previousBest === null
          ? 'First best score'
          : `New best (was ${formatScore(r.scoring, recap.previousBest)})`
        : formatScore(r.scoring, recap.previousBest);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="solitaire-results-title"
      data-results
      style={{ position: 'absolute', inset: 0, zIndex: 6, overflow: 'auto', background: `${appearance.table.table}e6`, display: 'flex', justifyContent: 'center', alignItems: 'flex-start' }}
    >
      <div
        style={{
          boxSizing: 'border-box',
          width: '100%',
          maxWidth: 440,
          margin: 8,
          padding: 16,
          borderRadius: 16,
          background: appearance.table.bar,
          border: `1px solid ${FELT.muted}55`,
          color: FELT.text,
          fontFamily: FONT_BODY,
        }}
      >
        <h2 id="solitaire-results-title" ref={heading} tabIndex={-1} style={{ margin: 0, font: `800 26px/1.2 ${FONT_DISPLAY}`, outline: 'none' }}>
          You won
        </h2>
        <p style={{ margin: '4px 0 0', color: FELT.muted, font: `500 13px/1.4 ${FONT_BODY}` }}>{details}</p>
        {scoreText !== '' && (
          <section aria-label="Score" style={{ marginTop: 12 }}>
            <p style={{ margin: 0, display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
              <span style={{ color: FELT.muted, font: `600 14px/1.3 ${FONT_BODY}` }}>Score</span>
              <span data-result="score" style={{ color: FELT.token, font: `800 32px/1.1 ${FONT_DISPLAY}`, fontVariantNumeric: 'tabular-nums' }}>
                {scoreText}
              </span>
            </p>
            {recap.breakdown.length > 1 && (
              <dl aria-label="Score breakdown" style={{ margin: '4px 0 0' }}>
                {recap.breakdown.map((line) => (
                  <Row key={line.label} label={line.label} value={line.text} />
                ))}
              </dl>
            )}
          </section>
        )}
        <dl aria-label="This game" style={{ margin: '12px 0 0' }}>
          <Row label="Time" value={history && recap.newFastest ? `${formatTime(r.activeTimeMs)} · fastest win (was ${formatTime(recap.previousFastestMs ?? 0)})` : formatTime(r.activeTimeMs)} strong={history && recap.newFastest} />
          <Row label="Moves" value={history && recap.newFewestMoves ? `${r.moves} · fewest moves (was ${recap.previousFewestMoves ?? 0})` : String(r.moves)} strong={history && recap.newFewestMoves} />
          <Row label="Hints used" value={String(r.hintsUsed)} />
          <Row label="Undos used" value={String(r.undosUsed)} />
          {best !== null && <Row label="Personal best" value={best} strong={recap.newBest} />}
          {history && <Row label="Win streak" value={`${recap.streak} ${recap.streak === 1 ? 'game' : 'games'}`} />}
        </dl>
        {recap.achievements.length > 0 && (
          <section aria-label="Achievements earned" style={{ marginTop: 12 }}>
            <h3 style={{ margin: 0, font: `700 15px/1.3 ${FONT_BODY}` }}>Achievements earned</h3>
            <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
              {recap.achievements.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </section>
        )}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 16 }}>
          {onNewGame && <ActionButton label="New game" onClick={onNewGame} primary />}
          {onRestart && <ActionButton label="Restart this deal" onClick={onRestart} />}
          {onExit && <ActionButton label="Back to library" onClick={onExit} />}
        </div>
      </div>
    </div>
  );
}
