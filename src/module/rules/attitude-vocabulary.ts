/**
 * @file The Event Tracker's closed vocabularies (#755): an NPC's attitude (toward the party or a
 * player character), a relationship's state, and a relationship's type. They are the event
 * graph's schema, the same lists the campaign's frontmatter is authored against, so the tracker
 * stores only these values and prints each through its langpack label, never as a raw slug.
 *
 * Attitudes are a seven-point baseline scale plus nuance attitudes, each filed under the baseline
 * band it shades, which is the band its badge is coloured as.
 */

/** The baseline attitude scale, friendliest first. */
export const BASELINE_ATTITUDES = ['friendly', 'helpful', 'cautious-neutral', 'neutral', 'wary', 'hostile', 'enraged'] as const;
export type BaselineAttitude = (typeof BASELINE_ATTITUDES)[number];

/** Nuance attitudes, by the baseline band each one shades. */
export const NUANCE_ATTITUDES = {
    helpful: ['warm', 'cooperative', 'professional', 'confiding', 'candid', 'open', 'grateful', 'trusting', 'peaceful'],
    'cautious-neutral': ['guarded', 'cautious', 'reserved', 'observant', 'curious', 'hidden', 'briefed', 'controlled'],
    wary: ['evasive', 'obstructive', 'defensive', 'desperate', 'cornered', 'disrupted', 'anxious', 'distressed', 'breaking', 'dismissed'],
} as const satisfies Partial<Record<BaselineAttitude, readonly string[]>>;
type NuanceBand = keyof typeof NUANCE_ATTITUDES;
export type NuanceAttitude = (typeof NUANCE_ATTITUDES)[NuanceBand][number];

/** A placeholder while an NPC has not been found yet: not an attitude, but a permitted state. */
export const MISSING_ATTITUDE = 'missing';

export type Attitude = BaselineAttitude | NuanceAttitude | typeof MISSING_ATTITUDE;

/** A relationship's state, and the state an influence moves it to. */
export const RELATIONSHIP_STATES = ['ally', 'friendly', 'neutral', 'wary', 'rival', 'enemy'] as const;
export type RelationshipState = (typeof RELATIONSHIP_STATES)[number];

/** A relationship's type. */
export const RELATIONSHIP_TYPES = ['mentor', 'ally', 'rival', 'enemy', 'family', 'lover', 'subordinate', 'superior', 'acquaintance', 'contagii-bond'] as const;
export type RelationshipType = (typeof RELATIONSHIP_TYPES)[number];

const NUANCE_BAND: ReadonlyMap<string, NuanceBand> = new Map(
    (Object.entries(NUANCE_ATTITUDES) as Array<[NuanceBand, readonly string[]]>).flatMap(([band, members]) => members.map((member) => [member, band] as const)),
);

/** Every value an attitude may hold: the baseline scale, then each band's nuances, then `missing`. */
export const ATTITUDES: readonly Attitude[] = [...BASELINE_ATTITUDES, ...Object.values(NUANCE_ATTITUDES).flat(), MISSING_ATTITUDE];

export function isAttitude(value: string): value is Attitude {
    return (ATTITUDES as readonly string[]).includes(value);
}

export function isRelationshipState(value: string): value is RelationshipState {
    return (RELATIONSHIP_STATES as readonly string[]).includes(value);
}

export function isRelationshipType(value: string): value is RelationshipType {
    return (RELATIONSHIP_TYPES as readonly string[]).includes(value);
}

/** The baseline band an attitude is coloured as: itself for a baseline attitude, its band for a nuance one. */
export function attitudeBand(attitude: Attitude): BaselineAttitude | typeof MISSING_ATTITUDE {
    return NUANCE_BAND.get(attitude) ?? (attitude as BaselineAttitude | typeof MISSING_ATTITUDE);
}

/** A slug as the PascalCase segment its langpack key uses (`cautious-neutral` → `CautiousNeutral`). */
export function vocabularyKeySegment(slug: string): string {
    return slug
        .split('-')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join('');
}
