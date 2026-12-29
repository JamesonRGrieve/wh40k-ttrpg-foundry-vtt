/**
 * @file Creatures that repair themselves in combat: Regeneration and Reanimation Protocols.
 *
 * A trait states what it does in its `recovery` field; nothing here names a trait.
 *
 * - `regeneration`: at the start of its turn a living, wounded creature takes a test, and a
 *   pass removes damage equal to the trait's rating. A Horde regains Magnitude instead.
 * - `reanimation`: at the end of each round a downed creature takes a test. A pass stands it
 *   up with Wounds equal to its Regeneration rating; a failure by enough degrees ends it for good.
 *
 * Pure: the dice, the writes and the chat card are in `actions/recovery-actions.ts`.
 */

import { isD100Success } from './_dice.ts';

export const RECOVERY_KINDS = ['', 'regeneration', 'reanimation'] as const;
export type RecoveryKind = Exclude<(typeof RECOVERY_KINDS)[number], ''>;

/** A trait's `recovery` field. */
export interface RecoveryField {
    kind: (typeof RECOVERY_KINDS)[number];
    /** The characteristic tested. */
    characteristic: string;
    /** The test's difficulty. */
    modifier: number;
    /** What a pass restores; 0 = the trait's own rating. */
    amount: number;
    /** A regenerating Horde also regains its current Magnitude divided by this; 0 = nothing more. */
    hordeDivisor: number;
    /** A downed creature that fails by this many degrees stays down for good; 0 = never. */
    giveUpDegrees: number;
}

/** An owned trait as recovery reads it. */
export interface RecoveryItem {
    type?: string | undefined;
    name?: string | null | undefined;
    system?: object | undefined;
}

/** A trait's system, as far as recovery reads it. */
interface RecoverySystem {
    recovery?: RecoveryField | undefined;
    level?: number | undefined;
    specialization?: string | undefined;
}

/** One recovery an actor has: the rule, what a pass restores, and the trait it came from. */
export interface Recovery {
    name: string;
    kind: RecoveryKind;
    characteristic: string;
    modifier: number;
    rating: number;
    hordeDivisor: number;
    giveUpDegrees: number;
}

/** The trait's rating: its level, or the number in its specialization ("5"). */
function ratingOf(system: RecoverySystem): number {
    const level = system.level ?? 0;
    return level > 0 ? level : Number(/\d+/.exec(system.specialization ?? '')?.[0] ?? 0);
}

/** One item's recovery, or null when it has none. */
function recoveryOf(item: RecoveryItem): Recovery | null {
    if (item.type !== 'trait' || item.system === undefined) return null;
    const system: RecoverySystem = item.system;
    const field = system.recovery;
    if (field === undefined || field.kind === '') return null;
    const { kind, characteristic, modifier, hordeDivisor, giveUpDegrees } = field;
    const rating = field.amount > 0 ? field.amount : ratingOf(system);
    return { name: item.name ?? '', kind, characteristic, modifier, rating, hordeDivisor, giveUpDegrees };
}

/** The actor's strongest recovery of each kind. */
export function recoveriesOf(items: Iterable<RecoveryItem>): Partial<Record<RecoveryKind, Recovery>> {
    const found: Partial<Record<RecoveryKind, Recovery>> = {};
    for (const item of items) {
        const recovery = recoveryOf(item);
        if (recovery === null) continue;
        const known = found[recovery.kind];
        if (known === undefined || recovery.rating > known.rating) found[recovery.kind] = recovery;
    }
    const { regeneration, reanimation } = found;
    // A reanimated creature stands up with its Regeneration rating unless its own trait names an amount.
    if (reanimation?.rating === 0) found.reanimation = { ...reanimation, rating: regeneration?.rating ?? 0 };
    return found;
}

/** A creature's health as recovery reads it. */
export interface RecoveryHealth {
    wounds: number;
    maxWounds: number;
    critical: number;
    /** Its Magnitude when it is a Horde, else null. */
    magnitude: { current: number; max: number } | null;
    /** Whether it is dead or unconscious. */
    down: boolean;
}

/** Whether the creature is out of the fight: dead, unconscious, or a Horde with no Magnitude left. */
export function isDowned(health: RecoveryHealth): boolean {
    return health.down || (health.magnitude !== null && health.magnitude.current <= 0);
}

/** Whether a recovery applies now: Regeneration to the living and hurt, Reanimation to the downed. */
export function recoveryApplies(recovery: Recovery, health: RecoveryHealth): boolean {
    if (recovery.rating <= 0) return false;
    if (recovery.kind === 'reanimation') return isDowned(health);
    if (isDowned(health)) return false;
    if (health.magnitude !== null) return health.magnitude.current < health.magnitude.max;
    return health.wounds < health.maxWounds || health.critical > 0;
}

/** What a passed test writes: the healed totals. */
export interface RecoveryGain {
    wounds: number;
    critical: number;
    magnitude: number | null;
    /** What was regained, for the card. */
    regained: number;
}

/** The health after a passed test. Removing damage takes Critical damage off first. */
export function recoveryGain(recovery: Recovery, health: RecoveryHealth): RecoveryGain {
    const { rating, kind } = recovery;
    if (health.magnitude !== null) {
        const share = kind === 'regeneration' && recovery.hordeDivisor > 0 ? Math.floor(health.magnitude.current / recovery.hordeDivisor) : 0;
        const magnitude = Math.min(health.magnitude.max, Math.max(0, health.magnitude.current) + rating + share);
        return { wounds: health.wounds, critical: health.critical, magnitude, regained: magnitude - Math.max(0, health.magnitude.current) };
    }
    if (kind === 'reanimation') {
        const risen = Math.min(health.maxWounds, rating);
        return { wounds: risen, critical: 0, magnitude: null, regained: risen };
    }
    const fromCritical = Math.min(rating, health.critical);
    const wounds = Math.min(health.maxWounds, health.wounds + rating - fromCritical);
    return { wounds, critical: health.critical - fromCritical, magnitude: null, regained: fromCritical + wounds - health.wounds };
}

/** How a recovery test came out. */
export interface RecoveryTestResult {
    base: number;
    modifier: number;
    target: number;
    /** The d100, or null when the GM ruled the outcome. */
    roll: number | null;
    passed: boolean;
    degreesOfFailure: number;
    /** A downed creature that failed badly enough to stay down for good. */
    over: boolean;
}

/**
 * Score a recovery test: a d100 with the actor's line's count of degrees of failure, or
 * `forced`, the GM's ruling, which needs no roll.
 */
export function resolveRecoveryTest(
    recovery: Recovery,
    base: number,
    outcome: { roll: number; countFailure: (target: number, roll: number) => number } | { forced: boolean },
): RecoveryTestResult {
    const { modifier, giveUpDegrees, kind } = recovery;
    const target = base + modifier;
    if ('forced' in outcome) return { base, modifier, target, roll: null, passed: outcome.forced, degreesOfFailure: 0, over: false };
    const { roll, countFailure } = outcome;
    const passed = isD100Success(roll, target);
    const degreesOfFailure = passed ? 0 : Math.max(0, countFailure(target, roll));
    const over = kind === 'reanimation' && !passed && giveUpDegrees > 0 && degreesOfFailure >= giveUpDegrees;
    return { base, modifier, target, roll, passed, degreesOfFailure, over };
}
