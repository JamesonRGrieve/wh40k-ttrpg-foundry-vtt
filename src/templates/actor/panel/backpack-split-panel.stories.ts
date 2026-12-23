/**
 * Storybook stories for the inventory (carried / ship split) on the Equipment tab.
 * A long item name wraps inside its column; it used to be cut at 120px with room to spare.
 */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import { initializeStoryHandlebars } from '../../../../stories/template-support';
import { renderSheet } from '../../../../stories/test-helpers';
import panelSrc from './backpack-split-panel.hbs?raw';

initializeStoryHandlebars();

interface CarriedItem {
    id: string;
    type: string;
    name: string;
    img: string;
    system: { weight: number; state?: { equipped: boolean } };
}

interface PanelCtx {
    allCarriedItems: CarriedItem[];
    allShipItems: CarriedItem[];
    /** Width of the panel in px, and the line it is drawn for. */
    width: number;
    line: string;
}

const LONG_NAME = 'Combined Glow-globe and Stablight, Pattern Secundus';

const gear = (id: string, name: string, weight: number): CarriedItem => ({
    id,
    type: 'gear',
    name,
    img: 'icons/svg/item-bag.svg',
    system: { weight, state: { equipped: false } },
});

const ITEMS = [gear('lamp', LONG_NAME, 1.5), gear('rope', 'Rope', 3)];

function renderPanel({ width, line, ...ctx }: PanelCtx): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.classList.add('wh40k-rpg');
    wrapper.dataset['wh40kSystem'] = line;
    wrapper.style.width = `${width}px`;
    wrapper.appendChild(renderSheet(panelSrc, { ...ctx }));
    return wrapper;
}

/** Every item name is shown whole: its button holds all of its text. */
async function expectWholeNames(root: HTMLElement): Promise<void> {
    const names = [...root.querySelectorAll<HTMLElement>('button[data-action="itemEdit"]')];
    await expect(names.map((name) => name.textContent.trim())).toEqual([LONG_NAME, 'Rope', LONG_NAME]);
    for (const name of names) {
        // eslint-disable-next-line no-await-in-loop -- one readable failure per item name
        await expect(name.scrollWidth, `${name.textContent.trim()} is cut off`).toBeLessThanOrEqual(name.clientWidth);
        // eslint-disable-next-line no-await-in-loop -- one readable failure per item name
        await expect(name.scrollHeight, `${name.textContent.trim()} spills out`).toBeLessThanOrEqual(name.clientHeight + 1);
    }
}

const meta: Meta<PanelCtx> = {
    title: 'Actor/Character/BackpackSplitPanel',
    args: { allCarriedItems: ITEMS, allShipItems: [gear('spare', LONG_NAME, 1.5)], width: 860, line: 'dh2' },
    render: (args) => renderPanel(args),
    play: async ({ canvasElement }) => expectWholeNames(canvasElement),
};
export default meta;
type Story = StoryObj<PanelCtx>;

export const LongName: Story = { name: 'A long item name, whole' };

export const LongNameNarrow: Story = { name: 'A long item name in a narrow sheet, wrapped', args: { width: 560 } };

export const RogueTrader: Story = { name: 'Per-system (RT)', args: { line: 'rt' } };
