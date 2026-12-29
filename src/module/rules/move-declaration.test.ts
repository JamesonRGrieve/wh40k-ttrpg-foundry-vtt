import { describe, expect, it } from 'vitest';
import { actionCostOf, allowanceFor, movePrompt, type MoveRates } from './move-declaration.ts';

/** AB 3: Half 3 m, Full 6 m, Run 18 m. */
const RATES: MoveRates = { half: 3, full: 6, run: 18 };

describe('the first move of a turn (#805)', () => {
    it('within the Half Move: a Half Move, or a Full Move or Run declared up front', () => {
        expect(movePrompt('none', 0, 1, RATES)).toEqual({ kind: 'declare', choices: ['half', 'full', 'run'] });
    });
    it('past the Half Move: straight to a Full Action, with Run offered; no Half', () => {
        expect(movePrompt('none', 0, 5, RATES)).toEqual({ kind: 'declare', choices: ['full', 'run'] });
    });
    it('past the Full Move: only Run', () => {
        expect(movePrompt('none', 0, 12, RATES)).toEqual({ kind: 'declare', choices: ['run'] });
    });
    it('past the Run Move: refused', () => {
        expect(movePrompt('none', 0, 20, RATES)).toEqual({ kind: 'refuse', remaining: 18 });
    });
});

describe('moving again in the same turn', () => {
    it('within what the declaration allows: no prompt', () => {
        expect(movePrompt('half', 1, 2, RATES)).toEqual({ kind: 'allow' });
        expect(movePrompt('full', 4, 2, RATES)).toEqual({ kind: 'allow' });
        expect(movePrompt('run', 10, 8, RATES)).toEqual({ kind: 'allow' });
    });
    it('past a Half Move: the other Half Action, up to two Half Moves', () => {
        expect(movePrompt('half', 3, 2, RATES)).toEqual({ kind: 'secondHalf' });
        expect(movePrompt('twoHalves', 3, 3, RATES)).toEqual({ kind: 'allow' });
    });
    it('past two Half Moves, or past a Full Move or Run: refused with what is left', () => {
        expect(movePrompt('half', 3, 4, RATES)).toEqual({ kind: 'refuse', remaining: 3 });
        expect(movePrompt('twoHalves', 5, 2, RATES)).toEqual({ kind: 'refuse', remaining: 1 });
        expect(movePrompt('full', 4, 3, RATES)).toEqual({ kind: 'refuse', remaining: 2 });
    });
    it('Disengage allows a Half Move', () => {
        expect(movePrompt('disengage', 0, 3, RATES)).toEqual({ kind: 'allow' });
        expect(movePrompt('disengage', 0, 4, RATES)).toEqual({ kind: 'refuse', remaining: 3 });
    });
});

describe('what the actions left can pay for (#768)', () => {
    it('drops the choices they cannot buy', () => {
        expect(movePrompt('none', 0, 2, RATES, 2)).toEqual({ kind: 'declare', choices: ['half', 'full', 'run'] });
        expect(movePrompt('none', 0, 2, RATES, 1)).toEqual({ kind: 'declare', choices: ['half'] });
    });
    it('reports no actions when nothing in reach can be bought', () => {
        expect(movePrompt('none', 0, 2, RATES, 0)).toEqual({ kind: 'noActions' });
        expect(movePrompt('half', 3, 2, RATES, 0)).toEqual({ kind: 'noActions' });
        expect(movePrompt('half', 3, 2, RATES, 1)).toEqual({ kind: 'secondHalf' });
    });
    it('a declared move still goes as far as it paid for, and too far is still refused', () => {
        expect(movePrompt('half', 1, 2, RATES, 0)).toEqual({ kind: 'allow' });
        expect(movePrompt('half', 2, 2, RATES, 0)).toEqual({ kind: 'refuse', remaining: 1 });
        expect(movePrompt('none', 0, 5, RATES, 1)).toEqual({ kind: 'refuse', remaining: 3 });
    });
});

/** The metres left that a refused move names. */
function refusedMetres(...args: Parameters<typeof movePrompt>): number {
    const prompt = movePrompt(...args);
    if (prompt.kind !== 'refuse') throw new Error(`expected a refusal, got ${prompt.kind}`);
    return prompt.remaining;
}

describe('the distance left is one the character can really move', () => {
    it.each([
        ['none', 0, null],
        ['none', 0, 1],
        ['half', 2, 1],
        ['half', 2, 0],
        ['twoHalves', 5, 0],
        ['full', 5, 0],
        ['run', 17, 0],
        ['disengage', 2, 0],
    ] as const)('%s after %d m with %s points', (declared, moved, points) => {
        const remaining = refusedMetres(declared, moved, 100, RATES, points);
        expect(remaining).toBeGreaterThan(0);
        expect(['allow', 'secondHalf', 'declare']).toContain(movePrompt(declared, moved, remaining, RATES, points).kind);
    });
});

describe('costs and allowances', () => {
    it('Half and the second Half cost a Half Action; Full and Run a Full Action', () => {
        expect([actionCostOf('half'), actionCostOf('secondHalf'), actionCostOf('full'), actionCostOf('run')]).toEqual(['half', 'half', 'full', 'full']);
    });
    it('each declaration allows its distance', () => {
        expect(['none', 'half', 'twoHalves', 'full', 'run', 'disengage'].map((d) => allowanceFor(d as Parameters<typeof allowanceFor>[0], RATES))).toEqual([
            0, 3, 6, 6, 18, 3,
        ]);
    });
});
