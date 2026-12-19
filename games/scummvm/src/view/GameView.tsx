/**
 * The Classic Adventures screen (#171). Without an open adventure it lists the ones on
 * the server's pack on this device; with one, it runs it in ScummVM's player frame:
 * the picture fills the screen at the game's aspect, the sound plays through Web Audio,
 * and input is the pointer (a tap is a click), the keyboard (straight into the frame,
 * or forwarded when the focus is elsewhere on the page) and a few on-screen buttons:
 * the game's menu (save, load, quit), a right click where the pointer last was, skip
 * a scene, next line of speech. Each save ScummVM writes is kept in this game's save
 * at once, so it follows the player to their other devices, and Continue opens the
 * latest one.
 */
import type { GameViewProps } from '@ludexa/game-sdk';
import { readCollectionFolder, SCUMMVM_ARCHIVE_LIMITS, type ScummvmGame, type ScummvmPackManifest } from '@ludexa/game-packs';
import { useEffect, useRef, useState, type CSSProperties } from 'react';

import { sharedScummvmPackStore } from '../content/store';
import { fileChars, fromBase64, MAX_SAVE_CHARS, toBase64, type ScummvmAction, type ScummvmState } from '../engine';
import { CONTROLS, isScummvmKey } from '../runtime/keys';
import { connectPlayer, PLAYER_URL, type PlayerConnection, type SaveFile } from '../runtime/player';
import { canRunWasm } from '../runtime/wasm';

type Phase = { kind: 'loading' } | { kind: 'pick'; pack: ScummvmPackManifest } | { kind: 'missing'; reason: string } | { kind: 'running'; started: boolean } | { kind: 'failed'; reason: string };

const FAILED: Record<string, string> = {
  no_game_file: 'This adventure’s files could not be read on this device.',
  engine_missing: 'The game engine is missing from this copy of Ludexa: update the app.',
};

