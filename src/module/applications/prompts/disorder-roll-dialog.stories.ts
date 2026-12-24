import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, within } from 'storybook/test';
import templateSrc from '../../../../src/templates/prompt/disorder-roll-dialog.hbs?raw';
import { clippedButtons, renderSheet } from '../../../../stories/test-helpers';
import type { DisorderSeverity } from './disorder-roll-dialog.ts';

interface Args {
    severity: DisorderSeverity;
}

const SEVERITY_OPTIONS = [
    { id: 'minor', labelKey: 'WH40K.DisorderRoll.Minor', threshold: 40 },
    { id: 'severe', labelKey: 'WH40K.DisorderRoll.Severe', threshold: 60 },
    { id: 'acute', labelKey: 'WH40K.DisorderRoll.Acute', threshold: 80 },
] as const;

interface DisorderCtx {
    severities: typeof SEVERITY_OPTIONS;
    severity: DisorderSeverity;
}

function buildContext(args: Args): DisorderCtx {
    return {
        severities: SEVERITY_OPTIONS,
        severity: args.severity,
    };
}

const meta = {
    title: 'Dialogs/DisorderRollDialog',
    render: (args) => renderSheet(templateSrc, { ...buildContext(args) }),
    args: {
        severity: 'minor' as DisorderSeverity,
    },
} satisfies Meta<Args>;
export default meta;

type Story = StoryObj<Args>;

export const Minor: Story = {};

export const Severe: Story = {
    args: { severity: 'severe' },
};

export const Acute: Story = {
    args: { severity: 'acute' },
};

export const RenderSmoke: Story = {
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        // Three severity buttons render.
        const buttons = canvasElement.querySelectorAll('button[data-action="selectSeverity"]');
        await expect(buttons.length).toBe(3);
        // Each shows its name and its Insanity Points in full.
        await expect(clippedButtons(canvasElement, 'button[data-action="selectSeverity"]')).toEqual([]);
        // Roll button is present.
        await expect(view.getByText(/Roll Disorder/i)).toBeTruthy();
        // All three severity tiers visible.
        await expect(canvasElement.querySelector('button[data-severity="minor"]')).toBeTruthy();
        await expect(canvasElement.querySelector('button[data-severity="severe"]')).toBeTruthy();
        await expect(canvasElement.querySelector('button[data-severity="acute"]')).toBeTruthy();
    },
};
