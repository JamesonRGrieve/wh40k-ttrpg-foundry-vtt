/**
 * A d100 test another module asked for (Monk's TokenBar): what the test was, kept on
 * the roll's options, and how it is judged from there. Foundry-free.
 *
 * Such a module keeps only the roll. The target, its parts and the line's way of
 * counting degrees travel with it, so every client can judge and explain the result.
 */

import { type DegreesMethod, getDegreeForMode, isD100Success } from '../rolls/roll-helpers.ts';

/** The roll option a requested test is stored under. */
export const REQUESTED_TEST_OPTION = 'wh40kTest';

/** One modifier of the target, named. */
export interface RequestedTestPart {
    readonly label: string;
    readonly value: number;
}

/** A requested test as it was rolled. */
export interface RequestedTest {
    /** The final target number. */
    readonly target: number;
    /** The target before modifiers. */
    readonly base: number;
    readonly parts: readonly RequestedTestPart[];
    /** Whether a condition fails the test whatever the die shows. */
    readonly autoFail: boolean;
    readonly degreesMethod: DegreesMethod;
    /** The tested characteristic's bonus, the first tie-break of an opposed test. */
    readonly charBonus: number;
}

/** Whether a stored roll option is a requested test. */
// eslint-disable-next-line no-restricted-syntax -- boundary: a Roll's `options` is an open JSON bag that other modules copy and store
function isRequestedTest(value: unknown): value is RequestedTest {
    return typeof value === 'object' && value !== null && 'target' in value && typeof value.target === 'number' && 'degreesMethod' in value;
}

/** A Roll, or the JSON of one. */
export interface RollLike {
    readonly total?: number | null | undefined;
    readonly options?: object | undefined;
}

/** The test a roll was made for, or null for any other roll. */
export function requestedTestOf(roll: RollLike | null | undefined): RequestedTest | null {
    const options = roll?.options;
    if (options === undefined || !(REQUESTED_TEST_OPTION in options)) return null;
    const test = options[REQUESTED_TEST_OPTION];
    return isRequestedTest(test) ? test : null;
}

/** Whether a die result passes the test. */
export function passesRequestedTest(test: RequestedTest, die: number): boolean {
    return !test.autoFail && isD100Success(die, test.target);
}

/** Degrees of success or failure, the base degree included. */
export function requestedTestDegrees(test: RequestedTest, die: number): number {
    const further = passesRequestedTest(test, die)
        ? getDegreeForMode(test.degreesMethod, test.target, die)
        : getDegreeForMode(test.degreesMethod, die, test.target);
    return Math.max(1, 1 + further);
}

/** What one degree, and one point of characteristic bonus, weigh in {@link contestScore}. */
const DEGREE_WEIGHT = 100_000;
const BONUS_WEIGHT = 1_000;

/**
 * A number that ranks two sides of an opposed test as the rules do, for a module that
 * gives the contest to the higher total: a success beats a failure, then more degrees,
 * then the higher characteristic bonus, then the lower die. A failure scores 0, so two
 * failures tie. A success never scores within 1 to 100, so a score is never read as a die.
 */
export function contestScore(test: RequestedTest, die: number): number {
    if (!passesRequestedTest(test, die)) return 0;
    return requestedTestDegrees(test, die) * DEGREE_WEIGHT + test.charBonus * BONUS_WEIGHT + (100 - die);
}

/** Whether a stored total is still a die result, not a {@link contestScore}. */
export function isDieResult(total: number | null | undefined): total is number {
    return typeof total === 'number' && total >= 1 && total <= 100;
}
