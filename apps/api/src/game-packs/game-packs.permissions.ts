/**
 * Game packs (#161): deployment-wide, managed by administrators
 * (Administration → Game packs). The exact strings the admin controller
 * enforces and the web card declares.
 */
export const GAME_PACKS_PERMISSIONS = {
  GAME_PACKS_READ: {
    id: 'game_packs:read',
    description: 'View the game packs on this server',
    scope: 'system',
    defaultGrants: ['admin'],
  },
  GAME_PACKS_WRITE: {
    id: 'game_packs:write',
    description: 'Add, replace and remove game packs',
    scope: 'system',
    defaultGrants: ['admin'],
  },
} as const;
