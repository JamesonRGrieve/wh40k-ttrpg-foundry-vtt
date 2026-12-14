import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, within } from 'storybook/test';
import type { GrenadeLabels } from '../../src/module/applications/prompts/grenade-throw-view.ts';
import { buildHitTestResultsCard, type HitTestCardEntry } from '../../src/module/applications/prompts/hit-test-results-view.ts';
import type { GameSystemId } from '../../src/module/config/game-systems/types.ts';
import { type HitTestData, type HitTestHit, hitTestFromRaw, resolveHitTest } from '../../src/module/rules/hit-test.ts';
import cardSrc from '../../src/templates/chat/hit-test-results-chat.hbs?raw';
import { formatKey, localizeKey } from '../mocks/lang-localize';
import { initializeStoryHandlebars } from '../template-support';
import { renderSheet } from '../test-helpers';

/**
 * The card listing what a hit's tests did to its target (#769): each test a weapon
 * quality or a Critical Damage row demanded, printed as base ± every provenance row =
 * target against the d100 (rows hoverable through the shared "modifier" tooltip), what
 * landed, or that it waits for the end of the target's turn; and the GM's Re-roll, Passed
 * and Failed on each resolved row. Every row comes from the resolver's own
 * `resolveHitTest` and `buildHitTestResultsCard`, fed tests shaped as the packs author them.
 */
initializeStoryHandlebars();

const NAMES: Record<string, string> = { agility: 'Agility', toughness: 'Toughness' };
const LABELS: GrenadeLabels = {
    localize: (key, params) =>
        params === undefined ? localizeKey(key) : formatKey(key, Object.fromEntries(Object.entries(params).map(([name, value]) => [name, String(value)]))),
    characteristic: (key) => NAMES[key] ?? key,
    lang: 'en',
};
const CONDITIONS: Record<string, string> = { stunned: 'Stunned', prone: 'Prone', helpless: 'Helpless' };

/** A Toughness test at −10 per level; Stunned a round per degree of failure. */
const CONCUSSIVE = hitTestFromRaw({
    characteristic: 'toughness',
    modifierPerLevel: -10,
    condition: 'stunned',
    duration: { kind: 'degreesOfFailure', base: 0, formula: '' },
});
/** No test: Prone when the damage beats the Strength Bonus. */
const KNOCKDOWN = hitTestFromRaw({ condition: 'prone', damageThreshold: 'strengthBonus' });
/** A Challenging (+0) Toughness test; 1 Fatigue and Stunned for half the degrees. */
const SHOCKING = hitTestFromRaw({
    characteristic: 'toughness',
    damageThreshold: 'any',
    condition: 'stunned',
    fatigue: 1,
    duration: { kind: 'degreesOfFailure', base: 0, formula: '', divisor: 2 },
});
/** A Toughness test at −5 per point of damage; 1d10 extra ignoring armour and Toughness. */
const TOXIC_PER_DAMAGE = hitTestFromRaw({
    characteristic: 'toughness',
    modifierPerDamage: -5,
    damageThreshold: 'any',
    failDamage: { formula: '1d10', damageType: 'impact', ignoresArmour: true, ignoresToughness: true },
});
/** An Agility test at −10 per level, or Helpless. */
const SNARE = hitTestFromRaw({
    characteristic: 'agility',
    modifierPerLevel: -10,
    condition: 'helpless',
    duration: { kind: 'encounter', base: 0, formula: '' },
});

interface Row {
    source: string;
    test: HitTestData;
    level?: number;
    /** The d100; null for a test waiting on the end of the turn or with no test. */
    roll: number | null;
    pending?: boolean;
    failDamage?: number;
    /** The GM ruled this row passed or failed. */
    overridden?: boolean;
}

