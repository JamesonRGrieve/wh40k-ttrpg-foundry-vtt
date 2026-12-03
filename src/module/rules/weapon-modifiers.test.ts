/**
 * Regression (#697): the weapon-modifier passes read only nested weapon
 * modifications. They read `state.equipped` on every nested item first, and a
 * psychic power's nested attack special has no `state`, so any roll of a power with
 * one threw.
 */
import { describe, expect, it } from 'vitest';
import { calculateWeaponModifiersAttackBonuses, updateWeaponModifiers } from './weapon-modifiers.ts';

/** A psychic-roll-shaped probe whose power holds one nested attack special. */
function powerWithSpecial(): {
    power: { items: Array<{ isWeaponModification: boolean; isAttackSpecial: boolean; name: string; system: { enabled: boolean } }>; system: object };
    attackSpecials: Array<{ name: string }>;
    weaponModifications: Array<{ name: string }>;
    weaponModifiers: Record<string, number>;
    modifiers: Record<string, number>;
    action: string;
} {
    return {
        power: { items: [{ isWeaponModification: false, isAttackSpecial: true, name: 'Defensive', system: { enabled: true } }], system: {} },
        attackSpecials: [{ name: 'Defensive' }],
        weaponModifications: [],
        weaponModifiers: {},
        modifiers: {},
        action: 'Standard Attack',
    };
}

type Probe = ReturnType<typeof powerWithSpecial>;
// eslint-disable-next-line no-restricted-syntax -- structural mock satisfies the narrow surface these passes read; the full roll data carries Foundry-runtime deps unavailable under vitest.
const asRollData = <T>(probe: Probe): T => probe as unknown as T;

/** A weapon-roll-shaped probe: a weapon whose fitted modifications give to-hit. */
interface WeaponProbe {
    weapon: {
        items: never[];
        isRanged: boolean;
        system: {
            _modificationToHits: Array<{ name: string; toHit: number }>;
            _modificationConditionalToHits?: Array<{ name: string; trigger: string; value: number }>;
        };
    };
    weaponModifiers: Record<string, number>;
    attackSpecials: never[];
    modifiers: Record<string, number>;
    action: string;
}
// eslint-disable-next-line no-restricted-syntax -- structural mock satisfies the narrow surface the pass reads; the full roll data carries Foundry-runtime deps unavailable under vitest.
const asWeaponRollData = <T>(probe: WeaponProbe): T => probe as unknown as T;

describe("a fitted modification's to-hit reaches the attack (playtest: a Targeter's +10 never showed)", () => {
    it('adds each fitted modification to-hit as its own row, named for it', () => {
        const probe: WeaponProbe = {
            weapon: { items: [], isRanged: true, system: { _modificationToHits: [{ name: 'Targeter', toHit: 10 }] } },
            weaponModifiers: { stale: 3 },
            attackSpecials: [],
            modifiers: {},
            action: 'Standard Attack',
        };
        calculateWeaponModifiersAttackBonuses(asWeaponRollData<Parameters<typeof calculateWeaponModifiersAttackBonuses>[0]>(probe));
        expect(probe.weaponModifiers).toEqual({ Targeter: 10 });
    });
});

describe('a fitted modification adds its conditional to-hit only to the attacks it names', () => {
    /** A ranged weapon with a red-dot sight, a motion predictor and a modified stock fitted. */
    function sighted(action: string, aim: number): WeaponProbe {
        return {
            weapon: {
                items: [],
                isRanged: true,
                system: {
                    _modificationToHits: [],
                    _modificationConditionalToHits: [
                        { name: 'Red-Dot Laser Sight', trigger: 'singleShot', value: 10 },
                        { name: 'Motion Predictor', trigger: 'burst', value: 10 },
                        { name: 'Modified Stock', trigger: 'halfAim', value: 2 },
                        { name: 'Modified Stock', trigger: 'fullAim', value: 4 },
                    ],
                },
            },
            weaponModifiers: {},
            attackSpecials: [],
            modifiers: aim === 0 ? {} : { aim },
            action,
        };
    }
    const rows = (probe: WeaponProbe): Record<string, number> => {
        calculateWeaponModifiersAttackBonuses(asWeaponRollData<Parameters<typeof calculateWeaponModifiersAttackBonuses>[0]>(probe));
        return probe.weaponModifiers;
    };

    it('a single shot after a full aim: the sight and the stock, not the predictor', () => {
        expect(rows(sighted('Standard Attack', 20))).toEqual({ 'Red-Dot Laser Sight': 10, 'Modified Stock': 4 });
    });

    it('a burst with no aim: only the predictor', () => {
        expect(rows(sighted('Full Auto Burst', 0))).toEqual({ 'Motion Predictor': 10 });
    });

    it('a half aim gives the stock its smaller bonus', () => {
        expect(rows(sighted('Semi-Auto Burst', 10))).toEqual({ 'Motion Predictor': 10, 'Modified Stock': 2 });
    });
});

describe('weapon-modifier passes skip nested items that are not modifications (#697)', () => {
    it('lists no modification for a power holding only an attack special', () => {
        const probe = powerWithSpecial();
        updateWeaponModifiers(asRollData<Parameters<typeof updateWeaponModifiers>[0]>(probe));
        expect(probe.weaponModifications).toEqual([]);
    });

    it('leaves the attack special in place and adds no modifier bonus', () => {
        const probe = powerWithSpecial();
        calculateWeaponModifiersAttackBonuses(asRollData<Parameters<typeof calculateWeaponModifiersAttackBonuses>[0]>(probe));
        expect(probe.attackSpecials).toEqual([{ name: 'Defensive' }]);
        expect(probe.weaponModifiers).toEqual({});
    });
});
