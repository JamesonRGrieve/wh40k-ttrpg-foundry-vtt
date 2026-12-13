/**
 * @file Fatigue on the token (#773): one Fatigued icon per level of Fatigue, so a
 * character with 3 levels shows three. The numeric track (`system.fatigue.value`)
 * and the Fatigued effects are kept in step both ways:
 * - the number changes (the sheet, a rest, a rider) → icons are added or removed
 *   to match;
 * - a Fatigued icon is added or removed by hand (the token HUD, a crit rider's
 *   condition) → the number becomes the icon count.
 *
 * Only the first Fatigued effect carries the condition's modifiers; the others are
 * plain markers, so a stack of icons never stacks the condition's penalty. The
 * fatigue track's own penalties stay where they are.
 *
 * A LEAF: pure plans, no Foundry globals.
 */

/** The status id of the Fatigued condition. */
export const FATIGUED_STATUS_ID = 'fatigued';

/** The operation option the sync's own writes carry, so its hooks skip them. */
export const FATIGUE_SYNC_OPTION = 'wh40kFatigueSync';

/** A Fatigued effect on the actor, as far as the plan reads it. */
export interface FatigueIcon {
    readonly id: string;
    /** True when the effect carries modifier changes (the first, full copy of the condition). */
    readonly hasChanges: boolean;
}

/** What to do to make the icons match the track. */
export interface FatigueIconPlan {
    /** How many icons to add. The first carries the condition's modifiers only when no icon is left that does. */
    readonly add: number;
    /** Whether the first added icon is the full condition (with its modifiers). */
    readonly addFull: boolean;
    /** The effect ids to remove. */
    readonly remove: string[];
}

/**
 * The icons to add or remove so their count equals the fatigue level.
 * Markers go before the full condition, so the last icon standing keeps the modifiers.
 * @param level  The fatigue track's value.
 * @param icons  The Fatigued effects on the actor, in their order.
 */
export function fatigueIconPlan(level: number, icons: readonly FatigueIcon[]): FatigueIconPlan {
    const wanted = Math.max(0, Math.trunc(level));
    if (icons.length < wanted) {
        return { add: wanted - icons.length, addFull: !icons.some((icon) => icon.hasChanges), remove: [] };
    }
    const markersFirst = [...icons.filter((icon) => !icon.hasChanges).reverse(), ...icons.filter((icon) => icon.hasChanges).reverse()];
    return { add: 0, addFull: false, remove: markersFirst.slice(0, icons.length - wanted).map((icon) => icon.id) };
}
