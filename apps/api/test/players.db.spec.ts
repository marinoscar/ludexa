// Inviting and removing players (#141, docs/runbooks/players.md), on a real
// PostgreSQL through HTTP:
//  - adding an address to the allowlist emails an invitation whose link opens
//    the app's sign-in (the mail transport is a fake that records the message);
//  - with email switched off, the address is still allowed and the failed
//    send is recorded, never an error for the administrator;
//  - deactivating a player makes `/api/auth/refresh` answer 401 for every one
//    of their sessions, and their device token is refused; reactivating lets
//    them back in;
//  - removing an address that never signed in stops it from signing in.
// Invented addresses only (`@example.test`).
import { ConfigService } from '@nestjs/config';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { EmailSettingsService, EmailTransportResolver } from '@marinoscar/platform-api/email';
import { AuthService } from '@marinoscar/platform-api/identity';

import { createApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';

const run = `${Date.now()}`;
const address = (name: string) => `${name}-${run}@example.test`;

let app: NestFastifyApplication;
let prisma: PrismaService;

interface SentMessage {
  to: unknown;
  subject: string;
  html: string;
  text?: string;
}
const sent: SentMessage[] = [];
let emailEnabled = true;

/** The administrator: the test login (which skips the allowlist; only the administrator uses it). */
async function adminSignIn(email: string): Promise<{ status: number; access?: string; location: string }> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/test/login', payload: { email, role: 'admin' } });
  const location = String(res.headers.location ?? '');
  const access = location ? (new URL(location).searchParams.get('token') ?? undefined) : undefined;
  return { status: res.statusCode, access, location };
}

/**
 * A player signing in with Google, through the platform's real sign-in (the
 * allowlist, the disabled-account check, the session): only the provider's
 * redirect is skipped. `denied` is the refusal's reason code.
 */
async function signIn(email: string): Promise<{ access?: string; refresh?: string; denied?: string }> {
  try {
    const tokens = (await app.get(AuthService).handleGoogleLogin({ id: `google-${email}`, email, displayName: 'Player A' })) as {
      accessToken: string;
      refreshToken: string;
    };
    return { access: tokens.accessToken, refresh: tokens.refreshToken };
  } catch (error) {
    const reason = (error as { reason?: unknown }).reason;
    if (typeof reason === 'string') return { denied: reason };
    throw error;
  }
}

const refresh = async (token: string) =>
  (await app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { refresh_token: token } })).statusCode;

const bearer = (access: string) => ({ authorization: `Bearer ${access}` });

/** The invitation for `email`, once the notification dispatch (scheduled after the request) has sent it. */
async function invitationFor(email: string): Promise<SentMessage> {
  for (let i = 0; i < 100; i++) {
    const found = sent.find((message) => JSON.stringify(message.to).includes(email));
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`no invitation was sent to ${email}`);
}

/** The delivery row the invitation left, once written. */
async function deliveryFor(email: string) {
  for (let i = 0; i < 100; i++) {
    const row = await prisma.notificationDelivery.findFirst({ where: { recipient: email }, orderBy: { createdAt: 'desc' } });
    // The row is written 'queued' and then updated by the send, so wait for the send to settle.
    if (row && row.status !== 'queued') return row;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`no settled delivery was recorded for ${email}`);
}

let admin: { access: string };

beforeAll(async () => {
  // The fake mail transport: email is set up (unless a test switches it off) and every message is kept.
  jest.spyOn(EmailSettingsService.prototype, 'get').mockImplementation(
    async () => ({ enabled: emailEnabled, provider: 'smtp', fromAddress: 'ludexa@example.test', fromName: 'Ludexa' }) as never,
  );
  jest.spyOn(EmailTransportResolver.prototype, 'send').mockImplementation(async (_settings: unknown, message: unknown) => {
    sent.push(message as SentMessage);
    return { success: true, messageId: `fake-${sent.length}` } as never;
  });
  app = await createApp();
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  prisma = app.get(PrismaService);
  const owner = await adminSignIn(address('owner'));
  if (!owner.access) throw new Error(`the administrator could not sign in (${owner.status} ${owner.location})`);
  admin = { access: owner.access };
});

afterAll(async () => {
  jest.restoreAllMocks();
  await app.close();
});

