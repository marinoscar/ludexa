/**
 * The Solitaire screen's small controls (bar buttons, icons), shared by the table's
 * bars and the settings sheet (#26). Every control is at least 48 x 48.
 */
import type { ReactElement } from 'react';
import { FELT } from './appearance';
import { FONT_BODY } from './Card';

export const ICONS = {
  undo: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  hint: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'M6 6l12 12M18 6 6 18',
  newGame: 'M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4v4h4',
  finish: 'M5 13l4 4L19 7',
};

export function Icon({ d, color }: { d: string; color: string }): ReactElement {
  return (
    <svg width={24} height={24} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export interface BarButtonProps {
  readonly label: string;
  readonly icon: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly accent?: boolean;
  readonly pressed?: boolean;
  readonly expanded?: boolean;
  readonly controls?: string;
  /** `data-action`, for focus return and tests. */
  readonly action?: string;
}

export function BarButton({ label, icon, onClick, disabled, accent, pressed, expanded, controls, action }: BarButtonProps): ReactElement {
  const color = disabled ? 'rgba(244, 251, 248, 0.45)' : accent ? FELT.token : FELT.text;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
      aria-expanded={expanded}
      aria-controls={controls}
      data-action={action}
      style={{
        minWidth: 56,
        minHeight: 48,
        padding: '2px 8px',
        display: 'inline-flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 1,
        background: 'transparent',
        border: 0,
        borderRadius: 12,
        color,
        font: `600 12px/1.1 ${FONT_BODY}`,
        cursor: disabled ? 'default' : 'pointer',
      }}
    >
      <Icon d={icon} color={color} />
      {label}
    </button>
  );
}
