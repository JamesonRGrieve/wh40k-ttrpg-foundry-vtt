import { describe, expect, it } from 'vitest';
import { type OpposedSide, resolveOpposed } from './opposed.ts';
import {
    contestScore,
    isDieResult,
    passesRequestedTest,
    REQUESTED_TEST_OPTION,
    type RequestedTest,
    requestedTestDegrees,
    requestedTestOf,
} from './requested-test.ts';

function requested(overrides: Partial<RequestedTest> = {}): RequestedTest {
    return { target: 45, base: 45, parts: [], autoFail: false, degreesMethod: 'gen2', charBonus: 4, ...overrides };
}

describe('requested tests', () => {
    it('reads a test back from a roll or its JSON, and nothing from any other roll', () => {
        const stored = requested();
        expect(requestedTestOf({ total: 12, options: { [REQUESTED_TEST_OPTION]: stored } })).toBe(stored);
        expect(requestedTestOf({ total: 12, options: {} })).toBeNull();
        expect(requestedTestOf({ total: 12, options: { [REQUESTED_TEST_OPTION]: 'x' } })).toBeNull();
        expect(requestedTestOf(null)).toBeNull();
    });

    it('is roll-under, with 01 and 100 as printed, and fails when a condition says so', () => {
        expect(passesRequestedTest(requested(), 45)).toBe(true);
        expect(passesRequestedTest(requested(), 46)).toBe(false);
        expect(passesRequestedTest(requested({ target: 0 }), 1)).toBe(true);
        expect(passesRequestedTest(requested({ target: 120 }), 100)).toBe(false);
        expect(passesRequestedTest(requested({ autoFail: true }), 5)).toBe(false);
    });

    it("counts degrees the line's way", () => {
        expect(requestedTestDegrees(requested(), 29)).toBe(3);
        expect(requestedTestDegrees(requested({ degreesMethod: 'gen1' }), 29)).toBe(2);
        expect(requestedTestDegrees(requested(), 71)).toBe(4);
    });

    it('ranks two sides exactly as the opposed-test ladder does', () => {
        const sides = [
            { test: requested(), die: 12 },
            { test: requested(), die: 14 },
            { test: requested({ charBonus: 7 }), die: 14 },
            { test: requested({ target: 80 }), die: 44 },
            { test: requested(), die: 90 },
            { test: requested({ target: 30 }), die: 31 },
        ];
        const toSide = ({ test, die }: { test: RequestedTest; die: number }): OpposedSide => {
            const success = passesRequestedTest(test, die);
            const degrees = requestedTestDegrees(test, die);
            return { success, dos: success ? degrees : 0, dof: success ? 0 : degrees, charBonus: test.charBonus, roll: die };
        };
        const verdictOfScores = (a: number, b: number): string => (a === b ? 'stalemate' : a > b ? 'initiator' : 'target');
        for (const a of sides) {
            for (const b of sides) {
                expect(verdictOfScores(contestScore(a.test, a.die), contestScore(b.test, b.die))).toBe(resolveOpposed(toSide(a), toSide(b)).winner);
            }
        }
    });

    it('never scores a contest within the range of a die', () => {
        expect(isDieResult(contestScore(requested({ charBonus: 0 }), 45))).toBe(false);
        expect(isDieResult(contestScore(requested(), 99))).toBe(false);
        expect(isDieResult(1)).toBe(true);
        expect(isDieResult(100)).toBe(true);
        expect(isDieResult(undefined)).toBe(false);
    });
});
