import { describe, expect, it } from 'vitest';
import { DAMAGE_UNDO_PATHS, parseCardUndo, readSourcePath, snapshotForUndo, type UndoDoc, undoFlags, undoTargetAfter, WEAPON_UNDO_PATHS } from './card-undo.ts';

/** A document with a source and the items and effects it holds. */
function doc(source: object, items: string[] = [], effects: string[] = []): UndoDoc {
    return { uuid: 'Actor.target', _source: source, items: items.map((id) => ({ id })), effects: effects.map((id) => ({ id })) };
}

describe('snapshotForUndo', () => {
    it('keeps the values at the paths the target has, and unsets a flag it lacked', () => {
        const before = snapshotForUndo(doc({ system: { wounds: { value: 12, critical: 0 }, fatigue: { value: 1 } } }, ['i1'], ['e1']), DAMAGE_UNDO_PATHS);
        expect(before.values).toEqual({
            'system.wounds.value': 12,
            'system.wounds.critical': 0,
            'system.fatigue.value': 1,
            'flags.wh40k-rpg.hitThisRound': null,
            'flags.wh40k-rpg.armedTestHooks': null,
        });
        expect(before.itemIds).toEqual(['i1']);
        expect(before.effectIds).toEqual(['e1']);
    });

    it('copies a magazine so a later change to the weapon cannot alter the snapshot', () => {
        const magazine = [{ ammoUuid: 'a', count: 30 }];
        const weapon = doc({ system: { clip: { value: 30, magazine }, jammed: false } });
        const before = snapshotForUndo(weapon, WEAPON_UNDO_PATHS);
        magazine[0] = { ammoUuid: 'a', count: 27 };
        expect(before.values['system.clip.magazine']).toEqual([{ ammoUuid: 'a', count: 30 }]);
    });
});

describe('undoTargetAfter', () => {
    it('lists the items and effects the change created', () => {
        const before = snapshotForUndo(doc({ system: { wounds: { value: 12 } } }, ['i1'], ['e1']), DAMAGE_UNDO_PATHS);
        const target = undoTargetAfter(before, doc({}, ['i1', 'crit'], ['e1', 'stunned', 'bleeding']));
        expect(target.createdItems).toEqual(['crit']);
        expect(target.createdEffects).toEqual(['stunned', 'bleeding']);
        expect(target.restore['system.wounds.value']).toBe(12);
    });
});

describe('the card flag', () => {
    it('round-trips through the flag', () => {
        const before = snapshotForUndo(doc({ system: { wounds: { value: 8 } } }), DAMAGE_UNDO_PATHS);
        const flags = undoFlags('damage', [undoTargetAfter(before, doc({}, ['crit']))]);
        const record = parseCardUndo(readSourcePath({ 'wh40k-rpg': flags }, 'wh40k-rpg.cardUndo'));
        expect(record?.kind).toBe('damage');
        expect(record?.undone).toBe(false);
        expect(record?.targets[0]?.createdItems).toEqual(['crit']);
        expect(record?.spent).toBeNull();
    });

    it("carries what the attack spent, and drops an action kind it doesn't know", () => {
        const spent = {
            combatantUuid: 'Combat.c.Combatant.a',
            round: 2,
            kinds: ['half', 'half'],
            weaponId: 'w',
            action: 'Standard Attack',
            aim: null,
        } as const;
        const target = undoTargetAfter(snapshotForUndo(doc({}), []), doc({}));
        expect(parseCardUndo(undoFlags('attack', [target], spent)['cardUndo'])?.spent).toEqual(spent);
        const odd = { kind: 'attack', targets: [target], spent: { ...spent, kinds: ['half', 'nap'], aim: { kind: 'full', fromLastTurn: true } } };
        expect(parseCardUndo(odd)?.spent).toEqual({ ...spent, kinds: ['half'], aim: { kind: 'full', fromLastTurn: true } });
        expect(parseCardUndo({ ...odd, spent: { round: 2 } })?.spent).toBeNull();
    });

    it('is null for a malformed or empty record', () => {
        expect(parseCardUndo(undefined)).toBeNull();
        expect(parseCardUndo({ kind: 'heal', targets: [] })).toBeNull();
        expect(parseCardUndo({ kind: 'attack', targets: [{ restore: {} }] })).toBeNull();
    });
});
