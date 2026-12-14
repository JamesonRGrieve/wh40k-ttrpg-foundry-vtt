/**
 * Stories for EventTrackerDialog — the GM campaign Event Tracker dashboard.
 *
 * The dialog's whole context comes from the pure `buildEventTrackerView`, so the
 * story renders the real header + body PARTS from that function over a seeded
 * snapshot, and wires the same `data-action` / change surface the dialog does:
 * tab switching, campaign-day prev/next (`stepCampaignDay`), toggling an event
 * resolved, and editing a PC attitude (`withPcAttitude`). The `play` function
 * drives all four and asserts the re-rendered DOM. The tracker is world data,
 * not per game line, so no `data-wh40k-system` ancestor is needed; the
 * `.wh40k-rpg` wrapper resolves the scoped `tw-*` utilities.
 */

import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import { seedRandom } from '../../../../stories/mocks/extended';
import { formatKey, localizeKey } from '../../../../stories/mocks/lang-localize';
import { initializeStoryHandlebars } from '../../../../stories/template-support';
import { assertActiveTab, renderSheetParts } from '../../../../stories/test-helpers';
import bodySrc from '../../../templates/dialogs/event-tracker/body.hbs?raw';
import headerSrc from '../../../templates/dialogs/event-tracker/header.hbs?raw';
import { CAMPAIGN_GRAPH_ID, type GraphSource } from '../../managers/adventure-event-graph.ts';
import {
    type CharacterState,
    type EventGraph,
    type FactionStandingMap,
    type PcAttitudeMap,
    type ResolvedState,
    stepCampaignDay,
    withFactionStanding,
    withPcAttitude,
} from '../../managers/event-graph.ts';
import { factionRosters } from '../../rules/faction-ref.ts';
import { ALL_GRAPHS, asEventTrackerTab, asGraphFilter, buildEventTrackerView, type EventTrackerTab, eventTrackerTitleName } from './event-tracker-view.ts';

initializeStoryHandlebars();
seedRandom(0xe7e7);

const AT = { resolvedAt: '2026-01-01T00:00:00.000Z' };

const GRAPH: EventGraph = {
    'BRIEFING': {
        name: 'Document Review and Cover Story',
        location: '[[The Errant Vector]]',
        source_name: 'Day 0 — Transit and Arrival',
        source_file: 'Days/Day 0.md',
    },
    'CREW_MEAL': {
        name: 'Crew Meal and Briefing',
        location: '[[The Errant Vector]]',
        source_name: 'Day 0 — Transit and Arrival',
        source_file: 'Days/Day 0.md',
        requires: 'BRIEFING',
    },
    'VISIT_SUMP': {
        name: 'A Drink at the Sump',
        location: '[[The Sump]]',
        source_name: 'Day 1 — First Full Day',
        source_file: 'Days/Day 1.md',
        requires: { all: ['CREW_MEAL', { any: ['BRIEFING', { char: { skill: 'scrutiny' } }] }] },
        excuse: { CREW_MEAL: 'The crew are still at table.' },
        is_day_end: true,
    },
    'SICK_CHILD': {
        name: 'The Sick Child',
        source_name: 'The Sick Child',
        source_file: 'Quests/The Sick Child.md',
        requires: 'VISIT_SUMP',
        excuse: 'Nobody has mentioned the child yet.',
    },
    // An imported adventure's events (#592), as the loader namespaces them: ids prefixed
    // with the scenario id, references resolved to the imported journals' UUIDs.
    'ashford-mill:ARRIVE': {
        id: 'ashford-mill:ARRIVE',
        name: 'Arrive at Ashford',
        graph: 'ashford-mill',
        source_name: 'Chapter 1 — Arrival',
        location: 'Ashford Mill',
        requires: null,
        day: 1,
        links: { source: 'JournalEntry.ashChapter1', location: 'JournalEntry.ashMillPlace' },
    },
    'ashford-mill:NIGHT_SHIFT': {
        id: 'ashford-mill:NIGHT_SHIFT',
        name: 'Watch the Night Shift',
        graph: 'ashford-mill',
        source_name: 'Chapter 1 — Arrival',
        location: 'Ashford Mill',
        requires: 'ashford-mill:ARRIVE',
        day: 1,
        links: { source: 'JournalEntry.ashChapter1', location: 'JournalEntry.ashMillPlace' },
    },
};

