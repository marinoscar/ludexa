/**
 * The game files on this device (#96, #166): an honest status line at the top of
 * the game's settings sheet, and nothing to do. The server's administrator adds
 * the game files (Administration → Game packs); they download to every signed-in
 * device by themselves and then play offline (docs/game-packs.md). There is no
 * import on the device any more: a pack a device imported before still plays,
 * until the server has a pack of this game, which replaces it.
 */
import type { GameTheme } from '@ludexa/game-sdk';
import { useEffect, useId, useState, type ReactElement } from 'react';
import type { PackManifest } from '../content/manifest';
import { sharedPersonalStore } from '../content/personal';
import type { PackOrigin, PersonalPackStore } from '../content/personal-store';

type Status = { kind: 'checking' } | { kind: 'none' } | { kind: 'ready'; manifest: PackManifest; origin: PackOrigin | null };

export interface GameFilesSettingsProps {
  readonly theme: GameTheme;
  /** For tests: the store. */
  readonly store?: PersonalPackStore;
}

export function GameFilesSettings({ theme, store = sharedPersonalStore() }: GameFilesSettingsProps): ReactElement {
  const [status, setStatus] = useState<Status>({ kind: 'checking' });
  const headingId = useId();
  const c = theme.colors;

  useEffect(() => {
    let live = true;
    void Promise.all([store.manifest(), store.origin()])
      .catch(() => [null, null] as const)
      .then(([manifest, origin]) => live && setStatus(manifest ? { kind: 'ready', manifest, origin } : { kind: 'none' }));
    return () => {
      live = false;
    };
  }, [store]);

  const label =
    status.kind === 'ready'
      ? `Ready offline: ${status.manifest.title} (version ${status.manifest.contentVersion}, ${status.manifest.levels.length} ${status.manifest.levels.length === 1 ? 'level' : 'levels'})`
      : status.kind === 'checking'
        ? 'Looking for the game files…'
        : 'Not on this device yet';
  const detail =
    status.kind === 'ready' && status.origin?.source !== 'server'
      ? 'These files were imported on this device before. They keep playing offline until your Ludexa server has game files for this game, which then replace them.'
      : status.kind === 'ready'
        ? 'From your Ludexa server. They stay on this device and play offline; when the administrator updates them, the new files download by themselves.'
        : 'The practice levels are included. For the campaign, the administrator of your Ludexa server adds the game files in Administration → Game packs. They then download to this device by themselves and play offline.';
  return (
    <section aria-labelledby={headingId} data-game-files={status.kind}>
      <h3 id={headingId} style={{ margin: '0 0 8px', fontSize: 17 }}>
        Game files
      </h3>
      <p role="status" data-game-files-status style={{ margin: '0 0 8px', fontWeight: 600 }}>
        {label}
      </p>
      <p data-game-files-detail style={{ margin: 0, color: c.muted, fontSize: 14 }}>
        {detail}
      </p>
    </section>
  );
}
