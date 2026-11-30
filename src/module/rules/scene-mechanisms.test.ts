import { describe, expect, it } from 'vitest';
import {
    behaviourDisabledAfter,
    doorStateAfterPass,
    entryAt,
    gapInSquares,
    lightHiddenAfter,
    MECHANISM_MODIFIER_LIMIT,
    menuAt,
    offeredMethods,
    parseCogitatorEntry,
    parseCogitatorMechanism,
    parseDoorMechanism,
    parseMechanismMethod,
    withinReach,
} from './scene-mechanisms.ts';

describe('parseMechanismMethod', () => {
    it('reads a skill method', () => {
        expect(parseMechanismMethod({ test: 'skill', key: 'techUse', modifier: -10, result: 'unlock' })).toEqual({
            test: 'skill',
            key: 'techUse',
            modifier: -10,
            result: 'unlock',
        });
    });

    it('defaults a missing modifier to 0, clamps one past the table and rejects a non-numeric one', () => {
        expect(parseMechanismMethod({ test: 'characteristic', key: 'strength', result: 'open' })?.modifier).toBe(0);
        expect(parseMechanismMethod({ test: 'characteristic', key: 'strength', modifier: -90, result: 'open' })?.modifier).toBe(-MECHANISM_MODIFIER_LIMIT);
        expect(parseMechanismMethod({ test: 'characteristic', key: 'strength', modifier: 'x', result: 'open' })).toBeNull();
    });

    it('rejects a method without a known test, a key or a known result', () => {
        expect(parseMechanismMethod({ test: 'psychic', key: 'x', result: 'open' })).toBeNull();
        expect(parseMechanismMethod({ test: 'skill', key: ' ', result: 'open' })).toBeNull();
        expect(parseMechanismMethod({ test: 'skill', key: 'security', result: 'smash' })).toBeNull();
        expect(parseMechanismMethod('techUse')).toBeNull();
    });
});

describe('parseDoorMechanism', () => {
    it('reads a door, dropping malformed methods', () => {
        const door = parseDoorMechanism({
            condition: 'damaged',
            lock: 'jammed',
            methods: [{ test: 'characteristic', key: 'strength', modifier: -20, result: 'open' }, { test: 'nope' }],
        });
        expect(door).toEqual({
            condition: 'damaged',
            lock: 'jammed',
            methods: [{ test: 'characteristic', key: 'strength', modifier: -20, result: 'open' }],
        });
    });

    it('defaults an unknown condition to intact', () => {
        expect(parseDoorMechanism({ lock: 'locked', condition: 'shiny' })?.condition).toBe('intact');
    });

    it('is null without a known lock (the door behaves as Foundry has it)', () => {
        expect(parseDoorMechanism({ condition: 'worn' })).toBeNull();
        expect(parseDoorMechanism(undefined)).toBeNull();
    });
});

describe('parseCogitatorEntry', () => {
    it('reads each action kind', () => {
        expect(parseCogitatorEntry({ label: 'Gate', action: 'door', target: 'crypt-gate', state: 'open' })).toEqual({
            label: 'Gate',
            action: 'door',
            target: 'crypt-gate',
            state: 'open',
        });
        expect(parseCogitatorEntry({ label: 'Lumens', action: 'light', target: 'lights' })).toMatchObject({ state: 'toggle' });
        expect(parseCogitatorEntry({ label: 'Wake', action: 'region', target: 'wake', state: 'on' })).toMatchObject({ action: 'region', state: 'on' });
        expect(parseCogitatorEntry({ label: 'Files', action: 'records', records: ['Item.a', 3, ''] })).toEqual({
            label: 'Files',
            action: 'records',
            records: ['Item.a'],
        });
    });

    it('keeps the valid entries of a submenu', () => {
        const entry = parseCogitatorEntry({
            label: 'Sub',
            action: 'menu',
            menu: [{ label: 'A', action: 'door', target: 't', state: 'locked' }, { label: '' }],
        });
        expect(entry).toMatchObject({ action: 'menu', menu: [{ label: 'A' }] });
    });

    it('rejects an entry with no label, no target, an unknown action or an unknown door state', () => {
        expect(parseCogitatorEntry({ action: 'door', target: 't', state: 'open' })).toBeNull();
        expect(parseCogitatorEntry({ label: 'A', action: 'light' })).toBeNull();
        expect(parseCogitatorEntry({ label: 'A', action: 'explode', target: 't' })).toBeNull();
        expect(parseCogitatorEntry({ label: 'A', action: 'door', target: 't', state: 'ajar' })).toBeNull();
    });
});

