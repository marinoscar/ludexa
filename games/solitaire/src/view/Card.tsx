/**
 * Ludexa's own card art (issue #22): CSS and inline SVG, no image file, no font glyph
 * for the suits (an emoji font could draw ♥ in colour). No third-party card art.
 *
 * - The face: rank and suit side by side in the top strip (the part of a stacked card
 *   that stays visible), a large suit in the middle; court cards frame it.
 * - The back: a lattice and the Ludexa mark (the mono mark, one colour) on the back's
 *   colour, with the Card face outline so it stands out on every table (section 9).
 * - Suits differ in shape as well as colour (A1); the four-colour deck is A3.
 */
import type { CSSProperties, ReactElement, Ref } from 'react';
import type { Card, Rank, Suit } from '../engine/types';
import { FELT, suitColor, type CardBackStyle } from './appearance';
import type { CardMetrics } from './layout';

export const FONT_DISPLAY = "'Bricolage Grotesque', 'DM Sans', system-ui, sans-serif";
export const FONT_BODY = "'DM Sans', system-ui, sans-serif";

const RANK_TEXT: Record<Rank, string> = { 1: 'A', 2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: '10', 11: 'J', 12: 'Q', 13: 'K' };

/** The rank as printed on the card. */
export function rankText(rank: Rank): string {
  return RANK_TEXT[rank];
}

/** Suit shapes on a 24 x 24 grid, drawn for Ludexa. */
const SUIT_PATHS: Record<Suit, string> = {
  H: 'M12 21.6C11.4 21.1 2 14.6 2 8.3 2 5.2 4.4 2.8 7.4 2.8c1.9 0 3.6 1 4.6 2.6 1-1.6 2.7-2.6 4.6-2.6 3 0 5.4 2.4 5.4 5.5 0 6.3-9.4 12.8-10 13.3z',
  D: 'M12 1.8 20.4 12 12 22.2 3.6 12z',
  S: 'M12 2C11.3 2.6 2.2 9.2 2.2 14.6c0 2.9 2.3 5 5 5 1.6 0 3-.7 3.9-1.8L9.8 22.2h4.4l-1.3-4.4c.9 1.1 2.3 1.8 3.9 1.8 2.7 0 5-2.1 5-5C21.8 9.2 12.7 2.6 12 2z',
  C: 'M12 2.2a4.7 4.7 0 0 0-4.5 6.1A4.7 4.7 0 1 0 10.8 16.6L9.8 22.2h4.4l-1-5.6a4.7 4.7 0 1 0 3.3-8.3A4.7 4.7 0 0 0 12 2.2z',
};

export function SuitShape({ suit, size, color, style }: { suit: Suit; size: number; color: string; style?: CSSProperties }): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" style={{ display: 'block', flex: 'none', ...style }}>
      <path d={SUIT_PATHS[suit]} fill={color} />
    </svg>
  );
}

/** The Ludexa mark (the mono master's geometry: an L and a token), in one colour. */
export function LudexaMark({ size, color }: { size: number; color: string }): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" aria-hidden="true" focusable="false" style={{ display: 'block' }}>
      <path d="M36 28V84H84" fill="none" strokeLinecap="round" strokeLinejoin="round" stroke={color} strokeWidth={20} />
      <circle cx={75} cy={45} r={15} fill={color} />
    </svg>
  );
}

export interface CardViewProps {
  readonly card: Card;
  readonly metrics: CardMetrics;
  readonly back: CardBackStyle;
  readonly fourColor: boolean;
  /** Which top corner holds the index: `right` for a card covered from the left (a left-handed waste fan). */
  readonly indexCorner?: 'left' | 'right';
  readonly style?: CSSProperties;
  /** The card's index in its pile (bottom first), as `data-index`, for input (#23). */
  readonly index?: number;
  /** The card's element, for motion (#23). */
  readonly elementRef?: Ref<HTMLDivElement>;
}

/** The outline every card draws (section 9: 1.5 px; a soft shadow lifts it off the felt). */
function shell(metrics: CardMetrics): CSSProperties {
  return {
    position: 'absolute',
    boxSizing: 'border-box',
    width: metrics.width,
    height: metrics.height,
    borderRadius: metrics.radius,
    overflow: 'hidden',
    boxShadow: '0 1px 2px rgba(0, 0, 0, 0.35)',
  };
}

