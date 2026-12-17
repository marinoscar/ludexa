import { sliceConsolePermissions } from '../slices/manifest';

/**
 * Who counts as an administrator: a holder of any permission that opens a
 * Console card (the exact strings the API enforces). `/admin/*` requires one;
 * each page then checks its own.
 */
export const ADMIN_PERMISSIONS: readonly string[] = [
  'system_settings:read',
  'users:read',
  'org_members:read',
  'organizations:read',
  'jobs:read',
  ...sliceConsolePermissions,
];
