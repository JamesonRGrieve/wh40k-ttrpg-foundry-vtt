import { describe, expect, it } from 'vitest';
import { decodeOpposingTest, defaultOpposingTest, encodeOpposingTest, type OpposedTestSide, opposedTestVerdict } from './opposed-test.ts';

/** A rolled side: a success with `dos` degrees, or a failure with `dof`. */
function side(over: Partial<OpposedTestSide>): OpposedTestSide {
    return { success: true, dos: 1, dof: 0, charBonus: 3, roll: 40, ...over };
}

describe('the default opposing test (#787)', () => {
    it('follows the skill chapters where they name one', () => {
        expect(defaultOpposingTest('skill', 'stealth')).toEqual({ kind: 'skill', key: 'awareness' });
        expect(defaultOpposingTest('skill', 'awareness')).toEqual({ kind: 'skill', key: 'stealth' });
        expect(defaultOpposingTest('skill', 'deceive')).toEqual({ kind: 'skill', key: 'scrutiny' });
        expect(defaultOpposingTest('skill', 'scrutiny')).toEqual({ kind: 'skill', key: 'deceive' });
        expect(defaultOpposingTest('skill', 'sleightOfHand')).toEqual({ kind: 'skill', key: 'awareness' });
        expect(defaultOpposingTest('skill', 'silentMove')).toEqual({ kind: 'skill', key: 'awareness' });
        expect(defaultOpposingTest('skill', 'disguise')).toEqual({ kind: 'skill', key: 'scrutiny' });
        expect(defaultOpposingTest('skill', 'charm')).toEqual({ kind: 'characteristic', key: 'willpower' });
        expect(defaultOpposingTest('skill', 'intimidate')).toEqual({ kind: 'characteristic', key: 'willpower' });
    });

    it('is the same test otherwise: a contest of Commerce, an opposed Strength test', () => {
        expect(defaultOpposingTest('skill', 'commerce')).toEqual({ kind: 'skill', key: 'commerce' });
        expect(defaultOpposingTest('characteristic', 'strength')).toEqual({ kind: 'characteristic', key: 'strength' });
    });

    it('never reads a skill row for a characteristic test of the same name', () => {
        expect(defaultOpposingTest('characteristic', 'awareness')).toEqual({ kind: 'characteristic', key: 'awareness' });
    });
});

describe('the "Opposed by" value', () => {
    it('round-trips a skill and a characteristic', () => {
        for (const test of [
            { kind: 'skill', key: 'awareness' },
            { kind: 'characteristic', key: 'willpower' },
        ] as const) {
            expect(decodeOpposingTest(encodeOpposingTest(test))).toEqual(test);
        }
    });

    it('rejects a malformed value', () => {
        expect(decodeOpposingTest('')).toBeNull();
        expect(decodeOpposingTest('awareness')).toBeNull();
        expect(decodeOpposingTest('skill:')).toBeNull();
        expect(decodeOpposingTest(':awareness')).toBeNull();
        expect(decodeOpposingTest('talent:awareness')).toBeNull();
    });
});

describe('the verdict follows the RAW ladder', () => {
    it('a success beats a failure, by the degrees between them', () => {
        expect(opposedTestVerdict(side({ dos: 2 }), side({ success: false, dos: 0, dof: 1 }))).toEqual({
            winner: 'initiator',
            margin: 3,
            decidedBy: 'degrees',
        });
        expect(opposedTestVerdict(side({ success: false, dos: 0, dof: 2 }), side({ dos: 1 }))).toEqual({ winner: 'target', margin: 3, decidedBy: 'degrees' });
    });

    it('both succeeding: more degrees of success wins', () => {
        expect(opposedTestVerdict(side({ dos: 2 }), side({ dos: 1 }))).toEqual({ winner: 'initiator', margin: 1, decidedBy: 'degrees' });
    });

    it('equal degrees: the higher characteristic bonus wins (the DH2 example: Strength 34 beats 28)', () => {
        expect(opposedTestVerdict(side({ dos: 2, charBonus: 3, roll: 22 }), side({ dos: 2, charBonus: 2, roll: 22 }))).toEqual({
            winner: 'initiator',
            margin: 0,
            decidedBy: 'charBonus',
        });
    });

    it('equal degrees and bonus: the lower roll wins', () => {
        expect(opposedTestVerdict(side({ dos: 1, roll: 31 }), side({ dos: 1, roll: 18 }))).toEqual({ winner: 'target', margin: 0, decidedBy: 'roll' });
    });

    it('both failing is a stalemate; an exact tie is a dead heat', () => {
        expect(opposedTestVerdict(side({ success: false, dos: 0, dof: 1 }), side({ success: false, dos: 0, dof: 3 }))).toEqual({
            winner: 'stalemate',
            margin: 0,
            decidedBy: 'bothFailed',
        });
        expect(opposedTestVerdict(side({}), side({}))).toEqual({ winner: 'stalemate', margin: 0, decidedBy: 'deadHeat' });
    });
});
