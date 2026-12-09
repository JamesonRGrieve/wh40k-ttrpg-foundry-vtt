/**
 * Stories for the schema item sheets (#731): backpack, navigator power, oath,
 * order, ritual, ship role, vehicle trait and vehicle upgrade.
 *
 * Each renders the shared `item-schema-sheet.hbs` from the type's real layout,
 * through the real row builder, against a story schema whose nodes stand in for
 * the DataFields (Storybook's `formInput` draws a named text input). The `play`
 * edits the type's first field and asserts the form submits it under its
 * `system.` path, then renders the sheet under every game line.
 */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import templateSrc from '../../../../src/templates/item/item-schema-sheet.hbs?raw';
import type { SystemId } from '../../../../stories/mocks/extended';
import { inForm, mockSchemaSections, playSchemaFields } from '../../../../stories/mocks/schema-sections';
import { renderSheet } from '../../../../stories/test-helpers';
import type { FormObject } from './reference-list-edits.ts';
import { dropDuplicateSchemaRows } from './schema-row-support.ts';
import type { SchemaSheetLayout } from './schema-sheet-layout.ts';
import { ITEM_COMMON_LAYOUT, SCHEMA_SHEET_LAYOUTS } from './schema-sheet-layouts.ts';

/** The first plain path of a layout, and a source holding a value there. */
function firstField(layout: SchemaSheetLayout): string {
    const path = layout.sections.flatMap((section) => section.paths).find((entry) => !entry.includes('[]'));
    if (path === undefined) throw new Error(`${layout.type} has no plain field`);
    return path;
}

interface Args {
    layout: SchemaSheetLayout;
}

function context(layout: SchemaSheetLayout, source: FormObject = {}, inEditMode = true): object {
    return {
        item: { name: `Story ${layout.type}`, img: 'icons/svg/item-bag.svg', type: layout.type },
        system: { description: { value: '' } },
        source: {},
        editable: true,
        isEditable: true,
        inEditMode,
        tabGroups: { primary: 'details' },
        effects: [],
        schemaSections: mockSchemaSections(layout, source),
    };
}

/** Render the sheet inside a form, as Foundry mounts it, optionally under a game line. */
function renderInForm(layout: SchemaSheetLayout, systemId?: SystemId, source: FormObject = {}): HTMLFormElement {
    return inForm(renderSheet(templateSrc, context(layout, source)), systemId);
}

const meta = {
    title: 'Item Sheets/SchemaItemSheets',
    render: (args) => renderInForm(args.layout),
    args: { layout: SCHEMA_SHEET_LAYOUTS[0] },
} satisfies Meta<Args>;
export default meta;

type Story = StoryObj<Args>;

/** One story per layout: edit its first field, assert the submitted path, then render it under every line. */
function storyFor(layout: SchemaSheetLayout): Story {
    return {
        args: { layout },
        play: ({ canvasElement }) => {
            playSchemaFields(canvasElement, [`system.${firstField(layout)}`], (systemId) => renderInForm(layout, systemId));
        },
    };
}

function layoutFor(type: string): SchemaSheetLayout {
    const layout = SCHEMA_SHEET_LAYOUTS.find((entry) => entry.type === type);
    if (layout === undefined) throw new Error(`no layout for ${type}`);
    return layout;
}

export const Backpack: Story = storyFor(layoutFor('backpack'));
export const NavigatorPower: Story = storyFor(layoutFor('navigatorPower'));
export const Oath: Story = storyFor(layoutFor('oath'));
export const Order: Story = storyFor(layoutFor('order'));
export const Ritual: Story = storyFor(layoutFor('ritual'));
export const ShipRole: Story = storyFor(layoutFor('shipRole'));
export const VehicleTrait: Story = storyFor(layoutFor('vehicleTrait'));
export const VehicleUpgrade: Story = storyFor(layoutFor('vehicleUpgrade'));

/**
 * Out of edit mode an owned power's mastery stays live, as a Navigator advances it in
 * play; its authored test stays locked until the sheet enters edit mode.
 */
export const InPlayOutsideEditMode: Story = {
    args: { layout: layoutFor('navigatorPower') },
    render: (args) => inForm(renderSheet(templateSrc, context(args.layout, { mastery: 'novice' }, false))),
    play: ({ canvasElement }) => {
        const input = (name: string): HTMLInputElement | null => canvasElement.querySelector<HTMLInputElement>(`[name="${name}"]`);
        void expect(input('system.mastery')?.disabled).toBe(false);
        void expect(input('system.test.characteristic')?.disabled).toBe(true);
    },
};

/** A list field renders an Add button, and an entry its inputs plus a remove button. */
export const ListEditing: Story = {
    args: { layout: layoutFor('shipRole') },
    render: (args) => renderInForm(args.layout, undefined, { careerPreferences: ['Seneschal'], abilities: [{ name: 'Steady Hand' }] }),
    play: ({ canvasElement }) => {
        void expect(canvasElement.querySelector<HTMLInputElement>('[name="system.careerPreferences.0"]')?.value).toBe('Seneschal');
        void expect(canvasElement.querySelector<HTMLInputElement>('[name="system.abilities.0.name"]')?.value).toBe('Steady Hand');
        void expect(canvasElement.querySelector('[data-action="addEntry"][data-path="system.abilities"]')).not.toBeNull();
        void expect(canvasElement.querySelector('[data-action="removeEntry"][data-path="system.abilities"][data-index="0"]')).not.toBeNull();
    },
};

/** The `system.` names a form edits more than once (a checkbox group and a radio set share a name by design). */
function repeatedNames(root: HTMLElement): string[] {
    const counts = new Map<string, number>();
    for (const control of root.querySelectorAll<HTMLInputElement>('input[name^="system."], select[name^="system."], textarea[name^="system."]')) {
        if (control.type === 'checkbox' || control.type === 'radio') continue;
        counts.set(control.name, (counts.get(control.name) ?? 0) + 1);
    }
    return [...counts].filter(([, n]) => n > 1).map(([name]) => name);
}

/**
 * A navigator power's own sections and the shared sections every item gets both list
 * its activation, duration and uses. As rendered, each repeated field had two controls,
 * the save submitted "action,action" and failed; the render pass keeps the power's own.
 */
export const NavigatorPowerWithSharedSections: Story = {
    args: { layout: layoutFor('navigatorPower') },
    render: (args) =>
        inForm(
            renderSheet(templateSrc, {
                ...context(args.layout),
                schemaSections: [...mockSchemaSections(args.layout), ...mockSchemaSections(ITEM_COMMON_LAYOUT)],
            }),
        ),
    play: ({ canvasElement }) => {
        const form = canvasElement.querySelector('form') ?? canvasElement;
        void expect(repeatedNames(form)).toContain('system.activation.type');
        dropDuplicateSchemaRows(form);
        void expect(repeatedNames(form)).toEqual([]);
        void expect(form.querySelectorAll('[name="system.activation.type"]')).toHaveLength(1);
    },
};
