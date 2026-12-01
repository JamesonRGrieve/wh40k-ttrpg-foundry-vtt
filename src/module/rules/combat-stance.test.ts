import { describe, expect, it } from 'vitest';
import {
    feintMakesUnevadable,
    NO_STANCE,
    parseStance,
    stanceAfterAction,
    stanceAttackPenalty,
    stanceEvasionBlock,
    stanceEvasionBonus,
    stanceExtraReactions,
} from './combat-stance.ts';

describe('stanceAfterAction', () => {
    it('All Out Attack gives up Evasion; Guarded and Defensive Stance give their bonuses', () => {
        expect(stanceEvasionBlock(stanceAfterAction(NO_STANCE, 'All Out Attack'))).toBe('WH40K.Evasion.Blocked.AllOutAttack');
        expect(stanceEvasionBonus(stanceAfterAction(NO_STANCE, 'Guarded Action'))).toBe(10);
        expect(stanceEvasionBonus(stanceAfterAction(NO_STANCE, 'Guarded Attack'))).toBe(10);
        const defensive = stanceAfterAction(NO_STANCE, 'Defensive Stance');
        expect(stanceExtraReactions(defensive)).toBe(1);
        expect(stanceAttackPenalty(defensive, true)).toBe(-20);
        expect(stanceAttackPenalty(defensive, false)).toBe(0);
    });

    it('a won Feint makes the next melee Standard Attack on that target unevadable, and any other action spends it', () => {
        const feinted = stanceAfterAction(NO_STANCE, 'Feint', 'ork');
        expect(feintMakesUnevadable(feinted, 'Standard Attack', true, 'ork')).toBe(true);
        expect(feintMakesUnevadable(feinted, 'Standard Attack', true, 'cultist')).toBe(false);
        expect(feintMakesUnevadable(feinted, 'Swift Attack', true, 'ork')).toBe(false);
        expect(feintMakesUnevadable(feinted, 'Standard Attack', false, 'ork')).toBe(false);
        expect(stanceAfterAction(feinted, 'Standard Attack').feintTargets).toEqual([]);
        expect(stanceAfterAction(NO_STANCE, 'Feint', null).feintTargets).toEqual([]);
    });

    it('keeps an earlier promise when a later action is taken', () => {
        expect(stanceAfterAction(stanceAfterAction(NO_STANCE, 'Guarded Action'), 'Standard Attack').guarded).toBe(true);
    });

    it('no stance changes nothing', () => {
        expect(stanceEvasionBlock(NO_STANCE)).toBeNull();
        expect(stanceEvasionBonus(NO_STANCE)).toBe(0);
        expect(stanceExtraReactions(NO_STANCE)).toBe(0);
    });
});

describe('parseStance', () => {
    it('round-trips a stance and reads a malformed flag as none', () => {
        const stance = stanceAfterAction(stanceAfterAction(NO_STANCE, 'All Out Attack'), 'Feint', 't1');
        expect(parseStance(JSON.parse(JSON.stringify(stance)) as object)).toEqual(stance);
        expect(parseStance(undefined)).toEqual(NO_STANCE);
        expect(parseStance({ feintTargets: [3, 't2'] }).feintTargets).toEqual(['t2']);
    });
});
