import { describe, expect, it } from 'vitest';
import { agedAim, aimAvailability, type AimSituation, parseCarriedAim, preselectedAim } from './carried-aim.ts';

/** A fresh turn, a Half Action attack, nothing aimed. */
const FRESH: AimSituation = { carried: null, pointsLeft: 2, attackPoints: 1, reacted: false, isGM: false };

describe('parseCarriedAim', () => {
    it('reads a stored Aim and refuses anything else', () => {
        expect(parseCarriedAim({ kind: 'half', fromLastTurn: false })).toEqual({ kind: 'half', fromLastTurn: false });
        expect(parseCarriedAim({ kind: 'full', fromLastTurn: true })).toEqual({ kind: 'full', fromLastTurn: true });
        for (const raw of [null, undefined, 'half', [], {}, { kind: 'none' }]) expect(parseCarriedAim(raw)).toBeNull();
    });
});

describe('agedAim', () => {
    it('carries an Aim into the next turn, and no further', () => {
        const taken = { kind: 'full', fromLastTurn: false } as const;
        const carried = agedAim(taken);
        expect(carried).toEqual({ kind: 'full', fromLastTurn: true });
        expect(agedAim(carried)).toBeNull();
        expect(agedAim(null)).toBeNull();
    });
});

describe('aimAvailability (#768)', () => {
    it('Half Aim costs a Half Action on top of the attack, so it must fit', () => {
        expect(aimAvailability('half', FRESH)).toEqual({ open: true, points: 1, reason: null });
        expect(aimAvailability('half', { ...FRESH, pointsLeft: 1 })).toEqual({ open: false, points: 1, reason: 'WH40K.Combat.HalfAimNeedsTwoHalves' });
        // A Full Action attack leaves no room for it, even on a fresh turn.
        expect(aimAvailability('half', { ...FRESH, attackPoints: 2 }).open).toBe(false);
        // A free attack (Move and Shoot) needs only the aim's own Half Action.
        expect(aimAvailability('half', { ...FRESH, pointsLeft: 1, attackPoints: 0 }).open).toBe(true);
    });

    it('a Half Aim already taken costs nothing more', () => {
        const taken = { ...FRESH, pointsLeft: 1, carried: { kind: 'half', fromLastTurn: false } } as const;
        expect(aimAvailability('half', taken)).toEqual({ open: true, points: 0, reason: null });
    });

    it('Full Aim opens only when it was taken last turn', () => {
        expect(aimAvailability('full', FRESH)).toEqual({ open: false, points: 0, reason: 'WH40K.Combat.FullAimNotTaken' });
        expect(aimAvailability('full', { ...FRESH, carried: { kind: 'full', fromLastTurn: false } }).open).toBe(false);
        expect(aimAvailability('full', { ...FRESH, carried: { kind: 'full', fromLastTurn: true } })).toEqual({ open: true, points: 0, reason: null });
    });

    it('the GM may say a Full Aim was taken, but not after a Reaction', () => {
        expect(aimAvailability('full', { ...FRESH, isGM: true }).open).toBe(true);
        expect(aimAvailability('full', { ...FRESH, isGM: true, reacted: true }).reason).toBe('WH40K.Combat.FullAimLostToReaction');
        // The GM's budget still closes Half Aim.
        expect(aimAvailability('half', { ...FRESH, isGM: true, pointsLeft: 1 }).open).toBe(false);
    });

    it('a Reaction since spends an Aim carried from last turn', () => {
        expect(aimAvailability('full', { ...FRESH, reacted: true, carried: { kind: 'full', fromLastTurn: true } }).open).toBe(false);
        expect(aimAvailability('half', { ...FRESH, reacted: true, carried: { kind: 'half', fromLastTurn: true } }).points).toBe(1);
    });

    it('No Aim is always open, and outside a turn every aim is', () => {
        expect(aimAvailability('none', { ...FRESH, pointsLeft: 0 }).open).toBe(true);
        for (const key of ['none', 'half', 'full'])
            expect(aimAvailability(key, { ...FRESH, pointsLeft: null })).toEqual({ open: true, points: 0, reason: null });
    });
});

describe('preselectedAim', () => {
    it('picks the Aim waiting to be used', () => {
        expect(preselectedAim({ ...FRESH, pointsLeft: 1, carried: { kind: 'half', fromLastTurn: false } })).toBe('half');
        expect(preselectedAim({ ...FRESH, carried: { kind: 'full', fromLastTurn: true } })).toBe('full');
    });

    it('picks none with nothing to use: no Aim, a Full Aim taken this turn, or no turn', () => {
        expect(preselectedAim(FRESH)).toBe('none');
        expect(preselectedAim({ ...FRESH, pointsLeft: 0, carried: { kind: 'full', fromLastTurn: false } })).toBe('none');
        expect(preselectedAim({ ...FRESH, pointsLeft: null, carried: { kind: 'half', fromLastTurn: false } })).toBe('none');
    });
});
