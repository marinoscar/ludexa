/**
 * The Solitaire view (issue #22), loaded lazily by the registry (`loadView`). The
 * default export is the component the shell renders; the rest is for tests, #23 (input
 * on the same elements) and #26 (the settings sheet's keys and choices).
 */
export { default } from './SolitaireView';
export { chromeFor, tableSize, TableMenu, STATUS_HEIGHT, ACTION_HEIGHT, RAIL_WIDTH } from './SolitaireView';
export type { Chrome, SolitaireViewProps } from './SolitaireView';
export { Board, placeCards } from './Board';
export type { BoardHighlight, BoardProps, PlacedCard } from './Board';
export { CardView, CardBack, SuitShape, LudexaMark, rankText, FONT_BODY, FONT_DISPLAY } from './Card';
export * from './layout';
export * from './appearance';
export * from './labels';
