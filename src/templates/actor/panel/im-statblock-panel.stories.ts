/**
 * The Imperium Maledictum statblock panel on an NPC sheet: a full block, and an
 * NPC with nothing authored but its trackers. The heading takes the panel
 * header's own colour; it was dark red on the dark header.
 */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import { initializeStoryHandlebars } from '../../../../stories/template-support';
import { renderSheet } from '../../../../stories/test-helpers';
import panelSrc from './im-statblock-panel.hbs?raw';

initializeStoryHandlebars();

interface StatblockCtx {
    system: {
        species: string;
        speed: string;
        encounter: string;
        resolve: { value: number; max: number };
        criticalWounds: { value: number; max: number };
        skills: Record<string, number>;
        attacks: Array<{ name: string; skill: string; damage: string; range: string; traits: string }>;
        traits: Array<{ name: string; description: string }>;
        possessions: string;
    };
}

const EMPTY: StatblockCtx = {
    system: {
        species: '',
        speed: 'Normal',
        encounter: '',
        resolve: { value: 0, max: 0 },
        criticalWounds: { value: 0, max: 0 },
        skills: {},
        attacks: [],
        traits: [],
        possessions: '',
    },
};

function renderPanel(ctx: StatblockCtx): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.classList.add('wh40k-rpg', 'sheet');
    wrapper.dataset['wh40kSystem'] = 'im';
    wrapper.appendChild(renderSheet(panelSrc, ctx));
    return wrapper;
}

async function expectHeadingInHeaderColour(root: HTMLElement): Promise<void> {
    const header = root.querySelector<HTMLElement>('.wh40k-panel-header');
    const title = header?.querySelector<HTMLElement>('span');
    await expect(title).toHaveTextContent('Imperium Maledictum Statblock');
    if (header !== null && title != null) await expect(getComputedStyle(title).color).toBe(getComputedStyle(header).color);
}

const meta: Meta<StatblockCtx> = { title: 'Actor/Panels/IM Statblock', render: (args) => renderPanel(args) };
export default meta;
type Story = StoryObj<StatblockCtx>;

export const FullBlock: Story = {
    args: {
        system: {
            ...EMPTY.system,
            species: 'Human',
            resolve: { value: 2, max: 3 },
            criticalWounds: { value: 0, max: 4 },
            skills: { Melee: 45, Awareness: 40 },
            attacks: [{ name: 'Rusted Blade', skill: 'Melee 45', damage: '6', range: '', traits: 'Close' }],
            traits: [{ name: 'Dockhand', description: 'Knows every berth.' }],
            possessions: 'Work clothes, a length of chain',
        },
    },
    play: async ({ canvasElement }) => {
        await expectHeadingInHeaderColour(canvasElement);
        await expect(canvasElement).toHaveTextContent('Rusted Blade');
        await expect(canvasElement).toHaveTextContent('Dockhand');
    },
};

export const TrackersOnly: Story = {
    args: EMPTY,
    play: async ({ canvasElement }) => {
        await expectHeadingInHeaderColour(canvasElement);
        await expect(canvasElement.textContent).not.toContain('undefined');
    },
};
