import type { AnyGameModule } from '@ludexa/game-registry';
import type { GameAvailability } from '@ludexa/game-sdk';
import { useEffect, useState } from 'react';

import { usePackVersion } from '../../packs/state';

/** The game's availability (#82), from this device only; null for a game that declares none, or before it is read. */
export function useGameAvailability(game: AnyGameModule | undefined): GameAvailability | null {
  const [availability, setAvailability] = useState<GameAvailability | null>(null);
  // Read again after a server pack was installed or removed (E04).
  const packVersion = usePackVersion();
  useEffect(() => {
    let live = true;
    if (!game?.availability) return;
    void game
      .availability()
      .then((a) => live && setAvailability(a))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [game, packVersion]);
  return availability;
}

/**
 * The name to show for a game (#187): the title its availability gives (for example the
 * game files a server added, "Prince of Persia"), else the manifest's name.
 */
export function useGameTitle(game: AnyGameModule | undefined): string {
  const availability = useGameAvailability(game);
  const title = availability?.title?.trim();
  return title ? title : (game?.manifest.name ?? '');
}
