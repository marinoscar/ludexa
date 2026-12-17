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
import { sinceReset, statsResetAt, type GameViewProps, type NewGameRequest } from '@ludexa/game-sdk';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from 'react';
import { canUndo, displayScore, gameOptions, gameResult, lastAction, moveCount, needsConfirmation, scoreResult, type SolitaireGame, type SolitaireGameAction } from '../engine/game';
import { canAutoFinish, finishFrames } from '../engine/finish';
import { isWon } from '../engine/rules';
import { formatScore, formatTime } from '../format';
import { readResultRecord, recapResult, type SolitaireRecap, type SolitaireResultEntry } from '../results';
import { achievementsEarnedBy } from '../achievements';
import { summarizeGame } from '../persistence';
import { nextHintIndex, noUsefulMoves, rankHints } from '../hints';
import type { Hint } from '../hints';
import { finishPolicy, readPreferences, type Preferences } from '../settings';
import { FELT, readAppearance, type Appearance } from './appearance';
import { describeChange } from './announce';
import type { BoardHighlight } from './Board';
import { FONT_BODY, FONT_DISPLAY } from './Card';
import { BarButton, ICONS } from './controls';
import { computeLayout, type Size } from './layout';
import { AUTO_FINISH_STEP_MS, readInteraction, usePrefersReducedMotion, type InteractionSettings } from './motion';
import { Celebration, ResultsScreen } from './Results';
import { Table } from './Table';
import { settingStoreKey, TableMenu, type MenuSettingKey } from './TableMenu';

export { TableMenu, settingStoreKey } from './TableMenu';
export type { MenuSettingKey, TableMenuProps } from './TableMenu';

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

interface HintShown {
  /** A hint lasts while the board is this one (a hint shown changes only the counter). */
  readonly board: SolitaireGame['board'];
  readonly index: number;
}

/** A polite announcement; `n` makes a repeated text be read again. */
interface Said {
  readonly text: string;
  readonly n: number;
}

/** Auto-finish playback (5.4): the game is already won; the board shows `frames` one by one. */
interface Playback {
  readonly frames: readonly SolitaireGame[];
  readonly index: number;
}

/** After a win: the playback, the celebration, then the results screen. */
type WinPhase = 'celebration' | 'results';

