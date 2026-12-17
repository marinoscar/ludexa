/**
 * The Solitaire view (issue #22), loaded lazily by the registry (`loadView`). The
 * default export is the component the shell renders; the rest is for tests, #23 (input
 * on the same elements: `Table`, the pure input rules in `moves` and `focus`, motion and
 * announcements) and #26 (the settings sheet: `TableMenu` on the table, `SolitaireSettingsView` on the game's page).
 */
export { default } from './SolitaireView';
export { chromeFor, tableSize, STATUS_HEIGHT, ACTION_HEIGHT, RAIL_WIDTH } from './SolitaireView';
export type { Chrome, SolitaireViewProps } from './SolitaireView';
export { TableMenu, settingStoreKey } from './TableMenu';
export type { MenuSettingKey, TableMenuProps } from './TableMenu';
export { SolitaireSettingsView } from './SettingsView';
export { Board, placeCards } from './Board';
export type { BoardHighlight, BoardInteraction, BoardProps, PlacedCard, UnitRef } from './Board';
export { Table, DRAG_THRESHOLD, LONG_PRESS_MS, DOUBLE_TAP_MS } from './Table';
export type { TableProps } from './Table';
export * from './moves';
export * from './focus';
export * from './motion';
export * from './announce';
export { CardView, CardBack, SuitShape, LudexaMark, rankText, FONT_BODY, FONT_DISPLAY } from './Card';
export * from './layout';
export * from './appearance';
export * from './labels';
