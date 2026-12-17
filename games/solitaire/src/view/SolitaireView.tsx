/**
 * The Solitaire screen (issue #22): the table filling its container, with minimal chrome
 * (the shell's header has Back and New game): score, time and moves; Undo, Hint and the
 * Table and cards menu. Portrait containers get a status strip above the table and an
 * action bar below it (thumb reach); short, wide ones a single rail at the side (right,
 * or left for left-handed players), so the table keeps the height.
 *
 * Layout is recomputed from the container's size on every resize, rotation or fold;
 * the game state is the controller's and is never touched by a resize.
 */
import type { GameViewProps } from '@ludexa/game-sdk';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import { canUndo, displayScore, lastAction, moveCount, type SolitaireGame, type SolitaireGameAction } from '../engine/game';
import { isWon } from '../engine/rules';
import { formatScore, formatTime } from '../format';
import { nextHintIndex, noUsefulMoves, rankHints } from '../hints';
import type { Hint } from '../hints';
import { APPEARANCE_KEYS, CARD_BACKS, FELT, readAppearance, TABLE_COLORS, type Appearance } from './appearance';
import { Board, type BoardHighlight } from './Board';
import { CardBack, FONT_BODY, FONT_DISPLAY } from './Card';
import { computeLayout, type Size } from './layout';

export type SolitaireViewProps = GameViewProps<SolitaireGame, SolitaireGameAction>;

/** Bars: `stacked` (status strip on top, actions below) or `rail` (one column at the side). */
export type Chrome = 'stacked' | 'rail';

/** The rail is for short, wide containers (landscape phones and small windows). */
export function chromeFor(size: Size): Chrome {
  return size.width > size.height * 1.2 && size.height < 600 ? 'rail' : 'stacked';
}

export const STATUS_HEIGHT = 32;
export const ACTION_HEIGHT = 56;
export const RAIL_WIDTH = 76;
const VISUALLY_HIDDEN = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' } as const;

/** The bars' content stays within this width on wide screens. */
const BAR_MAX_WIDTH = 560;

/** The table's own size inside a container of `size` with this chrome. */
export function tableSize(size: Size, chrome: Chrome): Size {
  return chrome === 'rail'
    ? { width: Math.max(0, size.width - RAIL_WIDTH), height: size.height }
    : { width: size.width, height: Math.max(0, size.height - STATUS_HEIGHT - ACTION_HEIGHT) };
}

function useContainerSize(): [RefObject<HTMLElement | null>, Size | null] {
  const ref = useRef<HTMLElement | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const next = { width: Math.floor(rect.width), height: Math.floor(rect.height) };
      setSize((prev) => (prev && prev.width === next.width && prev.height === next.height ? prev : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, size];
}

/** Re-renders every second while a timer is shown. */
function useTick(active: boolean): void {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [active]);
}

const ICONS = {
  undo: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  hint: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'M6 6l12 12M18 6 6 18',
};

