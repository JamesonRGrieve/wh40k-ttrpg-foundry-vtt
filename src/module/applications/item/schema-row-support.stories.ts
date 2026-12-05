/**
 * Stories for the shared schema rows every item sheet carries (operator
 * 2026-12-04: every stored field editable, so a record made in play works like a
 * compendium one). A hand-made career gets its advance table here: a list of
 * ranks, each with a list of advances, through the real shared career section.
 */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import templateSrc from '../../../../src/templates/item/item-schema-sheet.hbs?raw';
import { inForm } from '../../../../stories/mocks/schema-sections';
import { initializeStoryHandlebars } from '../../../../stories/template-support';
import { captureActionClicks, renderSheet } from '../../../../stories/test-helpers';
import type { FormValue } from './reference-list-edits.ts';
import { buildSchemaSections, type SchemaNode, type SchemaSheetLayout } from './schema-sheet-layout.ts';
import { ITEM_COMMON_LAYOUT } from './schema-sheet-layouts.ts';

initializeStoryHandlebars();

/** A stand-in for a Foundry DataField of the named class (`formInput` draws a named input for it). */
function node(name: string, extra: Partial<SchemaNode> = {}): SchemaNode {
    const Named = class {};
    Object.defineProperty(Named, 'name', { value: name });
    return Object.assign(Object.create(Named.prototype) as SchemaNode, extra);
}

const text = (): SchemaNode => node('StringField');
const advance = (): SchemaNode =>
    node('SchemaField', {
        fields: { name: text(), type: text(), specialization: text(), cost: node('NumberField'), multiplier: node('NumberField'), level: text() },
    });

/** An origin path's career table, as the schema stores it. */
const careerSchema = node('SchemaField', {
    fields: {
        careerAdvancement: node('SchemaField', {
            fields: {
                characteristicCosts: node('ObjectField'),
                ranks: node('ArrayField', {
                    element: node('SchemaField', {
                        fields: {
                            rank: node('NumberField'),
                            title: text(),
                            branch: text(),
                            minXp: node('NumberField'),
                            advances: node('ArrayField', { element: advance() }),
                        },
                    }),
                }),
            },
        }),
    },
});

const careerSource: FormValue = {
    careerAdvancement: {
        characteristicCosts: { weaponSkill: [100, 250, 500, 750] },
        ranks: [
            {
                rank: 1,
                title: 'Novice',
                branch: '',
                minXp: 0,
                advances: [{ name: 'Dodge', type: 'skill', specialization: '', cost: 100, multiplier: 1, level: '' }],
            },
            { rank: 2, title: 'Initiate', branch: '', minXp: 500, advances: [] },
        ],
    },
};

/** The shared career section alone, as an origin path's sheet shows it. */
const careerLayout: SchemaSheetLayout = { ...ITEM_COMMON_LAYOUT, sections: ITEM_COMMON_LAYOUT.sections.filter((section) => section.key === 'career') };

function renderCareer(inEditMode: boolean): HTMLFormElement {
    const context = {
        item: { name: 'Hand-made Career', img: 'icons/svg/item-bag.svg', type: 'originPath' },
        system: { description: { value: '' } },
        source: {},
        editable: true,
        isEditable: true,
        inEditMode,
        tabGroups: { primary: 'details' },
        effects: [],
        schemaSections: buildSchemaSections(careerLayout, careerSchema, careerSource),
    };
    return inForm(renderSheet(templateSrc, context));
}

const meta: Meta = { title: 'Item Sheets/Shared Schema Rows' };
export default meta;

type Story = StoryObj;

