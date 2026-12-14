/**
 * Stories for the traits panel's hosting button (#763): a trait that lets its bearer
 * enter a body gets a button for the GM, which reads differently once it is inside.
 */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import { initializeStoryHandlebars } from '../../../../stories/template-support';
import { renderSheet } from '../../../../stories/test-helpers';
import panelSrc from './trait-panel.hbs?raw';

initializeStoryHandlebars();

const meta: Meta = { title: 'Actor/Panels/Trait Panel' };
export default meta;
type Story = StoryObj;

type HostingButton = { active: boolean; label: string } | null;

/** The panel with a hosting trait in the given state, beside a plain trait. */
function renderPanel(hosting: HostingButton, line = 'dh2'): HTMLElement {
    const traits = [
        { id: 'enter', name: 'Enter Body', categoryIcon: 'fa-paw', system: {}, hosting },
        { id: 'crawl', name: 'Crawler', categoryIcon: 'fa-paw', system: {}, hosting: null },
    ];
    const wrapper = document.createElement('div');
    wrapper.classList.add('wh40k-rpg');
    wrapper.dataset['wh40kSystem'] = line;
    wrapper.style.width = '480px';
    wrapper.appendChild(renderSheet(panelSrc, { traits, groupedByCategory: [{ category: 'creature', categoryLabel: 'Creature', traits }] }));
    return wrapper;
}

function buttons(root: HTMLElement): HTMLButtonElement[] {
    return Array.from(root.querySelectorAll<HTMLButtonElement>('[data-action="toggleHosting"]'));
}

export const OutOfAHost: Story = {
    render: () => renderPanel({ active: false, label: 'Enter the targeted body' }),
    play: async ({ canvasElement }) => {
        await expect(buttons(canvasElement).map((button) => [button.dataset['itemId'], button.getAttribute('aria-pressed'), button.title])).toEqual([
            ['enter', 'false', 'Enter the targeted body'],
        ]);
    },
};

export const InAHost: Story = {
    render: () => renderPanel({ active: true, label: 'Leave Dead Guard' }),
    play: async ({ canvasElement }) => {
        const [button] = buttons(canvasElement);
        await expect(button?.getAttribute('aria-pressed')).toBe('true');
        await expect(button?.title).toBe('Leave Dead Guard');
        await expect(button?.querySelector('.fa-right-from-bracket')).not.toBeNull();
    },
};

/** A player's sheet has no button. */
export const PlayerView: Story = {
    render: () => renderPanel(null, 'rt'),
    play: async ({ canvasElement }) => {
        await expect(buttons(canvasElement)).toEqual([]);
        await expect(canvasElement.textContent).toContain('Enter Body');
    },
};