function card(target: string, characteristics: Record<string, number>, hit: Omit<HitTestHit, 'level'>, rows: Row[], system: GameSystemId = 'dh2'): HTMLElement {
    const entries: HitTestCardEntry[] = rows.map((row) => ({
        source: row.source,
        characteristic: row.test.characteristic,
        result:
            row.pending === true
                ? null
                : resolveHitTest({
                      test: row.test,
                      hit: { ...hit, level: row.level ?? 0 },
                      characteristic: characteristics[row.test.characteristic] ?? 0,
                      roll: row.roll,
                      rolledRounds: null,
                      rolledFailDamage: row.failDamage ?? null,
                      rolledCharacteristicDamage: null,
                  }),
        overridden: row.overridden === true,
        tableName: '',
        tableResult: '',
    }));
    const ctx = buildHitTestResultsCard(target, entries, (id) => CONDITIONS[id] ?? id, LABELS);
    const wrapper = document.createElement('div');
    wrapper.classList.add('wh40k-rpg');
    wrapper.dataset['wh40kSystem'] = system;
    wrapper.style.width = '300px';
    wrapper.append(renderSheet(cardSrc, { ...ctx }));
    return wrapper;
}

const meta: Meta = { title: 'Chat/Hit Test Results (#769)' };
export default meta;

type Story = StoryObj;

function rowAt(root: HTMLElement, index: number): HTMLElement {
    const row = root.querySelector<HTMLElement>(`[data-hit-test-row="${index}"]`);
    if (row === null) throw new Error(`no row ${index}`);
    return row;
}

/** A Concussive (2) hit for 5 against Strength Bonus 3: the Toughness test fails by three degrees, and the knock-down lands. */
export const ConcussiveStunsAndKnocksDown: Story = {
    render: () =>
        card('Heretic', { toughness: 40 }, { damageSuffered: 5, armour: 2, strengthBonus: 3, attackDegrees: 1 }, [
            { source: 'Concussive (2)', test: CONCUSSIVE, level: 2, roll: 45 },
            { source: 'Concussive (2)', test: KNOCKDOWN, level: 2, roll: null },
        ]),
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        await expect(view.getByText('Hit Tests')).toBeTruthy();
        const stun = rowAt(canvasElement, 0);
        await expect(stun.dataset['hitTestOutcome']).toBe('suffers');
        // 40 − 20 = 20 against 45: three degrees, Stunned three rounds.
        await expect(stun.querySelector('[data-hit-test-roll]')?.textContent).toContain('45');
        await expect(stun.querySelector('[data-hit-test-roll]')?.textContent).toContain('3 DoF');
        await expect(stun.querySelector('[data-hit-test-effect]')?.textContent).toContain('Stunned for 3 rounds');
        // The quality's −20 is a provenance row, hoverable through the "modifier" tooltip.
        const component = stun.querySelector<HTMLElement>('[data-hit-test-component]');
        await expect(component?.dataset['wh40kTooltip']).toBe('modifier');
        await expect(component?.textContent.replace(/\s+/g, ' ').trim()).toBe('Quality rating -20');
        // The knock-down has no test: no formula, the condition lands.
        const prone = rowAt(canvasElement, 1);
        await expect(prone.querySelector('[data-hit-test-roll]')).toBeNull();
        await expect(prone.querySelector('[data-hit-test-effect]')?.textContent).toContain('Prone');
        // The GM's controls ride on each resolved row.
        const controls = Array.from(stun.querySelectorAll<HTMLButtonElement>('[data-hit-test-ruling]')).map((el) => el.dataset['hitTestRuling']);
        await expect(controls).toEqual(['reroll', 'pass', 'fail']);
    },
};

/** A Shocking hit that the target resists prints the formula, no effect, and still offers the GM a ruling. */
export const ShockingResisted: Story = {
    render: () =>
        card('Enforcer', { toughness: 45 }, { damageSuffered: 2, armour: 4, strengthBonus: 4, attackDegrees: 1 }, [
            { source: 'Shocking', test: SHOCKING, roll: 20 },
        ]),
    play: async ({ canvasElement }) => {
        const row = rowAt(canvasElement, 0);
        await expect(row.dataset['hitTestOutcome']).toBe('resisted');
        await expect(row.querySelector('[data-hit-test-component]')).toBeNull();
        await expect(row.querySelector('[data-hit-test-effect]')).toBeNull();
        await expect(row.querySelectorAll('[data-hit-test-ruling]')).toHaveLength(3);
    },
};

