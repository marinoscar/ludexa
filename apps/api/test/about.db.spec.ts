// The db tier: `GET /api/admin/about` (issue #67) through HTTP on the whole
// app. An administrator reads the API version and the deploy record (missing
// outside a deployment); no session is 401; a role without
// `system_settings:read` is 403.
import type { NestFastifyApplication } from '@nestjs/platform-fastify';

import { createApp } from '../src/main';

let app: NestFastifyApplication;
const run = `${Date.now()}`;

async function login(email: string, role: 'admin' | 'contributor' | 'viewer'): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/test/login', payload: { email, role } });
  expect(res.statusCode).toBe(302);
  const token = new URL(String(res.headers.location)).searchParams.get('token');
  if (!token) throw new Error(`test login for ${email} returned no token`);
  return token;
}

const as = (token: string) => ({ authorization: `Bearer ${token}` });

beforeAll(async () => {
  app = await createApp();
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app?.close();
});

describe('GET /api/admin/about', () => {
  it('answers 401 without a session', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/admin/about' })).statusCode).toBe(401);
  });

  it('answers 403 without system_settings:read', async () => {
    const viewer = await login(`about-viewer-${run}@example.test`, 'viewer');
    expect((await app.inject({ method: 'GET', url: '/api/admin/about', headers: as(viewer) })).statusCode).toBe(403);
  });

  it('shows an administrator the API version and the deploy record', async () => {
    const admin = await login(`about-admin-${run}@example.test`, 'admin');
    const res = await app.inject({ method: 'GET', url: '/api/admin/about', headers: as(admin) });
    expect(res.statusCode).toBe(200);
    const about = res.json<{ data: { api: { version: string }; deployInfoStatus: string } }>().data;
    expect(typeof about.api.version).toBe('string');
    expect(about.api.version.length).toBeGreaterThan(0);
    expect(about.deployInfoStatus).toBe('absent');
  });
});
