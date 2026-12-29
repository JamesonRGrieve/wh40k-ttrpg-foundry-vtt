import { describe, expect, it } from 'vitest';
import {
    type Recovery,
    type RecoveryField,
    type RecoveryHealth,
    type RecoveryItem,
    recoveriesOf,
    recoveryApplies,
    recoveryGain,
    resolveRecoveryTest,
} from './recovery';

const field = (over: Partial<RecoveryField>): RecoveryField => ({
    kind: '',
    characteristic: 'toughness',
    modifier: 0,
    amount: 0,
    hordeDivisor: 0,
    giveUpDegrees: 0,
    ...over,
});
const trait = (name: string, recovery: RecoveryField, system: { level?: number; specialization?: string } = {}): RecoveryItem => ({
    type: 'trait',
    name,
    system: { recovery, ...system },
});
const REGENERATION = trait('Regeneration', field({ kind: 'regeneration', hordeDivisor: 10 }), { specialization: '5' });
const REANIMATION = trait('Reanimation', field({ kind: 'reanimation', modifier: -20, giveUpDegrees: 3 }));

const hurt = (over: Partial<RecoveryHealth> = {}): RecoveryHealth => ({ wounds: 10, maxWounds: 20, critical: 0, magnitude: null, down: false, ...over });
const both = recoveriesOf([REGENERATION, REANIMATION]);
const regeneration = both.regeneration as Recovery;
const reanimation = both.reanimation as Recovery;
/** One degree of failure per full ten points. */
const countFailure = (target: number, roll: number): number => Math.floor((roll - target) / 10);

describe('recoveriesOf', () => {
    it('reads the rating and gives Reanimation the Regeneration rating', () => {
        expect(regeneration.rating).toBe(5);
        expect(reanimation).toMatchObject({ rating: 5, modifier: -20, giveUpDegrees: 3 });
    });

    it('takes a fixed amount over the rating, and the strongest of two', () => {
        const fixed = trait('Slow', field({ kind: 'regeneration', amount: 1 }), { level: 9 });
        expect(recoveriesOf([fixed]).regeneration?.rating).toBe(1);
        expect(recoveriesOf([fixed, REGENERATION]).regeneration?.rating).toBe(5);
    });

    it('finds nothing on ordinary traits', () => {
        expect(recoveriesOf([trait('Plain', field({})), { type: 'talent', name: 'x', system: {} }])).toEqual({});
    });
});

describe('recoveryApplies', () => {
    it('regenerates only the living and hurt', () => {
        expect(recoveryApplies(regeneration, hurt())).toBe(true);
        expect(recoveryApplies(regeneration, hurt({ wounds: 20 }))).toBe(false);
        expect(recoveryApplies(regeneration, hurt({ wounds: 20, critical: 2 }))).toBe(true);
        expect(recoveryApplies(regeneration, hurt({ down: true }))).toBe(false);
    });

    it('reanimates only the downed, a Horde without Magnitude included', () => {
        expect(recoveryApplies(reanimation, hurt())).toBe(false);
        expect(recoveryApplies(reanimation, hurt({ down: true }))).toBe(true);
        expect(recoveryApplies(reanimation, hurt({ magnitude: { current: 0, max: 30 } }))).toBe(true);
    });

    it('does nothing without a rating', () => {
        expect(recoveryApplies({ ...reanimation, rating: 0 }, hurt({ down: true }))).toBe(false);
    });
});

describe('recoveryGain', () => {
    it('takes Critical damage off before Wounds, never past the maximum', () => {
        expect(recoveryGain(regeneration, hurt({ wounds: 0, critical: 2 }))).toEqual({ wounds: 3, critical: 0, magnitude: null, regained: 5 });
        expect(recoveryGain(regeneration, hurt({ wounds: 18 }))).toMatchObject({ wounds: 20, regained: 2 });
    });

    it('stands a creature up with its rating in Wounds and no Critical damage', () => {
        expect(recoveryGain(reanimation, hurt({ wounds: 0, critical: 9, down: true }))).toEqual({ wounds: 5, critical: 0, magnitude: null, regained: 5 });
    });

    it('gives a Horde its rating plus a tenth of its Magnitude, and only the rating from nothing', () => {
        expect(recoveryGain(regeneration, hurt({ magnitude: { current: 50, max: 70 } }))).toMatchObject({ magnitude: 60, regained: 10 });
        expect(recoveryGain(reanimation, hurt({ magnitude: { current: 0, max: 70 } }))).toMatchObject({ magnitude: 5, regained: 5 });
    });
});

describe('resolveRecoveryTest', () => {
    it('stands a Toughness 45 creature up on 25 or less', () => {
        expect(resolveRecoveryTest(reanimation, 45, { roll: 25, countFailure })).toMatchObject({ target: 25, passed: true, over: false });
        expect(resolveRecoveryTest(reanimation, 45, { roll: 26, countFailure })).toMatchObject({ passed: false, over: false });
    });

    it('ends it for good at three degrees of failure', () => {
        expect(resolveRecoveryTest(reanimation, 45, { roll: 54, countFailure }).over).toBe(false);
        expect(resolveRecoveryTest(reanimation, 45, { roll: 55, countFailure })).toMatchObject({ degreesOfFailure: 3, over: true });
    });

    it('never ends a regenerating creature, and a ruling needs no roll', () => {
        expect(resolveRecoveryTest(regeneration, 45, { roll: 99, countFailure }).over).toBe(false);
        expect(resolveRecoveryTest(reanimation, 45, { forced: false })).toMatchObject({ roll: null, passed: false, over: false });
    });
});
