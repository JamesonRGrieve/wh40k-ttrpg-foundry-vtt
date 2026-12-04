/**
 * The shared schema rows on every item sheet (operator 2026-12-04: every stored
 * field editable, so a record made in play works like a compendium one).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyJsonFields, dropDuplicateSchemaRows, duplicatesOwnControl, schemaMapKeys } from './schema-row-support.ts';

beforeEach(() => {
    vi.stubGlobal('game', { i18n: { localize: (key: string): string => key } });
});
afterEach(() => {
    vi.unstubAllGlobals();
});

describe('a shared row the sheet already edits is dropped', () => {
    const own = new Set(['system.cost.dh2.influence', 'system.grants.talents.0.name']);

    it('matches an input by its own name, and a list by any control under it', () => {
        expect(duplicatesOwnControl('system.cost.dh2.influence', own)).toBe(true);
        expect(duplicatesOwnControl('system.grants.talents', own)).toBe(true);
        expect(duplicatesOwnControl('system.grants.traits', own)).toBe(false);
        // A longer name that only starts the same way is a different field.
        expect(duplicatesOwnControl('system.cost.dh2.influenceRoll', own)).toBe(false);
    });

    it('removes the shared rows, and a section left with none, from the rendered sheet', () => {
        const root = document.createElement('form');
        root.innerHTML = `
            <input name="system.cost.dh2.influence" />
            <div data-schema-section>
                <div data-schema-row="system.cost.dh2.influence"><input name="system.cost.dh2.influence" /></div>
            </div>
            <div data-schema-section>
                <div data-schema-row="system.cost.rt.profitFactor"><input name="system.cost.rt.profitFactor" /></div>
            </div>`;
        dropDuplicateSchemaRows(root);
        expect(root.querySelectorAll('[name="system.cost.dh2.influence"]')).toHaveLength(1);
        expect(root.querySelectorAll('[data-schema-section]')).toHaveLength(1);
        expect(root.querySelector('[data-schema-row="system.cost.rt.profitFactor"]')).not.toBeNull();
    });
});

describe('a free-form object edited as JSON', () => {
    function form(value: string): HTMLFormElement {
        const element = document.createElement('form');
        element.innerHTML = `<textarea data-schema-json name="system.boons.0.modifiers"></textarea>`;
        const area = element.querySelector('textarea');
        if (area !== null) area.value = value;
        return element;
    }

    it('becomes the object again in the submitted data', () => {
        const system = { boons: { '0': { modifiers: '{"characteristics":{"strength":5}}' } } };
        expect(applyJsonFields(system, form('{"characteristics":{"strength":5}}'))).toEqual([]);
        expect(system.boons['0'].modifiers).toEqual({ characteristics: { strength: 5 } });
    });

    it('is left out of the submit when it does not parse, and named for the warning', () => {
        const system: { boons: { '0': { modifiers?: string } } } = { boons: { '0': { modifiers: '{not json' } } };
        expect(applyJsonFields(system, form('{not json'))).toEqual(['system.boons.0.modifiers']);
        expect('modifiers' in system.boons['0']).toBe(false);
    });
});

describe('registry-keyed maps', () => {
    it('list every characteristic and skill key, and nothing for an unknown registry', () => {
        expect(schemaMapKeys('characteristics')).toEqual(expect.arrayContaining(['weaponSkill', 'strength', 'fellowship']));
        expect(schemaMapKeys('skills').length).toBeGreaterThan(10);
        expect(schemaMapKeys('nothing')).toEqual([]);
    });
});
