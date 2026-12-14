/**
 * @file The tests a hit demands of its target (#769): a weapon quality's (Toxic, Concussive,
 * Snare, Shocking, …) and a Critical Damage row's "test or …" clauses.
 *
 * The test is content (Direction #7): a quality authors it as `system.hitTests`, a
 * Critical Damage row as `system.effects.<severity>.tests`, and this module only reads that
 * shape. No quality or row is named here.
 *
 * Pure: the caller rolls the d100 and any formulas and passes the results in. The grenade
 * rider (#623) scores its tests and times its effects through the same helpers.
 */

import { aggregateRollTarget } from '../rolls/aggregate-target.ts';
import { degreesOfFailure, isD100Success } from './_dice.ts';
import { RIDER_DURATION_KINDS } from './grenade-rider.ts';

/**
 * How long a failed test's effect lasts: the grenade rider's kinds, plus `damageSuffered`.
 *
 * - `degreesOfFailure` — `base` rounds plus the degrees of failure over `divisor`
 *   (Concussive's one per degree has divisor 1, DH2 Shocking's half has 2).
 * - `damageSuffered`   — `base` rounds plus the hit's damage after soak over `divisor`
 *   (Rogue Trader Shocking's half the damage suffered).
 * - `roll`             — `formula` rounds.
 * - `encounter`        — until the end of the encounter.
 * - `''`               — no printed duration.
 */
export const HIT_TEST_DURATION_KINDS = [...RIDER_DURATION_KINDS, 'damageSuffered'] as const;
type HitTestDurationKind = (typeof HIT_TEST_DURATION_KINDS)[number];

/** Which way a divided duration rounds. */
export const HIT_TEST_ROUNDINGS = ['up', 'down'] as const;
type HitTestRounding = (typeof HIT_TEST_ROUNDINGS)[number];

/**
 * How much damage the hit must have dealt (after armour and Toughness Bonus) before the
 * test applies: `''` any hit (even one that deals none, Flame), `any` at least 1 point
 * (Shocking, Toxic), `strengthBonus` more than the target's Strength Bonus (Concussive's Prone).
 */
export const HIT_TEST_DAMAGE_THRESHOLDS = ['', 'any', 'strengthBonus'] as const;
type HitTestDamageThreshold = (typeof HIT_TEST_DAMAGE_THRESHOLDS)[number];

/** When the test is taken: `''` as the hit lands, `endOfTurn` at the end of the target's turn (DH2 Toxic). */
export const HIT_TEST_TIMINGS = ['', 'endOfTurn'] as const;
type HitTestTiming = (typeof HIT_TEST_TIMINGS)[number];

/** How long a failed test's effect lasts. */
interface HitTestDuration {
    kind: HitTestDurationKind;
    base: number;
    formula: string;
    /** Degrees (or points of damage) per round of a divided duration; 1 when absent. */
    divisor?: number;
    /** Which way a divided duration rounds; up when absent. */
    round?: HitTestRounding;
}

/** Damage a failed test deals (Toxic's 1d10), its type and what it ignores. `formula` '' for none. */
interface HitTestFailDamage {
    formula: string;
    /** The damage type key; '' takes the weapon's own. */
    damageType: string;
    ignoresArmour: boolean;
    ignoresToughness: boolean;
}

/** Characteristic damage a failed test deals: `formula` plus `perDegree` per degree of failure. */
interface HitTestCharacteristicDamage {
    characteristic: string;
    formula: string;
    perDegree: number;
}

/** A test a hit demands of its target, as a quality or a Critical Damage row authors it. */
export interface HitTestData {
    /** The characteristic tested; '' for a consequence with no test. */
    characteristic: string;
    /** The flat difficulty (Challenging +0 is 0). */
    modifier: number;
    /** A further modifier per level of the quality's (X); 0 on a Critical Damage row. */
    modifierPerLevel: number;
    /** A further modifier per point of damage the hit dealt after soak (DH1 Toxic's −5). */
    modifierPerDamage: number;
    /** A further modifier per Armour point on the struck location (DH1 Shocking's +10). */
    modifierPerArmour: number;
    /** A further modifier per degree of success the attack scored (DW Concussive's −10). */
    modifierPerAttackDegree: number;
    damageThreshold: HitTestDamageThreshold;
    timing: HitTestTiming;
    /** The condition registry id a failure applies; '' when the consequence is no registry condition. */
    condition: string;
    duration: HitTestDuration;
    failDamage: HitTestFailDamage;
    characteristicDamage: HitTestCharacteristicDamage;
    /** Levels of Fatigue a failure adds; 0 for none. */
    fatigue: number;
    /** The RollTable UUID a failure rolls on (Hallucinogenic Effects); '' for none. */
    effectTable: string;
    /**
     * Scored on the d100 of the test before it from the same source: one test with several
     * consequences ("Toughness test or be Stunned for 1 round and knocked Prone"). When both
     * deal characteristic damage with one formula, that damage is rolled once and applied
     * to each characteristic ("1d10 Perception and Fellowship damage").
     */
    sharedRoll: boolean;
}

