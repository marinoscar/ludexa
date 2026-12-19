/**
 * The Classic Shooter screen (#170). Without an open game it lists the games of the
 * server's pack on this device; with one, it runs it in the DOOM engine's player
 * frame: the picture fills the screen at the game's aspect, the sound plays through
 * Web Audio, and input comes from the keyboard (straight into the frame, or forwarded
 * when the focus is elsewhere on the page), a gamepad, and on-screen controls. The
 * player saves in the game's own menu; each save slot the engine writes is kept in
 * this game's save at once, so it follows the player to their other devices.
 */
import type { GameViewProps } from '@ludexa/game-sdk';
import { DOOM_ARCHIVE_LIMITS, readCollectionFile, type DoomGame, type DoomPackManifest } from '@ludexa/game-packs';
import { useEffect, useRef, useState, type CSSProperties } from 'react';

import { sharedDoomPackStore } from '../content/store';
import { fromBase64, MAX_SAVE_CHARS, slotChars, toBase64, type DoomAction, type DoomState } from '../engine';
import { CONTROLS, isDoomKey, padKeys } from '../runtime/keys';
import { connectPlayer, iwadName, PLAYER_URL, type PlayerConnection, type SlotFile } from '../runtime/player';
import { canRunWasm } from '../runtime/wasm';

type Phase = { kind: 'loading' } | { kind: 'pick'; pack: DoomPackManifest } | { kind: 'missing'; reason: string } | { kind: 'running'; started: boolean } | { kind: 'failed'; reason: string };

const FAILED: Record<string, string> = {
  no_game_file: 'This game file could not be read on this device.',
  engine_missing: 'The game engine is missing from this copy of Ludexa: update the app.',
};

