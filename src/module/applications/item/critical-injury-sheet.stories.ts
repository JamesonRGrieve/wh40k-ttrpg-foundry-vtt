import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, within } from 'storybook/test';
import templateSrc from '../../../../src/templates/item/item-critical-injury-sheet.hbs?raw';
import type { SystemId } from '../../../../stories/mocks/extended';
import { localizeKey } from '../../../../stories/mocks/lang-localize';
import { initializeStoryHandlebars } from '../../../../stories/template-support';
import { captureActionClicks, renderSheet } from '../../../../stories/test-helpers';
import { buildSchemaSections, type SchemaNode, type SchemaRow } from './schema-sheet-layout.ts';
import { criticalInjuryTestsLayout } from './schema-sheet-layouts.ts';

initializeStoryHandlebars();

interface CritArgs {
    item: {
        name: string;
        img: string;
        system: {
            damageType: string;
            damageTypeIcon: string;
            damageTypeLabel: string;
            bodyPartIcon: string;
            bodyPartLabel: string;
            severity: number;
            severityClass: string;
            isPermanent: boolean;
            permanent: boolean;
            currentEffect: string;
            availableSeverities: number[];
            editableSeverities: number[];
            effects: Record<string, { text: string; permanent: boolean }>;
            notes: string;
        };
    };
    system: { description: { value: string }; source?: { book: string; page: string; custom: string } };
    source: { source: { book: string; page: string; custom: string } };
    inEditMode: boolean;
    editable: boolean;
    injuryTestRows?: Record<number, readonly SchemaRow[]>;
}

const baseSystem = (): CritArgs['item']['system'] => ({
    damageType: 'energy',
    damageTypeIcon: 'fa-bolt',
    damageTypeLabel: 'Energy',
    bodyPartIcon: 'fa-hand',
    bodyPartLabel: 'Right Arm',
    severity: 4,
    severityClass: 'severe',
    isPermanent: false,
    permanent: false,
    currentEffect: '<p>Arm useless until treated.</p>',
    availableSeverities: [1, 2, 3, 4],
    editableSeverities: [1, 2, 3, 4, 5],
    effects: {
        '1': { text: 'Stunned 1 round.', permanent: false },
        '2': { text: 'Wound bleeds.', permanent: false },
        '3': { text: 'Limb crippled.', permanent: false },
        '4': { text: 'Limb useless.', permanent: false },
    },
    notes: 'Apply medicae within 1 round.',
});

const meta = {
    title: 'Item Sheets/CriticalInjurySheet',
    render: (args) => renderSheet(templateSrc, { ...args }),
    args: {
        item: { name: 'Cauterised Arm', img: 'icons/svg/wound.svg', system: baseSystem() },
        system: { description: { value: '<p>An ugly burn that mangles the arm.</p>' } },
        source: { source: { book: 'Core', page: '254', custom: '' } },
        inEditMode: false,
        editable: true,
    },
} satisfies Meta<CritArgs>;
export default meta;

type Story = StoryObj<CritArgs>;

export const Display: Story = {};

export const Permanent: Story = {
    args: {
        item: {
            name: 'Severed Hand',
            img: 'icons/svg/wound.svg',
            system: { ...baseSystem(), isPermanent: true, permanent: true, severity: 8, severityClass: 'critical' },
        },
        system: { description: { value: '<p>The hand is gone.</p>' } },
        source: { source: { book: 'Core', page: '255', custom: '' } },
        inEditMode: false,
        editable: true,
    },
};

export const RendersHeader: Story = {
    play: async ({ canvasElement }) => {
        const withinCanvas = within(canvasElement);
        await expect(withinCanvas.getByDisplayValue('Cauterised Arm')).toBeTruthy();
        // The header's severity badge (the slider below it repeats the level).
        const badge = canvasElement.querySelector(`[title="${localizeKey('WH40K.ItemSheet.CriticalInjury.SeverityLevel')}"]`);
        await expect(badge?.textContent).toMatch(/Severity 4/);
    },
};

/**
 * Edit mode: the severity slider and the number box show one level, but only the
 * number box is the form's control. Both named `system.severity`, a save sent two
 * values and was rejected; the slider saves through its own action.
 */
export const OneSeverityControl: Story = {
    args: { inEditMode: true },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelectorAll('[name="system.severity"]')).toHaveLength(1);
        const slider = canvasElement.querySelector<HTMLInputElement>('input[type="range"][data-action="changeSeverity"]');
        await expect(slider?.value).toBe('4');
        await expect(slider?.hasAttribute('name')).toBe(false);
    },
};

// ── Per-system homologation (all 7 game lines) ──────────────────────────────
//
// The severity-icon and effect-label rows carry per-system tints
// (`bc:tw-text-crimson-light`, `dh2:tw-text-gold-raw`, `rt:tw-text-gold`,
// `im:tw-text-failure`, …). Those variants only fire under a
// `data-wh40k-system="<id>"` ancestor — `renderSheet`'s wrapper defaults to
// `dh2`, so stamping each id surfaces the others. One story per game line.

/** Render the critical-injury sheet under a specific game-line theme ancestor. */
function renderCritForSystem(args: CritArgs, systemId: SystemId): HTMLElement {
    const el = renderSheet(templateSrc, { ...args });
    el.dataset['wh40kSystem'] = systemId;
    return el;
}

