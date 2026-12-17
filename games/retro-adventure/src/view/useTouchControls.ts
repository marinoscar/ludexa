/**
 * The game view's touch state (#87, #88): whether the controls show, the
 * player's layout (per profile), the layout key for this screen, and the
 * offer to hide the controls when a keyboard or controller is used.
 */
import type { GameSettings } from '@ludexa/game-sdk';
import { useCallback, useEffect, useState } from 'react';
import { isEditableTarget } from '../input/keyboard';
import { layoutKey, parseTouchLayout, TOUCH_LAYOUT_SETTING, type LayoutKey, type TouchLayout } from '../input/touch-layout';
import { prefersTouchControls } from '../input/touch-controller';
import { parsePhysicalChoice, PHYSICAL_INPUT_SETTING, type PhysicalInputChoice } from './TouchSettings';

export interface TouchControlsState {
  /** The device's main pointer is coarse: the controller is used at all. */
  readonly touch: boolean;
  readonly layout: TouchLayout;
  readonly setLayout: (layout: TouchLayout) => void;
  readonly key: LayoutKey;
  /** Hidden because a keyboard or controller is in use. */
  readonly hidden: boolean;
  readonly show: () => void;
  readonly physical: PhysicalInputChoice;
  readonly setPhysical: (choice: PhysicalInputChoice) => void;
  /** A keyboard or controller was just used and the player has not said what to do. */
  readonly offer: boolean;
  readonly answerOffer: (hide: boolean) => void;
}

function screenKey(): LayoutKey {
  return typeof window === 'undefined' ? 'phone-landscape' : layoutKey(window.innerWidth, window.innerHeight);
}

export function useTouchControls(settings: GameSettings): TouchControlsState {
  const [touch] = useState(() => prefersTouchControls());
  const [layout, setLayoutState] = useState(() => parseTouchLayout(settings.get<unknown>(TOUCH_LAYOUT_SETTING, null)));
  const [physical, setPhysicalState] = useState(() => parsePhysicalChoice(settings.get<unknown>(PHYSICAL_INPUT_SETTING, null)));
  const [key, setKey] = useState(screenKey);
  const [hidden, setHidden] = useState(false);
  const [offer, setOffer] = useState(false);

  const setLayout = useCallback(
    (next: TouchLayout) => {
      setLayoutState(next);
      void settings.set(TOUCH_LAYOUT_SETTING, next);
    },
    [settings],
  );
  const setPhysical = useCallback(
    (choice: PhysicalInputChoice) => {
      setPhysicalState(choice);
      void settings.set(PHYSICAL_INPUT_SETTING, choice);
    },
    [settings],
  );

  useEffect(() => {
    if (!touch) return;
    const resize = () => setKey(screenKey());
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', resize);
    return () => {
      window.removeEventListener('resize', resize);
      window.removeEventListener('orientationchange', resize);
    };
  }, [touch]);

  // A keyboard key or a controller while the touch controls show.
  useEffect(() => {
    if (!touch || hidden || physical === 'keep') return;
    const found = () => {
      if (physical === 'hide') setHidden(true);
      else setOffer(true);
    };
    const key = (event: KeyboardEvent) => {
      if (!event.isTrusted || isEditableTarget(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
      found();
    };
    window.addEventListener('keydown', key);
    window.addEventListener('gamepadconnected', found);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('gamepadconnected', found);
    };
  }, [touch, hidden, physical]);

  const answerOffer = useCallback(
    (hide: boolean) => {
      setOffer(false);
      setPhysical(hide ? 'hide' : 'keep');
      if (hide) setHidden(true);
    },
    [setPhysical],
  );

  return { touch, layout, setLayout, key, hidden, show: () => setHidden(false), physical, setPhysical, offer, answerOffer };
}