function Icon({ d, color }: { d: string; color: string }): ReactElement {
  return (
    <svg width={24} height={24} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

interface BarButtonProps {
  readonly label: string;
  readonly icon: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly accent?: boolean;
  readonly pressed?: boolean;
  readonly expanded?: boolean;
  readonly controls?: string;
}

function BarButton({ label, icon, onClick, disabled, accent, pressed, expanded, controls }: BarButtonProps): ReactElement {
  const color = disabled ? 'rgba(244, 251, 248, 0.45)' : accent ? FELT.token : FELT.text;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
      aria-expanded={expanded}
      aria-controls={controls}
      style={{
        minWidth: 56,
        minHeight: 48,
        padding: '2px 8px',
        display: 'inline-flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 1,
        background: 'transparent',
        border: 0,
        borderRadius: 12,
        color,
        font: `600 12px/1.1 ${FONT_BODY}`,
        cursor: disabled ? 'default' : 'pointer',
      }}
    >
      <Icon d={icon} color={color} />
      {label}
    </button>
  );
}

function Stat({ label, value, stacked = false }: { label: string; value: string; stacked?: boolean }): ReactElement {
  return (
    <div
      data-stat={label.toLowerCase()}
      style={{ minWidth: 0, textAlign: 'center', lineHeight: 1.1, whiteSpace: 'nowrap', display: 'flex', flexDirection: stacked ? 'column' : 'row', alignItems: 'baseline', justifyContent: 'center', gap: stacked ? 2 : 4 }}
    >
      <span style={{ color: FELT.muted, font: `500 11px/1 ${FONT_BODY}`, alignSelf: 'center' }}>{label}</span>
      <span style={{ color: FELT.text, font: `700 15px/1 ${FONT_DISPLAY}`, fontVariantNumeric: 'tabular-nums' }}>{value}</span>
    </div>
  );
}

function Swatch({ selected, children, label, onSelect, name }: { selected: boolean; children: ReactNode; label: string; onSelect: () => void; name: string }): ReactElement {
  return (
    <label style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: 4, minWidth: 56, minHeight: 48, cursor: 'pointer', font: `500 12px/1.2 ${FONT_BODY}`, color: FELT.text }}>
      <input type="radio" name={name} checked={selected} onChange={onSelect} style={{ position: 'absolute', opacity: 0, width: 1, height: 1 }} />
      <span style={{ outline: selected ? `3px solid ${FELT.text}` : '3px solid transparent', outlineOffset: 2, borderRadius: 8, display: 'block' }}>{children}</span>
      {label}
    </label>
  );
}

function Toggle({ checked, label, onChange }: { checked: boolean; label: string; onChange: (value: boolean) => void }): ReactElement {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 48, cursor: 'pointer', font: `500 14px/1.2 ${FONT_BODY}`, color: FELT.text }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ width: 22, height: 22, accentColor: FELT.token }} />
      {label}
    </label>
  );
}

export interface TableMenuProps {
  readonly appearance: Appearance;
  readonly onChange: (key: keyof typeof APPEARANCE_KEYS, value: unknown) => void;
  readonly onClose: () => void;
}

