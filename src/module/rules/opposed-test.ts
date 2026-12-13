/**
 * Opposed skill and characteristic tests against a chosen opponent (#787).
 *
 * Any skill or characteristic test can be made opposed: the roller picks the
 * opponent (the same target selector an attack uses) and the test the opponent
 * resists with, and the opponent's owner (the GM for an NPC) rolls that test on
 * a prompt. The victor is decided by the shared #449 ladder (`opposed.ts`).
 *
 * This module holds the content-agnostic parts: the default opposing test for a
 * rolled skill, the value the dialog's "Opposed by" select carries, and the
 * verdict. Foundry-free so it is directly unit-testable.
 */

import { type OpposedSide, resolveOpposed } from './opposed.ts';

/** Whether the opponent resists with a skill or a characteristic. */
export type OpposingTestKind = 'skill' | 'characteristic';

/** The test the opponent makes: a skill key (`awareness`) or a characteristic key (`willpower`). */
export interface OpposingTest {
    readonly kind: OpposingTestKind;
    readonly key: string;
}

const skillTest = (key: string): OpposingTest => ({ kind: 'skill', key });
const characteristicTest = (key: string): OpposingTest => ({ kind: 'characteristic', key });

/**
 * The test each skill is opposed by, where the skill rules name one (Dark Heresy 2e:
 * Awareness and Stealth oppose each other, Deceive and Scrutiny, Sleight of Hand is
 * opposed by Awareness, Charm / Intimidate / Interrogation by Willpower, Commerce by
 * Commerce; the first-edition skills: Concealment, Silent Move and Shadowing by
 * Awareness, Disguise by Scrutiny). A skill or characteristic not listed is opposed
 * by the same test. Kept beside the Special Uses' own oppositions (rules/skill-uses.ts).
 */
const OPPOSING_TESTS: Readonly<Record<string, OpposingTest>> = {
    awareness: skillTest('stealth'),
    stealth: skillTest('awareness'),
    deceive: skillTest('scrutiny'),
    scrutiny: skillTest('deceive'),
    sleightOfHand: skillTest('awareness'),
    concealment: skillTest('awareness'),
    silentMove: skillTest('awareness'),
    shadowing: skillTest('awareness'),
    disguise: skillTest('scrutiny'),
    charm: characteristicTest('willpower'),
    intimidate: characteristicTest('willpower'),
    interrogation: characteristicTest('willpower'),
};

/**
 * The test an opponent resists the rolled test with by default. The GM may pick
 * another in the roll dialog or on the opponent's prompt.
 * @param kind  Whether the roller tests a skill or a characteristic.
 * @param key   The rolled skill or characteristic key.
 */
export function defaultOpposingTest(kind: OpposingTestKind, key: string): OpposingTest {
    if (kind === 'skill') {
        const listed = OPPOSING_TESTS[key];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess parser mismatch: tsconfig.json types the record access as possibly undefined, the ESLint parser project does not
        if (listed !== undefined) return listed;
    }
    return { kind, key };
}

/** The value an "Opposed by" select option carries: `skill:awareness`, `characteristic:willpower`. */
export function encodeOpposingTest(test: OpposingTest): string {
    return `${test.kind}:${test.key}`;
}

/** The opposing test a select value names, or null for a malformed value. */
export function decodeOpposingTest(value: string): OpposingTest | null {
    const split = value.indexOf(':');
    if (split <= 0) return null;
    const kind = value.slice(0, split);
    const key = value.slice(split + 1);
    if (key === '' || (kind !== 'skill' && kind !== 'characteristic')) return null;
    return { kind, key };
}

/** One side of an opposed test as it was rolled: the result and the tie-break inputs. */
export interface OpposedTestSide {
    readonly success: boolean;
    readonly dos: number;
    readonly dof: number;
    /** The tested characteristic's bonus (a skill's governing characteristic). */
    readonly charBonus: number;
    /** The d100 result. */
    readonly roll: number;
}

/** Who won an opposed test, by how many degrees, and why. */
export interface OpposedTestVerdict {
    readonly winner: 'initiator' | 'target' | 'stalemate';
    /** The winner's degrees of victory; 0 when a tie-break or a stalemate decided it. */
    readonly margin: number;
    /** What decided it: the degrees, the higher characteristic bonus, the lower roll, or both failing. */
    readonly decidedBy: 'degrees' | 'charBonus' | 'roll' | 'bothFailed' | 'deadHeat';
}

/**
 * Resolve an opposed test with the full RAW ladder: a success beats a failure, more
 * degrees of success win, then the higher characteristic bonus, then the lower roll;
 * both failing is a stalemate.
 */
export function opposedTestVerdict(initiator: OpposedTestSide, target: OpposedTestSide): OpposedTestVerdict {
    const toSide = (side: OpposedTestSide): OpposedSide => ({
        success: side.success,
        dos: side.dos,
        dof: side.dof,
        charBonus: side.charBonus,
        roll: side.roll,
    });
    const result = resolveOpposed(toSide(initiator), toSide(target));
    if (result.winner === 'stalemate') {
        return { winner: 'stalemate', margin: 0, decidedBy: initiator.success ? 'deadHeat' : 'bothFailed' };
    }
    if (initiator.success !== target.success || initiator.dos !== target.dos) return { ...result, decidedBy: 'degrees' };
    return { ...result, decidedBy: initiator.charBonus !== target.charBonus ? 'charBonus' : 'roll' };
}
