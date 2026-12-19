/**
 * The game's tile on the home page (#189, #171): original art, drawn for Ludexa, bundled
 * with the game so it shows offline. A moonlit castle on a hill, with a pointer arrow.
 */
import type { GameTile } from '@ludexa/game-sdk';

export const tile: GameTile = {
  svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="#121a33"/><circle cx="250" cy="44" r="22" fill="#f3e6b0"/><circle cx="242" cy="38" r="20" fill="#121a33"/><g fill="#f3e6b0"><circle cx="40" cy="30" r="1.5"/><circle cx="90" cy="18" r="1.2"/><circle cx="150" cy="36" r="1.4"/><circle cx="200" cy="14" r="1.1"/><circle cx="296" cy="90" r="1.3"/></g><path d="M0 150 Q80 104 160 126 T320 140 V180 H0Z" fill="#1f2b4d"/><path d="M0 166 Q110 140 200 156 T320 160 V180 H0Z" fill="#2c3a63"/><g fill="#0b1022"><rect x="112" y="82" width="64" height="48"/><rect x="104" y="64" width="18" height="66"/><rect x="166" y="70" width="18" height="60"/><polygon points="104,64 113,48 122,64"/><polygon points="166,70 175,54 184,70"/><rect x="136" y="56" width="16" height="30"/><polygon points="136,56 144,40 152,56"/></g><g fill="#f2c14e"><rect x="110" y="80" width="5" height="7"/><rect x="172" y="88" width="5" height="7"/><rect x="141" y="66" width="5" height="7"/><rect x="138" y="106" width="12" height="24" rx="6"/></g><path d="M226 112 l0 34 l9 -9 l7 15 l6 -3 l-7 -14 l13 0 z" fill="#ffffff" stroke="#0b1022" stroke-width="2"/></svg>',
  alt: 'A castle on a hill under a crescent moon, with a pointer arrow.',
};
