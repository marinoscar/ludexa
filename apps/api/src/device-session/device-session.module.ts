import { Module } from '@nestjs/common';

import { DeviceSessionController } from './device-session.controller';
import { DeviceSessionService } from './device-session.service';

/** The Android app's 180-day device sign-in (#14, docs/accounts.md). */
@Module({
  controllers: [DeviceSessionController],
  providers: [DeviceSessionService],
})
export class DeviceSessionModule {}