/** Build a per-system homologation story for one game line. */
function systemStory(systemId: SystemId): Story {
    return {
        render: (args) => renderCritForSystem(args, systemId),
        play: async ({ canvasElement }) => {
            const withinCanvas = within(canvasElement);
            await expect(withinCanvas.getByDisplayValue('Cauterised Arm')).toBeTruthy();
            const root = canvasElement.querySelector<HTMLElement>('[data-wh40k-system]');
            await expect(root?.dataset['wh40kSystem']).toBe(systemId);
        },
    };
}

export const HomologationDH2: Story = systemStory('dh2');
export const HomologationDH1: Story = systemStory('dh1');
export const HomologationRT: Story = systemStory('rt');
export const HomologationBC: Story = systemStory('bc');
export const HomologationOW: Story = systemStory('ow');
export const HomologationDW: Story = systemStory('dw');
export const HomologationIM: Story = systemStory('im');

/** Edit mode: every stored severity level edits, and the next one is offered so a new level can be added (#734). */
export const SeverityLevelsEditable: Story = {
    args: { inEditMode: true },
    play: ({ canvasElement }) => {
        const levels = Array.from(canvasElement.querySelectorAll<HTMLElement>('[data-injury-severity]')).map((el) => el.dataset['injurySeverity']);
        void expect(levels).toEqual(['1', '2', '3', '4', '5']);
        void expect(canvasElement.querySelector('[name="system.effects.5.permanent"]')).not.toBeNull();
    },
};

// ── The "test or …" clauses of a level (#769) ───────────────────────────────

/** A stand-in for a Foundry DataField of the named class (`formInput` draws a named input for it). */
function node(name: string, extra: Partial<SchemaNode> = {}): SchemaNode {
    const Named = class {};
    Object.defineProperty(Named, 'name', { value: name });
    return Object.assign(Object.create(Named.prototype) as SchemaNode, extra);
}

/** The effects map as the schema stores it: each level's text and its tests. */
const injurySchema = node('SchemaField', {
    fields: {
        effects: node('TypedObjectField', {
            element: node('SchemaField', {
                fields: {
                    text: node('StringField'),
                    tests: node('ArrayField', {
                        element: node('SchemaField', {
                            fields: {
                                characteristic: node('StringField', { choices: ['', 'toughness', 'agility'] }),
                                modifier: node('NumberField'),
                                condition: node('StringField'),
                                sharedRoll: node('BooleanField'),
                            },
                        }),
                    }),
                    movement: node('SchemaField', {
                        fields: {
                            formula: node('StringField'),
                            direction: node('StringField', { choices: ['', 'away', 'scatter'] }),
                        },
                    }),
                },
            }),
        }),
    },
});

/** Level 4: a Toughness test that Stuns and knocks Prone on one roll, and a throw on the scatter diagram; the other levels have none. */
const injurySource = {
    effects: {
        '4': {
            text: 'Toughness test or be Stunned for 1 round and knocked Prone.',
            tests: [
                { characteristic: 'toughness', modifier: 0, condition: 'stunned', sharedRoll: false },
                { characteristic: 'toughness', modifier: 0, condition: 'prone', sharedRoll: true },
            ],
            movement: { formula: '1d5', direction: 'scatter' },
        },
    },
};

function injuryTestRows(): Record<number, readonly SchemaRow[]> {
    const rows: Record<number, readonly SchemaRow[]> = {};
    for (const severity of [1, 2, 3, 4, 5]) {
        rows[severity] = buildSchemaSections(criticalInjuryTestsLayout(severity), injurySchema, injurySource).flatMap((section) => section.rows);
    }
    return rows;
}

/** Edit mode: each level lists its tests under its own form path, with Add on every level. */
export const LevelTestsEditable: Story = {
    args: { inEditMode: true, injuryTestRows: injuryTestRows() },
    play: async ({ canvasElement }) => {
        const clicks = captureActionClicks(canvasElement);
        const level = canvasElement.querySelector<HTMLElement>('[data-injury-tests="4"]');
        const named = (name: string): HTMLInputElement | null => level?.querySelector<HTMLInputElement>(`[name="${name}"]`) ?? null;
        await expect(named('system.effects.4.tests.0.condition')?.value).toBe('stunned');
        await expect(named('system.effects.4.tests.1.condition')?.value).toBe('prone');
        await expect(named('system.effects.4.tests.1.sharedRoll')).not.toBeNull();
        // How the level moves the struck creature (#767).
        await expect(named('system.effects.4.movement.formula')?.value).toBe('1d5');
        await expect(level?.querySelector<HTMLSelectElement>('[name="system.effects.4.movement.direction"]')?.value).toBe('scatter');
        // Level 2 has no tests yet: its list is there, empty, for its own Add button.
        const addTwo = canvasElement.querySelector<HTMLElement>('[data-action="addEntry"][data-path="system.effects.2.tests"]');
        await expect(addTwo).not.toBeNull();
        addTwo?.click();
        await expect(clicks.map((click) => click.dataset['path'])).toEqual(['system.effects.2.tests']);
    },
};

/** Out of edit mode the sheet shows the current level's text alone: the tests editor is authoring, not play. */
export const LevelTestsHiddenInPlay: Story = {
    args: { inEditMode: false, injuryTestRows: injuryTestRows() },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-injury-tests]')).toBeNull();
        await expect(canvasElement.querySelector('[data-action="addEntry"]')).toBeNull();
    },
};
