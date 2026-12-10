/**
 * @file A world-time instant as the table reads it (#754): the campaign day (Day 1 is the
 * inception day) and the canonical Imperial date, both counted from the campaign's inception.
 * The world-time widget and every recorded moment (a Black Crusade champion's apotheosis)
 * read the same pair, never a raw seconds count.
 */

import { addSecondsToImperialDate, formatImperialDate, type ImperialDate } from './imperial-date.ts';
import { dayNumberSince, displayDayNumber } from './world-time.ts';

/** An instant as the campaign day and the Imperial date. */
export interface CampaignDate {
    /** The campaign day, 1-based. */
    day: number;
    /** The Imperial date stamp (`check.fraction.year.M<millennium>`). */
    date: string;
}

/**
 * The campaign day and Imperial date of `worldTime` (seconds), for a campaign that began at
 * world time `inceptionStamp` on `inceptionDate`.
 */
export function campaignDateAt(worldTime: number, inceptionStamp: number, inceptionDate: ImperialDate): CampaignDate {
    return {
        day: displayDayNumber(dayNumberSince(inceptionStamp, worldTime)),
        date: formatImperialDate(addSecondsToImperialDate(inceptionDate, worldTime - inceptionStamp)),
    };
}
