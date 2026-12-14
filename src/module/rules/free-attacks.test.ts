import { describe, expect, it } from 'vitest';
import type { GrantedEffectEntry } from '../data/shared/modifiers-template.ts';
import type { DynamicModifierItemLike } from './dynamic-modifiers.ts';
import { type FreeAttackContext, freeAttackFor, parseTurnAttacks, type TurnAttack } from './free-attacks.ts';

const MOVE_GRANT: GrantedEffectEntry = {
    kind: 'freeAttack',
    name: 'Shoot on the Run',
    uuid: '',
    level: 0,
    when: 'onAction',
    condition: 'action',
    conditionValue: 'Move',
    weaponClass: 'pistol',
};
const ROLE: DynamicModifierItemLike = { name: 'A Role', system: { modifiers: { grantedEffects: [MOVE_GRANT] } } };
const PISTOL = { id: 'pistol-1', weaponClass: 'pistol', isMelee: false };
const MOVED: FreeAttackContext = { items: [ROLE], talents: [], weapon: PISTOL, action: 'Standard Attack', moved: true, attacks: [] };

const paid = (weaponId: string, action = 'Standard Attack', isMelee = false): TurnAttack => ({ weaponId, action, isMelee, freeKey: null });

describe('a granted free attack (#768)', () => {
    it('follows a move, with the weapon class the grant names', () => {
        expect(freeAttackFor(MOVED)).toEqual({ key: 'Shoot on the Run', name: 'Shoot on the Run' });
        expect(freeAttackFor({ ...MOVED, moved: false })).toBeNull();
        expect(freeAttackFor({ ...MOVED, weapon: { ...PISTOL, weaponClass: 'basic' } })).toBeNull();
    });

    it('is a Standard Attack only', () => {
        expect(freeAttackFor({ ...MOVED, action: 'Semi-Auto Burst' })).toBeNull();
    });

    it('is used once a turn, whichever weapon takes it', () => {
        const used: TurnAttack = { weaponId: 'pistol-1', action: 'Standard Attack', isMelee: false, freeKey: 'Shoot on the Run' };
        expect(freeAttackFor({ ...MOVED, attacks: [used] })).toBeNull();
        expect(freeAttackFor({ ...MOVED, attacks: [used], weapon: { ...PISTOL, id: 'pistol-2' } })).toBeNull();
    });

    it('takes any class when the grant names none, and ignores other grants', () => {
        const anyClass: DynamicModifierItemLike = { ...ROLE, system: { modifiers: { grantedEffects: [{ ...MOVE_GRANT, weaponClass: '' }] } } };
        expect(freeAttackFor({ ...MOVED, items: [anyClass], weapon: { ...PISTOL, weaponClass: 'basic' } })).not.toBeNull();
        const quality: DynamicModifierItemLike = { ...ROLE, system: { modifiers: { grantedEffects: [{ ...MOVE_GRANT, kind: 'quality' }] } } };
        expect(freeAttackFor({ ...MOVED, items: [quality] })).toBeNull();
        expect(freeAttackFor({ ...MOVED, items: [] })).toBeNull();
    });
});

describe('the two-weapon follow-up', () => {
    const wielder = { identifier: 'twoWeaponWielder', specialization: 'Ranged' };
    const second: FreeAttackContext = {
        ...MOVED,
        items: [],
        moved: false,
        talents: [wielder],
        weapon: { ...PISTOL, id: 'pistol-2' },
        attacks: [paid('pistol-1')],
    };

    it('is the same attack with the other weapon, for a Two-Weapon Wielder', () => {
        expect(freeAttackFor(second)).toEqual({ key: 'off-hand', name: null });
        expect(freeAttackFor({ ...second, talents: [] })).toBeNull();
    });

    it('needs another weapon, the same mode and the same kind of attack', () => {
        expect(freeAttackFor({ ...second, weapon: PISTOL })).toBeNull();
        expect(freeAttackFor({ ...second, action: 'Semi-Auto Burst' })).toBeNull();
        expect(freeAttackFor({ ...second, weapon: { id: 'sword', weaponClass: 'melee', isMelee: true } })).toBeNull();
    });

    it('comes once a turn, and only after a paid attack', () => {
        const followUp: TurnAttack = { weaponId: 'pistol-2', action: 'Standard Attack', isMelee: false, freeKey: 'off-hand' };
        expect(freeAttackFor({ ...second, attacks: [paid('pistol-1'), followUp] })).toBeNull();
        expect(freeAttackFor({ ...second, attacks: [{ ...paid('pistol-1'), freeKey: 'Shoot on the Run' }] })).toBeNull();
        expect(freeAttackFor({ ...second, attacks: [] })).toBeNull();
    });
});

describe('parseTurnAttacks', () => {
    it('reads the turn record and drops what is malformed', () => {
        expect(parseTurnAttacks([paid('a'), { weaponId: 'b' }, null, 'c'])).toEqual([paid('a')]);
        expect(parseTurnAttacks(undefined)).toEqual([]);
    });
});