export default function ScummvmView({ state, dispatch, theme, manifest, onExit }: GameViewProps<ScummvmState, ScummvmAction>) {
  const c = theme.colors;
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [notice, setNotice] = useState<string | null>(null);
  const [fresh, setFresh] = useState(false);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const player = useRef<PlayerConnection | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const gameId = state.game?.id ?? null;
  const running = phase.kind === 'running';

  // Load the pack (and, with an adventure open, its files).
  const [game, setGame] = useState<{ entry: ScummvmGame; files: { path: string; bytes: Uint8Array }[] } | null>(null);
  useEffect(() => {
    let cancelled = false;
    setGame(null);
    (async () => {
      const stored = await sharedScummvmPackStore().read().catch(() => null);
      if (cancelled) return;
      if (!stored || stored.manifest.games.length === 0) return setPhase({ kind: 'missing', reason: 'Your server has no adventures yet. Its administrator adds them (for example the freeware Lure of the Temptress) in Administration → Game packs.' });
      if (!(await canRunWasm())) return setPhase({ kind: 'missing', reason: 'This browser page cannot run these adventures yet: your server needs an update. The Android app runs them.' });
      if (gameId === null) return setPhase({ kind: 'pick', pack: stored.manifest });
      const entry = stored.manifest.games.find((g) => g.id === gameId);
      if (!entry) return setPhase({ kind: 'missing', reason: 'This adventure is no longer on your server.' });
      const files = await readCollectionFolder(stored.archive, entry.dir, SCUMMVM_ARCHIVE_LIMITS).catch(() => null);
      if (cancelled) return;
      if (!files || files.length === 0) return setPhase({ kind: 'failed', reason: FAILED.no_game_file! });
      setGame({ entry, files: files.map((f) => ({ path: f.path, bytes: f.contents })) });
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
    const saved = stateRef.current.files[game.entry.id] ?? {};
    const keep = (saves: readonly SaveFile[]) => {
      const files = Object.fromEntries(saves.map((s) => [s.name, toBase64(new Uint8Array(s.bytes))]));
      const current = stateRef.current;
      const others = { ...current.files };
      delete others[game.entry.id];
      if (fileChars(others) + Object.values(files).reduce((n, d) => n + d.length, 0) > MAX_SAVE_CHARS) {
        setNotice('These saves are too large to keep: delete an old save in the game.');
        return;
      }
      dispatch({ type: 'files', files, at: Date.now() });
      setNotice('Saved.');
    };
    const load = fresh ? null : (stateRef.current.last[game.entry.id] ?? null);
    const connection = connectPlayer(
      el,
      { files: game.files, saves: Object.entries(saved).map(([name, data]) => ({ name, bytes: fromBase64(data) })), load },
      {
        started: () => {
          setPhase({ kind: 'running', started: true });
          el.focus();
        },
        saves: keep,
        quit: () => dispatch({ type: 'close' }),
        failed: (reason) => setPhase({ kind: 'failed', reason: FAILED[reason] ?? 'The adventure could not start on this device.' }),
      },
    );
    player.current = connection;
    return () => {
      connection.dispose();
      player.current = null;
    };
  }, [game, dispatch, fresh]);

  // Keys typed while the focus is on the page rather than the frame.
  useEffect(() => {
    if (!running) return;
    const onKey = (down: boolean) => (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || !isScummvmKey(event.code)) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'BUTTON' || target.tagName === 'INPUT') && (event.code === 'Enter' || event.code === 'Space')) return;
      event.preventDefault();
      player.current?.key(event.code, down);
    };
    const keydown = onKey(true);
    const keyup = onKey(false);
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    return () => {
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
    };
  }, [running]);

  const button: CSSProperties = { background: c.primary, color: c.onPrimary, border: 0, borderRadius: 8, padding: '10px 16px', fontWeight: 700, cursor: 'pointer' };
  const quiet: CSSProperties = { ...button, background: c.raised, color: c.text };

  if (phase.kind === 'pick') {
    return (
      <section aria-label={manifest.name} style={{ background: c.ground, color: c.text, padding: 16, minHeight: '100%', boxSizing: 'border-box' }}>
        <h1 style={{ margin: '0 0 4px' }}>{phase.pack.title}</h1>
        <p style={{ color: c.muted, margin: '0 0 16px' }}>Choose an adventure. Each one keeps its own saves.</p>
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
          {phase.pack.games.map((g: ScummvmGame) => (
            <li key={g.id}>
              <button
                type="button"
                style={{ ...quiet, width: '100%', textAlign: 'left', padding: 16 }}
                onClick={() => {
                  setFresh(false);
                  dispatch({ type: 'choose', game: { id: g.id, title: g.title } });
                }}
              >
                <span style={{ display: 'block', fontSize: 18 }}>{g.title}</span>
                <span style={{ display: 'block', color: c.muted, fontWeight: 400, marginTop: 4 }}>{state.last[g.id] ? 'Continue from your last save' : 'New game'}</span>
              </button>
              {state.last[g.id] ? (
                <button
                  type="button"
                  style={{ ...quiet, width: '100%', marginTop: 4, fontWeight: 400 }}
                  onClick={() => {
                    setFresh(true);
                    dispatch({ type: 'choose', game: { id: g.id, title: g.title } });
                  }}
                >
                  New game (your saves stay)
                </button>
              ) : null}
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
                Choose another adventure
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

  const tap = (label: string, run: () => void) => (
    <button
      key={label}
      type="button"
      data-control={label}
      style={{ ...quiet, minHeight: 44, padding: '8px 12px', touchAction: 'manipulation', userSelect: 'none' }}
      onPointerDown={(e) => e.preventDefault()}
      onClick={run}
    >
      {label}
    </button>
  );
  const press = (code: string) => () => {
    player.current?.key(code, true);
    player.current?.key(code, false);
  };

  return (
    <section aria-label={state.game?.title ?? manifest.name} data-scummvm-running={phase.started ? 'started' : 'starting'} style={{ background: '#000', color: c.text, height: '100%', minHeight: '100dvh', display: 'flex', flexDirection: 'column' }}>
      <header style={{ display: 'flex', gap: 8, alignItems: 'center', padding: 8, background: c.surface }}>
        <strong style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{state.game?.title}</strong>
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
        {notice ?? 'Tap to walk and act. Save with Menu (the game’s own save screen). Saves follow your account.'}
      </p>
      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <iframe
          ref={frame}
          title="Game screen"
          src={PLAYER_URL}
          data-scummvm-screen=""
          allow="autoplay"
          style={{ border: 0, flex: 1, alignSelf: 'stretch', minWidth: 0, minHeight: 0, display: 'block', background: '#000' }}
        />
      </div>
      <div role="group" aria-label="Game buttons" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: 8, justifyContent: 'center', background: c.surface }}>
        {tap('Menu', () => player.current?.menu())}
        {tap('Right click', () => player.current?.click(2))}
        {tap('Skip scene', press(CONTROLS.skip))}
        {tap('Next line', press(CONTROLS.line))}
        {tap('Pause', press(CONTROLS.pause))}
      </div>
    </section>
  );
}