describe('inviting a player (#141)', () => {
  it('adding an address emails an invitation whose link opens the sign-in', async () => {
    const email = address('player-a');
    const res = await app.inject({ method: 'POST', url: '/api/allowlist', headers: bearer(admin.access), payload: { email } });
    expect(res.statusCode).toBe(201);

    const invitation = await invitationFor(email);
    const appUrl = String(app.get(ConfigService).get('appUrl') ?? '').replace(/\/+$/, '');
    expect(appUrl).not.toBe('');
    // The button and the plain-text part both point at the app's sign-in page.
    expect(invitation.html).toContain(`${appUrl}/login`);
    expect(invitation.text ?? '').toContain(`${appUrl}/login`);
    expect((await deliveryFor(email)).status).toBe('sent');

    // The invited player can now sign in.
    const player = await signIn(email);
    expect(player.access).toBeDefined();
  });

  it('with email switched off, the address is still allowed and the failed send is recorded', async () => {
    emailEnabled = false;
    try {
      const email = address('player-b');
      const res = await app.inject({ method: 'POST', url: '/api/allowlist', headers: bearer(admin.access), payload: { email } });
      expect(res.statusCode).toBe(201);
      const delivery = await deliveryFor(email);
      expect(delivery.status).toBe('failed');
      expect(delivery.error).toBe('Email sending is disabled.');
      expect(sent.some((message) => JSON.stringify(message.to).includes(email))).toBe(false);
      // Recovery: the administrator tells the player; signing in works.
      expect((await signIn(email)).access).toBeDefined();
    } finally {
      emailEnabled = true;
    }
  });

  it('an address that is not on the allowlist cannot sign in', async () => {
    expect(await signIn(address('not-invited'))).toEqual({ denied: 'not_allowlisted' });
  });
});

describe('removing a player (#141)', () => {
  it('removing an address that never signed in stops it from signing in', async () => {
    const email = address('player-c');
    const added = await app.inject({ method: 'POST', url: '/api/allowlist', headers: bearer(admin.access), payload: { email } });
    expect(added.statusCode).toBe(201);
    const id = added.json<{ data: { id: string } }>().data.id;
    const removed = await app.inject({ method: 'DELETE', url: `/api/allowlist/${id}`, headers: bearer(admin.access) });
    expect(removed.statusCode).toBeLessThan(300);
    expect(await signIn(email)).toEqual({ denied: 'not_allowlisted' });
  });

  it('deactivating a player ends every session at its next refresh; reactivating lets them back in', async () => {
    const email = address('player-d');
    expect((await app.inject({ method: 'POST', url: '/api/allowlist', headers: bearer(admin.access), payload: { email } })).statusCode).toBe(201);
    // Two devices.
    const phone = await signIn(email);
    const laptop = await signIn(email);
    if (!phone.refresh || !laptop.refresh || !phone.access) throw new Error('the player could not sign in');
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });

    const off = await app.inject({ method: 'PATCH', url: `/api/users/${user.id}`, headers: bearer(admin.access), payload: { isActive: false } });
    expect(off.statusCode).toBe(200);
    expect(await refresh(phone.refresh)).toBe(401);
    expect(await refresh(laptop.refresh)).toBe(401);
    // The access token in hand is refused too, and a new sign-in is refused.
    expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: bearer(phone.access) })).statusCode).toBe(401);
    expect(await signIn(email)).toEqual({ denied: 'account_disabled' });

    // Recovery: the administrator reactivates the player, who signs in again.
    const on = await app.inject({ method: 'PATCH', url: `/api/users/${user.id}`, headers: bearer(admin.access), payload: { isActive: true } });
    expect(on.statusCode).toBe(200);
    const back = await signIn(email);
    expect(back.refresh).toBeDefined();
    expect(await refresh(back.refresh as string)).toBe(200);
  });

  it('a deactivated player’s device token (the Android app) is refused', async () => {
    const email = address('player-e');
    expect((await app.inject({ method: 'POST', url: '/api/allowlist', headers: bearer(admin.access), payload: { email } })).statusCode).toBe(201);
    const player = await signIn(email);
    if (!player.access) throw new Error('the player could not sign in');
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    const pat = await app.inject({ method: 'POST', url: '/api/pat', headers: bearer(player.access), payload: { name: 'phone', durationValue: 30, durationUnit: 'days' } });
    expect(pat.statusCode).toBe(201);
    const token = pat.json<{ data: { token: string } }>().data.token;
    expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: bearer(token) })).statusCode).toBe(200);

    await app.inject({ method: 'PATCH', url: `/api/users/${user.id}`, headers: bearer(admin.access), payload: { isActive: false } });
    expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: bearer(token) })).statusCode).toBe(401);
  });
});
