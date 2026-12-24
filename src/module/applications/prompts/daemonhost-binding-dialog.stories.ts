import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, within } from 'storybook/test';
import templateSrc from '../../../../src/templates/prompt/daemonhost-binding-dialog.hbs?raw';
import { clickAction, clippedButtons, renderSheet } from '../../../../stories/test-helpers';
import type { BindingStrength } from '../../rules/daemon-weapon.ts';
import { DAEMONHOST_TIERS } from '../../rules/daemonhost.ts';

const TIER_ORDER: readonly BindingStrength[] = ['minor', 'lesser', 'normal', 'greater', 'major'] as const;

interface TierCard {
    id: BindingStrength;
    label: string;
    unholyChanges: number;
    reinforcementModifier: number;
    reinforcementModifierLabel: string;
    minimumInfluence: number;
    selected: boolean;
}

interface Args {
    selected: BindingStrength;
    canBind: boolean;
}

function buildTiers(selected: BindingStrength): TierCard[] {
    return TIER_ORDER.map((id) => {
        const t = DAEMONHOST_TIERS[id];
        const mod = t.reinforcementModifier;
        return {
            id,
            label: t.label,
            unholyChanges: t.unholyChanges,
            reinforcementModifier: mod,
            reinforcementModifierLabel: mod > 0 ? `+${mod}` : String(mod),
            minimumInfluence: t.minimumInfluence,
            selected: id === selected,
        };
    });
}

const meta = {
    title: 'Dialogs/DaemonhostBindingDialog',
    render: (args) =>
        renderSheet(templateSrc, {
            tiers: buildTiers(args.selected),
            selected: args.selected,
            canBind: args.canBind,
        }),
    args: {
        selected: 'minor',
        canBind: true,
    },
} satisfies Meta<Args>;
export default meta;

type Story = StoryObj<Args>;

export const Minor: Story = {};

export const Greater: Story = {
    args: { selected: 'greater', canBind: true },
};

export const Major: Story = {
    args: { selected: 'major', canBind: true },
};

export const SelectFlow: Story = {
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        // Five tier cards rendered.
        const cards = canvasElement.querySelectorAll('[data-action="selectTier"]');
        await expect(cards.length).toBe(5);
        await expect(clippedButtons(canvasElement, '[data-action="selectTier"]')).toEqual([]);

        // Bind button is present and reachable.
        await expect(view.getByRole('button', { name: 'Bind' })).toBeTruthy();

        // Clicking a tier card dispatches the selectTier action.
        clickAction(canvasElement, 'selectTier');
    },
};
