import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, within } from 'storybook/test';
import templateSrc from '../../../../src/templates/prompt/assign-damage-prompt.hbs?raw';
import footerSrc from '../../../../src/templates/prompt/roll-dialog-footer.hbs?raw';
import { renderSheet, renderSheetParts } from '../../../../stories/test-helpers';
import { damageTypeDropdown, selectedDamageTypeKey } from '../../rules/damage-type.ts';

interface ActorView {
    name: string;
    img: string;
    system: {
        wounds: { value: number; max: number; critical: number };
        fatigue: { value: number; max: number };
    };
}

interface HitView {
    location: string;
    damageType: string;
    totalDamage: number;
    totalPenetration: number;
    totalFatigue: number;
}

interface Args {
    actor: ActorView;
    hit: HitView;
    armour: number;
    tb: number;
    locations: Record<string, string>;
    damageType: Record<string, string>;
}

const ACTOR: ActorView = {
    name: 'Acolyte Vael',
    img: 'icons/svg/mystery-man.svg',
    system: {
        wounds: { value: 8, max: 12, critical: 0 },
        fatigue: { value: 1, max: 4 },
    },
};

const LOCATIONS: Record<string, string> = {
    head: 'Head',
    body: 'Body',
    leftArm: 'Left Arm',
    rightArm: 'Right Arm',
    leftLeg: 'Left Leg',
    rightLeg: 'Right Leg',
};

/** The dialog's real options, keyed by the canonical names ('Impact'), as the dialog renders them. */
const DAMAGE_TYPES: Record<string, string> = damageTypeDropdown();

/** The dialog's context: the args plus the select's preselected key, derived as the dialog derives it. */
function dialogContext(args: Args): Args & { selectedDamageType: string } {
    return { ...args, selectedDamageType: selectedDamageTypeKey(args.hit.damageType) };
}

const meta = {
    title: 'Prompts/AssignDamageDialog',
    render: (args) => renderSheet(templateSrc, dialogContext(args)),
    args: {
        actor: ACTOR,
        hit: { location: 'body', damageType: 'impact', totalDamage: 10, totalPenetration: 2, totalFatigue: 0 },
        armour: 4,
        tb: 3,
        locations: LOCATIONS,
        damageType: DAMAGE_TYPES,
    },
} satisfies Meta<Args>;
export default meta;

type Story = StoryObj<Args>;

/** An Impact hit preselects Impact, not the first option (Energy) (#810). */
export const BodyHit: Story = {
    play: async ({ canvasElement }) => {
        const select = canvasElement.querySelector<HTMLSelectElement>('select[name="hit.damageType"]');
        await expect(select?.value).toBe('Impact');
    },
};

/** A heavy hit to the head that punches through armour; its Rending type is preselected. */
export const HeadCrit: Story = {
    args: {
        hit: { location: 'head', damageType: 'rending', totalDamage: 22, totalPenetration: 8, totalFatigue: 1 },
        armour: 2,
        tb: 3,
    },
    play: async ({ canvasElement }) => {
        const select = canvasElement.querySelector<HTMLSelectElement>('select[name="hit.damageType"]');
        await expect(select?.value).toBe('Rending');
    },
};

/**
 * The form with the dialog's footer part, as the dialog composes them (#698): Apply and
 * Cancel come from the base roll dialog's footer, wired to its `roll` / `cancel` actions,
 * and the form itself carries no buttons of its own.
 */
export const Wired: Story = {
    render: (args) =>
        renderSheetParts([
            { template: templateSrc, context: dialogContext(args) },
            { template: footerSrc, context: { footer: { labelKey: 'WH40K.Common.Apply', icon: 'fa-check' } } },
        ]),
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        await expect(view.getByText('Acolyte Vael')).toBeTruthy();
        const footer = canvasElement.querySelector<HTMLElement>('[data-roll-dialog-footer]');
        const buttons = Array.from(footer?.querySelectorAll<HTMLButtonElement>('button') ?? []);
        await expect(buttons.map((button) => [button.dataset['action'], button.textContent.trim()])).toEqual([
            ['roll', 'Apply'],
            ['cancel', 'Cancel'],
        ]);
        await expect(buttons.every((button) => button.type === 'button')).toBe(true);
        await expect(canvasElement.querySelectorAll('button').length).toBe(2);
    },
};
