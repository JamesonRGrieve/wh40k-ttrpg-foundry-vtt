/**
 * Storybook stories for the opposed-test prompt (`opposed-prompt-chat.hbs`, #787) —
 * the card whispered to an opponent's owners and the GM when a test is made opposed
 * against them: the opposing test named on the Roll button, and a GM-only picker.
 *
 * Stories cover:
 *   1. StealthVsAwareness — Stealth opposed by Awareness, the picker preset to it.
 *   2. Answered           — a prompt already answered renders closed.
 *   3. PerSystem          — the prompt under each of the six FFG lines.
 */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import { renderSheet } from '../../../stories/test-helpers';
import { closeOpposedPrompt } from '../../module/rolls/opposed-test-flow';
import cardSrc from './opposed-prompt-chat.hbs?raw';

type SystemId = 'bc' | 'dh1' | 'dh2' | 'dw' | 'ow' | 'rt';

interface Option {
    value: string;
    label: string;
    isSelected: boolean;
}

interface PromptCtx {
    prompt: { opposedId: string; initiatorName: string; initiatorTest: string; opponentName: string };
    testLabel: string;
    testOptions: { skills: Option[]; characteristics: Option[] };
    gameSystem?: SystemId;
}

const STEALTH: PromptCtx = {
    prompt: { opposedId: 'roll-stealth', initiatorName: 'Vex Arlo', initiatorTest: 'Stealth Test', opponentName: 'Hab Sentry' },
    testLabel: 'Awareness',
    testOptions: {
        skills: [
            { value: 'skill:awareness', label: 'Awareness', isSelected: true },
            { value: 'skill:scrutiny', label: 'Scrutiny', isSelected: false },
            { value: 'skill:stealth', label: 'Stealth', isSelected: false },
        ],
        characteristics: [
            { value: 'characteristic:perception', label: 'Perception', isSelected: false },
            { value: 'characteristic:willpower', label: 'Willpower', isSelected: false },
        ],
    },
};

function renderCard(ctx: PromptCtx): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.classList.add('wh40k-rpg');
    if (ctx.gameSystem !== undefined) {
        wrapper.dataset['wh40kSystem'] = ctx.gameSystem;
        wrapper.classList.add('theme-dark');
    }
    wrapper.appendChild(renderSheet(cardSrc, ctx));
    return wrapper;
}

const meta: Meta<PromptCtx> = {
    title: 'Chat / Opposed Test Prompt',
};
export default meta;
type Story = StoryObj<PromptCtx>;

export const StealthVsAwareness: Story = {
    name: 'Stealth opposed by Awareness — Roll and the GM picker',
    args: STEALTH,
    render: (args) => renderCard(args),
    play: async ({ canvasElement }) => {
        const button = canvasElement.querySelector<HTMLButtonElement>('.roll-control__opposed-respond');
        await expect(button?.disabled).toBe(false);
        await expect(button?.textContent).toContain('Roll Awareness');
        await expect(canvasElement.textContent).toContain('Vex Arlo makes an opposed Stealth Test against you.');
        const picker = canvasElement.querySelector<HTMLSelectElement>('select[data-opposed-test-select]');
        await expect(picker?.value).toBe('skill:awareness');
        // Skills first, then characteristics, each its own group.
        await expect(Array.from(picker?.querySelectorAll('optgroup') ?? [], (group) => group.children.length)).toEqual([3, 2]);
        // The GM picks another test: the select carries it for the Roll handler to read.
        if (picker !== null) {
            picker.value = 'characteristic:willpower';
            picker.dispatchEvent(new Event('change'));
        }
        await expect(picker?.value).toBe('characteristic:willpower');
        await expect(canvasElement.querySelector<HTMLElement>('[data-opposed-status]')?.hidden).toBe(true);
    },
};

export const Answered: Story = {
    name: 'Answered — Roll and the picker closed',
    args: STEALTH,
    render: (args) => {
        const card = renderCard(args);
        closeOpposedPrompt(card, args.prompt.opposedId, 'This opposed test has been answered.');
        return card;
    },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector<HTMLButtonElement>('.roll-control__opposed-respond')?.disabled).toBe(true);
        await expect(canvasElement.querySelector<HTMLSelectElement>('select[data-opposed-test-select]')?.disabled).toBe(true);
        const status = canvasElement.querySelector<HTMLElement>('[data-opposed-status]');
        await expect(status?.hidden).toBe(false);
        await expect(status?.textContent).toBe('This opposed test has been answered.');
    },
};

export const PerSystem: Story = {
    name: 'Per system — the prompt under each line',
    args: STEALTH,
    render: (args) => {
        const grid = document.createElement('div');
        grid.classList.add('tw-grid', 'tw-gap-3');
        for (const gameSystem of ['bc', 'dh1', 'dh2', 'dw', 'ow', 'rt'] as const) grid.appendChild(renderCard({ ...args, gameSystem }));
        return grid;
    },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelectorAll('[data-opposed-prompt]').length).toBe(6);
    },
};
