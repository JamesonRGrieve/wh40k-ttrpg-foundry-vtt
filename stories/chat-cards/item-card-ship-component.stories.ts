import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import itemCardChatSrc from '../../src/templates/chat/item-card-chat.hbs?raw';
import { initializeStoryHandlebars } from '../template-support';
import { renderSheet } from '../test-helpers';

/**
 * The item card of a ship component: its hull, power, space and Ship Points come
 * from the stored fields, and none of the five rows is empty.
 */
initializeStoryHandlebars();

const meta: Meta = {
    title: 'Chat/Item Card: Ship Component',
};

export default meta;

type Story = StoryObj;

export const ShowsComponentStats: Story = {
    render: () =>
        renderSheet(itemCardChatSrc, {
            isShipComponent: true,
            itemTypeLabel: 'Ship Component',
            item: {
                id: 'ship-component',
                name: 'Sample Plasma Drive',
                img: 'icons/svg/explosion.svg',
                type: 'shipComponent',
                system: {
                    componentTypeLabel: 'Plasma Drive',
                    hullTypeLabel: 'Raider, Frigate',
                    powerLabel: '+35',
                    space: 8,
                    shipPoints: 2,
                },
            },
        }),
    play: async ({ canvasElement }) => {
        const values = ['Plasma Drive', 'Raider, Frigate', '+35', '8', '2'];
        const spans = Array.from(canvasElement.querySelectorAll('span'), (span) => span.textContent);
        await expect(values.map((value) => [value, spans.filter((text) => text === value).length])).toEqual(values.map((value) => [value, 1]));
    },
};
