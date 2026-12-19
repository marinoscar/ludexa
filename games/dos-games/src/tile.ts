/**
 * The game's tile on the home page (#189): original art, drawn for Ludexa, bundled with
 * the game so it shows offline. A classic beige computer with a prompt on its screen.
 */
import type { GameTile } from '@ludexa/game-sdk';

export const tile: GameTile = {
  svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="#10241c"/><rect x="88" y="22" width="144" height="104" rx="8" fill="#d9cfb4"/><rect x="100" y="33" width="120" height="80" rx="4" fill="#06140e"/><g fill="#5cf08f" font-family="Courier New,monospace" font-weight="700" font-size="16"><text x="108" y="58">C:\\&gt;_</text><text x="108" y="80" font-size="11" fill="#2fbf6a">PLAY.EXE</text></g><rect x="140" y="126" width="40" height="10" fill="#bfb497"/><rect x="70" y="136" width="180" height="26" rx="4" fill="#d9cfb4"/><g fill="#a89e82"><rect x="80" y="142" width="160" height="5" rx="2"/><rect x="80" y="151" width="160" height="5" rx="2"/></g><rect x="258" y="140" width="26" height="22" rx="10" fill="#d9cfb4"/></svg>',
  alt: 'A classic beige computer with a DOS prompt on its screen.',
};