/** The view the shell renders (the module's `loadView`). */
export default function SolitaireView({ state: game, dispatch, services, activeMs, onNewGame, onRestart, onExit, pastResults }: SolitaireViewProps): ReactElement {
  const [ref, size] = useContainerSize();
  const [appearance, setAppearance] = useState<Appearance>(() => readAppearance(services.settings));
  const [interaction, setInteraction] = useState<InteractionSettings>(() => readInteraction(services.settings));
  const [prefs, setPrefs] = useState<Preferences>(() => readPreferences(services.settings));
  const osReduced = usePrefersReducedMotion();
  const reduced = osReduced || interaction.reducedMotion;
  const [menuOpen, setMenuOpen] = useState(false);
  const [hint, setHint] = useState<HintShown | null>(null);
  const [said, setSaid] = useState<Said>({ text: '', n: 0 });
  const [confirmNew, setConfirmNew] = useState<SolitaireGame['board'] | null>(null);
  const announce = useCallback((text: string) => setSaid((s) => ({ text, n: s.n + 1 })), []);
  const [playback, setPlayback] = useState<Playback | null>(null);
  // A game already won when the view opens goes straight to the results.
  const [winPhase, setWinPhase] = useState<WinPhase | null>(() => (isWon(game.board) ? 'results' : null));
  const [assertive, setAssertive] = useState('');
  const [past, setPast] = useState<readonly SolitaireResultEntry[] | null>(null);
  const finishing = useRef(false);
  // What the board shows: the auto-finish frame being played, else the game.
  const shownGame = playback ? (playback.frames[playback.index] ?? game) : game;
  const board = shownGame.board;
  const won = isWon(game.board);
  const hasClock = typeof activeMs === 'function';
  const showTime = hasClock && prefs.showTimer;
  useTick(showTime && game.everActed && !won);

  // A hint lasts until the board changes (any action, undo or redo) or it is closed.
  const current = hint && hint.board === game.board ? hint.index : -1;
  const hints: readonly Hint[] = useMemo(() => rankHints(game.board, { previous: lastAction(game) }), [game]);
  const stuck = useMemo(() => !won && noUsefulMoves(game.board, { previous: lastAction(game) }), [game, won]);
  const shown = current >= 0 ? hints[current] : undefined;
  const highlight: BoardHighlight | undefined = shown ? { source: shown.source, target: shown.target.pile } : undefined;
  const [noMoreShown, setNoMoreShown] = useState<SolitaireGame | null>(null);

  const onHint = useCallback(() => {
    if (won || !prefs.hints) return;
    if (hints.length === 0) {
      setNoMoreShown(game);
      return;
    }
    // 5.2: each hint shown adds 1 to hintsUsed (the engine's `hint`, never a move).
    setHint({ board: game.board, index: nextHintIndex(current, hints.length) });
    dispatch({ type: 'hint' });
  }, [hints, current, game, won, dispatch, prefs.hints]);

  const changeSetting = useCallback(
    (key: MenuSettingKey, value: unknown) => {
      void services.settings.set(settingStoreKey(key), value);
      setAppearance(readAppearance(services.settings));
      setInteraction(readInteraction(services.settings));
      setPrefs(readPreferences(services.settings));
    },
    [services.settings],
  );

  // 5.4: Finish. Every move is dispatched at once, so the game is won, its timer stopped
  // and its result recorded before anything moves; the board then plays the moves back,
  // one card every 80 ms. Skipping shows the last frame: neither the final state nor the
  // score depends on the animation.
  // #26's preference decides: a Finish button ('offer'), finish at once ('auto'), or nothing.
  const policy = finishPolicy(prefs, !won && canAutoFinish(game.board));
  const startFinish = useCallback(() => {
    if (finishing.current) return;
    const { actions, frames } = finishFrames(game);
    if (actions.length === 0) return;
    finishing.current = true;
    setHint(null);
    setMenuOpen(false);
    setPlayback({ frames, index: 0 });
    for (const action of actions) dispatch(action);
  }, [game, dispatch]);
  const skipPlayback = useCallback(() => setPlayback(null), []);

  useEffect(() => {
    if (policy === 'auto' && !playback) startFinish();
  }, [game, policy]); // eslint-disable-line react-hooks/exhaustive-deps -- a new position may finish by itself

  useEffect(() => {
    if (!playback) return;
    const t = setTimeout(() => setPlayback((p) => (p && p.index < p.frames.length - 1 ? { ...p, index: p.index + 1 } : null)), AUTO_FINISH_STEP_MS);
    return () => clearTimeout(t);
  }, [playback]);

  useEffect(() => {
    if (!playback) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      e.stopPropagation();
      setPlayback(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [playback]);

  // The win (R13): the timer has stopped and the result is recorded (the controller does
  // both at the winning action). Announce it assertively (A7), then celebrate (skipped
  // with reduced motion, A8) and show the results.
  useEffect(() => {
    if (!won) {
      finishing.current = false;
      setWinPhase(null);
      setPast(null);
      setAssertive('');
      return;
    }
    if (playback || winPhase !== null) return;
    setWinPhase(reduced ? 'results' : 'celebration');
    const ms = typeof activeMs === 'function' ? activeMs() : 0;
    const scoreText = formatScore(game.board.scoring, displayScore(game, ms));
    setAssertive(`You won! ${scoreText !== '' ? `Score ${scoreText}. ` : ''}${moveCount(game)} moves${typeof activeMs === 'function' ? ` in ${formatTime(ms)}` : ''}.`);
  }, [won, playback]); // eslint-disable-line react-hooks/exhaustive-deps -- only the win and the end of the playback matter

  // The results screen's personal best and streak read the profile's earlier results.
  const readPast = useRef(pastResults);
  readPast.current = pastResults;
  useEffect(() => {
    const read = readPast.current;
    if (!won || !read) return;
    let live = true;
    read().then(
      (list) => {
        if (!live) return;
        const entries: SolitaireResultEntry[] = [];
        for (const record of list) {
          const entry = readResultRecord(record);
          if (entry) entries.push(entry);
        }
        setPast(entries);
      },
      () => live && setPast([]),
    );
    return () => {
      live = false;
    };
  }, [won]);

  const recap: SolitaireRecap | null = useMemo(() => {
    const result = gameResult(game);
    if (!result) return null;
    const scored = scoreResult(result, typeof activeMs === 'function' ? activeMs() : 0);
    const current = { ...scored, sessionId: 'this-game', finishedAt: Number.MAX_SAFE_INTEGER };
    const all = past ?? [];
    // #27: best and streak count the results since a statistics reset; achievements count every result.
    return recapResult(current, sinceReset(all, statsResetAt(services.settings)), achievementsEarnedBy([...all, current], current.sessionId));
  }, [game, past]); // eslint-disable-line react-hooks/exhaustive-deps -- the time is final once won

  // A7: announce every change of the board (a move, an undo, a redo), whatever made it;
  // optional sound and vibration go with it.
  const previous = useRef(game);
  useEffect(() => {
    const before = previous.current;
    previous.current = game;
    // Auto-finish is announced as the win, not card by card.
    if (finishing.current) return;
    const described = describeChange(before, game, formatScore(game.board.scoring, displayScore(game, typeof activeMs === 'function' ? activeMs() : 0)));
    if (!described) return;
    const offered = policy === 'offer' && !canAutoFinish(before.board);
    const text = offered ? `${described} You can finish automatically.` : described;
    announce(text);
    if (interaction.sound) services.playSound(text.startsWith('Undo') ? 'solitaire.undo' : 'solitaire.move');
    if (interaction.haptics) services.vibrate(12);
  }, [game]); // eslint-disable-line react-hooks/exhaustive-deps -- only a new game state is announced

  const onRefuse = useCallback(() => {
    if (interaction.sound) services.playSound('solitaire.refuse');
    if (interaction.haptics) services.vibrate([20, 40, 20]);
  }, [interaction.sound, interaction.haptics, services]);

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    // Focus goes back to the Menu button (keyboard players stay where they were).
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('[data-action="menu"]')?.focus());
  }, [ref]);

  // The sheet's "start now": the player chose it there, after reading what it costs.
  const startNow = useCallback(
    (request: NewGameRequest) => {
      setMenuOpen(false);
      onNewGame?.(request);
    },
    [onNewGame],
  );

  const requestNewGame = useCallback(() => {
    if (!onNewGame) return;
    if (needsConfirmation(game) && !won) setConfirmNew(board);
    else onNewGame();
  }, [onNewGame, game, won, board]);

  useEffect(() => {
    if (!shown && !menuOpen && !confirmNew) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setHint(null);
      if (menuOpen) closeMenu();
      setConfirmNew(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shown, menuOpen, confirmNew, closeMenu]);

  const chrome = size ? chromeFor(size) : 'stacked';
  const table = size ? tableSize(size, chrome) : null;
  const layout = useMemo(() => (table ? computeLayout(table, { leftHanded: appearance.leftHanded }) : null), [table?.width, table?.height, appearance.leftHanded]); // eslint-disable-line react-hooks/exhaustive-deps

  const score = displayScore(shownGame, hasClock ? activeMs!() : 0);
  const scoreText = formatScore(board.scoring, score);
  const rail = chrome === 'rail';
  const stats = (
    <>
      {scoreText !== '' && <Stat label="Score" value={scoreText} stacked={rail} />}
      {showTime && <Stat label="Time" value={formatTime(activeMs!())} stacked={rail} />}
      <Stat label="Moves" value={String(moveCount(shownGame))} stacked={rail} />
    </>
  );
  const actions = (
    <>
      <BarButton label="Undo" icon={ICONS.undo} onClick={() => dispatch({ type: 'undo' })} disabled={won || !canUndo(game)} />
      {policy === 'offer' && !playback ? (
        <BarButton label="Finish" icon={ICONS.finish} onClick={startFinish} accent />
      ) : (
        prefs.hints && <BarButton label="Hint" icon={ICONS.hint} onClick={onHint} accent disabled={won} />
      )}
      <BarButton label="Menu" icon={ICONS.menu} onClick={() => setMenuOpen((o) => !o)} expanded={menuOpen} controls="solitaire-menu" action="menu" />
    </>
  );

  const confirming = confirmNew !== null && confirmNew === board;
  const message = won || playback
    ? ''
    : confirming
    ? 'Start a new game? This game will count as a loss.'
    : shown
      ? `Hint: ${shown.text}`
      : noMoreShown === game || stuck
        ? 'No more useful moves.'
        : '';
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
            <Table
              game={shownGame}
              dispatch={dispatch}
              layout={layout}
              appearance={appearance}
              highlight={highlight}
              settings={interaction}
              reduced={reduced}
              announce={announce}
              onRefuse={onRefuse}
              onInput={() => {
                if (hint) setHint(null);
              }}
              onHint={onHint}
              onNewGame={onNewGame ? requestNewGame : undefined}
              onEscape={() => {
                setHint(null);
                setConfirmNew(null);
              }}
            />
          </div>
        )}
        {playback && (
          <>
            {/* Any tap on the table skips the playback to the last card. */}
            <div data-skip-finish aria-hidden="true" onPointerDown={skipPlayback} style={{ position: 'absolute', inset: 0, zIndex: 4, cursor: 'pointer' }} />
            <div data-bar="finish" style={{ position: 'absolute', left: 8, right: 8, bottom: 8, zIndex: 5, display: 'flex', alignItems: 'center', gap: 8, padding: '8px 8px 8px 14px', borderRadius: 12, background: bar, border: `1px solid ${FELT.muted}55`, font: `500 14px/1.3 ${FONT_BODY}` }}>
              <span style={{ flex: 1 }}>Finishing…</span>
              <BarButton label="Skip" icon={ICONS.close} onClick={skipPlayback} />
            </div>
          </>
        )}
        {winPhase === 'celebration' && !playback && <Celebration appearance={appearance} onDone={() => setWinPhase('results')} />}
        {winPhase === 'results' && !playback && recap && (
          <ResultsScreen
            recap={recap}
            history={pastResults !== undefined && past !== null}
            details={(() => {
              const summary = summarizeGame(game, 0);
              return `${summary.deal} · ${summary.modeLabel} · ${summary.scoringLabel}`;
            })()}
            appearance={appearance}
            onNewGame={onNewGame}
            onRestart={onRestart ? () => onRestart({ seed: game.board.seed, options: gameOptions(game) }) : undefined}
            onExit={onExit}
          />
        )}
        <div aria-live="assertive" data-announce-win style={VISUALLY_HIDDEN}>
          {assertive}
        </div>
        <div role="status" aria-live="polite" style={VISUALLY_HIDDEN}>
          {message}
        </div>
        <div role="log" aria-live="polite" data-announce style={VISUALLY_HIDDEN}>
          {said.text}
          {said.n % 2 === 1 ? '\u200b' : ''}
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
              border: `1px solid ${shown || confirming ? FELT.token : `${FELT.muted}55`}`,
              font: `500 14px/1.3 ${FONT_BODY}`,
            }}
          >
            <span aria-hidden="true" style={{ flex: 1 }}>
              {message}
            </span>
            {confirming ? (
              <>
                <BarButton
                  label="New game"
                  icon={ICONS.newGame}
                  accent
                  onClick={() => {
                    setConfirmNew(null);
                    onNewGame?.();
                  }}
                />
                <BarButton label="Keep" icon={ICONS.close} onClick={() => setConfirmNew(null)} />
              </>
            ) : (
              <>
                {!shown && canUndo(game) && <BarButton label="Undo" icon={ICONS.undo} onClick={() => dispatch({ type: 'undo' })} />}
                {shown && <BarButton label="Close" icon={ICONS.close} onClick={() => setHint(null)} />}
              </>
            )}
          </div>
        )}
        {menuOpen && (
          <TableMenu
            appearance={appearance}
            interaction={interaction}
            preferences={prefs}
            current={{ drawMode: board.drawMode, scoring: board.scoring, timed: board.timed }}
            loss={needsConfirmation(game) && !won}
            onNewGame={onNewGame ? startNow : undefined}
            onChange={changeSetting}
            onClose={closeMenu}
          />
        )}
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
