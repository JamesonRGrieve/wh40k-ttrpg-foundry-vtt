import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import { initializeStoryHandlebars } from '../../../stories/template-support';
import { renderSheet } from '../../../stories/test-helpers';
import cardSrc from './critical-escalation-chat.hbs?raw';

/**
 * The GM's whisper when the damage card's "read severity N" button is pressed for a
 * creature whose body plan names a location its Critical Effects table does not
 * describe (#791): the same table one severity up, and a button for the next.
 */
initializeStoryHandlebars();

interface EscalationCtx {
    actorName: string;
    actorUuid: string;
    damageType: string;
    location: string;
    label: string;
    table: string;
    severity: number;
    effect: string;
}

/** Render the whisper in `system`. */
function render(ctx: EscalationCtx, system = 'dh2'): HTMLElement {
    const root = document.createElement('div');
    root.className = 'wh40k-rpg';
    root.dataset['wh40kSystem'] = system;
    root.append(renderSheet(cardSrc, ctx));
    return root;
}

const TAIL: EscalationCtx = {
    actorName: 'Sump Worm',
    actorUuid: 'Actor.sumpWorm',
    damageType: 'Rending',
    location: 'leftLeg',
    label: 'Tail',
    table: 'Leg',
    severity: 4,
    effect: 'The blow tears deep into the creature.',
};

const meta: Meta = { title: 'Chat Cards/CriticalEscalation' };
export default meta;
type Story = StoryObj;

/** Severity 4 on the Leg table for a serpent's tail, with a button for severity 5. */
export const NextSeverity: Story = {
    render: () => render(TAIL),
    play: async ({ canvasElement }) => {
        const card = canvasElement.querySelector<HTMLElement>('[data-critical-escalation]');
        await expect(card?.dataset['criticalEscalation']).toBe('4');
        await expect(card?.textContent).toContain('Sump Worm: Critical Effect for the Tail');
        await expect(card?.textContent).toContain('Leg table, severity 4');
        await expect(card?.textContent).toContain('The blow tears deep into the creature.');
        const button = card?.querySelector<HTMLButtonElement>('.roll-control__escalate-critical');
        await expect(button?.dataset).toMatchObject({ location: 'leftLeg', severity: '4', label: 'Tail' });
        await expect(button?.textContent).toContain('Read severity 5');
    },
};

/** The top severity offers no further button. Black Crusade reads the same tables. */
export const TopSeverityBC: Story = {
    render: () => render({ ...TAIL, severity: 10 }, 'bc'),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.textContent).toContain('Leg table, severity 10');
        await expect(canvasElement.querySelector('.roll-control__escalate-critical')).toBeNull();
    },
};
