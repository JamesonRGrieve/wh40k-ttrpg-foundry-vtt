/**
 * Storybook stories for the roll dialog's opposed-test panel (`opposed-test-panel.hbs`,
 * #787) — a plain skill or characteristic test made opposed against a chosen opponent.
 *
 * Stories cover:
 *   1. Off        — the toggle only; no target selector, no "Opposed by".
 *   2. On         — the shared target selector and the "Opposed by" select, preset.
 *   3. NotOffered — a test made for a purpose (or a Special Use) shows nothing.
 *   4. PerSystem  — the open panel under each of the six FFG lines.
 */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import { renderSheet } from '../../../../stories/test-helpers';
import panelSrc from './opposed-test-panel.hbs?raw';

type SystemId = 'bc' | 'dh1' | 'dh2' | 'dw' | 'ow' | 'rt';

interface Option {
    value: string;
    label: string;
    isSelected: boolean;
}

interface PanelCtx {
    offersOpposedTest: boolean;
    opposedTestEnabled: boolean;
    opposedTestInputId: string;
    opposedTestOptions: { skills: Option[]; characteristics: Option[] } | null;
    hasTarget: boolean;
    targetName: string;
    combatants: Array<{ id: string; name: string; isSelected: boolean; colorClass: string }>;
    gameSystem?: SystemId;
}

const OPTIONS = {
    skills: [
        { value: 'skill:awareness', label: 'Awareness', isSelected: false },
        { value: 'skill:scrutiny', label: 'Scrutiny', isSelected: true },
    ],
    characteristics: [{ value: 'characteristic:willpower', label: 'Willpower', isSelected: false }],
};

const OFF: PanelCtx = {
    offersOpposedTest: true,
    opposedTestEnabled: false,
    opposedTestInputId: 'roll-opposing-test',
    opposedTestOptions: null,
    hasTarget: false,
    targetName: '',
    combatants: [],
};

const ON: PanelCtx = {
    ...OFF,
    opposedTestEnabled: true,
    opposedTestOptions: OPTIONS,
    hasTarget: true,
    targetName: 'Hab Sentry',
    combatants: [
        { id: 'c1', name: 'Hab Sentry', isSelected: true, colorClass: 'tw-text-[#e06c6c]' },
        { id: 'c2', name: 'Vex Arlo', isSelected: false, colorClass: 'tw-text-[#e3c35a]' },
    ],
};

function renderPanel(ctx: PanelCtx): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.classList.add('wh40k-rpg', 'theme-dark');
    wrapper.style.width = '360px';
    if (ctx.gameSystem !== undefined) wrapper.dataset['wh40kSystem'] = ctx.gameSystem;
    wrapper.appendChild(renderSheet(panelSrc, ctx));
    return wrapper;
}

const meta: Meta<PanelCtx> = {
    title: 'Prompts / Unified Roll / Opposed Test Panel',
};
export default meta;
type Story = StoryObj<PanelCtx>;

export const Off: Story = {
    name: 'Off — the toggle alone',
    args: OFF,
    render: (args) => renderPanel(args),
    play: async ({ canvasElement }) => {
        const toggle = canvasElement.querySelector<HTMLInputElement>('input[name="opposedTestEnabled"]');
        await expect(toggle?.checked).toBe(false);
        await expect(canvasElement.textContent).toContain('Opposed test');
        await expect(canvasElement.querySelector('select[name="opposingTest"]')).toBeNull();
        await expect(canvasElement.querySelector('[data-wh40k-hook="target-selection"]')).toBeNull();
    },
};

export const On: Story = {
    name: 'On — target selector and "Opposed by"',
    args: ON,
    render: (args) => renderPanel(args),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector<HTMLInputElement>('input[name="opposedTestEnabled"]')?.checked).toBe(true);
        // The attack's own target selector: the roster dropdown and the live selection.
        await expect(canvasElement.querySelector<HTMLSelectElement>('select[name="targetCombatantId"]')?.value).toBe('c1');
        await expect(canvasElement.querySelector('[data-wh40k-hook="target-selection"]')?.textContent).toContain('Hab Sentry');
        const opposedBy = canvasElement.querySelector<HTMLSelectElement>('select[name="opposingTest"]');
        await expect(opposedBy?.value).toBe('skill:scrutiny');
        // The label names the select it belongs to.
        const label = canvasElement.querySelector<HTMLLabelElement>(`label[for="${opposedBy?.id ?? ''}"]`);
        await expect(label?.textContent).toBe('Opposed by');
        if (opposedBy !== null) {
            opposedBy.value = 'characteristic:willpower';
            opposedBy.dispatchEvent(new Event('change', { bubbles: true }));
        }
        await expect(opposedBy?.value).toBe('characteristic:willpower');
    },
};

export const NotOffered: Story = {
    name: 'Not offered — nothing renders',
    args: { ...ON, offersOpposedTest: false },
    render: (args) => renderPanel(args),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-opposed-test-panel]')).toBeNull();
    },
};

export const PerSystem: Story = {
    name: 'Per system — the open panel under each line',
    args: ON,
    render: (args) => {
        const grid = document.createElement('div');
        grid.classList.add('tw-grid', 'tw-gap-3');
        for (const gameSystem of ['bc', 'dh1', 'dh2', 'dw', 'ow', 'rt'] as const) grid.appendChild(renderPanel({ ...args, gameSystem }));
        return grid;
    },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelectorAll('[data-opposed-test-panel]').length).toBe(6);
    },
};
