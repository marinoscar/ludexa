/**
 * The backup sync permission, as data (the app's part of
 * `src/platform/permissions.ts`: registered and seeded after the platform's).
 * Every signed-in player may back up their own data, so every org role holds
 * it, the default `viewer` role included.
 */
export const SYNC_PERMISSIONS = {
  SYNC_USE: {
    id: 'sync:use',
    description: 'Back up and restore own game results, achievements and settings (backup sync)',
    scope: 'org',
    defaultGrants: ['viewer', 'contributor', 'org_admin'],
  },
} as const;
