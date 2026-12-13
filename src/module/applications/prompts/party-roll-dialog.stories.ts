/**
 * The GM's party roll request (#785). The test choices stand in for the dialog's
 * `opposingTestOptions` groups (whose characteristic labels need Foundry's CONFIG); the
 * default ticks come from the dialog's own `defaultPartyRollParticipants`, and the form
 * is read back through its own `readPartyRollRequest`.
 */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, userEvent, within } from 'storybook/test';
import templateSrc from '../../../templates/prompt/party-roll-dialog.hbs?raw';
import { renderSheet } from '../../../../stories/test-helpers';
import { defaultPartyRollParticipants, type PartyRollCandidate } from '../../rules/party-roll.ts';
import { readPartyRollRequest } from './party-roll-request.ts';

const meta: Meta = { title: 'Dialogs / Party Roll Request (#785)' };
export default meta;
type Story = StoryObj;

const DIFFICULTIES = [
    { key: 'easy', label: 'Easy' },
    { key: 'challenging', label: 'Challenging', isSelected: true },
    { key: 'hard', label: 'Hard' },
];

const option = (value: string, label: string): { value: string; label: string; isSelected: boolean } => ({
    value,
    label,
    isSelected: value === 'skill:awareness',
});

const TEST_OPTIONS = {
    skills: [option('skill:awareness', 'Awareness'), option('skill:scrutiny', 'Scrutiny')],
    specialists: [option('skill:commonLore', 'Common Lore'), option('skill:forbiddenLore', 'Forbidden Lore')],
    characteristics: [option('characteristic:perception', 'Perception'), option('characteristic:willpower', 'Willpower')],
};

function context(candidates: PartyRollCandidate[]): Record<string, unknown> {
    const chosen = new Set(defaultPartyRollParticipants(candidates));
    return {
        testOptions: TEST_OPTIONS,
        specialisation: '',
        difficulties: DIFFICULTIES.map((difficulty) => ({ isSelected: false, ...difficulty })),
        hidden: false,
        candidates: candidates.map((candidate) => ({ ...candidate, checked: chosen.has(candidate.actorUuid) })),
    };
}

const PCS: PartyRollCandidate[] = [
    { actorUuid: 'Actor.ibnad', name: 'Ibnad', controlled: false, playerCharacter: true, onScene: true },
    { actorUuid: 'Actor.gus', name: 'Gus', controlled: false, playerCharacter: true, onScene: true },
    { actorUuid: 'Actor.magnus', name: 'Magnus', controlled: false, playerCharacter: true, onScene: false },
];

/** A form field by name (a select's label also reads its options, so it is not found by label). */
function field(root: HTMLElement, name: string): HTMLElement {
    const element = root.querySelector<HTMLElement>(`[name="${name}"]`);
    if (element === null) throw new Error(`no field named ${name}`);
    return element;
}

const checked = (root: HTMLElement): string[] =>
    Array.from(root.querySelectorAll<HTMLInputElement>('[name="participants"]:checked'), (input) => input.value);

/** No tokens selected: the player characters on the scene are ticked; the GM calls a hidden Common Lore (Imperium) test. */
export const PlayerCharactersOnScene: Story = {
    render: () => renderSheet(templateSrc, context(PCS)),
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        await expect(checked(canvasElement)).toEqual(['Actor.ibnad', 'Actor.gus']);
        // Specialist skills are offered in their own group.
        const groups = Array.from(canvasElement.querySelectorAll('optgroup'), (group) => group.label);
        await expect(groups).toEqual(['Skills', 'Specialist skills', 'Characteristics']);
        await expect(readPartyRollRequest(canvasElement)).toEqual({
            test: { kind: 'skill', key: 'awareness', specialisation: '' },
            difficulty: 'challenging',
            hidden: false,
            actorUuids: ['Actor.ibnad', 'Actor.gus'],
        });

        await userEvent.selectOptions(field(canvasElement, 'test'), 'skill:commonLore');
        await userEvent.type(field(canvasElement, 'specialisation'), 'Imperium');
        await userEvent.selectOptions(field(canvasElement, 'difficulty'), 'hard');
        await userEvent.click(view.getByLabelText('Hide results from the players'));
        await userEvent.click(view.getByLabelText('Magnus'));
        await expect(readPartyRollRequest(canvasElement)).toEqual({
            test: { kind: 'skill', key: 'commonLore', specialisation: 'Imperium' },
            difficulty: 'hard',
            hidden: true,
            actorUuids: ['Actor.ibnad', 'Actor.gus', 'Actor.magnus'],
        });
    },
};

/** A characteristic test drops any specialisation typed in. */
export const CharacteristicTest: Story = {
    render: () => renderSheet(templateSrc, context(PCS)),
    play: async ({ canvasElement }) => {
        await userEvent.selectOptions(field(canvasElement, 'test'), 'characteristic:willpower');
        await userEvent.type(field(canvasElement, 'specialisation'), 'Imperium');
        await expect(readPartyRollRequest(canvasElement)?.test).toEqual({ kind: 'characteristic', key: 'willpower', specialisation: '' });
    },
};

/** Selected tokens win: only they are ticked, each marked as selected. */
export const SelectedTokens: Story = {
    render: () =>
        renderSheet(
            templateSrc,
            context([{ actorUuid: 'Scene.s.Token.t.Actor.a', name: 'Underhive Ganger', controlled: true, playerCharacter: false, onScene: false }, ...PCS]),
        ),
    play: async ({ canvasElement }) => {
        await expect(checked(canvasElement)).toEqual(['Scene.s.Token.t.Actor.a']);
        await expect(within(canvasElement).getByText('(selected)')).toBeTruthy();
    },
};

/** Nobody to call on says so. */
export const NoCandidates: Story = {
    render: () => renderSheet(templateSrc, context([])),
    play: async ({ canvasElement }) => {
        await expect(within(canvasElement).getByText('No player characters or selected tokens.')).toBeTruthy();
        await expect(readPartyRollRequest(canvasElement)?.actorUuids).toEqual([]);
    },
};
