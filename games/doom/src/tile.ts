/**
 * The game's tile on the home page (#189): original art, drawn for Ludexa, bundled with
 * the game so it shows offline. A corridor in perspective, lit by a glowing doorway.
 */
import type { GameTile } from '@ludexa/game-sdk';

export const tile: GameTile = {
  svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="#140c0a"/><polygon points="0,0 120,60 120,120 0,180" fill="#3a2219"/><polygon points="320,0 200,60 200,120 320,180" fill="#2c1912"/><polygon points="0,0 320,0 200,60 120,60" fill="#22140f"/><polygon points="0,180 320,180 200,120 120,120" fill="#4e2e21"/><rect x="120" y="60" width="80" height="60" fill="#ff7a3d"/><rect x="138" y="72" width="44" height="48" fill="#f2c14e"/><g fill="#1a0802"><rect x="150" y="96" width="20" height="24"/><circle cx="160" cy="90" r="7"/></g><g stroke="#5e3626" stroke-width="2"><line x1="40" y1="20" x2="40" y2="160"/><line x1="80" y1="40" x2="80" y2="140"/><line x1="280" y1="20" x2="280" y2="160"/><line x1="240" y1="40" x2="240" y2="140"/></g></svg>',
  alt: 'A dark corridor leading to a glowing doorway.',
};
