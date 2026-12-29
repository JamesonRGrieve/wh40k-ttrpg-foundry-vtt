/**
 * @file Unnatural Characteristic: what a trait adds to a characteristic's bonus.
 *
 * The lines print the trait in two shapes. Dark Heresy 1, Rogue Trader and Deathwatch
 * multiply the bonus ("Unnatural Strength (×2)"), each further selection raising the
 * multiplier by one, and leave movement on the natural Agility Bonus. Dark Heresy 2, Black
 * Crusade and Only War add the rating to the bonus ("Unnatural Strength (+4)") and grant
 * half of it as further degrees on a successful test.
 *
 * Which shape a trait uses is content: the trait's `unnatural` field. The characteristic is
 * the trait's specialization, the rating its level or the number printed in the
 * specialization. A printed `×` or `+` there wins over the field, so a trait borrowed from
 * another line still reads as its stat block prints it. Pure.
 */

/** How a trait changes the bonus: '' not at all, by multiplying it, or by adding to it. */
export const UNNATURAL_MODES = ['', 'multiply', 'add'] as const;
export type UnnaturalMode = (typeof UNNATURAL_MODES)[number];

/** The rating of a multiplying trait printed with none: one selection doubles the bonus. */
const UNRATED_MULTIPLIER = 2;

/** A trait as the rule reads it (a prepared item's `system`). */
export interface UnnaturalTraitSystem {
    unnatural?: UnnaturalMode | undefined;
    specialization?: string | undefined;
    level?: number | undefined;
}

/** An owned item as the rule reads it. */
export interface UnnaturalItem {
    type?: string | undefined;
    name?: string | null | undefined;
    system?: object | undefined;
}

/** What an actor's traits do to one characteristic's bonus. */
export interface UnnaturalEffect {
    /** The multiplier (1 = none). */
    multiplier: number;
    /** What is added after multiplying. */
    added: number;
}

export const NO_UNNATURAL: Readonly<UnnaturalEffect> = { multiplier: 1, added: 0 };

/** One trait's part, before the parts are combined. */
interface UnnaturalPart {
    characteristic: string;
    mode: Exclude<UnnaturalMode, ''>;
    rating: number;
}

/** "Weapon Skill (×2)" → `weaponSkill`: the schema key of the characteristic a specialization names. */
export function characteristicKeyOf(specialization: string): string {
    const words = /^[a-z ]+/i.exec(specialization.trim())?.[0].trim().toLowerCase().split(/ +/) ?? [];
    // A bare multiplier letter is not part of the name: "Strength x2".
    const named = words.filter((word) => word !== 'x' && word !== '');
    return named.map((word, index) => (index === 0 ? word : `${word.charAt(0).toUpperCase()}${word.slice(1)}`)).join('');
}

/** The mode a specialization prints with its number ("×2", "x2", "+4"), or '' when it prints neither sign. */
function printedMode(specialization: string): UnnaturalMode {
    if (/[x×]\s*\d/i.test(specialization)) return 'multiply';
    return /\+\s*\d/.test(specialization) ? 'add' : '';
}

/** One trait's part, or null when it is no Unnatural Characteristic or names no rating. */
function unnaturalPart(system: UnnaturalTraitSystem): UnnaturalPart | null {
    const authored = system.unnatural ?? '';
    if (authored === '') return null;
    const specialization = system.specialization ?? '';
    const characteristic = characteristicKeyOf(specialization);
    if (characteristic === '') return null;
    const mode = printedMode(specialization) === 'multiply' ? 'multiply' : printedMode(specialization) === 'add' ? 'add' : authored;
    const level = system.level ?? 0;
    const printed = Number(/\d+/.exec(specialization)?.[0] ?? 0);
    const rating = level > 0 ? level : printed > 0 ? printed : mode === 'multiply' ? UNRATED_MULTIPLIER : 0;
    return rating > 0 ? { characteristic, mode, rating } : null;
}

/**
 * What the actor's traits do to each characteristic they name. Two multiplying traits on
 * one characteristic combine as further selections do (×2 and ×2 make ×3); two adding ones sum.
 */
export function unnaturalEffects(items: Iterable<UnnaturalItem>): Record<string, UnnaturalEffect | undefined> {
    const effects: Record<string, UnnaturalEffect | undefined> = {};
    for (const item of items) {
        if (item.type !== 'trait' || item.system === undefined) continue;
        const part = unnaturalPart(item.system);
        if (part === null) continue;
        const current = effects[part.characteristic] ?? NO_UNNATURAL;
        effects[part.characteristic] =
            part.mode === 'multiply' ? { ...current, multiplier: current.multiplier + part.rating - 1 } : { ...current, added: current.added + part.rating };
    }
    return effects;
}

/**
 * The traits' effect joined with the multiplier typed on the sheet. The typed multiplier
 * and the trait state the same thing, so the higher one stands; they never stack.
 */
export function withSheetMultiplier(effect: UnnaturalEffect | undefined, sheetMultiplier: number): UnnaturalEffect {
    const base = effect ?? NO_UNNATURAL;
    return { multiplier: Math.max(base.multiplier, sheetMultiplier, 1), added: base.added };
}

/** A characteristic's bonus with its Unnatural traits: the tens digit, multiplied, then added to. */
export function unnaturalBonusOf(tensDigit: number, effect: UnnaturalEffect): number {
    return tensDigit * Math.max(1, effect.multiplier) + effect.added;
}

/** A prepared Agility, as {@link movementAgilityBonus} reads it. */
export interface MovementAgility {
    effectiveBonus: number;
    bonusModifier?: number | undefined;
    unnaturalMultiplier?: number | undefined;
}

/** The Agility Bonus movement reads: a multiplying trait does not change movement, an added rating does. */
export function movementAgilityBonus(agility: MovementAgility): number {
    const multiplier = agility.unnaturalMultiplier ?? 1;
    if (multiplier <= 1) return agility.effectiveBonus;
    const other = agility.bonusModifier ?? 0;
    return Math.floor((agility.effectiveBonus - other) / multiplier) + other;
}

/** The further degrees an added Unnatural rating grants a successful test on its characteristic: half, rounded down. */
export function unnaturalDegrees(added: number | undefined): number {
    return Math.floor(Math.max(0, added ?? 0) / 2);
}