const SOURCES: readonly GraphSource[] = [
    { id: CAMPAIGN_GRAPH_ID, label: '' },
    { id: 'ashford-mill', label: 'The Ashford Mill' },
];

const CHARACTERS: Record<string, CharacterState> = {
    'Garrick Varo': {
        dispositions: [
            { target: 'party', attitude: 'neutral', default: true, note: 'Not yet met.' },
            { target: 'party', attitude: 'helpful', trigger: 'BRIEFING', note: 'Recognises the cover story.' },
            { target: 'party', attitude: 'hostile', trigger: 'VISIT_SUMP', note: 'Heard what was said at the Sump.' },
        ],
        relationships: [{ target: 'Abel Harsk', type: 'rival', state: 'wary', summary: 'An old grudge.' }],
    },
};

const JOURNALS = new Map([
    ['The Sump', 'JournalEntry.sump'],
    ['Garrick Varo', 'JournalEntry.varo'],
]);

/** A faction journal (#796): Garrick's Faction links it, Sister Ilse names it by text, so both land on one card. */
const MINISTORUM = 'JournalEntry.ministorum0000a1';
const FACTION_LOOKUP = {
    journalName: (uuid: string): string | null => (uuid === MINISTORUM ? 'Adeptus Ministorum' : null),
    journalByName: (name: string): string | null => (name === 'Adeptus Ministorum' ? MINISTORUM : null),
};
const FACTION_ROSTERS = factionRosters(
    [
        { name: 'Garrick Varo', uuid: 'Actor.varo', fields: { faction: MINISTORUM } },
        { name: 'Sister Ilse', uuid: 'Actor.ilse', fields: { allegiance: 'Adeptus Ministorum' } },
        { name: 'Abel Harsk', uuid: 'Actor.harsk', fields: { faction: 'Dock Union' } },
    ],
    FACTION_LOOKUP,
    'Missing journal',
);
/** The campaign's authored standing with the Ministorum: wary, until the briefing vouches for the party. */
const FACTIONS: Record<string, CharacterState> = {
    'Adeptus Ministorum': {
        dispositions: [
            { target: 'party', attitude: 'wary', default: true },
            { target: 'party', attitude: 'cooperative', trigger: 'BRIEFING', note: 'The briefing vouched for the party.' },
        ],
    },
};

interface TrackerState {
    activeTab: EventTrackerTab;
    activeGraph: string;
    campaignDay: number;
    resolved: ResolvedState;
    pcAttitudes: PcAttitudeMap;
    factionStandings: FactionStandingMap;
}

function initialState(activeTab: EventTrackerTab): TrackerState {
    return {
        activeTab,
        activeGraph: ALL_GRAPHS,
        campaignDay: 0,
        resolved: { BRIEFING: AT },
        pcAttitudes: { 'Garrick Varo': { Ibnad: 'trusting' } },
        factionStandings: {},
    };
}

function renderInto(root: HTMLElement, state: TrackerState): void {
    const view = buildEventTrackerView({
        graph: GRAPH,
        characters: CHARACTERS,
        resolved: state.resolved,
        campaignDay: state.campaignDay,
        pcAttitudes: state.pcAttitudes,
        pcNames: ['Gus', 'Ibnad'],
        activeTab: state.activeTab,
        sources: SOURCES,
        activeGraph: state.activeGraph,
        activeSceneName: 'The Sump',
        sceneNames: new Set(['The Sump']),
        journalLink: (ref) => JOURNALS.get(ref.name) ?? null,
        factions: FACTIONS,
        factionRosters: FACTION_ROSTERS,
        factionStandings: state.factionStandings,
    });
    root.replaceChildren(
        renderSheetParts(
            [
                { template: headerSrc, context: {} },
                { template: bodySrc, context: {} },
            ],
            { ...view },
        ),
    );
}

