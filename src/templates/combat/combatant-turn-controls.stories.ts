/** Stories for the GM's turn corrections on Foundry's Update Combatant window. */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import { initializeStoryHandlebars } from '../../../stories/template-support';
import { renderSheet } from '../../../stories/test-helpers';
import controlsSrc from './combatant-turn-controls.hbs?raw';

initializeStoryHandlebars();

interface ControlsCtx {
    budget: { halfRemaining: number; reactionRemaining: number };
    outOfMelee: boolean;
    engagedWith: string[];
}

function renderControls(ctx: ControlsCtx): HTMLElement {
    const form = document.createElement('div');
    form.classList.add('window-content', 'standard-form');
    form.style.width = '420px';
    form.appendChild(renderSheet(controlsSrc, ctx));
    return form;
}

const meta: Meta<ControlsCtx> = { title: 'Combat/CombatantTurnControls' };
export default meta;
type Story = StoryObj<ControlsCtx>;

export const Engaged: Story = {
    name: 'Actions spent, engaged with a foe',
    args: { budget: { halfRemaining: 0, reactionRemaining: 1 }, outOfMelee: false, engagedWith: ['Ork Boy'] },
    render: (args) => renderControls(args),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-turn-budget]')?.textContent).toContain('Half Actions left: 0');
        await expect(canvasElement.querySelector('[data-turn-engaged]')?.textContent).toContain('Ork Boy');
        await expect(canvasElement.querySelector('[data-turn-control="reset"]')).not.toBeNull();
        await expect(canvasElement.querySelector('[data-turn-control="disengage"]')?.textContent.trim()).toBe('Disengage');
    },
};

export const Disengaged: Story = {
    name: 'Taken out of its melee',
    args: { budget: { halfRemaining: 2, reactionRemaining: 1 }, outOfMelee: true, engagedWith: [] },
    render: (args) => renderControls(args),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-turn-engaged]')).toBeNull();
        await expect(canvasElement.querySelector('[data-turn-control="disengage"]')?.textContent.trim()).toBe('Rejoin Melee');
    },
};
