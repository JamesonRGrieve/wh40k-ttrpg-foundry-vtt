/**
 * Passive (always-on) modifier rows for the roll dialog (#484).
 *
 * Talents, traits, curses/malignancies, drug/active effects and conditions all
 * fold their flat numeric modifiers into an actor's characteristic / skill /
 * combat values through `creature.ts _applyItemModifiers`, which also records the
 * provenance (`{ name, type, value }`) in `actor.system.modifierSources`. The
 * Roll Test dialog surfaces those contributions as READ-ONLY rows so a player can
 * see WHY the target number is what it is — they are already baked into the base
 * target and are therefore never re-summed (that would double-count).
 *
 * The selection is a pure function so the display is unit-tested independently of
 * the dialog: a bucket/key mismatch here is the exact "the +20 is applied but
 * shows up nowhere" failure #484 tracks, and it must be caught by a runnable test
 * rather than only the licensed Tier-B suite.
 */

import { normalizeCharacteristicKey } from '../data/shared/characteristics.ts';
import { FATIGUE_SOURCE_TYPE } from '../rules/fatigue.ts';

/** One passive modifier as `creature.ts _applyItemModifiers` writes it. Internal
 *  to this module — `ModifierSourcesShape` is the exported surface. */
interface PassiveModifierEntry {
    name?: string;
    type?: string;
    value?: number;
}

/** A Fate entry, which also carries the item's UUIDs for the Fate breakdown (#689). */
interface FateModifierEntry {
    name: string;
    value?: number;
    uuid?: string | null;
    sourceUuid?: string | null;
}

/** `actor.system.modifierSources` — per-bucket passive provenance (#484). */
export interface ModifierSourcesShape {
    characteristics?: Record<string, PassiveModifierEntry[] | undefined> | undefined;
    skills?: Record<string, PassiveModifierEntry[] | undefined> | undefined;
    combat?: Record<string, PassiveModifierEntry[] | undefined> | undefined;
    fate?: FateModifierEntry[] | undefined;
}

/** A read-only passive row rendered in the modifiers panel (#484). */
export interface PassiveModifierRow {
    label: string;
    value: number;
    valueLabel: string;
    type: string;
}

/**
 * The always-on `modifiers.combat.<key>` contributions (Path A) as a roll modifier
 * map, one entry per contributing item keyed by its name, so each lands on the roll
 * card as its own sourced row rather than an unexplained total. Unlike the
 * characteristic / skill buckets, combat modifiers (to-hit, damage, penetration) are
 * NOT baked into any base value the roll starts from, so the roll must add them —
 * this is the read the roll / damage paths use to do so. Two entries sharing a name
 * are summed rather than one overwriting the other; zero-valued entries are dropped.
 *
 * @param sources  the actor's `system.modifierSources`, or `undefined`.
 * @param key      the combat key (`'attack'` / `'damage'` / `'penetration'`).
 */
export function passiveCombatModifiers(sources: ModifierSourcesShape | undefined, key: string): Record<string, number> {
    const totals: Record<string, number> = {};
    for (const entry of sources?.combat?.[key] ?? []) {
        if (typeof entry.value !== 'number' || entry.value === 0) continue;
        const label = entry.name ?? key;
        totals[label] = (totals[label] ?? 0) + entry.value;
    }
    return totals;
}

/** What a roll's base target is: a skill, or a characteristic. */
export type PassiveBaseKind = 'skill' | 'characteristic';

/**
 * Which kind of base the passive rows are folded into (#525), so the note under
 * them names it. A skill test's rows are in the skill; a characteristic test's,
 * and an attack rolled on a characteristic (WS / BS / S, which has no `rollKey`),
 * are in the characteristic. Mirrors the bucket choice in
 * {@link selectPassiveModifierRows}.
 */
export function passiveBaseKind(type: string, rollKey: string): PassiveBaseKind {
    return type === 'Skill' && rollKey !== '' ? 'skill' : 'characteristic';
}

/** The langpack key of the note under the passive rows for a base kind (#525). */
export function passiveModifierNoteKey(kind: PassiveBaseKind): 'WH40K.PassiveModifiers.AlreadyApplied' | 'WH40K.PassiveModifiers.AlreadyAppliedCharacteristic' {
    return kind === 'skill' ? 'WH40K.PassiveModifiers.AlreadyApplied' : 'WH40K.PassiveModifiers.AlreadyAppliedCharacteristic';
}

/** The `modifierSources` bucket a roll of the given `type` reads from. */
function bucketForType(type: string, sources: ModifierSourcesShape): Record<string, PassiveModifierEntry[] | undefined> | undefined {
    if (type === 'Skill') return sources.skills;
    if (type === 'Characteristic') return sources.characteristics;
    return sources.combat;
}

