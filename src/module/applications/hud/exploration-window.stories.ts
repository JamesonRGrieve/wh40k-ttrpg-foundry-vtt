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
    queued: string | null;
}

interface Args {
    hasScene: boolean;
    sceneName: string;
    active: boolean;
    round: number;
    suspended: boolean;
    countdown: string | null;
    choices: { action: string; label: string; hint: string; option: string; values: { value: number; isActive: boolean }[] }[];
    rows: Row[];
    gameSystem?: string;
}

/** The speed limits and round timers, with one of each in force. */
function choicesAt(speed: number, timer: number): Args['choices'] {
    const row = (action: string, key: string, values: number[], active: number): Args['choices'][number] => ({
        action,
        label: `WH40K.Exploration.Window.${key}`,
        hint: `WH40K.Exploration.Window.${key}Hint`,
        option: `WH40K.Exploration.Window.${key}Option`,
        values: values.map((value) => ({ value, isActive: value === active })),
    });
    return [row('setSpeed', 'Speed', [0.5, 1, 2, 3, 4], speed), row('setTimer', 'Timer', [0, 5, 10, 15, 30, 60], timer)];
}

const ROWS: Row[] = [
    { id: 't1', name: 'Ibnad', remaining: '6', allowance: '6', isSpent: false, queued: null },
    { id: 't2', name: 'Magnus, Bearer of the Seventh Censer', remaining: '2.5', allowance: '8', isSpent: false, queued: null },
    { id: 't3', name: 'Gus', remaining: '0', allowance: '6', isSpent: true, queued: null },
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
    args: {
        hasScene: true,
        sceneName: 'Hab District 4 Undertunnels',
        active: true,
        round: 4,
        suspended: false,
        countdown: null,
        choices: choicesAt(1, 0),
        rows: ROWS,
    },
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

/** A double speed limit: its button is pressed, and each of the five dispatches its own speed. */
export const DoubleSpeed: Story = {
    args: { choices: choicesAt(2, 0), rows: ROWS.slice(0, 1).map((row) => ({ ...row, remaining: '12', allowance: '12' })) },
    play: async ({ canvasElement }) => {
        const buttons = [...canvasElement.querySelectorAll<HTMLElement>('[data-action="setSpeed"]')];
        await expect(buttons.map((button) => button.textContent.trim())).toEqual(['0.5x', '1x', '2x', '3x', '4x']);
        await expect(buttons.map((button) => button.dataset['value'])).toEqual(['0.5', '1', '2', '3', '4']);
        await expect(buttons.filter((button) => button.getAttribute('aria-pressed') === 'true').map((button) => button.dataset['value'])).toEqual(['2']);
        const clicks = captureActionClicks(canvasElement);
        for (const button of buttons) button.click();
        await expect(clicks.map((c) => c.action)).toEqual(buttons.map(() => 'setSpeed'));
    },
};

/** A ten-second timer: the seconds to the next round, and the six timer buttons. */
export const Timed: Story = {
    args: { countdown: 'Next round in 7 s', choices: choicesAt(1, 10) },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-exploration-countdown]')?.textContent).toBe('Next round in 7 s');
        const buttons = [...canvasElement.querySelectorAll<HTMLElement>('[data-action="setTimer"]')];
        await expect(buttons.map((button) => button.textContent.trim())).toEqual(['Off', '5s', '10s', '15s', '30s', '60s']);
        await expect(buttons.filter((button) => button.getAttribute('aria-pressed') === 'true').map((button) => button.dataset['value'])).toEqual(['10']);
        const clicks = captureActionClicks(canvasElement);
        clickAction(canvasElement, 'setTimer');
        await expect(clicks.map((c) => c.action)).toEqual(['setTimer']);
    },
};

/** A character with more to walk than the round allows: the metres queued for the next rounds, under what is left. */
export const Queued: Story = {
    args: { rows: ROWS.map((row) => (row.isSpent ? { ...row, queued: '4.5' } : row)) },
    play: async ({ canvasElement }) => {
        const queued = [...canvasElement.querySelectorAll('[data-exploration-queued]')];
        await expect(queued.map((line) => line.textContent.trim())).toEqual(['4.5 m queued']);
        await expect(queued[0]?.closest('li')?.dataset['tokenId']).toBe('t3');
    },
};

/** Rounds off: the speed limit to start with, and the button that starts them. */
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
