/**
 * The game's manifest data. The SDK's manifest type (issue #8) is not imported here;
 * the registry adapts this object when it wires the game in.
 */
export const solitaireManifest = {
  id: 'solitaire',
  title: 'Solitaire',
  description: 'Klondike: draw 1 or draw 3, Standard, Vegas or no scoring.',
  saveSchemaVersion: 1,
  dealAlgorithm: 1,
} as const;
