/**
 * Storybook stories for the compendium browser window (`compendium-browser.hbs`).
 *
 * The browser reads every pack's index once per open and filters those rows in
 * memory (#748). An empty search over every pack is thousands of rows, so the list
 * renders a bounded number of them, says how many it holds, and offers "Show all".
 */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import { initializeStoryHandlebars } from '../../../stories/template-support';
import { renderSheet } from '../../../stories/test-helpers';
import templateSrc from './compendium-browser.hbs?raw';

initializeStoryHandlebars();

interface Row {
    name: string;
    type: string;
    img: string;
    uuid: string;
    pack: string;
    sourceLabel: string;
    categoryLabel: string;
}

interface Args {
    total: number;
    shown: number;
}

function row(index: number): Row {
    return {
        name: `Las Pattern ${String(index + 1).padStart(3, '0')}`,
        type: 'weapon',
        img: 'icons/svg/sword.svg',
        uuid: `Compendium.wh40k-rpg.story-weapons.Item.row${String(index).padStart(13, '0')}`,
        pack: 'Story Weapons',
        sourceLabel: 'Book A',
        categoryLabel: 'las',
    };
}

/** The window body with `total` matching rows, of which `shown` are rendered. */
function renderBrowser(args: Args): HTMLElement {
    const results = Array.from({ length: args.total }, (_, index) => row(index));
    const shown = results.slice(0, args.shown);
    const wrapper = document.createElement('div');
    wrapper.classList.add('wh40k-rpg', 'wh40k-compendium-browser');
    wrapper.style.width = '900px';
    wrapper.style.height = '700px';
    wrapper.appendChild(
        renderSheet(templateSrc, {
            filters: { type: 'all', search: '', source: 'all', category: 'all', groupBy: 'source' },
            sources: ['Book A'],
            categories: ['las'],
            groupByOptions: [{ value: 'source', label: 'Source' }],
            results,
            resultsTruncated: shown.length < results.length,
            resultsShown: shown.length,
            groupedResults: [{ label: 'Book A', items: shown }],
        }),
    );
    return wrapper;
}

const meta = {
    title: 'Applications/Compendium Browser',
    render: (args) => renderBrowser(args),
    args: { total: 3, shown: 3 },
} satisfies Meta<Args>;
export default meta;

type Story = StoryObj<Args>;

/** A short list renders whole, with no note. */
export const AllRowsShown: Story = {
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelectorAll('[data-wh40k-hook="cb-item"]')).toHaveLength(3);
        await expect(canvasElement.querySelector('[data-wh40k-hook="cb-results-capped"]')).toBeNull();
    },
};

/** A long list renders the row budget and says how many rows it holds (#748). */
export const RowBudget: Story = {
    args: { total: 450, shown: 200 },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelectorAll('[data-wh40k-hook="cb-item"]')).toHaveLength(200);
        const note = canvasElement.querySelector<HTMLElement>('[data-wh40k-hook="cb-results-capped"]');
        await expect(note?.textContent).toContain('200');
        await expect(note?.textContent).toContain('450');
        await expect(note?.querySelector('[data-action="showAllResults"]')).not.toBeNull();
    },
};
