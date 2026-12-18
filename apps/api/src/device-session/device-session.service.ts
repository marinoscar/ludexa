import { ForbiddenException, Injectable } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { DEVICE_PAT_EXPIRY_DAYS, renewedExpiry } from './device-session-lifetime';

/** What the app learns when it renews: whose session it holds and until when. Never a token. */
export interface DeviceSessionInfo {
  readonly accountId: string;
  readonly displayName: string | null;
  readonly expiresAt: string;
}

/** The one refusal code: the credential is not a live device-flow token (a hand-made PAT, a browser session). */
export const NOT_A_DEVICE_SESSION = 'not_a_device_session';

/**
 * Renews the personal access token a device collected through the device
 * authorization flow: its expiry, and its device session's
 * `credentialExpiresAt`, move to 365 days from now. Only a PAT linked to a
 * live (not revoked) device session of the caller is renewed, so a PAT made
 * by hand on the Access Tokens page is never extended, and revoking the
 * device session (or the token) still ends it at once.
 *
 * Platform gap (seam request): the identity slice's device flow has no way to
 * renew a collected PAT. Until it does, this app-owned route updates the two
 * rows itself, the same columns `DeviceAuthService.issuePatCredential` writes.
 */
@Injectable()
export class DeviceSessionService {
  constructor(private readonly prisma: PrismaService) {}

  async renew(userId: string, tokenId: string, now: Date = new Date()): Promise<DeviceSessionInfo> {
    const expiresAt = renewedExpiry(now);
    const user = await this.prisma.$transaction(async (tx) => {
      const session = await tx.deviceCode.findFirst({
        where: { patId: tokenId, userId, revokedAt: null, collectedAt: { not: null } },
        select: { id: true },
      });
      if (!session) return null;
      const pat = await tx.personalAccessToken.updateMany({
        where: { id: tokenId, userId, revokedAt: null, expiresAt: { gt: now } },
        data: { expiresAt, durationValue: DEVICE_PAT_EXPIRY_DAYS, durationUnit: 'days' },
      });
      if (pat.count !== 1) return null;
      await tx.deviceCode.update({ where: { id: session.id }, data: { credentialExpiresAt: expiresAt } });
      return tx.user.findUnique({ where: { id: userId }, select: { id: true, displayName: true, email: true } });
    });
    if (!user) throw new ForbiddenException({ code: NOT_A_DEVICE_SESSION, message: 'Only a device sign-in can be renewed' });
    return { accountId: user.id, displayName: user.displayName ?? user.email, expiresAt: expiresAt.toISOString() };
  }
}