describe('parseCogitatorMechanism', () => {
    it('reads a sealed terminal with its menu', () => {
        const cogitator = parseCogitatorMechanism({
            title: 'Ossuary Cogitator',
            reach: 2,
            lock: 'locked',
            methods: [{ test: 'skill', key: 'techUse', modifier: -20, result: 'unlock' }],
            menu: [{ label: 'Gate', action: 'door', target: 'g', state: 'open' }],
        });
        expect(cogitator).toMatchObject({ title: 'Ossuary Cogitator', reach: 2, lock: 'locked', methods: [{ key: 'techUse' }], menu: [{ label: 'Gate' }] });
    });

    it('defaults an open terminal with a reach of one square', () => {
        expect(parseCogitatorMechanism({})).toEqual({ title: '', reach: 1, lock: null, methods: [], menu: [] });
        expect(parseCogitatorMechanism({ reach: -3 })?.reach).toBe(1);
        expect(parseCogitatorMechanism(null)).toBeNull();
    });
});

describe('offeredMethods', () => {
    const methods = [{ test: 'skill', key: 'security', modifier: 0, result: 'unlock' }] as const;

    it('offers the methods of a locked or jammed lock', () => {
        expect(offeredMethods('locked', methods)).toBe(methods);
        expect(offeredMethods('jammed', methods)).toBe(methods);
    });

    it('offers none for a sealed lock or no lock', () => {
        expect(offeredMethods('sealed', methods)).toEqual([]);
        expect(offeredMethods(null, methods)).toEqual([]);
    });
});

describe('doorStateAfterPass', () => {
    it('unlocks to closed and forces to open', () => {
        expect(doorStateAfterPass('unlock')).toBe('closed');
        expect(doorStateAfterPass('open')).toBe('open');
    });
});

describe('entryAt / menuAt', () => {
    const menu =
        parseCogitatorMechanism({
            menu: [
                { label: 'Gate', action: 'door', target: 'g', state: 'open' },
                { label: 'Maintenance', action: 'menu', menu: [{ label: 'Lumens', action: 'light', target: 'l', state: 'off' }] },
            ],
        })?.menu ?? [];

    it('follows a path into a submenu', () => {
        expect(entryAt(menu, [1, 0])).toMatchObject({ label: 'Lumens' });
        expect(menuAt(menu, [1])).toHaveLength(1);
        expect(menuAt(menu, [])).toBe(menu);
    });

    it('is null for a path that leaves the menu or names no submenu', () => {
        expect(entryAt(menu, [5])).toBeNull();
        expect(entryAt(menu, [0, 0])).toBeNull();
        expect(menuAt(menu, [0])).toBeNull();
    });
});

describe('switch states', () => {
    it('sets or toggles a light', () => {
        expect(lightHiddenAfter('on', true)).toBe(false);
        expect(lightHiddenAfter('off', false)).toBe(true);
        expect(lightHiddenAfter('toggle', true)).toBe(false);
    });

    it('sets or toggles a region behaviour', () => {
        expect(behaviourDisabledAfter('on', true)).toBe(false);
        expect(behaviourDisabledAfter('off', false)).toBe(true);
        expect(behaviourDisabledAfter('toggle', false)).toBe(true);
    });
});

describe('gapInSquares / withinReach', () => {
    const grid = 100;
    const terminal = { x: 500, y: 500, width: 100, height: 100 };

    it('is 0 overlapping, 1 on the next square (side or corner), 2 a square further', () => {
        expect(gapInSquares({ x: 500, y: 500, width: 100, height: 100 }, terminal, grid)).toBe(0);
        expect(gapInSquares({ x: 400, y: 500, width: 100, height: 100 }, terminal, grid)).toBe(1);
        expect(gapInSquares({ x: 400, y: 400, width: 100, height: 100 }, terminal, grid)).toBe(1);
        expect(gapInSquares({ x: 300, y: 500, width: 100, height: 100 }, terminal, grid)).toBe(2);
    });

    it('measures from the nearest edge of a large token', () => {
        expect(gapInSquares({ x: 300, y: 500, width: 200, height: 200 }, terminal, grid)).toBe(1);
    });

    it('is within a reach of 1 only on the next square', () => {
        expect(withinReach({ x: 400, y: 500, width: 100, height: 100 }, terminal, 1, grid)).toBe(true);
        expect(withinReach({ x: 300, y: 500, width: 100, height: 100 }, terminal, 1, grid)).toBe(false);
        expect(withinReach({ x: 300, y: 500, width: 100, height: 100 }, terminal, 1, 0)).toBe(false);
    });
});
