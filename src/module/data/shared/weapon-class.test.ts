import { describe, expect, it } from 'vitest';
import { classHasRange, isFirearmClass, isThrownClass, WEAPON_CLASS_CHOICES } from './weapon-class.ts';

describe('which weapon classes fire (#699)', () => {
    it('the firearm classes are pistol, basic and heavy', () => {
        expect(WEAPON_CLASS_CHOICES.filter(isFirearmClass)).toEqual(['pistol', 'basic', 'heavy']);
    });

    it('a thrown weapon has a range too, so the Bolas (Thrown 10m) shows one', () => {
        expect(WEAPON_CLASS_CHOICES.filter(classHasRange)).toEqual(['pistol', 'basic', 'heavy', 'thrown']);
        expect(classHasRange('melee')).toBe(false);
    });

    it('only the thrown class is the round itself, with no clip or reload to show (#701)', () => {
        expect(WEAPON_CLASS_CHOICES.filter(isThrownClass)).toEqual(['thrown']);
    });
});

/**
 * `vehicle` (OW: Battle Cannon, Earthshaker, …) and `placed` (a DW supplement: Melta
 * Bomb, "Placed Explosive") are printed classes, so the schema must accept them.
 */
describe('weapon class choices', () => {
    it('offers every printed class, including vehicle and placed', () => {
        expect(WEAPON_CLASS_CHOICES).toEqual(['melee', 'pistol', 'basic', 'heavy', 'thrown', 'exotic', 'vehicle', 'placed']);
    });
});
