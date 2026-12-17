// The sign-in lifetime's configuration and the refresh cookie rewrite (#13,
// docs/accounts.md). The end-to-end lifetime, with a fake clock, is
// session-lifetime.db.spec.ts.
import configuration from '../src/config/configuration';
import { SESSION_REFRESH_TTL_DAYS, withRefreshCookieLifetime } from '../src/session/session-lifetime';

const DAY = 24 * 60 * 60;
const NOW = new Date('2026-12-01T10:00:00.000Z');

describe('the sign-in lifetime', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('keeps a refresh token 180 days and the access token 15 minutes', () => {
    expect(SESSION_REFRESH_TTL_DAYS).toBe(180);
    delete process.env.JWT_ACCESS_TTL_MINUTES;
    const config = configuration();
    expect(config.jwt.refreshTtlDays).toBe(180);
    expect(config.jwt.accessTtlMinutes).toBe(15);
  });

  it("is not shortened by the platform's generated JWT_REFRESH_TTL_DAYS=14", () => {
    process.env.JWT_REFRESH_TTL_DAYS = '14';
    expect(configuration().jwt.refreshTtlDays).toBe(180);
  });
});

describe('withRefreshCookieLifetime', () => {
  const set = 'refresh_token=abc123; Max-Age=1209600; Path=/api/auth; Expires=Tue, 15 Dec 2026 10:00:00 GMT; HttpOnly; SameSite=Lax';

  it('gives a refresh cookie being set the 180-day lifetime', () => {
    const next = withRefreshCookieLifetime(set, 180, NOW);
    expect(next).toContain(`Max-Age=${180 * DAY}`);
    expect(next).toContain(`Expires=${new Date(NOW.getTime() + 180 * DAY * 1000).toUTCString()}`);
    expect(next).toMatch(/^refresh_token=abc123;/);
    expect(next).toContain('HttpOnly');
    expect(next).toContain('Path=/api/auth');
    expect(next).toContain('SameSite=Lax');
  });

  it('adds no Expires when there was none', () => {
    expect(withRefreshCookieLifetime('refresh_token=abc; Max-Age=1209600; Path=/api/auth; HttpOnly', 180, NOW)).toBe(
      `refresh_token=abc; Max-Age=${180 * DAY}; Path=/api/auth; HttpOnly`,
    );
  });

  it.each([
    ['clearing the cookie on sign-out', 'refresh_token=; Max-Age=0; Path=/api/auth; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly'],
    ['an empty value', 'refresh_token=; Path=/api/auth; HttpOnly'],
    ['a refresh cookie without Max-Age', 'refresh_token=abc; Path=/api/auth; HttpOnly'],
    ['another cookie', 'other=abc; Max-Age=1209600; Path=/'],
    ['a cookie whose name only starts alike', 'refresh_token_x=abc; Max-Age=1209600; Path=/'],
  ])('leaves %s untouched', (_label, value) => {
    expect(withRefreshCookieLifetime(value, 180, NOW)).toBe(value);
  });
});