/** The game menu's appearance part: table colour, card back, four-colour deck, left-handed. #26 adds the rest of the settings. */
export function TableMenu({ appearance, onChange, onClose }: TableMenuProps): ReactElement {
  const swatchBack = useMemo(() => {
    const metrics = { width: 36, height: 50, radius: 4, rankFont: 12, indexSuit: 10, indexHeight: 14, pip: 18, upNominal: 20, upMin: 18, upFloor: 14, downNominal: 6, downMin: 4, downFloor: 3 };
    return (back: (typeof CARD_BACKS)[number]) => (
      <span style={{ position: 'relative', display: 'block', width: 36, height: 50 }}>
        <CardBack metrics={metrics} back={back} style={{ left: 0, top: 0 }} />
      </span>
    );
  }, []);
  return (
    <div
      id="solitaire-menu"
      role="dialog"
      aria-label="Table and cards"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
      style={{
        position: 'absolute',
        zIndex: 5,
        right: 8,
        bottom: 8,
        maxWidth: 'calc(100% - 16px)',
        maxHeight: 'calc(100% - 16px)',
        overflow: 'auto',
        boxSizing: 'border-box',
        padding: 16,
        background: appearance.table.bar,
        color: FELT.text,
        border: `1px solid ${FELT.muted}55`,
        borderRadius: 16,
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
        fontFamily: FONT_BODY,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <h2 style={{ margin: 0, font: `800 18px/1.2 ${FONT_DISPLAY}` }}>Table and cards</h2>
        <BarButton label="Close" icon={ICONS.close} onClick={onClose} />
      </div>
      <fieldset style={{ border: 0, padding: 0, margin: '8px 0 0' }}>
        <legend style={{ color: FELT.muted, font: `600 13px/1.4 ${FONT_BODY}`, padding: 0 }}>Table colour</legend>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
          {TABLE_COLORS.map((t) => (
            <Swatch key={t.id} name="solitaire-table" label={t.label} selected={appearance.table.id === t.id} onSelect={() => onChange('table', t.id)}>
              <span style={{ display: 'block', width: 36, height: 36, borderRadius: 8, background: t.table, border: `1.5px solid ${FELT.cardFace}` }} />
            </Swatch>
          ))}
        </div>
      </fieldset>
      <fieldset style={{ border: 0, padding: 0, margin: '12px 0 0' }}>
        <legend style={{ color: FELT.muted, font: `600 13px/1.4 ${FONT_BODY}`, padding: 0 }}>Card back</legend>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
          {CARD_BACKS.map((b) => (
            <Swatch key={b.id} name="solitaire-back" label={b.label} selected={appearance.back.id === b.id} onSelect={() => onChange('back', b.id)}>
              {swatchBack(b)}
            </Swatch>
          ))}
        </div>
      </fieldset>
      <div style={{ marginTop: 8 }}>
        <Toggle label="Four-colour deck" checked={appearance.fourColor} onChange={(v) => onChange('fourColor', v)} />
        <Toggle label="Left-handed layout" checked={appearance.leftHanded} onChange={(v) => onChange('leftHanded', v)} />
      </div>
    </div>
  );
}

interface HintShown {
  readonly game: SolitaireGame;
  readonly index: number;
}

/** The view the shell renders (the module's `loadView`). */
export default function SolitaireView({ state: game, dispatch, services, activeMs }: SolitaireViewProps): ReactElement {
  const [ref, size] = useContainerSize();
  const [appearance, setAppearance] = useState<Appearance>(() => readAppearance(services.settings));
  const [menuOpen, setMenuOpen] = useState(false);
  const [hint, setHint] = useState<HintShown | null>(null);
  const board = game.board;
  const won = isWon(board);
  const showTime = typeof activeMs === 'function';
  useTick(showTime && game.everActed && !won);

  // A hint lasts until the game changes (any action, undo or redo) or it is closed.
  const current = hint && hint.game === game ? hint.index : -1;
  const hints: readonly Hint[] = useMemo(() => rankHints(board, { previous: lastAction(game) }), [board, game]);
  const stuck = useMemo(() => !won && noUsefulMoves(board, { previous: lastAction(game) }), [board, game, won]);
  const shown = current >= 0 ? hints[current] : undefined;
  const highlight: BoardHighlight | undefined = shown ? { source: shown.source, target: shown.target.pile } : undefined;
  const [noMoreShown, setNoMoreShown] = useState<SolitaireGame | null>(null);

  const onHint = useCallback(() => {
    if (hints.length === 0) {
      setNoMoreShown(game);
      return;
    }
    setHint({ game, index: nextHintIndex(current, hints.length) });
  }, [hints, current, game]);

  const changeAppearance = useCallback(
    (key: keyof typeof APPEARANCE_KEYS, value: unknown) => {
      void services.settings.set(APPEARANCE_KEYS[key], value);
      setAppearance(readAppearance(services.settings));
    },
    [services.settings],
  );

  useEffect(() => {
    if (!shown && !menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setHint(null);
      setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shown, menuOpen]);

  const chrome = size ? chromeFor(size) : 'stacked';
  const table = size ? tableSize(size, chrome) : null;
  const layout = useMemo(() => (table ? computeLayout(table, { leftHanded: appearance.leftHanded }) : null), [table?.width, table?.height, appearance.leftHanded]); // eslint-disable-line react-hooks/exhaustive-deps

  const score = displayScore(game, showTime ? activeMs!() : 0);
  const scoreText = formatScore(board.scoring, score);
  const rail = chrome === 'rail';
  const stats = (
    <>
      {scoreText !== '' && <Stat label="Score" value={scoreText} stacked={rail} />}
      {showTime && <Stat label="Time" value={formatTime(activeMs!())} stacked={rail} />}
      <Stat label="Moves" value={String(moveCount(game))} stacked={rail} />
    </>
  );
  const actions = (
    <>
      <BarButton label="Undo" icon={ICONS.undo} onClick={() => dispatch({ type: 'undo' })} disabled={!canUndo(game)} />
      <BarButton label="Hint" icon={ICONS.hint} onClick={onHint} accent disabled={won} />
      <BarButton label="Menu" icon={ICONS.menu} onClick={() => setMenuOpen((o) => !o)} expanded={menuOpen} controls="solitaire-menu" />
    </>
  );

  const message = shown ? `Hint: ${shown.text}` : (noMoreShown === game || stuck) ? 'No more useful moves.' : '';
  const bar = appearance.table.bar;
  const railLeft = rail && appearance.leftHanded;

  return (
    <section
      ref={ref}
      aria-label="Solitaire"
      data-solitaire
      data-chrome={chrome}
      style={{
        position: 'relative',
        flex: 1,
        minHeight: 0,
        width: '100%',
        display: 'flex',
        flexDirection: rail ? (railLeft ? 'row-reverse' : 'row') : 'column',
        background: appearance.table.table,
        color: FELT.text,
        fontFamily: FONT_BODY,
        overflow: 'hidden',
      }}
    >
      {!rail && (
        <div data-bar="status" style={{ height: STATUS_HEIGHT, flex: 'none', display: 'flex', justifyContent: 'center', padding: '0 8px', background: bar }}>
          <div style={{ width: '100%', maxWidth: BAR_MAX_WIDTH, display: 'flex', alignItems: 'center', justifyContent: 'space-around', gap: 8 }}>{stats}</div>
        </div>
      )}
      <div style={{ position: 'relative', flex: 1, minHeight: 0, minWidth: 0 }}>
        {layout && (
          <div style={{ position: 'absolute', inset: 0 }}>
            <Board state={board} layout={layout} appearance={appearance} highlight={highlight} />
          </div>
        )}
        <div role="status" aria-live="polite" style={VISUALLY_HIDDEN}>
          {message}
        </div>
        {message !== '' && (
          <div
            data-bar="hint"
            style={{
              position: 'absolute',
              left: 8,
              right: 8,
              bottom: 8,
              zIndex: 4,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 8px 8px 14px',
              borderRadius: 12,
              background: bar,
              border: `1px solid ${shown ? FELT.token : `${FELT.muted}55`}`,
              font: `500 14px/1.3 ${FONT_BODY}`,
            }}
          >
            <span aria-hidden="true" style={{ flex: 1 }}>
              {message}
            </span>
            {!shown && canUndo(game) && <BarButton label="Undo" icon={ICONS.undo} onClick={() => dispatch({ type: 'undo' })} />}
            {shown && <BarButton label="Close" icon={ICONS.close} onClick={() => setHint(null)} />}
          </div>
        )}
        {menuOpen && <TableMenu appearance={appearance} onChange={changeAppearance} onClose={() => setMenuOpen(false)} />}
      </div>
      {rail ? (
        <div
          data-bar="rail"
          style={{ width: RAIL_WIDTH, flex: 'none', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'space-between', gap: 4, padding: '8px 4px', background: bar }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'center' }}>{stats}</div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>{actions}</div>
        </div>
      ) : (
        <div data-bar="actions" style={{ height: ACTION_HEIGHT, flex: 'none', display: 'flex', justifyContent: 'center', background: bar }}>
          <div style={{ width: '100%', maxWidth: BAR_MAX_WIDTH, display: 'flex', alignItems: 'center', justifyContent: 'space-around', flexDirection: appearance.leftHanded ? 'row-reverse' : 'row' }}>
            {actions}
          </div>
        </div>
      )}
    </section>
  );
}