/** A failed Shocking test: a level of Fatigue, Stunned for half the degrees rounded up (RT shown, per-system theme). */
export const ShockingFatiguesAndStuns: Story = {
    render: () =>
        card(
            'Mutineer',
            { toughness: 30 },
            { damageSuffered: 3, armour: 2, strengthBonus: 3, attackDegrees: 1 },
            [{ source: 'Shocking', test: SHOCKING, roll: 62 }],
            'rt',
        ),
    play: async ({ canvasElement }) => {
        // 30 against 62: four degrees, Stunned for two rounds.
        const effect = rowAt(canvasElement, 0).querySelector('[data-hit-test-effect]')?.textContent ?? '';
        await expect(effect).toContain('Stunned for 2 rounds');
        await expect(effect).toContain('1 level of Fatigue');
        await expect(canvasElement.querySelector<HTMLElement>('[data-wh40k-system]')?.dataset['wh40kSystem']).toBe('rt');
    },
};

/** A per-damage Toxic test prints the damage as its provenance row and deals its extra damage. */
export const ToxicPerDamagePoint: Story = {
    render: () =>
        card(
            'Ganger',
            { toughness: 35 },
            { damageSuffered: 4, armour: 3, strengthBonus: 3, attackDegrees: 1 },
            [{ source: 'Toxic', test: TOXIC_PER_DAMAGE, roll: 40, failDamage: 7 }],
            'dh1',
        ),
    play: async ({ canvasElement }) => {
        const row = rowAt(canvasElement, 0);
        await expect(row.querySelector('[data-hit-test-component]')?.textContent.replace(/\s+/g, ' ').trim()).toBe('Damage taken -20');
        await expect(row.querySelector('[data-hit-test-effect]')?.textContent).toContain('7 damage');
    },
};

/** A test timed to the end of the target's turn shows as waiting, with no formula and no GM controls; a Snare beside it leaves its target Helpless for the encounter. */
export const EndOfTurnTestWaits: Story = {
    render: () =>
        card('Cultist', { toughness: 30, agility: 30 }, { damageSuffered: 2, armour: 0, strengthBonus: 3, attackDegrees: 1 }, [
            { source: 'Toxic (1)', test: TOXIC_PER_DAMAGE, roll: null, pending: true },
            { source: 'Snare (1)', test: SNARE, level: 1, roll: 55 },
        ]),
    play: async ({ canvasElement }) => {
        const waiting = rowAt(canvasElement, 0);
        await expect(waiting.dataset['hitTestOutcome']).toBe('pending');
        await expect(waiting.querySelector('[data-hit-test-outcome-label]')?.textContent).toContain('End of turn');
        await expect(waiting.querySelector('[data-hit-test-roll]')).toBeNull();
        await expect(waiting.querySelector('[data-hit-test-ruling]')).toBeNull();
        await expect(rowAt(canvasElement, 1).querySelector('[data-hit-test-effect]')?.textContent).toContain('Helpless until the end of the encounter');
    },
};

/**
 * A row the GM ruled passed: the longer "Resisted · GM ruling" label wraps under the
 * source rather than clipping it, so the card still says which test was ruled.
 */
export const RuledPassedKeepsItsName: Story = {
    render: () =>
        card('Hit Test Target', { toughness: 10 }, { damageSuffered: 6, armour: 0, strengthBonus: 2, attackDegrees: 1 }, [
            { source: 'Concussive (1)', test: CONCUSSIVE, level: 1, roll: 1, overridden: true },
        ]),
    play: async ({ canvasElement }) => {
        const row = rowAt(canvasElement, 0);
        await expect(row.querySelector('[data-hit-test-outcome-label]')?.textContent).toContain('GM ruling');
        const source = row.querySelector<HTMLElement>('[data-hit-test-source]');
        await expect(source?.textContent).toBe('Concussive (1)');
        await expect(source !== null && source.scrollWidth <= source.clientWidth).toBe(true);
    },
};
