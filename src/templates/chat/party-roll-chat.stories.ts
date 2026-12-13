/**
 * GM party roll card (#785): one test called for from several characters, a row per
 * character filling in place. The rows and summary come from the same rules module the
 * card's context builder uses (`partyRollPublicView`, `partyRollSummary`); the labels
 * stand in for the langpack lookups the builder makes.
 */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, within } from 'storybook/test';
import { renderSheet } from '../../../stories/test-helpers';
import {
    createPartyRoll,
    partyRollPublicView,
    type PartyRollResult,
    type PartyRollState,
    partyRollSummary,
    recordPartyRollResult,
} from '../../module/rules/party-roll.ts';
import { prepareModifierTooltipData } from '../../module/utils/modifier-tooltip.ts';
import cardSrc from './party-roll-chat.hbs?raw';

const meta: Meta = { title: 'Chat / Party Roll (#785)' };
export default meta;
type Story = StoryObj;

const PARTY = [
    { actorUuid: 'Actor.ibnad', name: 'Ibnad' },
    { actorUuid: 'Actor.gus', name: 'Gus' },
    { actorUuid: 'Actor.magnus', name: 'Magnus' },
    { actorUuid: 'Actor.az', name: 'A.Z.' },
];

function result(success: boolean, degrees: number, roll: number): PartyRollResult {
    return {
        roll,
        target: 45,
        success,
        dos: success ? degrees : 0,
        dof: success ? 0 : degrees,
        base: 35,
        components: [{ label: 'Aim', value: 10, source: 'Half Aim' }],
    };
}

/** Ibnad passes with 3, Gus passes with 1, Magnus fails; A.Z. has yet to roll. */
function rolledParty(hidden: boolean): PartyRollState {
    let state = createPartyRoll('story', { kind: 'skill', key: 'awareness', specialisation: '' }, 'challenging', hidden, PARTY);
    state = recordPartyRollResult(state, 'Actor.ibnad', result(true, 3, 14));
    state = recordPartyRollResult(state, 'Actor.gus', result(true, 1, 40));
    state = recordPartyRollResult(state, 'Actor.magnus', result(false, 2, 66));
    return state;
}

/** The card's context, as `partyRollCardContext` builds it. */
function cardContext(state: PartyRollState, ledger: boolean): object {
    const view = ledger ? state : partyRollPublicView(state);
    return {
        party: view,
        testLabel: 'Awareness',
        difficultyLabel: 'Challenging (+0)',
        summary: partyRollSummary(view),
        showResults: ledger || !state.hidden,
        ledger,
        rows: view.rows.map((row) => ({
            ...row,
            tooltip:
                row.result === null
                    ? ''
                    : prepareModifierTooltipData(`${row.name}: Awareness`, [
                          { name: 'Awareness', value: row.result.base },
                          ...row.result.components.map((component) => ({ name: `${component.label} (${component.source})`, value: component.value })),
                      ]),
        })),
    };
}

const rowState = (root: HTMLElement): Array<string | undefined> =>
    Array.from(root.querySelectorAll<HTMLElement>('[data-party-roll-row]'), (row) => row.dataset['partyRollState']);

/** Three of four rolled: passes, a fail, and one Roll button still waiting; the summary names the best. */
export const InProgress: Story = {
    render: () => renderSheet(cardSrc, cardContext(rolledParty(false), false)),
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        await expect(view.getByText('Party roll: Awareness')).toBeTruthy();
        await expect(rowState(canvasElement)).toEqual(['passed', 'passed', 'failed', 'waiting']);
        const summary = canvasElement.querySelector('[data-party-roll-summary]')?.textContent.replace(/\s+/g, ' ').trim();
        await expect(summary).toBe('2/3 passed (4 called); best: Ibnad, 3 DoS');
        await expect(view.getByText('Passed, 3 DoS')).toBeTruthy();
        await expect(view.getByText('Failed, 2 DoF')).toBeTruthy();
        await expect(view.getAllByText('14 vs 45').length).toBe(1);
        const buttons = Array.from(canvasElement.querySelectorAll<HTMLButtonElement>('.roll-control__party-roll'));
        await expect(buttons.map((button) => button.dataset['actorUuid'])).toEqual(['Actor.az']);
        // Hovering a rolled row lists the tested value and each modifier with its source.
        const ibnad = canvasElement.querySelector<HTMLElement>('[data-party-roll-row="Actor.ibnad"]');
        await expect(ibnad?.dataset['wh40kTooltip']).toBe('modifier');
        await expect(JSON.parse(ibnad?.dataset['wh40kTooltipData'] ?? '{}')).toEqual({
            title: 'Ibnad: Awareness',
            sources: [
                { name: 'Awareness', value: 35 },
                { name: 'Aim (Half Aim)', value: 10 },
            ],
        });
        await expect(canvasElement.querySelector('[data-party-roll-row="Actor.az"]')?.hasAttribute('data-wh40k-tooltip')).toBe(false);
    },
};

/** A hidden roll's public card: the players see who has rolled, never a result. */
export const HiddenPublicCard: Story = {
    render: () => renderSheet(cardSrc, cardContext(rolledParty(true), false)),
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        await expect(rowState(canvasElement)).toEqual(['rolled', 'rolled', 'rolled', 'waiting']);
        await expect(view.getAllByText('Rolled').length).toBe(3);
        await expect(view.queryByText(/DoS|DoF/)).toBeNull();
        await expect(view.getByText('Results hidden from the players')).toBeTruthy();
        const summary = canvasElement.querySelector('[data-party-roll-summary]')?.textContent.trim();
        await expect(summary).toBe('3/4 rolled');
        await expect(canvasElement.querySelector('[data-wh40k-tooltip]')).toBeNull();
    },
};

/** The GM's copy of a hidden roll: every result, marked as the GM's copy. */
export const HiddenGMCopy: Story = {
    render: () => renderSheet(cardSrc, cardContext(rolledParty(true), true)),
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        await expect(canvasElement.querySelector('[data-party-roll-ledger="true"]')).toBeTruthy();
        await expect(view.getByText('GM copy: the results the players cannot see')).toBeTruthy();
        await expect(rowState(canvasElement)).toEqual(['passed', 'passed', 'failed', 'waiting']);
    },
};

/** Freshly posted: every row waits with its Roll button. */
export const JustPosted: Story = {
    render: () =>
        renderSheet(
            cardSrc,
            cardContext(createPartyRoll('story', { kind: 'skill', key: 'awareness', specialisation: '' }, 'challenging', false, PARTY), false),
        ),
    play: async ({ canvasElement }) => {
        await expect(rowState(canvasElement)).toEqual(['waiting', 'waiting', 'waiting', 'waiting']);
        await expect(canvasElement.querySelectorAll('.roll-control__party-roll').length).toBe(4);
        await expect(canvasElement.querySelector('[data-party-roll-summary]')?.textContent.replace(/\s+/g, ' ').trim()).toBe('0/4 rolled');
    },
};
