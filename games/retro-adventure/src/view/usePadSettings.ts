/**
 * The controller settings stored on the device (#89): the button bindings
 * (`gamepad.bindings`) and the stick's dead zone (`gamepad.deadZone`), per
 * profile through the game SDK's settings.
 */
import type { GameServices } from '@ludexa/game-sdk';
import { useCallback, useState } from 'react';
import { parseDeadZone, parsePadBindings, PAD_BINDINGS_SETTING, PAD_DEAD_ZONE_SETTING, serializePadBindings, type PadBindings } from '../input/gamepad-bindings';

type Settings = Pick<GameServices['settings'], 'get' | 'set'>;

export interface PadSettings {
  readonly bindings: PadBindings;
  readonly setBindings: (next: PadBindings) => void;
  readonly deadZone: number;
  readonly setDeadZone: (next: number) => void;
}

export function usePadSettings(settings: Settings): PadSettings {
  const [bindings, setBindingsState] = useState(() => parsePadBindings(settings.get<unknown>(PAD_BINDINGS_SETTING, null)));
  const [deadZone, setDeadZoneState] = useState(() => parseDeadZone(settings.get<unknown>(PAD_DEAD_ZONE_SETTING, null)));
  const setBindings = useCallback(
    (next: PadBindings) => {
      setBindingsState(next);
      void settings.set(PAD_BINDINGS_SETTING, serializePadBindings(next));
    },
    [settings],
  );
  const setDeadZone = useCallback(
    (next: number) => {
      const value = parseDeadZone(next);
      setDeadZoneState(value);
      void settings.set(PAD_DEAD_ZONE_SETTING, value);
    },
    [settings],
  );
  return { bindings, setBindings, deadZone, setDeadZone };
}
