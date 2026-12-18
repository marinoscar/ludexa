/**
 * The game's tile on the home page (#189): original art, drawn for Ludexa, bundled with
 * the game so it shows offline.
 */
import type { GameTile } from '@ludexa/game-sdk';

export const tile: GameTile = {
  svg: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 320 180\"><rect width=\"320\" height=\"180\" fill=\"#1b2140\"/><g fill=\"#2a3360\"><circle cx=\"70\" cy=\"90\" r=\"38\"/><circle cx=\"160\" cy=\"90\" r=\"38\"/><circle cx=\"250\" cy=\"90\" r=\"38\"/></g><g font-family=\"Arial,Helvetica,sans-serif\" font-weight=\"700\" font-size=\"40\" text-anchor=\"middle\" fill=\"#9fd8ff\"><text x=\"70\" y=\"104\">3</text><text x=\"160\" y=\"104\">7</text><text x=\"250\" y=\"104\" fill=\"#f4c542\">10</text></g><g fill=\"#9fd8ff\" font-family=\"Arial,Helvetica,sans-serif\" font-size=\"28\" font-weight=\"700\" text-anchor=\"middle\"><text x=\"115\" y=\"100\">+</text><text x=\"205\" y=\"100\">=</text></g><g stroke=\"#9fd8ff\" stroke-width=\"5\" stroke-linecap=\"round\"><path d=\"M40 158v-18M52 158v-18M64 158v-18M76 158v-18M34 154l48-12\"/></g></svg>",
  alt: "The sum 3 plus 7 equals 10, with tally marks.",
};
