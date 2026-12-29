/**
 * Stories for the GM's exploration round window: the round in play, the next-round
 * button, the switch, and what each player character has left to move.
 */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import templateSrc from '../../../../src/templates/hud/exploration-window.hbs?raw';
import { initializeStoryHandlebars } from '../../../../stories/template-support';
import { captureActionClicks, clickAction, renderSheet } from '../../../../stories/test-helpers';

initializeStoryHandlebars();

interface Row {
    id: string;
    name: string;
    remaining: string;
    allowance: string;
    isSpent: boolean;
}

interface Args {
    hasScene: boolean;
    sceneName: string;
    active: boolean;
    round: number;
    suspended: boolean;
    rows: Row[];
    gameSystem?: string;
}

const ROWS: Row[] = [
    { id: 't1', name: 'Ibnad', remaining: '6', allowance: '6', isSpent: false },
    { id: 't2', name: 'Magnus, Bearer of the Seventh Censer', remaining: '2.5', allowance: '8', isSpent: false },
    { id: 't3', name: 'Gus', remaining: '0', allowance: '6', isSpent: true },
];

function render(args: Args): HTMLElement {
    const root = document.createElement('div');
    root.className = 'wh40k-rpg theme-dark exploration-window';
    root.style.width = '280px';
    root.style.background = '#1a1a1a';
    if (args.gameSystem !== undefined) root.dataset['wh40kSystem'] = args.gameSystem;
    root.append(renderSheet(templateSrc, { ...args }));
    return root;
}

const meta = {
    title: 'HUD/ExplorationWindow',
    render,
    args: { hasScene: true, sceneName: 'Hab District 4 Undertunnels', active: true, round: 4, suspended: false, rows: ROWS },
} satisfies Meta<Args>;
export default meta;

type Story = StoryObj<Args>;

/** Rounds on: the round, each character's metres left, and both buttons dispatch. */
export const Running: Story = {
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-exploration-round]')?.textContent.trim()).toBe('Round 4');
        const rows = [...canvasElement.querySelectorAll('[data-exploration-rows] li')].map((row) => row.textContent.replace(/\s+/gu, ' ').trim());
        await expect(rows).toEqual(['Ibnad 6 / 6 m left', 'Magnus, Bearer of the Seventh Censer 2.5 / 8 m left', 'Gus 0 / 6 m left']);
        const clicks = captureActionClicks(canvasElement);
        clickAction(canvasElement, 'nextRound');
        clickAction(canvasElement, 'toggleRounds');
        await expect(clicks.map((c) => c.action)).toEqual(['nextRound', 'toggleRounds']);
    },
};

/** Rounds off: only the button that starts them. */
export const Off: Story = {
    args: { active: false, rows: [] },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-action="nextRound"]')).toBeNull();
        await expect(canvasElement.querySelector('[data-action="toggleRounds"]')?.textContent.trim()).toBe('Start exploration rounds');
    },
};

/** A combat on the scene: the window says movement follows the combat's turns. */
export const SuspendedByCombat: Story = {
    args: { suspended: true },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-exploration-suspended]')).not.toBeNull();
    },
};

/** No player character on the scene. */
export const NoCharacters: Story = {
    args: { rows: [] },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-exploration-empty]')).not.toBeNull();
    },
};

/** The window under each of the six lines. */
export const PerSystem: Story = {
    render: (args) => {
        const grid = document.createElement('div');
        grid.classList.add('tw-grid', 'tw-gap-3');
        for (const gameSystem of ['bc', 'dh1', 'dh2', 'dw', 'ow', 'rt']) grid.append(render({ ...args, gameSystem }));
        return grid;
    },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelectorAll('[data-exploration-window]').length).toBe(6);
    },
};