/** Mirror of the dialog's action handlers, applied to the story's snapshot. */
function mountTracker(activeTab: EventTrackerTab): HTMLElement {
    const root = document.createElement('div');
    root.className = 'wh40k-rpg event-tracker-dialog';
    const state = initialState(activeTab);
    root.addEventListener('click', (event) => {
        const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-action]') : null;
        if (target === null) return;
        const action = target.dataset['action'];
        if (action === 'selectTab' || action === 'jumpToGroup') state.activeTab = asEventTrackerTab(target.dataset['tab']);
        else if (action === 'selectGraph') state.activeGraph = asGraphFilter(target.dataset['graph'], SOURCES);
        else if (action === 'stepDay') state.campaignDay = stepCampaignDay(state.campaignDay, Number(target.dataset['delta']));
        else if (action === 'toggleResolved' && target instanceof HTMLInputElement) {
            const id = target.dataset['eventId'] ?? '';
            state.resolved = target.checked
                ? { ...state.resolved, [id]: AT }
                : Object.fromEntries(Object.entries(state.resolved).filter(([key]) => key !== id));
        } else return;
        renderInto(root, state);
    });
    root.addEventListener('change', (event) => {
        const input = event.target;
        if (!(input instanceof HTMLInputElement) && !(input instanceof HTMLSelectElement)) return;
        const { factionKey, npc, pc } = input.dataset;
        if (factionKey !== undefined) state.factionStandings = withFactionStanding(state.factionStandings, factionKey, input.value);
        else if (npc !== undefined && pc !== undefined) state.pcAttitudes = withPcAttitude(state.pcAttitudes, npc, pc, input.value);
        else return;
        renderInto(root, state);
    });
    renderInto(root, state);
    return root;
}

const meta = {
    title: 'Dialogs/EventTrackerDialog',
} satisfies Meta;
export default meta;

type Story = StoryObj;

export const Timeline: Story = {
    render: () => mountTracker('timeline'),
    play: async ({ canvasElement }) => {
        assertActiveTab(canvasElement, 'timeline');
        // #701: stored campaign day 0, the first campaign day, reads Day 1.
        await expect(canvasElement.querySelector('[data-wh40k-hook="evt-day-label"]')?.textContent.trim()).toBe('Day 1');
        await expect(canvasElement.querySelector('[data-wh40k-hook="evt-today"]')).not.toBeNull();
        // The locked event shows its requirement tree, per-leaf excuse and the predicate leaf.
        const requirements = [...canvasElement.querySelectorAll('[data-event-id="VISIT_SUMP"] [data-wh40k-hook="evt-requirement"]')];
        await expect(requirements.length).toBe(5);
        await expect(requirements.some((row) => row.textContent.includes('The crew are still at table.'))).toBe(true);
        // A resolved location renders as a native content link to its journal.
        await expect(canvasElement.querySelector('a.content-link[data-uuid="JournalEntry.sump"]')).not.toBeNull();
        // #699: a later day's group is labelled Upcoming and stays at full contrast (it faded to 40%, dark on dark).
        const future = canvasElement.querySelector<HTMLElement>('[data-wh40k-hook="evt-group"][data-group-key="Day 1 — First Full Day"]');
        await expect(future?.querySelector('[data-wh40k-hook="evt-upcoming"]')?.textContent.trim()).toBe('Upcoming');
        await expect(future?.classList.contains('tw-opacity-40')).toBe(false);
        await expect(future === null ? null : getComputedStyle(future).opacity).toBe('1');
    },
};

