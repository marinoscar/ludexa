/**
 * The library's line for a campaign in progress (#91): mode, level, campaign time
 * and where a resume really starts. Honest by construction: the only checkpoint
 * kind is the start of a level, so the line says so (#92 kept it that way).
 */
import { deserializeCampaign } from './codec';
import { ADVENTURE_MODES, PRACTICE_PACK_ID, type CampaignState } from './state';

export function formatCampaignTime(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

export function campaignResumeLine(save: { readonly state: unknown; readonly saveSchemaVersion: number }): string | null {
  try {
    const state = deserializeCampaign(save.state, save.saveSchemaVersion);
    if (state.status !== 'playing') return null;
    const mode = ADVENTURE_MODES.find((m) => m.id === state.mode)?.label ?? state.mode;
    // A campaign on the bundled practice levels says so (#187): its owner may expect the server's game.
    const practice = state.mode !== 'training' && state.contentPackId === PRACTICE_PACK_ID ? 'Practice levels · ' : '';
    return `${practice}${mode} · Level ${state.level} · ${formatCampaignTime(state.elapsedMs)} · Resume from start of level`;
  } catch {
    return null;
  }
}

/**
 * What the host's New game asks before it ends a campaign in progress (#93). A
 * finished campaign has nothing to lose, so it asks nothing.
 */
export function campaignNewGameQuestion(state: CampaignState): string | null {
  if (state.status !== 'playing') return null;
  const mode = ADVENTURE_MODES.find((m) => m.id === state.mode)?.label ?? state.mode;
  return `Start a new campaign? Your ${mode} campaign on level ${state.level} (${formatCampaignTime(state.elapsedMs)} played) ends and is not kept.`;
}