/** One card, face up or face down. Absolutely positioned by its pile. */
export function CardView({ card, metrics, back, fourColor, indexCorner = 'left', style, index, elementRef }: CardViewProps): ReactElement {
  const code = `${rankText(card.rank)}${card.suit}`;
  if (!card.faceUp) {
    return <CardBack metrics={metrics} back={back} style={style} data-card="back" data-index={index} elementRef={elementRef} />;
  }
  const ink = suitColor(card.suit, fourColor);
  const pad = Math.max(3, Math.round(metrics.width * 0.07));
  const court = card.rank >= 11;
  const pip = court ? Math.round(metrics.pip * 0.9) : metrics.pip;
  const faceTop = metrics.indexHeight;
  return (
    <div
      ref={elementRef}
      data-card={code}
      data-index={index}
      style={{
        ...shell(metrics),
        background: FELT.cardFace,
        border: `1px solid rgba(16, 32, 27, 0.28)`,
        color: ink,
        ...style,
      }}
    >
      <div
        data-part="index"
        style={{
          position: 'absolute',
          top: Math.max(1, Math.round(pad * 0.5)),
          [indexCorner]: pad,
          height: metrics.indexHeight - Math.max(1, Math.round(pad * 0.5)),
          display: 'flex',
          flexDirection: indexCorner === 'right' ? 'row-reverse' : 'row',
          alignItems: 'center',
          gap: Math.max(1, Math.round(metrics.width * 0.03)),
        }}
      >
        <span
          style={{
            fontFamily: FONT_DISPLAY,
            fontWeight: 800,
            fontSize: metrics.rankFont,
            lineHeight: 1,
            letterSpacing: card.rank === 10 ? '-0.06em' : '-0.02em',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {rankText(card.rank)}
        </span>
        <SuitShape suit={card.suit} size={metrics.indexSuit} color={ink} />
      </div>
      <div
        data-part="face"
        style={{
          position: 'absolute',
          left: pad,
          right: pad,
          top: faceTop + Math.round(pad * 0.25),
          bottom: pad,
          display: 'grid',
          placeItems: 'center',
          borderRadius: Math.max(2, metrics.radius - 2),
          border: court ? `${Math.max(1, Math.round(metrics.width / 60))}px solid ${ink}` : undefined,
          background: court ? `${ink}14` : undefined,
        }}
      >
        <SuitShape suit={card.suit} size={pip} color={ink} />
      </div>
    </div>
  );
}

export function CardBack({
  metrics,
  back,
  style,
  elementRef,
  ...rest
}: {
  metrics: CardMetrics;
  back: CardBackStyle;
  style?: CSSProperties;
  'data-card'?: string;
  'data-index'?: number;
  elementRef?: Ref<HTMLDivElement>;
}): ReactElement {
  const inset = Math.max(2, Math.round(metrics.width * 0.06));
  const line = Math.max(1, Math.round(metrics.width / 40));
  const step = Math.max(5, Math.round(metrics.width / 7));
  return (
    <div
      {...rest}
      ref={elementRef}
      style={{
        ...shell(metrics),
        background: back.base,
        border: `1.5px solid ${FELT.cardFace}`,
        ...style,
      }}
    >
      <div
        style={{
          position: 'absolute',
          inset,
          borderRadius: Math.max(2, metrics.radius - inset / 2),
          border: `${line}px solid ${back.ink}`,
          backgroundImage: `repeating-linear-gradient(45deg, ${back.ink}55 0 ${line}px, transparent ${line}px ${step}px), repeating-linear-gradient(-45deg, ${back.ink}55 0 ${line}px, transparent ${line}px ${step}px)`,
          display: 'grid',
          placeItems: 'center',
        }}
      >
        <div style={{ background: back.base, borderRadius: '50%', padding: Math.round(metrics.width * 0.06), display: 'grid', placeItems: 'center' }}>
          <LudexaMark size={Math.round(metrics.width * 0.5)} color={back.ink} />
        </div>
      </div>
    </div>
  );
}
