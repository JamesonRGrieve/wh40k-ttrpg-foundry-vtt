import { describe, expect, it } from 'vitest';
import type { ActionBudgetView } from './action-budget.ts';
import {
    DROP_ACTION,
    droppedItemData,
    HELD_DROP_FLAG,
    heldDropStampOf,
    type HeldItemSource,
    READY_ACTION,
    readHeldDropStamp,
    readyVerdict,
    restoredItemData,
} from './weapon-readiness.ts';

function budget(halfRemaining: number): ActionBudgetView {
    return {
        fullAvailable: halfRemaining === 2,
        halfRemaining,
        reactionRemaining: 1,
        evasionRemaining: 1,
        freeSpent: 0,
        usedPoints: 2 - halfRemaining,
        actionLimit: 'none',
    };
}

interface WeaponSource extends HeldItemSource {
    name: string;
    system: { state?: { equipped?: boolean; identified?: boolean }; clip: { value: number; magazine: string[] }; jammed: boolean };
}

function autogun(): WeaponSource {
    return {
        name: 'Autogun',
        system: { state: { equipped: true, identified: true }, clip: { value: 17, magazine: ['manstopper'] }, jammed: true },
        flags: { 'wh40k-rpg': { favourite: true }, 'other-module': { note: 'kept' } },
    };
}

describe('weapon readiness costs (#778)', () => {
    it('drawing or stowing is a Half Action; dropping is a Free Action', () => {
        expect(READY_ACTION).toBe('half');
        expect(DROP_ACTION).toBe('free');
    });
});

describe('readyVerdict (#778)', () => {
    it('spends nothing out of combat', () => {
        expect(readyVerdict(null, false)).toBe('free');
        expect(readyVerdict(null, true)).toBe('free');
    });

    it('spends a Half Action when one is left, for anyone', () => {
        expect(readyVerdict(budget(2), false)).toBe('spend');
        expect(readyVerdict(budget(1), true)).toBe('spend');
    });

    it('refuses a player with no Half Action left, and lets the GM override', () => {
        expect(readyVerdict(budget(0), false)).toBe('refused');
        expect(readyVerdict(budget(0), true)).toBe('override');
    });
});

describe('readHeldDropStamp (#778)', () => {
    it('reads a well-formed stamp', () => {
        expect(readHeldDropStamp({ dropId: 'd1', actorUuid: 'Actor.a1', weapons: ['Autogun'] })).toEqual({ dropId: 'd1', actorUuid: 'Actor.a1' });
    });

    it('rejects anything else', () => {
        expect(readHeldDropStamp(undefined)).toBeNull();
        expect(readHeldDropStamp('d1')).toBeNull();
        expect(readHeldDropStamp({ dropId: '', actorUuid: 'Actor.a1' })).toBeNull();
        expect(readHeldDropStamp({ dropId: 'd1' })).toBeNull();
        expect(readHeldDropStamp({ dropId: 7, actorUuid: 'Actor.a1' })).toBeNull();
    });
});

describe('heldDropStampOf (#778)', () => {
    it("reads the stamp under the system's scope", () => {
        const stamp = { dropId: 'd1', actorUuid: 'Actor.a1' };
        expect(heldDropStampOf({ 'wh40k-rpg': { heldDrop: stamp } }, 'wh40k-rpg')).toEqual(stamp);
    });

    it('finds nothing under another scope, or with no flags', () => {
        expect(heldDropStampOf({ other: { heldDrop: { dropId: 'd1', actorUuid: 'Actor.a1' } } }, 'wh40k-rpg')).toBeNull();
        expect(heldDropStampOf({}, 'wh40k-rpg')).toBeNull();
        expect(heldDropStampOf({ 'wh40k-rpg': 'nope' }, 'wh40k-rpg')).toBeNull();
    });
});

describe('droppedItemData (#778)', () => {
    const stamp = { dropId: 'd1', actorUuid: 'Actor.a1' };

    it('lands the weapon out of hand and stamped with the drop', () => {
        const dropped = droppedItemData(autogun(), 'wh40k-rpg', stamp);
        expect(dropped.system.state?.equipped).toBe(false);
        expect(readHeldDropStamp(dropped.flags?.['wh40k-rpg']?.[HELD_DROP_FLAG])).toEqual(stamp);
    });

    it('keeps the magazine, the jam and every other flag', () => {
        const dropped = droppedItemData(autogun(), 'wh40k-rpg', stamp);
        expect(dropped.system.clip).toEqual({ value: 17, magazine: ['manstopper'] });
        expect(dropped.system.jammed).toBe(true);
        expect(dropped.system.state?.identified).toBe(true);
        expect(dropped.flags?.['wh40k-rpg']?.['favourite']).toBe(true);
        expect(dropped.flags?.['other-module']).toEqual({ note: 'kept' });
    });

    it('leaves the source untouched', () => {
        const source = autogun();
        droppedItemData(source, 'wh40k-rpg', stamp);
        expect(source.system.state?.equipped).toBe(true);
        expect(source.flags?.['wh40k-rpg']?.[HELD_DROP_FLAG]).toBeUndefined();
    });

    it('stamps a source with no flags at all', () => {
        const { name, system } = autogun();
        const bare: WeaponSource = { name, system };
        const dropped = droppedItemData(bare, 'wh40k-rpg', stamp);
        expect(readHeldDropStamp(dropped.flags?.['wh40k-rpg']?.[HELD_DROP_FLAG])).toEqual(stamp);
    });
});

describe('restoredItemData (#778)', () => {
    it('puts the weapon back in hand and removes the stamp, keeping the rest', () => {
        const dropped = droppedItemData(autogun(), 'wh40k-rpg', { dropId: 'd1', actorUuid: 'Actor.a1' });
        const restored = restoredItemData(dropped, 'wh40k-rpg');
        expect(restored.system.state?.equipped).toBe(true);
        expect(restored.flags?.['wh40k-rpg']?.[HELD_DROP_FLAG]).toBeUndefined();
        expect(restored.flags?.['wh40k-rpg']?.['favourite']).toBe(true);
        expect(restored.flags?.['other-module']).toEqual({ note: 'kept' });
        expect(restored.system.clip).toEqual({ value: 17, magazine: ['manstopper'] });
    });
});
