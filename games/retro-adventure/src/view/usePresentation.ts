/** The player's sound and display settings as React state, written through on change (#93). */
import type { GameSettings } from '@ludexa/game-sdk';
import { useCallback, useRef, useState } from 'react';
import { prefersReducedMotion, readPresentation, writePresentation, type Presentation } from './presentation';

export function usePresentation(settings: GameSettings): {
  readonly value: Presentation;
  readonly change: (change: Partial<Omit<Presentation, 'ludexaMuted'>>) => void;
  readonly deviceReducedMotion: boolean;
} {
  const [value, setValue] = useState(() => readPresentation(settings));
  const latest = useRef(value);
  const [deviceReducedMotion] = useState(() => prefersReducedMotion());
  const change = useCallback(
    (next: Partial<Omit<Presentation, 'ludexaMuted'>>) => {
      latest.current = writePresentation(settings, latest.current, next);
      setValue(latest.current);
    },
    [settings],
  );
  return { value, change, deviceReducedMotion };
}
