/**
 * Motion (design record A8, I7; issue #23): card travel 200 ms ease-out; with reduced
 * motion (the OS `prefers-reduced-motion` or the game's own switch) a 120 ms fade at the
 * destination instead, and two outline flashes instead of a shake. Every animation is
 * visual only: the state was committed before it starts, a new change finishes it at
 * once, and nothing waits for one.
 */
import { useEffect, useState } from 'react';
import type { GameSettings } from '@ludexa/game-sdk';
import { FELT } from './appearance';

export const TRAVEL_MS = 200;
export const FADE_MS = 120;
export const SHAKE_MS = 260;
/** A8: a card turning face up. */
export const FLIP_MS = 150;
/** 5.4: auto-finish shows one card every 80 ms. */
export const AUTO_FINISH_STEP_MS = 80;
export const FLASH_MS = 160;

/** The game's interaction settings (under `game.solitaire.`). #26's sheet uses the same keys. */
export const INTERACTION_KEYS = {
  /** I1, I5: a tap moves the card (default); off: a tap selects, a double-tap sends to the foundation. */
  tapToMove: 'tapToMove',
  /** A8: reduced motion, in addition to the OS setting. */
  reducedMotion: 'reducedMotion',
  /** Optional sound on moves (off by default); the app's global sound switch also applies. */
  sound: 'sound',
  /** Optional haptics on moves (off by default); the app's global haptics switch also applies. */
  haptics: 'haptics',
  /** 4.3, WCAG 2.1.4: single-letter shortcuts (on by default). */
  letterShortcuts: 'letterShortcuts',
  /** 5.4: the Finish offer: `ask` (default, a Finish button), `always` (finishes by itself), `off` (hidden). */
  autoFinish: 'autoFinish',
} as const;

/** 5.4: how auto-finish is offered. */
export type AutoFinishSetting = 'ask' | 'always' | 'off';
export const AUTO_FINISH_CHOICES: readonly AutoFinishSetting[] = ['ask', 'always', 'off'];

export interface InteractionSettings {
  readonly tapToMove: boolean;
  readonly reducedMotion: boolean;
  readonly sound: boolean;
  readonly haptics: boolean;
  readonly letterShortcuts: boolean;
  readonly autoFinish: AutoFinishSetting;
}

export const DEFAULT_INTERACTION: InteractionSettings = { tapToMove: true, reducedMotion: false, sound: false, haptics: false, letterShortcuts: true, autoFinish: 'ask' };

export function readInteraction(settings: Pick<GameSettings, 'get'>): InteractionSettings {
  const flag = (key: Exclude<keyof InteractionSettings, 'autoFinish'>) => {
    const v = settings.get<unknown>(INTERACTION_KEYS[key], DEFAULT_INTERACTION[key]);
    return typeof v === 'boolean' ? v : DEFAULT_INTERACTION[key];
  };
  const autoFinish = settings.get<unknown>(INTERACTION_KEYS.autoFinish, DEFAULT_INTERACTION.autoFinish);
  return {
    tapToMove: flag('tapToMove'),
    reducedMotion: flag('reducedMotion'),
    sound: flag('sound'),
    haptics: flag('haptics'),
    letterShortcuts: flag('letterShortcuts'),
    autoFinish: AUTO_FINISH_CHOICES.includes(autoFinish as AutoFinishSetting) ? (autoFinish as AutoFinishSetting) : DEFAULT_INTERACTION.autoFinish,
  };
}

const QUERY = '(prefers-reduced-motion: reduce)';

/** True while the OS asks for reduced motion. */
export function usePrefersReducedMotion(): boolean {
  const [reduce, setReduce] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(QUERY).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(QUERY);
    const onChange = () => setReduce(mq.matches);
    onChange();
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return reduce;
}

/** Animations the board started; `finishAll` ends them at once (I7). */
export class Motion {
  private running: Animation[] = [];

  constructor(readonly reduced: boolean) {}

  private run(el: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions): void {
    if (typeof (el as HTMLElement).animate !== 'function') return;
    const a = (el as HTMLElement).animate(keyframes, options);
    this.running.push(a);
    const drop = () => {
      this.running = this.running.filter((r) => r !== a);
    };
    a.onfinish = drop;
    a.oncancel = drop;
  }

  finishAll(): void {
    const all = this.running;
    this.running = [];
    for (const a of all) {
      try {
        a.finish();
      } catch {
        a.cancel();
      }
    }
  }

  /** A card arrives from `dx`, `dy` away: travel, or (reduced) a fade in place. */
  travel(el: Element, dx: number, dy: number): void {
    if (this.reduced) {
      this.run(el, [{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: 'linear' });
      return;
    }
    this.run(
      el,
      [
        { transform: `translate(${dx}px, ${dy}px)`, zIndex: 50 },
        { transform: 'translate(0px, 0px)', zIndex: 50 },
      ],
      { duration: TRAVEL_MS, easing: 'ease-out' },
    );
  }

  /** R8, A8: a card turned face up (auto-flip): a 150 ms flip, or (reduced) a fade. */
  flip(el: Element): void {
    if (this.reduced) {
      this.run(el, [{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: 'linear' });
      return;
    }
    this.run(el, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: FLIP_MS, easing: 'ease-out' });
  }

  /** I2: no move: a short shake, or (reduced) two outline flashes. */
  refuse(el: Element): void {
    if (this.reduced) {
      const on = { boxShadow: `0 0 0 3px ${FELT.text}` };
      const off = { boxShadow: '0 0 0 3px rgba(244, 251, 248, 0)' };
      this.run(el, [off, on, off], { duration: FLASH_MS, iterations: 2 });
      return;
    }
    this.run(
      el,
      [
        { transform: 'translateX(0px)' },
        { transform: 'translateX(-6px)' },
        { transform: 'translateX(6px)' },
        { transform: 'translateX(-4px)' },
        { transform: 'translateX(4px)' },
        { transform: 'translateX(0px)' },
      ],
      { duration: SHAKE_MS, easing: 'ease-in-out' },
    );
  }
}
