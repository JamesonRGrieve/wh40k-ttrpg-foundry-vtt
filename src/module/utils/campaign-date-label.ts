/**
 * @file The campaign day and Imperial date of a world-time instant, read against this
 * world's campaign inception settings (#754). The pure arithmetic is `rules/campaign-date.ts`.
 */

import { type CampaignDate, campaignDateAt } from '../rules/campaign-date.ts';
import { WH40KSettings } from '../wh40k-rpg-settings.ts';

/** The campaign day and Imperial date of `worldTime` (seconds) in this world. */
export function worldCampaignDate(worldTime: number): CampaignDate {
    return campaignDateAt(worldTime, WH40KSettings.getWorldTimeInception(), WH40KSettings.getCampaignInceptionDate());
}