export const Interactions: Story = {
    render: () => mountTracker('timeline'),
    play: async ({ canvasElement }) => {
        const dayLabel = (): string | undefined => canvasElement.querySelector('[data-wh40k-hook="evt-day-label"]')?.textContent.trim();

        // Day next / prev, clamped at the first campaign day (stored 0, read Day 1).
        canvasElement.querySelector<HTMLElement>('[data-action="stepDay"][data-delta="1"]')?.click();
        await expect(dayLabel()).toBe('Day 2');
        canvasElement.querySelector<HTMLElement>('[data-action="stepDay"][data-delta="-1"]')?.click();
        await expect(dayLabel()).toBe('Day 1');
        await expect(canvasElement.querySelector<HTMLButtonElement>('[data-action="stepDay"][data-delta="-1"]')?.disabled).toBe(true);

        // Toggle an available event resolved: it unlocks the next one.
        await expect(canvasElement.querySelector<HTMLInputElement>('input[data-event-id="VISIT_SUMP"]')?.disabled).toBe(true);
        canvasElement.querySelector<HTMLInputElement>('input[data-event-id="CREW_MEAL"]')?.click();
        await expect(canvasElement.querySelector<HTMLInputElement>('input[data-event-id="CREW_MEAL"]')?.checked).toBe(true);
        await expect(canvasElement.querySelector<HTMLInputElement>('input[data-event-id="VISIT_SUMP"]')?.disabled).toBe(false);

        // Switch to Location: the active scene sorts first and offers Go to Scene.
        canvasElement.querySelector<HTMLElement>('[data-action="selectTab"][data-tab="location"]')?.click();
        assertActiveTab(canvasElement, 'location');
        const firstGroup = canvasElement.querySelector('[data-wh40k-hook="evt-group"]');
        await expect(firstGroup?.getAttribute('data-group-key')).toBe('The Sump');
        await expect(firstGroup?.querySelector('[data-action="viewScene"]')).not.toBeNull();

        // Switch to Relations and edit a PC attitude.
        canvasElement.querySelector<HTMLElement>('[data-action="selectTab"][data-tab="relations"]')?.click();
        assertActiveTab(canvasElement, 'relations');
        // #755: the attitude prints as its label, never the raw slug.
        await expect(canvasElement.querySelector('[data-wh40k-hook="evt-npc-attitude"]')?.textContent.trim()).toBe('Helpful');
        const gus = canvasElement.querySelector<HTMLSelectElement>('[data-wh40k-hook="evt-pc-attitude"][data-pc="Gus"]');
        // A select over the vocabulary, "Not Met" first, not free text.
        await expect(gus?.tagName).toBe('SELECT');
        await expect(gus?.value).toBe('');
        await expect(gus?.selectedOptions[0]?.textContent.trim()).toBe('Not Met');
        await expect([...(gus?.options ?? [])].some((option) => option.value === 'cautious-neutral' && option.textContent.trim() === 'Cautious-neutral')).toBe(
            true,
        );
        if (gus === null) return;
        gus.value = 'wary';
        gus.dispatchEvent(new Event('change', { bubbles: true }));
        await expect(canvasElement.querySelector<HTMLSelectElement>('[data-wh40k-hook="evt-pc-attitude"][data-pc="Gus"]')?.value).toBe('wary');
    },
};

