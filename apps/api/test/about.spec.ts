// The About route (`GET /api/admin/about`, issue #67): mounted with the
// platform modules and guarded by `system_settings:read`, the exact permission
// of the web app's About card. No database: the route's metadata is read off
// the controller `AboutModule.forRoot()` built for this app.
import { PERMISSIONS_KEY } from '@marinoscar/platform-api/identity';
import { PATH_METADATA } from '@nestjs/common/constants';

import { aboutModule } from '../src/platform/about.config';
import { PLATFORM_MODULES } from '../src/platform/platform';

describe('the About route', () => {
  const [controller] = (aboutModule.controllers ?? []) as Array<new (...args: never[]) => object>;

  it('is mounted with the platform modules', () => {
    expect(PLATFORM_MODULES).toContain(aboutModule);
    expect(controller).toBeDefined();
  });

  it('serves GET /api/admin/about behind system_settings:read', () => {
    const prototype = controller!.prototype as Record<string, unknown>;
    const handlers = Object.getOwnPropertyNames(prototype)
      .filter((name) => name !== 'constructor' && typeof prototype[name] === 'function')
      .map((name) => prototype[name] as object);
    const paths = handlers.map((handler) => Reflect.getMetadata(PATH_METADATA, handler) as string | undefined);
    const base = String(Reflect.getMetadata(PATH_METADATA, controller!));
    expect(`${base}/${paths.find((path) => path !== undefined) ?? ''}`.replace(/\/+/g, '/').replace(/\/$/, '')).toMatch(/^\/?admin\/about$/);

    const permissions = [
      ...((Reflect.getMetadata(PERMISSIONS_KEY, controller!) as string[] | undefined) ?? []),
      ...handlers.flatMap((handler) => (Reflect.getMetadata(PERMISSIONS_KEY, handler) as string[] | undefined) ?? []),
    ];
    expect(permissions).toEqual(['system_settings:read']);
  });
});
