import type { SettingsCardDef } from '@marinoscar/platform-web/settings/ui';

/**
 * Where the per-user (account) settings live: `/account/settings`, beside the
 * consumer app's own `/settings` (theme, profile, about). The packaged cards
 * point at `/settings/...`; `underAccount` moves one under `/account`.
 */
export const ACCOUNT_SETTINGS_PATH = '/account/settings';

/** A packaged card (path `/settings/...`) moved under `/account/settings/...`. */
export function underAccount(card: SettingsCardDef): SettingsCardDef {
  const path = card.path?.startsWith('/settings/') ? `${ACCOUNT_SETTINGS_PATH}${card.path.slice('/settings'.length)}` : card.path;
  return { ...card, path };
}