export const Adventures: Story = {
    render: () => mountTracker('timeline'),
    play: async ({ canvasElement }) => {
        const groupKeys = (): Array<string | null> =>
            [...canvasElement.querySelectorAll('[data-wh40k-hook="evt-group"]')].map((group) => group.getAttribute('data-group-key'));

        // Every graph listed: the adventure's chapter is its own group, labelled with the adventure,
        // and its source links straight to the imported chapter journal the loader resolved.
        await expect(canvasElement.querySelector('[data-action="selectGraph"][data-graph="*"]')?.getAttribute('aria-pressed')).toBe('true');
        await expect(groupKeys()).toContain('ashford-mill:Chapter 1 — Arrival');
        await expect(canvasElement.querySelector('[data-wh40k-hook="evt-group-graph"]')?.textContent.trim()).toBe('The Ashford Mill');
        await expect(canvasElement.querySelector('a.content-link[data-uuid="JournalEntry.ashChapter1"]')).not.toBeNull();

        // Filter to the adventure: only its group remains, with no adventure label.
        canvasElement.querySelector<HTMLElement>('[data-action="selectGraph"][data-graph="ashford-mill"]')?.click();
        await expect(groupKeys()).toEqual(['ashford-mill:Chapter 1 — Arrival']);
        await expect(canvasElement.querySelector('[data-wh40k-hook="evt-group-graph"]')).toBeNull();
        await expect(canvasElement.querySelector('[data-wh40k-hook="evt-stats"]')?.textContent.trim()).toBe('0/2 resolved · 1 available now');

        // Filter to the campaign: the adventure's events are gone.
        canvasElement.querySelector<HTMLElement>(`[data-action="selectGraph"][data-graph="${CAMPAIGN_GRAPH_ID}"]`)?.click();
        await expect(groupKeys()).not.toContain('ashford-mill:Chapter 1 — Arrival');
    },
};

/**
 * The window title the dialog's `title` getter builds (#618): the world's (or the lone
 * adventure's) name in the langpack pattern, else the langpack's plain name. Rendered
 * in a window-header frame, as Foundry draws the dialog's chrome.
 */
function mountTitle(sources: readonly GraphSource[], worldTitle: string): HTMLElement {
    const name = eventTrackerTitleName(sources, worldTitle);
    const frame = document.createElement('div');
    frame.className = 'wh40k-rpg application event-tracker-dialog';
    const header = document.createElement('header');
    header.className = 'window-header';
    const title = document.createElement('h1');
    title.className = 'window-title';
    title.textContent =
        name === null ? localizeKey('WH40K.Notify.EventTracker.DialogTitleFallback') : formatKey('WH40K.Notify.EventTracker.DialogTitle', { name });
    header.append(title);
    frame.append(header, mountTracker('timeline'));
    return frame;
}

export const WindowTitle: Story = {
    render: () => {
        const root = document.createElement('div');
        root.append(
            mountTitle([{ id: 'voidship-escapade', label: 'Voidship Escapade' }], 'Tier B Test World'),
            mountTitle(SOURCES, 'The Long Watch'),
            mountTitle([], ''),
        );
        return root;
    },
    play: async ({ canvasElement }) => {
        const titles = [...canvasElement.querySelectorAll('h1.window-title')].map((title) => title.textContent);
        await expect(titles).toEqual(['Voidship Escapade — Event Tracker', 'The Long Watch — Event Tracker', 'Event Tracker']);
        // No campaign name is baked into the dashboard's chrome.
        await expect(canvasElement.textContent).not.toContain('Solenne');
    },
};

export const Relations: Story = {
    render: () => mountTracker('relations'),
    play: async ({ canvasElement }) => {
        const card = canvasElement.querySelector('[data-wh40k-hook="evt-npc-card"]');
        await expect(card?.querySelector('a.content-link[data-uuid="JournalEntry.varo"]')).not.toBeNull();
        await expect(card?.textContent).toContain('Next shift: Hostile (if A Drink at the Sump)');
        await expect(canvasElement.querySelector<HTMLSelectElement>('[data-wh40k-hook="evt-pc-attitude"][data-pc="Ibnad"]')?.value).toBe('trusting');
        // #755: the player rows share one grid, so every select starts at the same left edge.
        const selects = [...canvasElement.querySelectorAll<HTMLSelectElement>('[data-wh40k-hook="evt-pc-attitude"]')];
        const lefts = new Set(
            selects
                .filter((select) => select.closest('[data-wh40k-hook="evt-npc-card"]') === card)
                .map((select) => Math.round(select.getBoundingClientRect().left)),
        );
        await expect(lefts.size).toBe(1);
    },
};

