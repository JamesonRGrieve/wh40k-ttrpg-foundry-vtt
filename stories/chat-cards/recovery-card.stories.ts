import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import type { GrenadeLabels } from '../../src/module/applications/prompts/grenade-throw-view.ts';
import { buildRecoveryCard, type RecoveryCardEntry } from '../../src/module/applications/prompts/recovery-card-view.ts';
import type { GameSystemId } from '../../src/module/config/game-systems/types.ts';
import { type Recovery, type RecoveryHealth, recoveryGain, resolveRecoveryTest } from '../../src/module/rules/recovery.ts';
import cardSrc from '../../src/templates/chat/recovery-chat.hbs?raw';
import { formatKey, localizeKey } from '../mocks/lang-localize';
import { initializeStoryHandlebars } from '../template-support';
import { renderSheet } from '../test-helpers';

/**
 * The card for a creature's self-repair tests: Regeneration at the start of its turn, and
 * Reanimation for every downed creature when the round ends. Every row comes from the
 * rules' own `resolveRecoveryTest` and `recoveryGain`.
 */
initializeStoryHandlebars();

const LABELS: GrenadeLabels = {
    localize: (key, params) =>
        params === undefined ? localizeKey(key) : formatKey(key, Object.fromEntries(Object.entries(params).map(([name, value]) => [name, String(value)]))),
    characteristic: () => 'Toughness',
    lang: 'en',
};
const REGENERATION: Recovery = {
    name: 'Regeneration',
    kind: 'regeneration',
    characteristic: 'toughness',
    modifier: 0,
    rating: 5,
    hordeDivisor: 10,
    giveUpDegrees: 0,
};
const REANIMATION: Recovery = { ...REGENERATION, name: 'Reanimation Protocols', kind: 'reanimation', modifier: -20, hordeDivisor: 0, giveUpDegrees: 3 };
const HURT: RecoveryHealth = { wounds: 10, maxWounds: 20, critical: 0, magnitude: null, down: false };
const DOWN: RecoveryHealth = { ...HURT, wounds: 0, critical: 3, down: true };

function entry(creature: string, recovery: Recovery, health: RecoveryHealth, outcome: number | boolean): RecoveryCardEntry {
    const countFailure = (target: number, roll: number): number => Math.floor((roll - target) / 10);
    const result = resolveRecoveryTest(recovery, 45, typeof outcome === 'boolean' ? { forced: outcome } : { roll: outcome, countFailure });
    return {
        creature,
        trait: recovery.name,
        kind: recovery.kind,
        characteristic: recovery.characteristic,
        result,
        regained: result.passed ? recoveryGain(recovery, health).regained : 0,
        horde: health.magnitude !== null,
        overridden: typeof outcome === 'boolean',
    };
}

function card(entries: RecoveryCardEntry[], system: GameSystemId = 'dw'): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.classList.add('wh40k-rpg');
    wrapper.dataset['wh40kSystem'] = system;
    wrapper.style.width = '300px';
    wrapper.append(renderSheet(cardSrc, { ...buildRecoveryCard(entries, LABELS) }));
    return wrapper;
}

function rowAt(root: HTMLElement, index: number): HTMLElement {
    const row = root.querySelector<HTMLElement>(`[data-recovery-row="${index}"]`);
    if (row === null) throw new Error(`no row ${index}`);
    return row;
}
const textOf = (row: HTMLElement, selector: string): string => (row.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();

const meta: Meta = { title: 'Chat/Self-Repair' };
export default meta;

type Story = StoryObj;

/** Three downed Necrons at the end of a round: one stands up, one stays down, one is ended for good. */
export const ReanimationRound: Story = {
    render: () =>
        card([
            entry('Necron Warrior', REANIMATION, DOWN, 12),
            entry('Necron Warrior (2)', REANIMATION, DOWN, 41),
            entry('Necron Immortal', REANIMATION, DOWN, 88),
        ]),
    play: async ({ canvasElement }) => {
        const [stands, stays, over] = [rowAt(canvasElement, 0), rowAt(canvasElement, 1), rowAt(canvasElement, 2)];
        await expect([stands, stays, over].map((row) => row.dataset['recoveryOutcome'])).toEqual(['recovers', 'fails', 'over']);
        await expect(textOf(stands, '[data-recovery-effect]')).toBe('Stands up with 5 Wounds');
        await expect(textOf(stays, '[data-recovery-effect]')).toContain('tests again next round');
        await expect(textOf(over, '[data-recovery-effect]')).toContain('will not rise again');
        // The difficulty is its own provenance row on the shared tooltip.
        const component = stands.querySelector<HTMLElement>('[data-recovery-component]');
        await expect(component?.dataset['wh40kTooltip']).toBe('modifier');
        await expect(textOf(stands, '[data-recovery-component]')).toBe('Difficulty -20');
        await expect(stands.querySelectorAll('[data-recovery-ruling]')).toHaveLength(3);
    },
};

/** A wounded creature heals at the start of its turn; an even test prints no modifier row. */
export const RegenerationHeals: Story = {
    render: () => card([entry('Necron Lychguard', REGENERATION, HURT, 30)], 'bc'),
    play: async ({ canvasElement }) => {
        const row = rowAt(canvasElement, 0);
        await expect(textOf(row, '[data-recovery-effect]')).toBe('Heals 5 damage');
        await expect(row.querySelector('[data-recovery-component]')).toBeNull();
    },
};

/** A Horde regains Magnitude: its rating and a tenth of what it has. */
export const HordeRegainsMagnitude: Story = {
    render: () => card([entry('Necron Warrior Horde', REGENERATION, { ...HURT, magnitude: { current: 50, max: 70 } }, 30)]),
    play: async ({ canvasElement }) => {
        await expect(textOf(rowAt(canvasElement, 0), '[data-recovery-effect]')).toBe('Regains 10 Magnitude');
    },
};

/** The GM ruled the test: no roll is printed, and the row says so. */
export const RuledByTheGm: Story = {
    render: () => card([entry('Necron Warrior', REANIMATION, DOWN, true)], 'dh2'),
    play: async ({ canvasElement }) => {
        const row = rowAt(canvasElement, 0);
        await expect(row.textContent).toContain('GM ruling');
        await expect(row.querySelector('[data-recovery-roll]')).toBeNull();
    },
};
