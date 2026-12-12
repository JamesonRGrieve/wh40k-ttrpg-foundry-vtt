import { describe, expect, it } from 'vitest';
import { pendingOriginCorrection, sumOriginCharacteristicModifiers } from './origin-characteristics.ts';

describe('sumOriginCharacteristicModifiers (#793)', () => {
    it('sums each origin’s own characteristic modifiers by key', () => {
        const voidborn = { modifiers: { characteristics: { intelligence: 5, willpower: 5, strength: -5 } } };
        const adeptus = { modifiers: { characteristics: { intelligence: 5 } } };
        expect(sumOriginCharacteristicModifiers([voidborn, adeptus])).toEqual({ intelligence: 10, willpower: 5, strength: -5 });
    });

    it('adds the characteristic modifiers an origin’s choices resolved to, and ignores other kinds', () => {
        const origin = {
            modifiers: { characteristics: {} },
            activeModifiers: [
                { type: 'characteristic', key: 'agility', value: 5 },
                { type: 'skill', key: 'dodge', value: 10 },
                { type: 'characteristic', value: 5 },
            ],
        };
        expect(sumOriginCharacteristicModifiers([origin])).toEqual({ agility: 5 });
    });

    it('reads numeric strings, skips non-numbers, and drops keys that net to zero', () => {
        const a = { modifiers: { characteristics: { fellowship: '5', toughness: 'x', perception: null } } };
        const b = { modifiers: { characteristics: { fellowship: -5 } } };
        expect(sumOriginCharacteristicModifiers([a, b])).toEqual({});
    });

    it('treats an origin with no modifiers as contributing nothing', () => {
        expect(sumOriginCharacteristicModifiers([{}, { modifiers: null, activeModifiers: null }])).toEqual({});
    });
});

describe('pendingOriginCorrection (#793)', () => {
    const keys = ['strength', 'intelligence', 'willpower'];

    it('owes the origin sums for the characteristics the actor has when its base does not include them', () => {
        expect(pendingOriginCorrection(false, { intelligence: 5, willpower: 5, strength: -5, influence: 5 }, keys)).toEqual({
            intelligence: 5,
            willpower: 5,
            strength: -5,
        });
    });

    it('owes nothing once the base includes them, so a correction never applies twice', () => {
        expect(pendingOriginCorrection(true, { intelligence: 5 }, keys)).toEqual({});
    });

    it('owes nothing when the origins carry no characteristic modifiers', () => {
        expect(pendingOriginCorrection(false, {}, keys)).toEqual({});
    });
});
