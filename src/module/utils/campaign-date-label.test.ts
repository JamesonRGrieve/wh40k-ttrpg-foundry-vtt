import { afterEach, describe, expect, it, vi } from 'vitest';
import { campaignDateAt } from '../rules/campaign-date.ts';
import { WH40KSettings } from '../wh40k-rpg-settings.ts';
import { worldCampaignDate } from './campaign-date-label.ts';

const DAY = 86_400;

afterEach(() => vi.restoreAllMocks());

describe('worldCampaignDate (#754)', () => {
    it("counts the day and the date from this world's own inception settings", () => {
        const inceptionDate = WH40KSettings.getCampaignInceptionDate();
        vi.spyOn(WH40KSettings, 'getWorldTimeInception').mockReturnValue(10 * DAY);
        vi.spyOn(WH40KSettings, 'getCampaignInceptionDate').mockReturnValue(inceptionDate);
        expect(worldCampaignDate(10 * DAY).day).toBe(1);
        expect(worldCampaignDate(12 * DAY).day).toBe(3);
        expect(worldCampaignDate(12 * DAY)).toEqual(campaignDateAt(12 * DAY, 10 * DAY, inceptionDate));
    });
});