/** Each rank lists its advances as a list inside the rank, with its own Add button; costs per characteristic are JSON. */
export const CareerAdvanceTable: Story = {
    render: () => renderCareer(true),
    play: async ({ canvasElement }) => {
        const clicks = captureActionClicks(canvasElement);
        const named = (name: string): HTMLInputElement | null => canvasElement.querySelector<HTMLInputElement>(`[name="${name}"]`);
        await expect(named('system.careerAdvancement.ranks.0.title')?.value).toBe('Novice');
        await expect(named('system.careerAdvancement.ranks.0.advances.0.name')?.value).toBe('Dodge');
        await expect(named('system.careerAdvancement.ranks.0.advances.0.cost')?.value).toBe('100');
        // The second rank has no advances yet; its own Add button adds one to that rank.
        const addSecond = canvasElement.querySelector<HTMLElement>('[data-action="addEntry"][data-path="system.careerAdvancement.ranks.1.advances"]');
        await expect(addSecond).not.toBeNull();
        addSecond?.click();
        canvasElement.querySelector<HTMLElement>('[data-action="addEntry"][data-path="system.careerAdvancement.ranks"]')?.click();
        await expect(clicks.map((click) => click.dataset['path'])).toEqual(['system.careerAdvancement.ranks.1.advances', 'system.careerAdvancement.ranks']);
        // The characteristic costs are a free-form object, edited as JSON.
        const costs = canvasElement.querySelector<HTMLTextAreaElement>('textarea[data-schema-json][name="system.careerAdvancement.characteristicCosts"]');
        await expect(JSON.parse(costs?.value ?? '{}')).toEqual({ weaponSkill: [100, 250, 500, 750] });
    },
};

/** Out of edit mode the table reads, and nothing adds or removes. */
export const CareerAdvanceTableReadOnly: Story = {
    render: () => renderCareer(false),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector<HTMLInputElement>('[name="system.careerAdvancement.ranks.0.advances.0.name"]')?.disabled).toBe(true);
        await expect(canvasElement.querySelector('[data-action="addEntry"]')).toBeNull();
    },
};

/** A character's per-skill notes: one text input per skill, named for that skill's record. */
const notesLayout: SchemaSheetLayout = {
    type: 'character',
    labelPrefix: 'WH40K.ActorFields.Character',
    sections: [{ key: 'record', icon: 'fa-dna', paths: ['skills{skills}.notes'] }],
};
const skillRecord = (): SchemaNode => node('SchemaField', { fields: { notes: text(), bonus: node('NumberField') } });
const notesSchema = node('SchemaField', { fields: { skills: node('SchemaField', { fields: { dodge: skillRecord(), awareness: skillRecord() } }) } });
const notesSource: FormValue = { skills: { dodge: { notes: 'Rolls under fire', bonus: 0 }, awareness: { notes: '', bonus: 0 } } };

function renderNotes(inEditMode: boolean): HTMLFormElement {
    const context = {
        item: { name: 'Skill Notes', img: 'icons/svg/item-bag.svg', type: 'originPath' },
        system: { description: { value: '' } },
        source: {},
        editable: true,
        isEditable: true,
        inEditMode,
        tabGroups: { primary: 'details' },
        effects: [],
        schemaSections: buildSchemaSections(notesLayout, notesSchema, notesSource, (mapPath, key) => (mapPath === 'skills' ? key.toUpperCase() : null)),
    };
    return inForm(renderSheet(templateSrc, context));
}

/** Skill notes are text, one per skill, labelled by the skill's own name. */
export const SkillNotes: Story = {
    render: () => renderNotes(true),
    play: async ({ canvasElement }) => {
        const dodge = canvasElement.querySelector<HTMLInputElement>('[name="system.skills.dodge.notes"]');
        await expect(dodge?.type).toBe('text');
        await expect(dodge?.value).toBe('Rolls under fire');
        await expect(dodge?.disabled).toBe(false);
        await expect(canvasElement.querySelector('[data-schema-row="system.skills"]')?.textContent).toContain('DODGE');
    },
};

/** Out of edit mode the notes read but do not edit. */
export const SkillNotesReadOnly: Story = {
    render: () => renderNotes(false),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector<HTMLInputElement>('[name="system.skills.awareness.notes"]')?.disabled).toBe(true);
    },
};
