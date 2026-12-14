import { describe, expect, it } from 'vitest';
import { movedMetres, parseDeclaredMove, parseTurnMoves, tookMoveAction, type TurnMove, undoMoves } from './turn-moves.ts';

const FIRST: TurnMove = { x: 0, y: 0, metres: 3, before: 'none' };
const SECOND: TurnMove = { x: 300, y: 0, metres: 2, before: 'half' };

describe('undoMoves (#768)', () => {
    it('undoing the only move gives its action back', () => {
        expect(undoMoves([FIRST], 'half', { x: 0, y: 0 })).toEqual({ moves: [], declared: 'none', refund: ['half'] });
        expect(undoMoves([FIRST], 'full', { x: 0, y: 0 })).toEqual({ moves: [], declared: 'none', refund: ['full'] });
        expect(undoMoves([FIRST], 'run', { x: 0, y: 0 })?.refund).toEqual(['full']);
    });

    it('undoing the second Half Move gives back only its own', () => {
        expect(undoMoves([FIRST, SECOND], 'twoHalves', { x: 300, y: 0 })).toEqual({ moves: [FIRST], declared: 'half', refund: ['half'] });
    });

    it('undoing both at once gives back both', () => {
        expect(undoMoves([FIRST, SECOND], 'twoHalves', { x: 0, y: 0 })).toEqual({ moves: [], declared: 'none', refund: ['half', 'half'] });
    });

    it('a step within the same declared move gives back nothing', () => {
        const step: TurnMove = { x: 100, y: 0, metres: 1, before: 'half' };
        expect(undoMoves([{ ...FIRST, metres: 1 }, step], 'half', { x: 100, y: 0 })).toEqual({
            moves: [{ ...FIRST, metres: 1 }],
            declared: 'half',
            refund: [],
        });
    });

    it('a move after Disengage keeps the Disengage', () => {
        expect(undoMoves([{ ...FIRST, before: 'disengage' }], 'disengage', { x: 0, y: 0 })).toEqual({ moves: [], declared: 'disengage', refund: [] });
    });

    it('is null when no move this turn started there', () => {
        expect(undoMoves([FIRST], 'half', { x: 999, y: 0 })).toBeNull();
        expect(undoMoves([], 'none', { x: 0, y: 0 })).toBeNull();
    });
});

describe('the turn record', () => {
    it('reads its flag, dropping what is malformed, and sums the metres', () => {
        const moves = parseTurnMoves([FIRST, { x: 1 }, null, { ...SECOND, before: 'sideways' }]);
        expect(moves).toEqual([FIRST, { ...SECOND, before: 'none' }]);
        expect(movedMetres(moves)).toBe(5);
        expect(parseTurnMoves(undefined)).toEqual([]);
        expect(parseDeclaredMove('run')).toBe('run');
        expect(parseDeclaredMove(3)).toBe('none');
    });
});

describe('tookMoveAction', () => {
    it('a Half or Full Move counts; a Run or a Disengage does not', () => {
        expect((['half', 'twoHalves', 'full', 'run', 'disengage', 'none'] as const).map((d) => tookMoveAction(d, [FIRST], true))).toEqual([
            true,
            true,
            true,
            false,
            false,
            false,
        ]);
    });

    it('any move counts where the table does not declare moves', () => {
        expect(tookMoveAction('none', [FIRST], false)).toBe(true);
        expect(tookMoveAction('none', [], false)).toBe(false);
    });
});
