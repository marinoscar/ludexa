/**
 * The DOS Games screen (#172). Without an open game it lists the games of the
 * server's pack on this device; with one, it runs it in DOSBox: the picture on a
 * canvas that fills the screen at the game's aspect, the sound through Web Audio,
 * and input from the keyboard, a gamepad, the mouse or touch, and an on-screen
 * keypad. Progress is the game's changes to its drive, saved every 30 seconds, when
 * the page is hidden and on Save & exit.
 */
import type { GameViewProps } from '@ludexa/game-sdk';
import { readDosGameFiles, type DosGame, type DosPackManifest } from '@ludexa/game-packs';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';

import { sharedDosPackStore } from '../content/store';
import { fromBase64, MAX_DRIVE_CHARS, toBase64, type DosAction, type DosState } from '../engine';
import { loadEmulators, startDos, type DosCommandInterface } from '../runtime/dosbox';
import { dosKey, dosKeyForChar, KEY, PAD_BUTTONS, stickKeys } from '../runtime/keys';
import { canRunWasm } from '../runtime/wasm';

const SAVE_EVERY_MS = 30_000;

type Phase = { kind: 'loading' } | { kind: 'pick'; pack: DosPackManifest } | { kind: 'missing'; reason: string } | { kind: 'running' } | { kind: 'failed'; reason: string };

