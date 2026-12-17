/**
 * The settings sheet outside a game (#26): the module's `loadSettingsView`, which the
 * game's page shows. The same `TableMenu` as the table's menu, over the player's
 * settings for this profile; it touches no game (new-game choices apply when one is
 * dealt).
 */
import type { GameSettingsViewProps } from '@ludexa/game-sdk';
import { useCallback, useState, type ReactElement } from 'react';
import { readPreferences } from '../settings';
import { readAppearance } from './appearance';
import { readInteraction } from './motion';
import { settingStoreKey, TableMenu, type MenuSettingKey } from './TableMenu';

export function SolitaireSettingsView({ settings, onClose }: GameSettingsViewProps): ReactElement {
  const read = useCallback(() => ({ appearance: readAppearance(settings), interaction: readInteraction(settings), preferences: readPreferences(settings) }), [settings]);
  const [values, setValues] = useState(read);
  const onChange = useCallback(
    (key: MenuSettingKey, value: unknown) => {
      void settings.set(settingStoreKey(key), value);
      setValues(read());
    },
    [settings, read],
  );
  return <TableMenu {...values} onChange={onChange} onClose={onClose} placement="page" />;
}

export default SolitaireSettingsView;
