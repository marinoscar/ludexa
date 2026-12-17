import { Controller, ForbiddenException, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Auth, AuthCredential, CurrentUser, type AuthCredentialInfo } from '@marinoscar/platform-api/identity';

import { DeviceSessionService, NOT_A_DEVICE_SESSION, type DeviceSessionInfo } from './device-session.service';

/**
 * `/api/device-session`: the Android app's sign-in (docs/accounts.md,
 * "Android"). The app holds a device-flow personal access token natively and
 * calls this when online to keep its 180-day session alive.
 */
@ApiTags('Device session')
@Controller('device-session')
export class DeviceSessionController {
  constructor(private readonly sessions: DeviceSessionService) {}

  /** Renews the calling device-flow PAT to 180 days from now; answers whose it is. */
  @Post('renew')
  @HttpCode(200)
  @Auth()
  renew(@CurrentUser('id') userId: string, @AuthCredential() credential?: AuthCredentialInfo | null): Promise<DeviceSessionInfo> {
    if (credential?.kind !== 'pat') {
      throw new ForbiddenException({ code: NOT_A_DEVICE_SESSION, message: 'Only a device sign-in can be renewed' });
    }
    return this.sessions.renew(userId, credential.tokenId);
  }
}
