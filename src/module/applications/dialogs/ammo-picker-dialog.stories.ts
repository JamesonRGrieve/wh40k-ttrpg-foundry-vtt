import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, within } from 'storybook/test';
import templateSrc from '../../../../src/templates/dialogs/ammo-picker.hbs?raw';
import { clickAction, renderSheet } from '../../../../stories/test-helpers';

interface AmmoEntry {
    uuid: string;
    name: string;
    img: string;
    quantity: number;
    stock: string;
    isCurrentlyLoaded: boolean;
    modifierSummary?: string;
}

interface Args {
    weaponName: string;
    clipMax: number;
    ammoItems: AmmoEntry[];
}

const meta = {
    title: 'Dialogs/AmmoPickerDialog',
    render: (args) => renderSheet(templateSrc, { ...args }),
    args: {
        weaponName: 'Bolter',
        clipMax: 24,
        ammoItems: [
            {
                uuid: 'Item.ammo-bolt-standard',
                name: 'Bolt Rounds (Standard)',
                img: 'icons/svg/bullet.svg',
                quantity: 48,
                stock: '48 rounds (2 magazines)',
                isCurrentlyLoaded: true,
            },
            {
                uuid: 'Item.ammo-bolt-hellfire',
                name: 'Hellfire Rounds',
                img: 'icons/svg/fire-bullet.svg',
                quantity: 12,
                stock: '12 rounds',
                isCurrentlyLoaded: false,
                modifierSummary: '+3 Dmg, +2 Pen',
            },
        ],
    },
} satisfies Meta<Args>;
export default meta;

type Story = StoryObj<Args>;

export const Default: Story = {};

export const SingleAmmo: Story = {
    args: {
        weaponName: 'Las Pistol',
        clipMax: 30,
        ammoItems: [
            {
                uuid: 'Item.ammo-laspack',
                name: 'Las Pack',
                img: 'icons/svg/battery.svg',
                quantity: 6,
                stock: '6 rounds',
                isCurrentlyLoaded: false,
            },
        ],
    },
};

export const SelectFlow: Story = {
    play: async ({ canvasElement }) => {
        const storyCanvas = within(canvasElement);
        await expect(storyCanvas.getByText('Bolt Rounds (Standard)')).toBeTruthy();
        await expect(storyCanvas.getByText('loaded')).toBeTruthy();
        // The quantity reads as rounds with the whole clips they make, never as a bare count of magazines.
        await expect(storyCanvas.getByText('48 rounds (2 magazines)')).toBeTruthy();
        clickAction(canvasElement, 'selectAmmo');
        clickAction(canvasElement, 'cancel');
    },
};