/** A hit test with nothing in it: no test, no consequence. */
export function noHitTest(): HitTestData {
    return {
        characteristic: '',
        modifier: 0,
        modifierPerLevel: 0,
        modifierPerDamage: 0,
        modifierPerArmour: 0,
        modifierPerAttackDegree: 0,
        damageThreshold: '',
        timing: '',
        condition: '',
        duration: { kind: '', base: 0, formula: '', divisor: 1, round: 'up' },
        failDamage: { formula: '', damageType: '', ignoresArmour: false, ignoresToughness: false },
        characteristicDamage: { characteristic: '', formula: '', perDegree: 0 },
        fatigue: 0,
        effectTable: '',
        sharedRoll: false,
    };
}

/** The raw shape a pack document stores: any subset of the fields, nested objects partial. */
type RawHitTest = Partial<Omit<HitTestData, 'duration' | 'failDamage' | 'characteristicDamage'>> & {
    duration?: Partial<HitTestDuration>;
    failDamage?: Partial<HitTestFailDamage>;
    characteristicDamage?: Partial<HitTestCharacteristicDamage>;
};

/** A stored hit test (a quality's `system.hitTests` entry, a crit row's `tests` entry) merged over the empty one. */
// eslint-disable-next-line no-restricted-syntax -- boundary: raw is an untyped hit-test payload read off a pack document's index row, merged over the default here
export function hitTestFromRaw(raw: unknown): HitTestData {
    const base = noHitTest();
    if (raw === null || typeof raw !== 'object') return base;
    const r = raw as RawHitTest;
    return {
        ...base,
        ...r,
        duration: { ...base.duration, ...r.duration },
        failDamage: { ...base.failDamage, ...r.failDamage },
        characteristicDamage: { ...base.characteristicDamage, ...r.characteristicDamage },
    };
}

/** A quality as a hit carries it: its id, display name and (X) level (0 for an unrated quality). */
export interface HitQuality {
    identifier: string;
    name: string;
    level: number;
}

/** What a hit needs to read its tests (#769): its qualities and the line whose packs author them. */
export interface HitTestSource {
    qualities: HitQuality[];
    weaponLine: string;
}

/** A hit's test source as the damage card's Assign button carries it (a chat card keeps no live objects). */
export function serializeHitTestSource(source: HitTestSource): string {
    return JSON.stringify(source);
}

/** One serialised quality, or null for anything that is not one. */
function hitQualityFrom(raw: object): HitQuality | null {
    if (!('identifier' in raw) || typeof raw.identifier !== 'string') return null;
    if (!('name' in raw) || typeof raw.name !== 'string') return null;
    const level = 'level' in raw && typeof raw.level === 'number' ? raw.level : 0;
    return { identifier: raw.identifier, name: raw.name, level };
}

/*
 * Validation is hand-written, as in rules/scene-lighting: a runtime zod import would add
 * the library to the shipped bundle for one small check.
 */

/** Read a serialised test source back; no qualities for a missing or malformed one. */
export function parseHitTestSource(raw: string | undefined): HitTestSource {
    const none: HitTestSource = { qualities: [], weaponLine: '' };
    if (raw === undefined || raw === '') return none;
    let parsed: ReturnType<typeof JSON.parse>;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return none;
    }
    if (typeof parsed !== 'object' || parsed === null) return none;
    const listed = 'qualities' in parsed && Array.isArray(parsed.qualities) ? parsed.qualities : [];
    return {
        qualities: listed
            .filter((entry) => typeof entry === 'object' && entry !== null)
            .map(hitQualityFrom)
            .filter((quality) => quality !== null),
        weaponLine: 'weaponLine' in parsed && typeof parsed.weaponLine === 'string' ? parsed.weaponLine : '',
    };
}

