import type { GameViewProps } from '@ludexa/game-sdk';
import type { TallyAction, TallyState } from './engine';

/** A minimal view: the shell renders it with React. Plain elements, the game's own theme. */
export default function TallyView({ state, dispatch, theme, manifest }: GameViewProps<TallyState, TallyAction>) {
  const c = theme.colors;
  const next = state.deck[0];
  const over = state.status !== 'playing';
  const button = { background: c.primary, color: c.onPrimary, border: 0, borderRadius: 8, padding: '12px 20px' };
  return (
    <section aria-label={manifest.name} style={{ background: c.ground, color: c.text, padding: 16, minHeight: '100%' }}>
      <h1 style={{ margin: 0 }}>{manifest.name}</h1>
      <p style={{ color: c.muted }}>
        Target {state.target}, skips left {state.skipsLeft}
      </p>
      <p aria-live="polite" style={{ fontSize: 48, margin: '16px 0' }}>
        {state.total}
      </p>
      {over ? (
        <p role="status">{state.status === 'won' ? 'You hit the target.' : 'Over or out of numbers.'}</p>
      ) : (
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <span style={{ background: c.surface, padding: '12px 16px', borderRadius: 8 }}>Next: {next}</span>
          <button type="button" style={button} onClick={() => dispatch({ type: 'take' })}>
            Take
          </button>
          <button
            type="button"
            style={{ ...button, background: c.raised, color: c.text }}
            disabled={state.skipsLeft === 0}
            onClick={() => dispatch({ type: 'skip' })}
          >
            Skip
          </button>
        </div>
      )}
    </section>
  );
}