/**
 * The read-only passive-modifier rows for a roll — the always-on contributions
 * to `rollKey` from the bucket matching `type`. Empty when the roll has no key,
 * no provenance was recorded, or every entry is zero-valued.
 *
 * @param type     the roll's `type` (`'Skill'` / `'Characteristic'` / a combat type).
 * @param rollKey  the rolled key (e.g. `'medicae'`, `'weaponSkill'`).
 * @param sources  the actor's `system.modifierSources`, or `undefined`.
 */
export function selectPassiveModifierRows(type: string, rollKey: string, sources: ModifierSourcesShape | undefined): PassiveModifierRow[];
/**
 * A roll with no `rollKey` but a characteristic base (a weapon attack rolls BS or
 * WS) reads that characteristic's bucket instead: those are the modifiers baked
 * into its base target. The combat `attack` bucket is not shown here — it is added
 * to the target as its own sourced rows, so listing it again would double-count.
 */
export function selectPassiveModifierRows(
    type: string,
    rollKey: string,
    sources: ModifierSourcesShape | undefined,
    baseCharacteristicKey: string,
): PassiveModifierRow[];
export function selectPassiveModifierRows(
    type: string,
    rollKey: string,
    sources: ModifierSourcesShape | undefined,
    baseCharacteristicKey = '',
): PassiveModifierRow[] {
    if (rollKey === '' && baseCharacteristicKey !== '') return selectPassiveModifierRows('Characteristic', baseCharacteristicKey, sources);
    if (rollKey === '' || sources === undefined) return [];
    const entries = bucketForType(type, sources)?.[rollKey];
    if (entries === undefined) return [];
    return entries
        .filter((entry): entry is PassiveModifierEntry & { value: number } => typeof entry.value === 'number' && entry.value !== 0)
        .map((entry) => ({
            label: entry.name ?? '',
            value: entry.value,
            valueLabel: '–',
            type: entry.type ?? '',
        }));
}

/**
 * What fatigue took off the characteristic a skill test calls on (#114). The
 * characteristic's halving is in the skill's own value, so a skill test lists it
 * beside the skill's own rows; a characteristic test already reads that bucket.
 *
 * @param characteristicKey  the characteristic tested, by its full key or its abbreviation.
 * @param sources            the actor's `system.modifierSources`, or `undefined`.
 */
export function skillFatigueRows(characteristicKey: string, sources: ModifierSourcesShape | undefined): PassiveModifierRow[] {
    const key = normalizeCharacteristicKey(characteristicKey);
    return key === null ? [] : selectPassiveModifierRows('Characteristic', key, sources).filter((row) => row.type === FATIGUE_SOURCE_TYPE);
}

/** One passive bonus inside the base target, as a sourced, hoverable row (#781). */
export interface PassiveBaseComponent {
    key: string;
    /** The contributing item's name (Superior Chirurgeon). */
    label: string;
    value: number;
    /** The item's type, shown as its provenance. */
    source: string;
    /** The `wh40k-tooltip` "modifier" payload for the row. */
    tooltipData: string;
}

/** The base target split into its own value and the passive bonuses folded into it (#781). */
export interface PassiveBaseSplit {
    /** The characteristic or skill's own value, without the passive bonuses. */
    own: number;
    /** One row per passive bonus; empty when there are none or they do not fit inside the base. */
    components: PassiveBaseComponent[];
}

/**
 * Split a roll's base target into the characteristic or skill's own value plus each
 * passive bonus already folded into it, so "Base 55" reads "Base 35 +20 (Superior
 * Chirurgeon)". The rows are display only: they are already inside the base, so the
 * target is unchanged. When the rows would leave a negative own value (the base was
 * replaced, such as an untrained test's halving), or the base is 0 (a refused test,
 * or one cut off at 0), the base is shown whole.
 */
export function splitPassiveBase(baseTarget: number, rows: readonly PassiveModifierRow[]): PassiveBaseSplit {
    const folded = rows.reduce((sum, row) => sum + row.value, 0);
    const own = baseTarget - folded;
    if (rows.length === 0 || own < 0 || baseTarget <= 0) return { own: baseTarget, components: [] };
    return {
        own,
        components: rows.map((row, index) => ({
            key: `passive-${index}`,
            label: row.label,
            value: row.value,
            source: row.type,
            tooltipData: JSON.stringify({ title: row.label, sources: [{ name: row.type === '' ? row.label : row.type, value: row.value }] }),
        })),
    };
}