export default function DosGamesView({ state, dispatch, theme, manifest, onExit }: GameViewProps<DosState, DosAction>) {
  const c = theme.colors;
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [notice, setNotice] = useState<string | null>(null);
  const [keypad, setKeypad] = useState(() => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const typing = useRef<HTMLInputElement | null>(null);
  const ci = useRef<DosCommandInterface | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const gameId = state.game?.id ?? null;

  const save = useCallback(async (): Promise<boolean> => {
    const running = ci.current;
    if (!running || !stateRef.current.game) return false;
    try {
      const changes = await running.persist(true);
      const drive = changes && changes.byteLength > 0 ? toBase64(changes) : null;
      const game = stateRef.current.game;
      const others = Object.entries(stateRef.current.drives).reduce((n, [id, d]) => (id === game.id ? n : n + d.length), 0);
      if (drive !== null && others + drive.length > MAX_DRIVE_CHARS) {
        setNotice('This game’s progress is too large to save.');
        return false;
      }
      dispatch({ type: 'save', drive, at: Date.now() });
      return true;
    } catch {
      setNotice('This game could not be saved just now.');
      return false;
    }
  }, [dispatch]);

  // Load the pack (and, with a game open, start it).
  useEffect(() => {
    let cancelled = false;
    let audio: AudioContext | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let frame = 0;
    const held = new Set<number>();
    const cleanups: (() => void)[] = [];
    (async () => {
      const stored = await sharedDosPackStore().read().catch(() => null);
      if (cancelled) return;
      if (!stored || stored.manifest.games.length === 0) return setPhase({ kind: 'missing', reason: 'Your server has no DOS games yet. Its administrator adds them in Administration → Game packs.' });
      if (!(await canRunWasm())) return setPhase({ kind: 'missing', reason: 'This browser page cannot run DOS games yet: your server needs an update. The Android app runs them.' });
      if (gameId === null) return setPhase({ kind: 'pick', pack: stored.manifest });
      const game = stored.manifest.games.find((g) => g.id === gameId);
      if (!game) return setPhase({ kind: 'missing', reason: 'This game is no longer on your server.' });
      try {
        const [emulators, files] = await Promise.all([loadEmulators(), readDosGameFiles(stored.archive, game)]);
        const drive = stateRef.current.drives[game.id];
        const running = await startDos(emulators, game, files, drive ? fromBase64(drive) : null);
        if (cancelled) {
          void running.exit();
          return;
        }
        ci.current = running;
        setPhase({ kind: 'running' });
        wire(running);
      } catch {
        if (!cancelled) setPhase({ kind: 'failed', reason: 'The game could not start on this device.' });
      }
    })();

    function wire(running: DosCommandInterface) {
      const events = running.events();
      let image: ImageData | null = null;
      events.onFrameSize((w, h) => {
        const el = canvas.current;
        if (!el) return;
        el.width = w;
        el.height = h;
        image = null;
      });
      events.onFrame((rgb, rgba) => {
        const el = canvas.current;
        const ctx = el?.getContext('2d');
        if (!el || !ctx || el.width === 0) return;
        image ??= ctx.createImageData(el.width, el.height);
        const out = image.data;
        if (rgba) out.set(rgba.subarray(0, out.length));
        else if (rgb) for (let i = 0, j = 0; j < out.length; i += 3, j += 4) {
          out[j] = rgb[i]!;
          out[j + 1] = rgb[i + 1]!;
          out[j + 2] = rgb[i + 2]!;
          out[j + 3] = 255;
        }
        ctx.putImageData(image, 0, 0);
      });
      let next = 0;
      events.onSoundPush((samples) => {
        try {
          audio ??= new AudioContext({ sampleRate: running.soundFrequency() });
          const buffer = audio.createBuffer(1, samples.length, running.soundFrequency());
          buffer.copyToChannel(Float32Array.from(samples), 0);
          const source = audio.createBufferSource();
          source.buffer = buffer;
          source.connect(audio.destination);
          next = Math.max(next, audio.currentTime + 0.03);
          source.start(next);
          next += buffer.duration;
        } catch {
          // No sound on this device: the game still plays.
        }
      });

      const down = (code: number) => {
        if (!held.has(code)) running.sendKeyEvent(code, true);
        held.add(code);
      };
      const up = (code: number) => {
        if (held.delete(code)) running.sendKeyEvent(code, false);
      };
      const onKey = (pressed: boolean) => (event: KeyboardEvent) => {
        if (event.metaKey || event.target === typing.current) return;
        const code = dosKey(event.code);
        if (code === null) return;
        event.preventDefault();
        if (pressed) down(code);
        else up(code);
        void audio?.resume();
      };
      const keydown = onKey(true);
      const keyup = onKey(false);
      window.addEventListener('keydown', keydown);
      window.addEventListener('keyup', keyup);
      const release = () => {
        for (const code of [...held]) up(code);
      };
      window.addEventListener('blur', release);
      cleanups.push(() => {
        window.removeEventListener('keydown', keydown);
        window.removeEventListener('keyup', keyup);
        window.removeEventListener('blur', release);
      });

      // The gamepad: buttons and the left stick hold keys while held.
      const padHeld = new Set<number>();
      const poll = () => {
        const pad = typeof navigator.getGamepads === 'function' ? [...navigator.getGamepads()].find((p) => p?.connected) : null;
        const now = new Set<number>();
        if (pad) {
          pad.buttons.forEach((b, i) => {
            const code = PAD_BUTTONS[i];
            if (b.pressed && code !== undefined) now.add(code);
          });
          for (const code of stickKeys(pad.axes[0] ?? 0, pad.axes[1] ?? 0)) now.add(code);
        }
        for (const code of now) if (!padHeld.has(code)) down(code);
        for (const code of padHeld) if (!now.has(code)) up(code);
        padHeld.clear();
        for (const code of now) padHeld.add(code);
        frame = requestAnimationFrame(poll);
      };
      frame = requestAnimationFrame(poll);

      const hidden = () => {
        if (document.visibilityState === 'hidden') {
          release();
          void save();
          running.pause();
        } else running.resume();
      };
      document.addEventListener('visibilitychange', hidden);
      cleanups.push(() => document.removeEventListener('visibilitychange', hidden));
      timer = setInterval(() => void save(), SAVE_EVERY_MS);
    }

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      cancelAnimationFrame(frame);
      for (const cleanup of cleanups) cleanup();
      const running = ci.current;
      ci.current = null;
      if (running) void running.exit().catch(() => undefined);
      void audio?.close().catch(() => undefined);
    };
  }, [gameId, save]);

  const press = (code: number, shift = false) => {
    const running = ci.current;
    if (!running) return;
    if (shift) running.sendKeyEvent(KEY.shift, true);
    running.sendKeyEvent(code, true);
    setTimeout(() => {
      running.sendKeyEvent(code, false);
      if (shift) running.sendKeyEvent(KEY.shift, false);
    }, 60);
  };

  const pointer = (pressed: boolean | null) => (event: React.PointerEvent<HTMLCanvasElement>) => {
    const running = ci.current;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!running || rect.width === 0) return;
    running.sendMouseMotion((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
    if (pressed !== null) running.sendMouseButton(event.button === 2 ? 1 : 0, pressed);
  };

  const exit = async () => {
    await save();
    dispatch({ type: 'close' });
  };

  const button: CSSProperties = { background: c.primary, color: c.onPrimary, border: 0, borderRadius: 8, padding: '10px 16px', fontWeight: 700, cursor: 'pointer' };
  const quiet: CSSProperties = { ...button, background: c.raised, color: c.text };

  if (phase.kind === 'pick') {
    return (
      <section aria-label={manifest.name} style={{ background: c.ground, color: c.text, padding: 16, minHeight: '100%', boxSizing: 'border-box' }}>
        <h1 style={{ margin: '0 0 4px' }}>{phase.pack.title}</h1>
        <p style={{ color: c.muted, margin: '0 0 16px' }}>Choose a game. Each one keeps its own saves.</p>
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
          {phase.pack.games.map((game: DosGame) => (
            <li key={game.id}>
              <button type="button" style={{ ...quiet, width: '100%', textAlign: 'left', padding: 16 }} onClick={() => dispatch({ type: 'choose', game: { id: game.id, title: game.title } })}>
                <span style={{ display: 'block', fontSize: 18 }}>{game.title}</span>
                <span style={{ display: 'block', color: c.muted, fontWeight: 400, marginTop: 4 }}>{state.drives[game.id] ? 'Saved progress' : game.start}</span>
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

  if (phase.kind === 'missing' || phase.kind === 'failed' || phase.kind === 'loading') {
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

  const keys: [string, number][] = [['Esc', KEY.escape], ['Enter', KEY.enter], ['Space', KEY.space], ['Y', KEY.y], ['N', KEY.n], ['Ctrl', KEY.ctrl], ['Alt', KEY.alt]];
  const pad = (label: string, code: number) => (
    <button
      key={label}
      type="button"
      aria-label={label}
      style={{ ...quiet, minWidth: 48, minHeight: 48, touchAction: 'none' }}
      onPointerDown={(e) => {
        e.preventDefault();
        ci.current?.sendKeyEvent(code, true);
      }}
      onPointerUp={() => ci.current?.sendKeyEvent(code, false)}
      onPointerCancel={() => ci.current?.sendKeyEvent(code, false)}
      onPointerLeave={() => ci.current?.sendKeyEvent(code, false)}
    >
      {label}
    </button>
  );

  return (
    <section aria-label={state.game?.title ?? manifest.name} data-dos-running="" style={{ background: '#000', color: c.text, height: '100%', minHeight: '100dvh', display: 'flex', flexDirection: 'column' }}>
      <header style={{ display: 'flex', gap: 8, alignItems: 'center', padding: 8, background: c.surface }}>
        <strong style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{state.game?.title}</strong>
        <button type="button" style={quiet} aria-pressed={keypad} onClick={() => setKeypad((v) => !v)}>
          Keys
        </button>
        <button type="button" style={quiet} onClick={() => void save().then((ok) => setNotice(ok ? 'Saved.' : null))}>
          Save
        </button>
        <button type="button" style={button} onClick={() => void exit()}>
          Save &amp; exit
        </button>
      </header>
      {notice ? (
        <p role="status" style={{ margin: 0, padding: '4px 8px', background: c.raised }}>
          {notice}
        </p>
      ) : null}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <canvas
          ref={canvas}
          data-dos-screen=""
          tabIndex={0}
          aria-label="Game screen"
          onContextMenu={(e) => e.preventDefault()}
          onPointerMove={pointer(null)}
          onPointerDown={pointer(true)}
          onPointerUp={pointer(false)}
          style={{ width: '100%', height: '100%', objectFit: 'contain', imageRendering: 'pixelated', touchAction: 'none', outline: 'none' }}
        />
      </div>
      {keypad ? (
        <div role="group" aria-label="On-screen keys" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: 8, justifyContent: 'center', background: c.surface }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 48px)', gap: 4 }}>
            <span />
            {pad('Up', KEY.up)}
            <span />
            {pad('Left', KEY.left)}
            {pad('Down', KEY.down)}
            {pad('Right', KEY.right)}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignContent: 'center', maxWidth: 360 }}>
            {keys.map(([label, code]) => pad(label, code))}
            <button type="button" style={{ ...quiet, minHeight: 48 }} onClick={() => typing.current?.focus()}>
              Type…
            </button>
            <input
              ref={typing}
              aria-label="Type into the game"
              autoCapitalize="off"
              autoCorrect="off"
              value=""
              onChange={(e) => {
                for (const ch of e.target.value) {
                  const key = dosKeyForChar(ch);
                  if (key) press(key.code, key.shift);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') press(KEY.enter);
                else if (e.key === 'Backspace') press(KEY.backspace);
              }}
              style={{ position: 'absolute', opacity: 0, width: 1, height: 1, pointerEvents: 'none' }}
            />
          </div>
        </div>
      ) : null}
    </section>
  );
}
