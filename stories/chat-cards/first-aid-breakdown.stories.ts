import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import { type DamageTierInput, firstAidConditionPenalty } from '../../src/module/rules/healing.ts';
import breakdownSrc from '../../src/templates/chat/partial/modifier-breakdown.hbs?raw';
import { initializeStoryHandlebars } from '../template-support';
import { renderSheet } from '../test-helpers';

/**
 * The First Aid card's target formula (#792): the patient's condition is its own
 * hoverable row that says why it applies. A patient is Heavily Damaged once the
 * damage taken exceeds twice their Toughness bonus (−10), and Critically Damaged
 * patients cost −10 per point of Critical damage. Values come from the same pure
 * rule the roll uses; the threshold reads the same in all six lines.
 */
initializeStoryHandlebars();

/** Render the breakdown for a patient as the card would, in the given line. */
function render(baseTarget: number, patient: DamageTierInput, system = 'dh2'): HTMLElement {
    const condition = firstAidConditionPenalty(patient);
    const label = condition.tier === 'critical' ? 'Patient Critically Damaged' : 'Patient Heavily Damaged';
    const source =
        condition.tier === 'critical'
            ? `${condition.criticalDamage} Critical damage, −10 for each point`
            : `${condition.damageTaken} damage taken, more than twice the Toughness bonus (${condition.heavyThreshold})`;
    const modifierSources =
        condition.value === 0
            ? []
            : [
                  {
                      key: 'useDifficulty.patient',
                      label,
                      value: condition.value,
                      source,
                      tooltipData: JSON.stringify({ title: label, sources: [{ name: source, value: condition.value }] }),
                  },
              ];
    const root = document.createElement('div');
    root.className = 'wh40k-rpg';
    root.dataset['wh40kSystem'] = system;
    root.append(renderSheet(breakdownSrc, { baseTarget, activeModifiers: {}, modifierSources, modifiedTarget: baseTarget + condition.value }));
    return root;
}

/** The text of each hoverable modifier row. */
function rowTexts(canvasElement: HTMLElement): string[] {
    return Array.from(canvasElement.querySelectorAll('[data-wh40k-tooltip="modifier"]'), (row) => row.textContent.replace(/\s+/gu, ' ').trim());
}

const meta: Meta = { title: 'Chat Cards/FirstAidBreakdown' };
export default meta;
type Story = StoryObj;

/** 7 damage of 20 wounds with TB 3: more than half the wounds left, but past 2×TB. */
export const HeavilyDamagedPastTwiceToughness: Story = {
    render: () => render(45, { woundsValue: 13, woundsMax: 20, criticalDamage: 0, toughnessBonus: 3 }),
    play: async ({ canvasElement }) => {
        await expect(rowTexts(canvasElement)).toEqual(['Patient Heavily Damaged -10']);
        const row = canvasElement.querySelector<HTMLElement>('[data-wh40k-tooltip="modifier"]');
        await expect(row?.dataset['wh40kTooltipData']).toContain('7 damage taken, more than twice the Toughness bonus (6)');
        await expect(canvasElement.textContent).toContain('35');
    },
};

/** Exactly 2×TB damage is still Lightly Damaged: no row, even with under half the wounds left. */
export const LightlyDamagedAtTwiceToughness: Story = {
    render: () => render(45, { woundsValue: 4, woundsMax: 10, criticalDamage: 0, toughnessBonus: 3 }),
    play: async ({ canvasElement }) => {
        await expect(rowTexts(canvasElement)).toEqual([]);
        await expect(canvasElement.textContent).toContain('45');
    },
};

/** Three points of Critical damage cost −30, named on the row. Rogue Trader shares the rule. */
export const CriticallyDamaged: Story = {
    render: () => render(45, { woundsValue: 0, woundsMax: 12, criticalDamage: 3, toughnessBonus: 3 }, 'rt'),
    play: async ({ canvasElement }) => {
        await expect(rowTexts(canvasElement)).toEqual(['Patient Critically Damaged -30']);
        const row = canvasElement.querySelector<HTMLElement>('[data-wh40k-tooltip="modifier"]');
        await expect(row?.dataset['wh40kTooltipData']).toContain('3 Critical damage');
        await expect(canvasElement.textContent).toContain('15');
    },
};
