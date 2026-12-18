import { Box } from '@mui/material';
import type { GameManifest } from '@ludexa/game-sdk';
import type { ReactElement } from 'react';

/** The game's tile picture (#189), from its bundled SVG: shown offline, no request made. */
export function tileSource(manifest: GameManifest): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(manifest.tile.svg)}`;
}

/** The tile, filling its box at 16:9. */
export function GameTile({ manifest, width }: { manifest: GameManifest; width?: number }): ReactElement {
  return (
    <Box
      component="img"
      src={tileSource(manifest)}
      alt={manifest.tile.alt}
      data-game-tile={manifest.id}
      draggable={false}
      sx={{ display: 'block', width: width ?? '100%', aspectRatio: '16 / 9', objectFit: 'cover', bgcolor: manifest.theme.colors.ground, flexShrink: 0 }}
    />
  );
}
