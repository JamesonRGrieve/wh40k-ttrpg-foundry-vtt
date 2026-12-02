/**
 * Regression guard: NPC armour a GM enters must survive the Toughness +
 * worn-item derivation, while a sheet save's echo of the derived armour must
 * not freeze it. Before this, every non-authored NPC silently re-derived over a
 * typed armour value (an NPC set to 4 AP took full damage; a sheet edit to 1
 * read back 0).
 */
import { describe, expect, it } from 'vitest';
import { isAuthoredOnCreate, type NpcArmour, resolveArmourEdit } from './npc-armour-edit.ts';

const derived = (over: Partial<NpcArmour> = {}): NpcArmour => ({
    mode: 'locations',
    total: 3,
    authored: false,
    locations: { head: 3, body: 3, leftArm: 3, rightArm: 3, leftLeg: 3, rightLeg: 3 },
    ...over,
});

describe('resolveArmourEdit', () => {
    const ALL_3 = { head: 3, body: 3, leftArm: 3, rightArm: 3, leftLeg: 3, rightLeg: 3 };

    it('makes the armour shown, with a changed total, the authored stat block', () => {
        expect(resolveArmourEdit({ total: 1 }, derived())).toEqual({ mode: 'locations', total: 1, locations: ALL_3, authored: true });
    });

    it('makes the armour shown, with a changed location, the authored stat block (the other locations as shown)', () => {
        expect(resolveArmourEdit({ locations: { body: 6 } }, derived())).toEqual({
            mode: 'locations',
            total: 3,
            locations: { ...ALL_3, body: 6 },
            authored: true,
        });
    });

    it('makes the armour shown, in the chosen mode, the authored stat block on a mode switch', () => {
        expect(resolveArmourEdit({ mode: 'simple' }, derived())).toEqual({ mode: 'simple', total: 3, locations: ALL_3, authored: true });
    });

    it('stores a later edit as typed: the first edit already stored the rest', () => {
        expect(resolveArmourEdit({ locations: { head: 1 } }, derived({ authored: true }))).toEqual({ locations: { head: 1 } });
    });

    it('drops a pure echo of the derived values instead of persisting them', () => {
        expect(resolveArmourEdit({ mode: 'locations', total: 3, locations: { head: 3, body: 3 } }, derived())).toBeNull();
    });

    it('passes an already-authored NPC edit through untouched', () => {
        const patch = { total: 3 };
        expect(resolveArmourEdit(patch, derived({ authored: true }))).toBe(patch);
    });

    it('starts every location at the single value when an NPC switches to per-location armour, in one update', () => {
        const simple = derived({ mode: 'simple', total: 4, authored: true });
        expect(resolveArmourEdit({ mode: 'locations' }, simple)).toEqual({
            mode: 'locations',
            locations: { head: 4, body: 4, leftArm: 4, rightArm: 4, leftLeg: 4, rightLeg: 4 },
        });
        expect(resolveArmourEdit({ mode: 'locations' }, derived({ mode: 'simple', total: 4 }))).toEqual({
            mode: 'locations',
            total: 4,
            authored: true,
            locations: { head: 4, body: 4, leftArm: 4, rightArm: 4, leftLeg: 4, rightLeg: 4 },
        });
    });

    it('leaves a location edit as typed, whatever the mode (no switch to race a quick second edit)', () => {
        expect(resolveArmourEdit({ locations: { head: 6 } }, derived({ authored: true }))).toEqual({ locations: { head: 6 } });
        expect(resolveArmourEdit({ locations: { head: 6 } }, derived({ mode: 'simple', total: 4, authored: true }))).toEqual({ locations: { head: 6 } });
    });

    it('respects an explicit authored flag in the patch', () => {
        const patch = { total: 9, authored: false };
        expect(resolveArmourEdit(patch, derived())).toBe(patch);
    });
});

describe('isAuthoredOnCreate', () => {
    it('treats a non-zero total as authored', () => {
        expect(isAuthoredOnCreate({ mode: 'simple', total: 4 })).toBe(true);
    });

    it('treats a non-zero location as authored', () => {
        expect(isAuthoredOnCreate({ locations: { head: 0, body: 2 } })).toBe(true);
    });

    it('leaves all-zero or absent armour to the derivation', () => {
        expect(isAuthoredOnCreate({ mode: 'simple', total: 0, locations: { body: 0 } })).toBe(false);
        expect(isAuthoredOnCreate(undefined)).toBe(false);
    });

    it('defers to an explicit authored flag', () => {
        expect(isAuthoredOnCreate({ total: 4, authored: false })).toBe(false);
    });
});
