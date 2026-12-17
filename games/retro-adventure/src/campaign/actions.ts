import type { RuntimeEvent } from '../runtime/runtime-events';
import type { CampaignAction } from './engine';

/**
 * The runtime events the campaign keeps, as engine actions; everything else
 * (ready, checkpoint, errors) stays with the view. A level completed past the
 * pack's last level ends the campaign.
 */
export function toCampaignAction(event: RuntimeEvent, lastLevel: number): CampaignAction | null {
  switch (event.type) {
    case 'levelStarted':
      return { type: 'levelStarted', level: event.level, health: event.health, maxHealth: event.maxHealth };
    case 'died':
    case 'timerExpired':
    case 'campaignCompleted':
      return { type: event.type, level: event.level };
    case 'levelCompleted':
      if (event.nextLevel > lastLevel) return { type: 'campaignCompleted', level: event.level };
      return { type: 'levelCompleted', level: event.level, nextLevel: event.nextLevel, health: event.health, maxHealth: event.maxHealth, skipped: event.skipped };
    default:
      return null;
  }
}
