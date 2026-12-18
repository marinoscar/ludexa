// The invitation's link (`APP_URL/login`, #141) returns the player to play once signed in.
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { LoginRoute, PLAY_AFTER_SIGN_IN, hasReturnTarget } from '../account/loginRoute';

function Probe() {
  const location = useLocation();
  return <p data-testid="probe">{JSON.stringify({ path: location.pathname, search: location.search, state: location.state })}</p>;
}

function at(entry: string | { pathname: string; search?: string; state?: unknown }) {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route
          path="/login"
          element={
            <LoginRoute>
              <Probe />
            </LoginRoute>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
  return JSON.parse(screen.getByTestId('probe').textContent ?? '{}') as { path: string; search: string; state: unknown };
}

describe('the sign-in page reached from an invitation (#141)', () => {
  it('with nowhere to return to, returns to Settings → Account and then the library', () => {
    const seen = at('/login');
    expect(seen.path).toBe('/login');
    expect(seen.state).toEqual({ from: PLAY_AFTER_SIGN_IN });
    expect(PLAY_AFTER_SIGN_IN).toEqual({ pathname: '/account', search: '?next=%2F' });
  });

  it('keeps the query (a session-expired notice, an error code)', () => {
    expect(at('/login?error=not_allowlisted').search).toBe('?error=not_allowlisted');
  });

  it('keeps a return target an in-app link already set', () => {
    const from = { pathname: '/admin/settings', search: '' };
    expect(at({ pathname: '/login', state: { from } }).state).toEqual({ from });
  });

  it('only a state with a `from` path counts as a return target', () => {
    expect(hasReturnTarget(undefined)).toBe(false);
    expect(hasReturnTarget(null)).toBe(false);
    expect(hasReturnTarget({})).toBe(false);
    expect(hasReturnTarget({ from: 'x' })).toBe(false);
    expect(hasReturnTarget({ from: { pathname: '/' } })).toBe(true);
  });
});