export default function DoomView({ state, dispatch, theme, manifest, onExit }: GameViewProps<DoomState, DoomAction>) {
  const c = theme.colors;
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [notice, setNotice] = useState<string | null>(null);
  const [controls, setControls] = useState(() => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const player = useRef<PlayerConnection | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const gameId = state.game?.id ?? null;
  const running = phase.kind === 'running';

  // Load the pack (and, with a game open, its game file).
  const [game, setGame] = useState<{ entry: DoomGame; iwad: Uint8Array } | null>(null);
  useEffect(() => {
    let cancelled = false;
    setGame(null);
    (async () => {
      const stored = await sharedDoomPackStore().read().catch(() => null);
      if (cancelled) return;
      if (!stored || stored.manifest.games.length === 0) return setPhase({ kind: 'missing', reason: 'Your server has no shooter games yet. Its administrator adds them (for example Freedoom) in Administration → Game packs.' });
      if (!(await canRunWasm())) return setPhase({ kind: 'missing', reason: 'This browser page cannot run these games yet: your server needs an update. The Android app runs them.' });
      if (gameId === null) return setPhase({ kind: 'pick', pack: stored.manifest });
      const entry = stored.manifest.games.find((g) => g.id === gameId);
      if (!entry) return setPhase({ kind: 'missing', reason: 'This game is no longer on your server.' });
      const iwad = await readCollectionFile(stored.archive, entry.file, DOOM_ARCHIVE_LIMITS).catch(() => null);
      if (cancelled) return;
      if (!iwad) return setPhase({ kind: 'failed', reason: FAILED.no_game_file! });
      setGame({ entry, iwad });
      setPhase({ kind: 'running', started: false });
    })();
    return () => {
      cancelled = true;
    };
  }, [gameId]);

  // Talk to the player frame once it is on the page.
  useEffect(() => {
    const el = frame.current;
    if (!game || !el) return;
    const name = iwadName(game.entry.file);
    if (!name) {
      setPhase({ kind: 'failed', reason: FAILED.no_game_file! });
      return;
    }
    const saved = stateRef.current.slots[game.entry.id] ?? {};
    const keep = (saves: readonly SlotFile[]) => {
      const slots = Object.fromEntries(saves.map((s) => [s.name, toBase64(new Uint8Array(s.bytes))]));
      const current = stateRef.current;
      const others = { ...current.slots };
      delete others[game.entry.id];
      if (slotChars(others) + Object.values(slots).reduce((n, d) => n + d.length, 0) > MAX_SAVE_CHARS) {
        setNotice('These saves are too large to keep: delete an old save slot in the game.');
        return;
      }
      dispatch({ type: 'slots', slots, at: Date.now() });
      setNotice('Saved.');
    };
    const connection = connectPlayer(
      el,
      { iwadName: name, iwad: game.iwad, slots: Object.entries(saved).map(([slot, data]) => ({ name: slot, bytes: fromBase64(data) })) },
      {
        started: () => {
          setPhase({ kind: 'running', started: true });
          el.focus();
        },
        saves: keep,
        quit: () => dispatch({ type: 'close' }),
        failed: (reason) => setPhase({ kind: 'failed', reason: FAILED[reason] ?? 'The game could not start on this device.' }),
      },
    );
    player.current = connection;
    return () => {
      connection.dispose();
      player.current = null;
    };
  }, [game, dispatch]);

  // Keys typed while the focus is on the page rather than the frame, and the gamepad.
  useEffect(() => {
    if (!running) return;
    const held = new Set<string>();
    const send = (code: string, down: boolean) => {
      if (down ? held.has(code) : !held.has(code)) return;
      if (down) held.add(code);
      else held.delete(code);
      player.current?.key(code, down);
    };
    const onKey = (down: boolean) => (event: KeyboardEvent) => {
      if (event.metaKey || !isDoomKey(event.code)) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'BUTTON' || target.tagName === 'INPUT') && (event.code === 'Enter' || event.code === 'Space')) return;
      event.preventDefault();
      send(event.code, down);
    };
    const keydown = onKey(true);
    const keyup = onKey(false);
    const release = () => {
      for (const code of [...held]) send(code, false);
    };
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    window.addEventListener('blur', release);
    let pad = new Set<string>();
    let raf = 0;
    const poll = () => {
      const gamepad = typeof navigator.getGamepads === 'function' ? [...navigator.getGamepads()].find((p) => p?.connected) : null;
      const now = padKeys(gamepad);
      for (const code of now) if (!pad.has(code)) player.current?.key(code, true);
      for (const code of pad) if (!now.has(code)) player.current?.key(code, false);
      pad = now;
      raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
    return () => {
      release();
      for (const code of pad) player.current?.key(code, false);
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('blur', release);
    };
  }, [running]);

  const button: CSSProperties = { background: c.primary, color: c.onPrimary, border: 0, borderRadius: 8, padding: '10px 16px', fontWeight: 700, cursor: 'pointer' };
  const quiet: CSSProperties = { ...button, background: c.raised, color: c.text };

  if (phase.kind === 'pick') {
    return (
      <section aria-label={manifest.name} style={{ background: c.ground, color: c.text, padding: 16, minHeight: '100%', boxSizing: 'border-box' }}>
        <h1 style={{ margin: '0 0 4px' }}>{phase.pack.title}</h1>
        <p style={{ color: c.muted, margin: '0 0 16px' }}>Choose a game. Each one keeps its own save slots.</p>
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
          {phase.pack.games.map((g: DoomGame) => (
            <li key={g.id}>
              <button type="button" style={{ ...quiet, width: '100%', textAlign: 'left', padding: 16 }} onClick={() => dispatch({ type: 'choose', game: { id: g.id, title: g.title } })}>
                <span style={{ display: 'block', fontSize: 18 }}>{g.title}</span>
                <span style={{ display: 'block', color: c.muted, fontWeight: 400, marginTop: 4 }}>{state.slots[g.id] ? 'Saved games' : 'New game'}</span>
              </button>
            </li>
          ))}
        </ul>
        {onExit ? (
          <p style={{ marginTop: 24 }}>
            <button type="button" style={quiet} onClick={onExit}>
              Back to the library
            </button>
          </p>
        ) : null}
      </section>
    );
  }

  if (phase.kind !== 'running') {
    return (
      <section aria-label={manifest.name} style={{ background: c.ground, color: c.text, padding: 16, minHeight: '100%', boxSizing: 'border-box' }}>
        <h1 style={{ margin: '0 0 8px' }}>{state.game?.title ?? manifest.name}</h1>
        <p role="status">{phase.kind === 'loading' ? 'Starting…' : phase.reason}</p>
        {phase.kind !== 'loading' ? (
          <p style={{ display: 'flex', gap: 8 }}>
            {state.game ? (
              <button type="button" style={button} onClick={() => dispatch({ type: 'close' })}>
                Choose another game
              </button>
            ) : null}
            {onExit ? (
              <button type="button" style={quiet} onClick={onExit}>
                Back to the library
              </button>
            ) : null}
          </p>
        ) : null}
      </section>
    );
  }

  const hold = (label: string, code: string, wide = false) => (
    <button
      key={label}
      type="button"
      aria-label={label}
      data-control={label}
      style={{ ...quiet, minWidth: wide ? 96 : 52, minHeight: 52, padding: '8px 10px', touchAction: 'none', userSelect: 'none' }}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        player.current?.key(code, true);
      }}
      onPointerUp={() => player.current?.key(code, false)}
      onPointerCancel={() => player.current?.key(code, false)}
    >
      {label}
    </button>
  );

  return (
    <section aria-label={state.game?.title ?? manifest.name} data-doom-running={phase.started ? 'started' : 'starting'} style={{ background: '#000', color: c.text, height: '100%', minHeight: '100dvh', display: 'flex', flexDirection: 'column' }}>
      <header style={{ display: 'flex', gap: 8, alignItems: 'center', padding: 8, background: c.surface }}>
        <strong style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{state.game?.title}</strong>
        <button type="button" style={quiet} aria-pressed={controls} onClick={() => setControls((v) => !v)}>
          Controls
        </button>
        <button
          type="button"
          style={button}
          onClick={() => {
            player.current?.requestSaves();
            setTimeout(() => dispatch({ type: 'close' }), 150);
          }}
        >
          Exit
        </button>
      </header>
      <p role="status" style={{ margin: 0, padding: '4px 8px', background: c.raised, color: c.muted, fontSize: 14 }}>
        {notice ?? 'Save in the game’s menu: Esc, then Save Game (on a touch screen: Use names the slot, Enter saves). Saves follow your account.'}
      </p>
      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <iframe
          ref={frame}
          title="Game screen"
          src={PLAYER_URL}
          data-doom-screen=""
          allow="autoplay; gamepad"
          style={{ border: 0, flex: 1, alignSelf: 'stretch', minWidth: 0, minHeight: 0, display: 'block', background: '#000' }}
        />
      </div>
      {controls ? (
        <div role="group" aria-label="On-screen controls" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: 8, justifyContent: 'space-between', alignItems: 'center', background: c.surface }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 52px)', gap: 4 }}>
            <span />
            {hold('Forward', CONTROLS.forward)}
            <span />
            {hold('Turn left', CONTROLS.turnLeft)}
            {hold('Back', CONTROLS.back)}
            {hold('Turn right', CONTROLS.turnRight)}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center', maxWidth: 320 }}>
            {hold('Step left', CONTROLS.strafeLeft)}
            {hold('Step right', CONTROLS.strafeRight)}
            {hold('Run', CONTROLS.run)}
            {hold('Weapon', CONTROLS.weapon)}
            {hold('Map', CONTROLS.map)}
            {hold('Menu', CONTROLS.menu)}
            {hold('Enter', CONTROLS.enter)}
            {hold('Yes', CONTROLS.yes)}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {hold('Fire', CONTROLS.fire, true)}
            {hold('Use', CONTROLS.use, true)}
          </div>
        </div>
      ) : null}
    </section>
  );
}
