/**
 * Storybook story for the drop card (`held-drop-card.hbs`, #778): dropping what is in hand
 * is a Free Action, and the card offers Undo until the drop is taken back.
 */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import { localizeKey } from '../../../stories/mocks/lang-localize';
import { initializeStoryHandlebars } from '../../../stories/template-support';
import { renderSheet } from '../../../stories/test-helpers';
import cardSrc from './held-drop-card.hbs?raw';

initializeStoryHandlebars();

interface HeldDropCtx {
    dropId: string;
    actorUuid: string;
    body: string;
    undone: string;
}

const meta: Meta<HeldDropCtx> = {
    title: 'Chat / Held Drop',
    render: (args) => {
        const wrapper = document.createElement('div');
        wrapper.classList.add('wh40k-rpg');
        wrapper.style.width = '300px';
        wrapper.appendChild(renderSheet(cardSrc, args));
        return wrapper;
    },
};
export default meta;
type Story = StoryObj<HeldDropCtx>;

/** The drop stands: the card names the weapons and offers Undo for this drop. */
export const Dropped: Story = {
    args: { dropId: 'drop-1', actorUuid: 'Actor.hale', body: 'Sergeant Hale drops Autogun, Laspistol.', undone: '' },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.textContent).toContain(localizeKey('WH40K.HeldDrop.FreeAction'));
        await expect(canvasElement.querySelector('[data-held-drop-body]')?.textContent).toContain('Sergeant Hale drops Autogun, Laspistol.');
        const undo = canvasElement.querySelector<HTMLButtonElement>('[data-held-drop-undo]');
        await expect(undo).not.toBeNull();
        await expect(undo?.dataset['dropId']).toBe('drop-1');
        await expect(undo?.dataset['actorUuid']).toBe('Actor.hale');
        await expect(undo?.textContent).toContain(localizeKey('WH40K.HeldDrop.Undo'));
        await expect(canvasElement.querySelector('[data-held-drop-undone]')).toBeNull();
    },
};

/** Undone: the card says so, and Undo is gone. */
export const Undone: Story = {
    args: {
        dropId: 'drop-1',
        actorUuid: 'Actor.hale',
        body: 'Sergeant Hale drops Autogun.',
        undone: 'Sergeant Hale takes Autogun back up; the drop is undone.',
    },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-held-drop-undone]')?.textContent).toContain('the drop is undone');
        await expect(canvasElement.querySelector('[data-held-drop-undo]')).toBeNull();
        await expect(canvasElement.querySelector('[data-held-drop-body]')).toBeNull();
    },
};
