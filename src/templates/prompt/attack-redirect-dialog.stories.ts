/**
 * Storybook stories for the Retarget dialog (#783): the GM picks the token a rolled
 * attack goes to, and whether it is rolled to hit again. Redirects are in every line
 * and the dialog is the same in each, so it is framed at the DialogV2 width it opens
 * at, inside the `.wh40k-rpg` scope the dialog carries.
 */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, userEvent } from 'storybook/test';
import { localizeKey } from '../../../stories/mocks/lang-localize';
import { initializeStoryHandlebars } from '../../../stories/template-support';
import { renderSheet } from '../../../stories/test-helpers';
import { readRedirectForm, type RedirectTargetOption } from '../../module/rules/attack-redirect';
import dialogSrc from './attack-redirect-dialog.hbs?raw';

initializeStoryHandlebars();

const OPTIONS: RedirectTargetOption[] = [
    { uuid: 'Actor.ork', name: 'Ork Boy', selected: true },
    { uuid: 'Scene.s.Token.c.Actor.cultist', name: 'Cultist', selected: false },
    { uuid: 'Actor.gunner', name: 'Sergeant Hale', selected: false },
];

/** The dialog body at its DialogV2 content width. */
function frame(): HTMLElement {
    const wrapper = document.createElement('form');
    wrapper.classList.add('wh40k-rpg');
    wrapper.style.width = '380px';
    wrapper.style.padding = '16px';
    wrapper.appendChild(renderSheet(dialogSrc, { options: OPTIONS }));
    return wrapper;
}

/** What the dialog's OK reads back, as `promptRetarget` reads it. */
function chosen(root: HTMLElement): ReturnType<typeof readRedirectForm> {
    const target = root.querySelector<HTMLSelectElement>('select[name="target"]')?.value ?? '';
    const reroll = root.querySelector<HTMLInputElement>('input[name="reroll"]')?.checked === true;
    return readRedirectForm({ target, reroll }, OPTIONS);
}

const meta: Meta = { title: 'Combat/Retarget Dialog (#783)' };
export default meta;
type Story = StoryObj;

/** The dialog opens on the attack's current target, keeping the roll made. */
export const Opened: Story = {
    render: () => frame(),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelectorAll('select[name="target"] option').length).toBe(3);
        await expect(chosen(canvasElement)).toEqual({ targetUuid: 'Actor.ork', targetName: 'Ork Boy', reroll: false });
        await expect(canvasElement.textContent).toContain(localizeKey('WH40K.Redirect.KeepsRoll'));
    },
};

/** Picking another token and asking for a new roll is what the dialog reads back. */
export const RetargetWithReroll: Story = {
    render: () => frame(),
    play: async ({ canvasElement }) => {
        const select = canvasElement.querySelector<HTMLSelectElement>('select[name="target"]');
        if (select !== null) await userEvent.selectOptions(select, 'Scene.s.Token.c.Actor.cultist');
        const reroll = canvasElement.querySelector<HTMLInputElement>('input[name="reroll"]');
        if (reroll !== null) await userEvent.click(reroll);
        await expect(chosen(canvasElement)).toEqual({ targetUuid: 'Scene.s.Token.c.Actor.cultist', targetName: 'Cultist', reroll: true });
        // The checkbox sits in its label, so a click on the text toggles it.
        await expect(reroll?.closest('label')).not.toBeNull();
    },
};
