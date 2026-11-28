import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import { initializeStoryHandlebars, setStoryRecordCreation } from '../../../../stories/template-support';
import { renderSheet, clickAction } from '../../../../stories/test-helpers';
import templateSrc from './panel.hbs?raw';

initializeStoryHandlebars();

interface Args {
    label: string;
    icon?: string;
    count?: number;
    rootClass?: string;
    rootAttrs?: string;
    headerClass?: string;
    bodyClass?: string;
    headerActionIcon?: string;
    headerAction?: string;
    headerActionTitle?: string;
    headerActionTone?: 'info' | 'gold';
    body?: string;
    createType?: string;
    createLabel?: string;
    editable?: boolean;
}

const renderWithBody = (args: Args): HTMLElement => {
    const body = args.body ?? '<div class="tw-text-xs tw-text-[var(--wh40k-text-muted)]">Body content goes here.</div>';
    const wrapped = templateSrc.replace('{{> @partial-block}}', body);
    return renderSheet(wrapped, args);
};

const meta = {
    title: 'Actor/Partials/Panel',
    render: (args) => renderWithBody(args),
    args: {
        label: 'Armour',
        icon: 'fa-shield-alt',
    },
} satisfies Meta<Args>;
export default meta;

type Story = StoryObj<Args>;

export const Default: Story = {};

export const NoIcon: Story = {
    args: { label: 'Notes', icon: undefined },
};

export const WithCount: Story = {
    args: { label: 'Talents', icon: 'fa-medal', count: 12 },
};

export const WithHeaderActionInfo: Story = {
    args: {
        label: 'Wounds',
        icon: 'fa-heart-pulse',
        headerActionIcon: 'fa-sliders',
        headerAction: 'openWoundsEditor',
        headerActionTitle: 'Configure wounds',
    },
};

export const WithHeaderActionGold: Story = {
    args: {
        label: 'Fate',
        icon: 'fa-star',
        headerActionIcon: 'fa-plus',
        headerAction: 'addFatePoint',
        headerActionTitle: 'Add fate point',
        headerActionTone: 'gold',
    },
};

export const WithDropZone: Story = {
    args: {
        label: 'Traits',
        icon: 'fa-dna',
        rootClass: 'wh40k-traits-panel',
        rootAttrs: 'data-drop-zone="general" data-accepts="trait"',
        body: '<div class="tw-flex tw-flex-col tw-gap-1"><div class="tw-px-2 tw-py-1 tw-bg-[var(--wh40k-panel-bg)] tw-rounded">Touched by the Fates</div></div>',
    },
};

export const FullList: Story = {
    args: {
        label: 'Equipment',
        icon: 'fa-briefcase',
        count: 4,
        body: `
            <div class="tw-flex tw-flex-col tw-gap-1">
                <div class="tw-px-2 tw-py-1 tw-bg-[var(--wh40k-panel-bg)] tw-rounded">Boltgun</div>
                <div class="tw-px-2 tw-py-1 tw-bg-[var(--wh40k-panel-bg)] tw-rounded">Chainsword</div>
                <div class="tw-px-2 tw-py-1 tw-bg-[var(--wh40k-panel-bg)] tw-rounded">Frag Grenades</div>
                <div class="tw-px-2 tw-py-1 tw-bg-[var(--wh40k-panel-bg)] tw-rounded">Carapace Armour</div>
            </div>
        `,
    },
};

/**
 * In-Game Record Creation: with the setting on and the sheet editable, the header shows a
 * "+" that creates a blank record of the panel's type through itemCreate. Off, or on a
 * read-only sheet, there is no "+".
 */
export const CreateCustomRecord: Story = {
    args: { label: 'Talents', icon: 'fa-star', createType: 'talent', editable: true },
    render: (args) => {
        setStoryRecordCreation(true);
        const root = renderWithBody(args);
        setStoryRecordCreation(false);
        return root;
    },
    play: async ({ canvasElement }) => {
        const plus = canvasElement.querySelector<HTMLElement>('[data-create-custom="talent"]');
        await expect(plus).toBeTruthy();
        await expect(plus?.dataset['action']).toBe('itemCreate');
        await expect(plus?.dataset['type']).toBe('talent');
        await expect(plus?.getAttribute('aria-label')).toBeTruthy();
        clickAction(canvasElement, 'itemCreate');
    },
};

/** A mixed list names several types; its "+" carries them all and its own tooltip. */
export const CreateCustomMixedList: Story = {
    args: { label: 'Equipment', icon: 'fa-boxes', createType: 'weapon,armour,gear', createLabel: 'Create a custom item of equipment', editable: true },
    render: (args) => {
        setStoryRecordCreation(true);
        const root = renderWithBody(args);
        setStoryRecordCreation(false);
        return root;
    },
    play: async ({ canvasElement }) => {
        const plus = canvasElement.querySelector<HTMLElement>('[data-action="itemCreate"]');
        await expect(plus?.dataset['type']).toBe('weapon,armour,gear');
        await expect(plus?.getAttribute('aria-label')).toBe('Create a custom item of equipment');
    },
};

/** The setting off (the default): no "+", whatever the panel lists. */
export const CreateCustomOff: Story = {
    args: { label: 'Talents', icon: 'fa-star', createType: 'talent', editable: true },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-create-custom]')).toBeNull();
    },
};

/** A read-only sheet: no "+" even with the setting on. */
export const CreateCustomReadOnly: Story = {
    args: { label: 'Talents', icon: 'fa-star', createType: 'talent', editable: false },
    render: (args) => {
        setStoryRecordCreation(true);
        const root = renderWithBody(args);
        setStoryRecordCreation(false);
        return root;
    },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-create-custom]')).toBeNull();
    },
};

/**
 * Asserts the header action button dispatches the configured `data-action`.
 * The live sheet routes this attribute verbatim into Foundry's static-actions
 * resolver, so a regression in the rendered attribute is a real regression.
 */
export const HeaderActionDispatch: Story = {
    args: {
        label: 'Wounds',
        icon: 'fa-heart-pulse',
        headerActionIcon: 'fa-sliders',
        headerAction: 'openWoundsEditor',
        headerActionTitle: 'Configure wounds',
    },
    play: async ({ canvasElement }) => {
        const btn = canvasElement.querySelector('[data-action="openWoundsEditor"]');
        await expect(btn).toBeTruthy();
        await expect((btn as HTMLElement).getAttribute('title')).toBe('Configure wounds');
        clickAction(canvasElement, 'openWoundsEditor');
    },
};
