import { AboutModule, resolveApiVersion } from '@marinoscar/platform-api/host';

import { platformHost } from './host';

/**
 * `GET /api/admin/about` (the host slice's): the API version, the deployment
 * mode, the deploy record `ludexa deploy` leaves on disk
 * (`<deploy root>/deploy-info/info.json`, mounted by `infra/compose/vps.compose.yml`)
 * and a database liveness fact. Guarded by `system_settings:read`, the
 * permission of the web app's About card (`apps/web/src/config/adminSections.tsx`).
 */
export const aboutModule = AboutModule.forRoot({
  apiVersion: () => resolveApiVersion(__dirname),
  host: platformHost,
});