/** #796: factions on the Relations tab, with the party's standing and the actors that name each. */
export const Factions: Story = {
    render: () => mountTracker('relations'),
    play: async ({ canvasElement }) => {
        const card = (key: string): HTMLElement | null =>
            canvasElement.querySelector<HTMLElement>(`[data-wh40k-hook="evt-faction-card"][data-faction-key="${key}"]`);
        const cards = [...canvasElement.querySelectorAll<HTMLElement>('[data-wh40k-hook="evt-faction-card"]')];
        await expect(cards.map((element) => element.dataset['factionKey'])).toEqual([MINISTORUM, 'name:dock union']);

        // The Ministorum links its journal; the linked and the by-name members share its card.
        const ministorum = card(MINISTORUM);
        await expect(ministorum?.querySelector(`a.content-link[data-uuid="${MINISTORUM}"]`)?.textContent.trim()).toBe('Adeptus Ministorum');
        const members = [...(ministorum?.querySelectorAll<HTMLElement>('[data-faction-member]') ?? [])];
        await expect(members.map((member) => member.dataset['factionMember'])).toEqual(['Garrick Varo', 'Sister Ilse']);
        await expect(members.at(1)?.textContent).toContain('Allegiance');
        await expect(ministorum?.querySelector('a.content-link[data-uuid="Actor.varo"]')).not.toBeNull();

        // The authored standing the briefing put in force, and its note.
        await expect(ministorum?.querySelector('[data-wh40k-hook="evt-faction-standing"]')?.textContent.trim()).toBe('Cooperative');
        await expect(ministorum?.textContent).toContain('The briefing vouched for the party.');

        // The Dock Union has no journal and no authored standing; its member still links to the actor.
        await expect(card('name:dock union')?.querySelector('header a.content-link')).toBeNull();
        await expect(card('name:dock union')?.querySelector('[data-faction-member="Abel Harsk"] a.content-link[data-uuid="Actor.harsk"]')).not.toBeNull();
        await expect(card('name:dock union')?.querySelector('[data-wh40k-hook="evt-faction-standing"]')?.textContent.trim()).toBe('No standing');

        // The GM sets the party's standing with the Dock Union; "From events" restores the authored one.
        const select = card('name:dock union')?.querySelector<HTMLSelectElement>('[data-wh40k-hook="evt-faction-standing-select"]');
        await expect(select?.selectedOptions[0]?.textContent.trim()).toBe('From events');
        if (select === null || select === undefined) return;
        select.value = 'hostile';
        select.dispatchEvent(new Event('change', { bubbles: true }));
        await expect(card('name:dock union')?.querySelector('[data-wh40k-hook="evt-faction-standing"]')?.textContent.trim()).toBe('Hostile');
        const ministorumSelect = card(MINISTORUM)?.querySelector<HTMLSelectElement>('[data-wh40k-hook="evt-faction-standing-select"]');
        if (ministorumSelect === null || ministorumSelect === undefined) return;
        ministorumSelect.value = 'enraged';
        ministorumSelect.dispatchEvent(new Event('change', { bubbles: true }));
        await expect(card(MINISTORUM)?.querySelector('[data-wh40k-hook="evt-faction-standing"]')?.textContent.trim()).toBe('Enraged');
        const cleared = card(MINISTORUM)?.querySelector<HTMLSelectElement>('[data-wh40k-hook="evt-faction-standing-select"]');
        if (cleared === null || cleared === undefined) return;
        cleared.value = '';
        cleared.dispatchEvent(new Event('change', { bubbles: true }));
        await expect(card(MINISTORUM)?.querySelector('[data-wh40k-hook="evt-faction-standing"]')?.textContent.trim()).toBe('Cooperative');
    },
};
