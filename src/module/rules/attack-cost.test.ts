import { describe, expect, it } from 'vitest';
import { actionCostOfLabel, attackPoints, attackSpend, canAfford } from './attack-cost.ts';

describe('what an attack costs (#768)', () => {
    it('reads the cost a card prints', () => {
        expect([actionCostOfLabel('Half'), actionCostOfLabel('Full'), actionCostOfLabel(null), actionCostOfLabel('Varies')]).toEqual([
            'half',
            'full',
            null,
            null,
        ]);
        expect([attackPoints('half'), attackPoints('full'), attackPoints(null)]).toEqual([1, 2, 0]);
    });

    it('spends its own action, plus a Half Action for an Aim taken with it', () => {
        expect(attackSpend('half', 0, false)).toEqual(['half']);
        expect(attackSpend('full', 0, false)).toEqual(['full']);
        expect(attackSpend('half', 1, false)).toEqual(['half', 'half']);
    });

    it('a free attack spends only its Aim', () => {
        expect(attackSpend('half', 0, true)).toEqual([]);
        expect(attackSpend('half', 1, true)).toEqual(['half']);
    });

    it('is paid for by the points left, and always outside a turn', () => {
        expect(canAfford(2, 2)).toBe(true);
        expect(canAfford(2, 1)).toBe(false);
        expect(canAfford(1, 0)).toBe(false);
        expect(canAfford(0, 0)).toBe(true);
        expect(canAfford(2, null)).toBe(true);
    });
});