/** Where a test modifier came from, for the card's provenance rows. */
export type HitTestComponentSource = 'difficulty' | 'level' | 'damage' | 'armour' | 'attackDegree';

/** One provenance-bearing modifier on a test. */
interface HitTestComponent {
    source: HitTestComponentSource;
    value: number;
}

/** A rolled d100 test scored against its target. */
export interface ScoredTest<C> {
    /** The characteristic total before modifiers. */
    base: number;
    /** The final target after the ±60-capped modifiers. */
    target: number;
    roll: number;
    components: C[];
    passed: boolean;
    /** Degrees of failure; 0 on a pass. */
    degreesOfFailure: number;
}

/**
 * Score a d100 test: base plus the capped modifiers, roll-under. A natural 01 passes above
 * the target and a natural 100 fails at or under it; a failure counts at least one degree.
 */
export function scoreD100Test<C extends { source: string; value: number }>(base: number, components: C[], roll: number): ScoredTest<C> {
    const modifiers: Record<string, number> = {};
    for (const component of components) modifiers[component.source] = (modifiers[component.source] ?? 0) + component.value;
    const target = aggregateRollTarget(base, modifiers);
    const passed = isD100Success(roll, target);
    const degrees = passed ? 0 : Math.max(1, degreesOfFailure(roll, target));
    return { base, target, roll, components, passed, degreesOfFailure: degrees };
}

/** `amount` over the duration's divisor, rounded its way. */
function divided(duration: HitTestDuration, amount: number): number {
    const quotient = amount / Math.max(1, duration.divisor ?? 1);
    return duration.round === 'down' ? Math.floor(quotient) : Math.ceil(quotient);
}

/**
 * A duration's rounds after a failure by `degrees` on a hit that dealt `damageSuffered`:
 * base plus the divided degrees or damage, the rolled rounds, or null for none or the encounter.
 */
export function durationRounds(duration: HitTestDuration, degrees: number, rolledRounds: number | null, damageSuffered = 0): number | null {
    if (duration.kind === '') return null;
    const rounds: Record<Exclude<HitTestDurationKind, ''>, () => number | null> = {
        degreesOfFailure: () => duration.base + divided(duration, degrees),
        damageSuffered: () => duration.base + divided(duration, damageSuffered),
        roll: () => rolledRounds,
        encounter: () => null,
    };
    return rounds[duration.kind]();
}

/** Whether the hit test has its target test (a consequence with no test lands on every hit). */
export function hitTestHasTest(test: HitTestData): boolean {
    return test.characteristic !== '';
}

/** Whether the hit test has anything to resolve: a test, a condition, or damage. */
export function hitTestIsResolvable(test: HitTestData): boolean {
    return (
        hitTestHasTest(test) ||
        test.condition !== '' ||
        test.failDamage.formula !== '' ||
        hitTestDealsCharacteristicDamage(test) ||
        test.fatigue > 0 ||
        test.effectTable !== ''
    );
}

/** Whether a failure rolls a duration (a `roll` duration with a condition to time). */
export function hitTestRollsDuration(test: HitTestData): boolean {
    return test.condition !== '' && test.duration.kind === 'roll' && test.duration.formula !== '';
}

/** Whether a failure deals characteristic damage. */
export function hitTestDealsCharacteristicDamage(test: HitTestData): boolean {
    return test.characteristicDamage.characteristic !== '' && test.characteristicDamage.formula !== '';
}

/** What the hit did to its target, as the test reads it. */
export interface HitTestHit {
    /** The quality's (X) level; 0 for a Critical Damage row or an unrated quality. */
    level: number;
    /** The hit's damage after armour and Toughness Bonus. */
    damageSuffered: number;
    /** The Armour points on the struck location. */
    armour: number;
    /** The target's Strength Bonus. */
    strengthBonus: number;
    /** The degrees of success the attack scored. */
    attackDegrees: number;
}

