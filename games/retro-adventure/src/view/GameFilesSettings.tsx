/**
 * Your game files (#96): the import, its honest status, and removal, at the top
 * of the game's settings sheet (on its page; the library card's "Import your
 * game files" opens it). A local file only: there is no address field, no
 * download and nothing to sign in to. The status is "Not imported" until a
 * complete, validated import is stored; a refused file says why in plain
 * words and leaves the previous files as they were.
 */
import type { GameTheme } from '@ludexa/game-sdk';
import { useEffect, useId, useRef, useState, type ReactElement } from 'react';
import { IMPORT_ERROR_TEXT, PackImportError } from '../content/import';
import { importPackFile, type ImportOptions } from '../content/import-pack';
import type { PackManifest } from '../content/manifest';
import { sharedPersonalStore } from '../content/personal';
import type { PersonalPackStore } from '../content/personal-store';

type Status = { kind: 'checking' } | { kind: 'none' } | { kind: 'ready'; manifest: PackManifest } | { kind: 'importing'; progress: number };

export interface GameFilesSettingsProps {
  readonly theme: GameTheme;
  /** For tests: the store and the import's options. */
  readonly store?: PersonalPackStore;
  readonly importOptions?: Omit<ImportOptions, 'store' | 'onProgress'>;
}

export function GameFilesSettings({ theme, store = sharedPersonalStore(), importOptions }: GameFilesSettingsProps): ReactElement {
  const [status, setStatus] = useState<Status>({ kind: 'checking' });
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const c = theme.colors;

  useEffect(() => {
    let live = true;
    void store
      .manifest()
      .catch(() => null)
      .then((manifest) => live && setStatus(manifest ? { kind: 'ready', manifest } : { kind: 'none' }));
    return () => {
      live = false;
    };
  }, [store]);

  const choose = async (file: File | undefined) => {
    if (!file) return;
    const before = status;
    setMessage(null);
    setStatus({ kind: 'importing', progress: 0 });
    try {
      const manifest = await importPackFile(file, { ...importOptions, store, onProgress: (progress) => setStatus({ kind: 'importing', progress }) });
      setStatus({ kind: 'ready', manifest });
      setMessage({ tone: 'ok', text: `Imported “${manifest.title}”. The campaign is ready offline.` });
    } catch (error) {
      const code = error instanceof PackImportError ? error.code : 'corrupt';
      setStatus(before.kind === 'importing' || before.kind === 'checking' ? { kind: 'none' } : before);
      setMessage({ tone: 'error', text: IMPORT_ERROR_TEXT[code] });
      // The previous files are unchanged: read them again to be sure of the label.
      void store
        .manifest()
        .catch(() => null)
        .then((manifest) => setStatus(manifest ? { kind: 'ready', manifest } : { kind: 'none' }));
    } finally {
      if (input.current) input.current.value = '';
    }
  };

  const remove = async () => {
    setConfirmRemove(false);
    try {
      await store.remove();
      setStatus({ kind: 'none' });
      setMessage({ tone: 'ok', text: 'Your game files were removed from this device. Saved campaigns are kept.' });
    } catch {
      setMessage({ tone: 'error', text: IMPORT_ERROR_TEXT.storage });
    }
  };

  const button = { minHeight: 44, padding: '0 16px', borderRadius: 8, border: `1px solid ${c.muted}`, background: c.surface, color: c.text, font: 'inherit', cursor: 'pointer' } as const;
  const label =
    status.kind === 'ready'
      ? `Ready offline: ${status.manifest.title} (version ${status.manifest.contentVersion}, ${status.manifest.levels.length} ${status.manifest.levels.length === 1 ? 'level' : 'levels'})`
      : status.kind === 'importing'
        ? `Checking your files… ${Math.round(status.progress * 100)}%`
        : status.kind === 'checking'
          ? 'Looking for your game files…'
          : 'Not imported';
  return (
    <section aria-labelledby={headingId} data-game-files={status.kind}>
      <h3 id={headingId} style={{ margin: '0 0 8px', fontSize: 17 }}>
        Your game files
      </h3>
      <p role="status" data-game-files-status style={{ margin: '0 0 8px', fontWeight: 600 }}>
        {label}
      </p>
      <p style={{ margin: '0 0 8px', color: c.muted, fontSize: 14 }}>
        The practice levels are included. To play the campaign, import a .zip of game files you own, made in the pack format the game’s README describes. The files stay on this device: they are never uploaded, synced or put in a backup.
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <input
          ref={input}
          id={`${headingId}-file`}
          type="file"
          accept=".zip,application/zip"
          data-game-files-input
          disabled={status.kind === 'importing'}
          onChange={(event) => void choose(event.target.files?.[0])}
          style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' }}
        />
        <button type="button" disabled={status.kind === 'importing'} onClick={() => input.current?.click()} style={{ ...button, background: c.primary, color: c.onPrimary, border: 0 }}>
          {status.kind === 'ready' ? 'Import other game files' : 'Import your game files'}
        </button>
        {status.kind === 'ready' && (
          <button type="button" aria-haspopup="dialog" onClick={() => setConfirmRemove(true)} style={button}>
            Remove game files
          </button>
        )}
      </div>
      {confirmRemove && (
        <div role="alertdialog" aria-labelledby={`${headingId}-remove`} data-game-files-remove style={{ marginTop: 8, border: `1px solid ${c.muted}`, borderRadius: 8, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <p id={`${headingId}-remove`} style={{ margin: 0 }}>
            Remove your game files from this device? Saved campaigns are kept, and play on when you import the same files again.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" autoFocus onClick={() => setConfirmRemove(false)} style={button}>
              Keep them
            </button>
            <button type="button" onClick={() => void remove()} style={{ ...button, background: c.primary, color: c.onPrimary, border: 0 }}>
              Remove
            </button>
          </div>
        </div>
      )}
      {message && (
        <p role={message.tone === 'error' ? 'alert' : 'status'} data-game-files-message={message.tone} style={{ margin: '8px 0 0' }}>
          {message.text}
        </p>
      )}
    </section>
  );
}
