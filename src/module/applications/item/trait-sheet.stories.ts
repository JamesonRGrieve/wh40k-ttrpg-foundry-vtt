import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, within } from 'storybook/test';
import templateSrc from '../../../../src/templates/item/item-trait-sheet.hbs?raw';
import type { SystemId } from '../../../../stories/mocks/extended';
import { inForm, mockSchemaSections, playSchemaFields } from '../../../../stories/mocks/schema-sections';
import { clickEachTab, renderSheet } from '../../../../stories/test-helpers';
import { TRAIT_EXTRA_LAYOUT } from './schema-sheet-layouts.ts';

interface TraitSystem {
    categoryLabel: string;
    hasLevel: boolean;
    level: number;
    isVariable: boolean;
    modifiers: {
        characteristics: Record<string, number> | null;
        skills: Record<string, number> | null;
        combat: Record<string, number> | null;
        wounds: number | null;
    };
    description: { value: string };
}
interface TraitItem {
    name: string;
    img: string;
    system: TraitSystem;
}
interface TraitSystemArg {
    description: { value: string };
}
interface TraitArgs {
    item: TraitItem;
    system: TraitSystemArg;
    [key: string]: TraitItem | TraitSystemArg;
}

const baseSystem = (): TraitSystem => ({
    categoryLabel: 'Physical',
    hasLevel: true,
    level: 3,
    isVariable: false,
    modifiers: { characteristics: null, skills: null, combat: null, wounds: null },
    description: { value: '<p>An ancient creature trait.</p>' },
});

const meta = {
    title: 'Item Sheets/TraitSheet',
    render: (args) => renderSheet(templateSrc, args),
    args: {
        item: { name: 'Sturdy', img: 'icons/svg/shield.svg', system: baseSystem() },
        system: { description: { value: '<p>An ancient creature trait.</p>' } },
    },
} satisfies Meta<TraitArgs>;
export default meta;

type Story = StoryObj<TraitArgs>;

export const Default: Story = {};

export const Variable: Story = {
    args: {
        item: {
            name: 'Daemonic (X)',
            img: 'icons/svg/daemon.svg',
            system: { ...baseSystem(), isVariable: true, hasLevel: false, categoryLabel: 'Daemonic' },
        },
        system: { description: { value: '<p>Daemonic creatures vary in power.</p>' } },
    },
};

export const RendersBadges: Story = {
    play: ({ canvasElement }) => {
        const storyCanvas = within(canvasElement);
        void expect(storyCanvas.getByDisplayValue('Sturdy')).toBeTruthy();
        void expect(storyCanvas.getAllByText('Physical').length).toBeGreaterThan(0);
    },
};

/** The fixed purple both themes used to share (#655), purple on a purple wash on the dark sheet. */
const OLD_TRAIT_PURPLE = 'rgb(106, 32, 144)';

/**
 * #655: the active tab label and the Level value take the themed trait accent, which
 * clears 4.5:1 on its wash on both themes (tests/accent-tab-contrast.test.ts); on
 * the dark Storybook theme that is the light purple, not the old dark one.
 */
export const ActiveTabAndLevelReadable: Story = {
    play: async ({ canvasElement }) => {
        const label = canvasElement.querySelector('.wh40k-tab.active span');
        const level = canvasElement.querySelector('[data-field="trait-level"]');
        const probe = document.createElement('span');
        probe.style.color = 'var(--wh40k-traits-primary)';
        canvasElement.append(probe);
        const accent = getComputedStyle(probe).color;
        probe.remove();
        await expect(label).not.toBeNull();
        await expect(level?.textContent.trim()).toBe('3');
        await expect(label === null ? '' : getComputedStyle(label).color).toBe(accent);
        await expect(level === null ? '' : getComputedStyle(level).color).toBe(accent);
        if (document.body.classList.contains('theme-dark')) await expect(accent).not.toBe(OLD_TRAIT_PURPLE);
    },
};

/** Each tab of the accent strip opens its own panel, through the live sheet's tab machinery (#690). */
export const TabsSwitch: Story = {
    play: async ({ canvasElement }) => {
        const results = clickEachTab(canvasElement);
        await expect(results.map((r) => r.tab)).toEqual(['properties', 'effects', 'description']);
        await expect(results.map((r) => r.active)).toEqual(results.map((r) => [r.tab]));
        await expect(results.flatMap((r) => r.forcedHidden)).toEqual([]);
    },
};

/** The sheet with the fields its template lacks, rendered through the shared schema rows (#733). */
function renderWithSchemaFields(systemId?: SystemId): HTMLFormElement {
    const context = {
        ...{ ...meta.args, inEditMode: true, editable: true },
        schemaSections: mockSchemaSections(TRAIT_EXTRA_LAYOUT, {
            reroll: { appliesTo: { types: ['skill'], keys: ['dodge'] } },
            hosting: { keptItems: ['Compendium.wh40k-rpg.story-weapons.Item.storyWeapon00001'] },
        }),
    };
    return inForm(renderSheet(templateSrc, context), systemId);
}

/** Edit mode: the re-roll block, critical chart (#733) and entering a host (#763) submit under their `system.` paths on every line. */
export const SchemaFields: StoryObj = {
    render: () => renderWithSchemaFields(),
    play: ({ canvasElement }) => {
        playSchemaFields(
            canvasElement,
            [
                'system.reroll.enabled',
                'system.reroll.label',
                'system.reroll.condition',
                'system.reroll.modifier',
                'system.reroll.frequency',
                'system.reroll.uses',
                'system.reroll.appliesTo.mode',
                'system.reroll.appliesTo.combatMode',
                'system.reroll.appliesTo.types.0',
                'system.reroll.appliesTo.keys.0',
                'system.criticalChart',
                'system.hosting.enabled',
                'system.hosting.tier',
                'system.hosting.keptItems.0',
            ],
            renderWithSchemaFields,
        );
    },
};