/** Whether the hit dealt enough damage for the test to apply. */
export function hitTestApplies(test: HitTestData, hit: Pick<HitTestHit, 'damageSuffered' | 'strengthBonus'>): boolean {
    if (test.damageThreshold === '') return true;
    const passes: Record<Exclude<HitTestDamageThreshold, ''>, () => boolean> = {
        any: () => hit.damageSuffered > 0,
        strengthBonus: () => hit.damageSuffered > hit.strengthBonus,
    };
    return passes[test.damageThreshold]();
}

/** The modifiers on the test, each with its provenance; a +0 row is left out (#616). */
export function hitTestComponents(test: HitTestData, hit: HitTestHit): HitTestComponent[] {
    const components: HitTestComponent[] = [
        { source: 'difficulty', value: test.modifier },
        { source: 'level', value: test.modifierPerLevel * Math.max(0, hit.level) },
        { source: 'damage', value: test.modifierPerDamage * Math.max(0, hit.damageSuffered) },
        { source: 'armour', value: test.modifierPerArmour * Math.max(0, hit.armour) },
        { source: 'attackDegree', value: test.modifierPerAttackDegree * Math.max(0, hit.attackDegrees) },
    ];
    return components.filter((component) => component.value !== 0);
}

/** The damage a failure dealt, and what it ignores. */
export interface HitTestDamageDealt {
    amount: number;
    /** The damage type key; '' takes the weapon's own. */
    damageType: string;
    ignoresArmour: boolean;
    ignoresToughness: boolean;
}

/** What one hit test did to its target. */
export interface HitTestResult {
    /** The rolled test; null when the test has none or was not rolled. */
    test: ScoredTest<HitTestComponent> | null;
    /** Whether the consequence lands: a failed test, or a consequence with no test. */
    suffers: boolean;
    condition: string;
    /** How many rounds the condition lasts; null for no round count. */
    rounds: number | null;
    untilEncounterEnd: boolean;
    failDamage: HitTestDamageDealt | null;
    /** The table a failure rolls on; '' for none. */
    effectTable: string;
    characteristicDamage: { characteristic: string; amount: number } | null;
    fatigue: number;
}

/** Inputs for one hit test's result. */
export interface HitTestInput {
    test: HitTestData;
    hit: HitTestHit;
    /** The target's total in the tested characteristic (0 for no test). */
    characteristic: number;
    /** The d100, or null when the test has none. */
    roll: number | null;
    /** The rolled `roll` duration, the rolled fail damage and characteristic damage; null when not rolled. */
    rolledRounds: number | null;
    rolledFailDamage: number | null;
    rolledCharacteristicDamage: number | null;
    /** The GM's ruling in place of the test (true: the consequence lands); absent for a rolled test. */
    forced?: boolean;
}

/** What the test did to its target. */
export function resolveHitTest(input: HitTestInput): HitTestResult {
    const { test } = input;
    const ruled = input.forced !== undefined;
    const scored =
        !ruled && hitTestHasTest(test) && input.roll !== null ? scoreD100Test(input.characteristic, hitTestComponents(test, input.hit), input.roll) : null;
    const suffers = input.forced ?? (scored === null ? !hitTestHasTest(test) : !scored.passed);
    // A GM ruling of failure counts as one degree, so a per-degree consequence still lands.
    const degrees = scored?.degreesOfFailure ?? (input.forced === true ? 1 : 0);
    const { failDamage, characteristicDamage } = test;
    return {
        test: scored,
        suffers,
        condition: test.condition,
        rounds: suffers && test.condition !== '' ? durationRounds(test.duration, degrees, input.rolledRounds, input.hit.damageSuffered) : null,
        untilEncounterEnd: suffers && test.condition !== '' && test.duration.kind === 'encounter',
        failDamage:
            suffers && failDamage.formula !== '' && input.rolledFailDamage !== null
                ? {
                      amount: input.rolledFailDamage,
                      damageType: failDamage.damageType,
                      ignoresArmour: failDamage.ignoresArmour,
                      ignoresToughness: failDamage.ignoresToughness,
                  }
                : null,
        characteristicDamage:
            suffers && hitTestDealsCharacteristicDamage(test) && input.rolledCharacteristicDamage !== null
                ? { characteristic: characteristicDamage.characteristic, amount: input.rolledCharacteristicDamage + characteristicDamage.perDegree * degrees }
                : null,
        fatigue: suffers ? test.fatigue : 0,
        effectTable: suffers ? test.effectTable : '',
    };
}
