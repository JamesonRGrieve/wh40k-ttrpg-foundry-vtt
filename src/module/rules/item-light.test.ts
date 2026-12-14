import { describe, expect, it } from 'vitest';
import { chosenProfile, hasLight, type LightProfile, lightBearersOf, nextLightState, resolveLight, tokenLightUpdate, unequipsLitLamp } from './item-light.ts';

const globe: LightProfile = { name: 'Globe', dim: 12, bright: 6, angle: 360, color: '', animation: '' };
const beam: LightProfile = { name: 'Beam', dim: 24, bright: 12, angle: 60, color: '#ffeecc', animation: 'torch' };

/** An owned item's system data carrying light profiles. */
function lamp(profiles: LightProfile[], activated: boolean, lightProfile = 0, equipped = true): { system: object } {
    return { system: { modifiers: { light: profiles }, state: { activated, lightProfile, equipped } } };
}

describe('lightBearersOf', () => {
    it('collects every item that authors a profile, lit or not', () => {
        const items = [lamp([globe], true), lamp([globe, beam], false, 1), lamp([], true), { system: { modifiers: { senses: [] } } }, { system: {} }];
        expect(lightBearersOf(items)).toEqual([
            { profiles: [globe], activated: true, profile: 0 },
            { profiles: [globe, beam], activated: false, profile: 1 },
        ]);
    });

    it('reads a missing chosen profile as the first', () => {
        expect(lightBearersOf([{ system: { modifiers: { light: [globe] }, state: { activated: true } } }])).toEqual([
            { profiles: [globe], activated: true, profile: 0 },
        ]);
    });
});

describe('hasLight', () => {
    it('is true only for an item that authors a profile and has activation state', () => {
        expect(hasLight(lamp([globe], false).system)).toBe(true);
        expect(hasLight(lamp([], false).system)).toBe(false);
        expect(hasLight({ modifiers: { light: [globe] } })).toBe(false);
    });
});

describe('nextLightState', () => {
    it('steps off → each profile → off', () => {
        expect(nextLightState(lamp([globe, beam], false).system)).toEqual({ activated: true, profile: 0, equip: false });
        expect(nextLightState(lamp([globe, beam], true, 0).system)).toEqual({ activated: true, profile: 1, equip: false });
        expect(nextLightState(lamp([globe, beam], true, 1).system)).toEqual({ activated: false, profile: 0, equip: false });
    });

    it('toggles a single-profile lamp on and off', () => {
        expect(nextLightState(lamp([globe], false).system)).toEqual({ activated: true, profile: 0, equip: false });
        expect(nextLightState(lamp([globe], true).system)).toEqual({ activated: false, profile: 0, equip: false });
    });

    it('equips an unequipped lamp as it is lit', () => {
        expect(nextLightState(lamp([globe], false, 0, false).system)).toEqual({ activated: true, profile: 0, equip: true });
    });

    it('is null for an item with no light', () => {
        expect(nextLightState(lamp([], false).system)).toBeNull();
        expect(nextLightState({})).toBeNull();
    });
});

describe('unequipsLitLamp', () => {
    it('is true when an update unequips a lit lamp', () => {
        expect(unequipsLitLamp(lamp([globe], true).system, { system: { state: { equipped: false } } })).toBe(true);
    });

    it('is false for an unlit lamp, an equip, an unrelated change, or an item with no light', () => {
        expect(unequipsLitLamp(lamp([globe], false).system, { system: { state: { equipped: false } } })).toBe(false);
        expect(unequipsLitLamp(lamp([globe], true).system, { system: { state: { equipped: true } } })).toBe(false);
        expect(unequipsLitLamp(lamp([globe], true).system, { name: 'Renamed' })).toBe(false);
        expect(unequipsLitLamp(lamp([], true).system, { system: { state: { equipped: false } } })).toBe(false);
    });
});

describe('chosenProfile', () => {
    it('falls back to the first profile when the index is out of range', () => {
        expect(chosenProfile({ profiles: [globe, beam], activated: true, profile: 1 })).toBe(beam);
        expect(chosenProfile({ profiles: [globe, beam], activated: true, profile: 7 })).toBe(globe);
        expect(chosenProfile({ profiles: [], activated: true, profile: 0 })).toBeNull();
    });
});

describe('resolveLight', () => {
    it('is null when nothing is lit', () => {
        expect(resolveLight([{ profiles: [globe], activated: false, profile: 0 }])).toBeNull();
        expect(resolveLight([])).toBeNull();
    });

    it('takes the chosen profile of a lit item', () => {
        expect(resolveLight([{ profiles: [globe, beam], activated: true, profile: 1 }])).toBe(beam);
    });

    it('shows the widest-reaching light when several are lit, and breaks a dim tie on bright', () => {
        const lantern: LightProfile = { ...globe, name: 'Lantern', bright: 8 };
        expect(
            resolveLight([
                { profiles: [globe], activated: true, profile: 0 },
                { profiles: [beam], activated: true, profile: 0 },
            ]),
        ).toBe(beam);
        expect(
            resolveLight([
                { profiles: [globe], activated: true, profile: 0 },
                { profiles: [lantern], activated: true, profile: 0 },
            ]),
        ).toBe(lantern);
    });
});

describe('tokenLightUpdate', () => {
    it('converts metres to the scene units and passes angle, colour and animation through', () => {
        expect(tokenLightUpdate(beam, 'm')).toEqual({ light: { dim: 24, bright: 12, angle: 60, color: '#ffeecc', animation: { type: 'torch' } } });
        const feet = tokenLightUpdate(globe, 'ft').light;
        expect(feet.dim).toBeCloseTo(39.37, 1);
        expect(feet.color).toBeNull();
        expect(feet.animation.type).toBeNull();
    });

    it('darkens the token when nothing is lit', () => {
        expect(tokenLightUpdate(null, 'm')).toEqual({ light: { dim: 0, bright: 0, angle: 360, color: null, animation: { type: null } } });
    });
});
