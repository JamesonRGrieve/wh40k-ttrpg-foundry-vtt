/**
 * @file Pure view-model builder for the Event Tracker dashboard.
 *
 * {@link buildEventTrackerView} turns a snapshot of the tracker's state into the
 * Handlebars context the dashboard templates render. It reads no Foundry
 * globals, so the dialog, its Storybook story and its unit tests all drive the
 * same function — every grouping, sort, highlight and link decision lives here.
 */

import { CAMPAIGN_GRAPH_ID, eventGraphId, type GraphSource, namespacedId } from '../../managers/adventure-event-graph.ts';
import {
    activeDisposition,
    type CharacterState,
    campaignDayParts,
    compareSources,
    computeCharacterStates,
    type EventDef,
    type EventGraph,
    type FactionStandingMap,
    eventDayNumber,
    eventLocationName,
    eventSourceName,
    flattenRequirements,
    isEventAvailable,
    isPartyDisposition,
    isResolved,
    type JournalRef,
    type JournalRefKind,
    lookup,
    nextDispositionShift,
    normaliseRequirements,
    type PcAttitudeMap,
    type RequirementRow,
    type ResolvedState,
    displaySourceName,
    sourceDayLabel,
    sourceRefKind,
    stripWikiLink,
    UNDATED_SOURCE_SORT_KEY,
} from '../../managers/event-graph.ts';
import {
    attitudeBand,
    BASELINE_ATTITUDES,
    isAttitude,
    isRelationshipState,
    isRelationshipType,
    MISSING_ATTITUDE,
    NUANCE_ATTITUDES,
    vocabularyKeySegment,
} from '../../rules/attitude-vocabulary.ts';
import { type FactionField, type FactionRoster, factionKey } from '../../rules/faction-ref.ts';

/** The graph filter that shows every loaded graph (the campaign and each adventure). */
export const ALL_GRAPHS = '*';

/** Narrow a `data-graph` attribute to a loaded graph id, falling back to {@link ALL_GRAPHS}. */
export function asGraphFilter(raw: string | undefined, sources: readonly GraphSource[]): string {
    return sources.find((source) => source.id === raw)?.id ?? ALL_GRAPHS;
}

/**
 * The name the dashboard's window title carries (#618): the lone imported adventure's
 * name when no campaign graph is loaded (an adventure world is that scenario), else
 * the world's own title. `null` when neither names anything, so the title falls back
 * to the langpack's plain name. The campaign name lives in the world, never in src/.
 */
export function eventTrackerTitleName(sources: readonly GraphSource[], worldTitle: string): string | null {
    const adventures = sources.filter((source) => source.id !== CAMPAIGN_GRAPH_ID);
    const onlyAdventure = adventures.length === 1 && adventures.length === sources.length ? adventures[0] : undefined;
    const name = [onlyAdventure?.label ?? '', worldTitle].map((candidate) => candidate.trim()).find((candidate) => candidate !== '');
    return name ?? null;
}

/**
 * The key a group is filed under: its name, scoped to its graph so two
 * adventures' "Chapter 1" never merge. Campaign groups keep the bare name.
 */
function groupKey(graphId: string, name: string): string {
    return graphId === CAMPAIGN_GRAPH_ID ? name : namespacedId(graphId, name);
}

/** The dashboard's tabs, in display order. */
const EVENT_TRACKER_TABS = ['timeline', 'location', 'relations'] as const;
export type EventTrackerTab = (typeof EVENT_TRACKER_TABS)[number];

const TAB_META: Record<EventTrackerTab, { labelKey: string; icon: string }> = {
    timeline: { labelKey: 'WH40K.EventTracker.Tab.Timeline', icon: 'fa-solid fa-clock' },
    location: { labelKey: 'WH40K.EventTracker.Tab.Location', icon: 'fa-solid fa-location-dot' },
    relations: { labelKey: 'WH40K.EventTracker.Tab.Relations', icon: 'fa-solid fa-users' },
};

/** Left padding per requirement-tree depth (literal classes so Tailwind's scan emits them). */
const REQUIREMENT_INDENT_CLASSES = ['tw-pl-6', 'tw-pl-9', 'tw-pl-12', 'tw-pl-16', 'tw-pl-20', 'tw-pl-24'] as const;

/** Badge colour per relationship / disposition state (the tracker's established palette). */
const STATE_TONE_CLASSES: Readonly<Record<string, string>> = {
    'ally': 'tw-text-[#2d6]',
    'friendly': 'tw-text-[#2d6]',
    'helpful': 'tw-text-[#2d6]',
    'neutral': 'tw-text-[#888]',
    'cautious-neutral': 'tw-text-[#aa8]',
    'wary': 'tw-text-[#c96]',
    'rival': 'tw-text-[#c96]',
    'enemy': 'tw-text-[#c66]',
    'hostile': 'tw-text-[#c66]',
    'enraged': 'tw-text-[#c44]',
    'missing': 'tw-text-[#68c]',
};
const DEFAULT_TONE_CLASS = 'tw-text-[#aaa]';

/** Narrow a `data-tab` attribute to a tab, falling back to the first tab. */
export function asEventTrackerTab(raw: string | undefined): EventTrackerTab {
    return EVENT_TRACKER_TABS.find((tab) => tab === raw) ?? 'timeline';
}

/** Tailwind class for a state badge: a nuance attitude takes its band's colour (#755). */
export function stateToneClass(state: string): string {
    const toned = isAttitude(state) ? attitudeBand(state) : state;
    return STATE_TONE_CLASSES[toned] ?? DEFAULT_TONE_CLASS;
}

/** A vocabulary value's label: the langpack key under `prefix` when `known`, else the raw text (#755). */
function vocabularyLabel(value: string, known: boolean, prefix: string): VocabularyLabelView {
    return known ? { key: `${prefix}.${vocabularyKeySegment(value)}`, raw: value, unknown: false } : { key: null, raw: value, unknown: true };
}

/** An attitude's label (#755). */
function attitudeLabel(value: string): VocabularyLabelView {
    return vocabularyLabel(value, isAttitude(value), 'WH40K.EventTracker.Attitude');
}

/** The groups a player character's attitude select offers: the baseline scale, then each band's nuances (#755). */
function attitudeOptionGroups(selected: string): AttitudeOptionGroupView[] {
    const option = (value: string): AttitudeOptionView => ({
        value,
        labelKey: `WH40K.EventTracker.Attitude.${vocabularyKeySegment(value)}`,
        selected: value === selected,
    });
    return [
        { labelKey: 'WH40K.EventTracker.AttitudeBand.Baseline', options: BASELINE_ATTITUDES.map(option) },
        ...(Object.entries(NUANCE_ATTITUDES) as Array<[string, readonly string[]]>).map(([band, members]) => ({
            labelKey: `WH40K.EventTracker.AttitudeBand.${vocabularyKeySegment(band)}`,
            options: members.map(option),
        })),
        { labelKey: 'WH40K.EventTracker.AttitudeBand.Other', options: [option(MISSING_ATTITUDE)] },
    ];
}

/** Tailwind indent class for a requirement-tree depth (deep trees share the deepest indent). */
export function requirementIndentClass(depth: number): string {
    return REQUIREMENT_INDENT_CLASSES[Math.min(depth, REQUIREMENT_INDENT_CLASSES.length - 1)] ?? 'tw-pl-6';
}

/** A name that renders as a Foundry content link when `uuid` resolved, else as plain text. */
interface JournalLinkView {
    label: string;
    uuid: string | null;
}

interface RequirementRowView {
    indentClass: string;
    isAll: boolean;
    isAny: boolean;
    isEvent: boolean;
    isPredicate: boolean;
    met: boolean;
    name: string;
    location: string;
    /** The Location tab group the location jump targets. */
    locationKey: string;
    source: string;
    /** The Timeline tab group the source jump targets. */
    sourceKey: string;
    /** `Day 3` when the source is a day plan (rendered "on Day 3 or later"), else null. */
    sourceDay: string | null;
    excuse: string | null;
    /** Predicate text, e.g. `skill: scrutiny / logic`. */
    criteria: string;
}

interface EventRowView {
    id: string;
    name: string;
    resolved: boolean;
    /** Set when the event was resolved by an automatic trigger: its provenance detail ('' when none). */
    autoResolvedDetail: string | null;
    available: boolean;
    locked: boolean;
    /** The location (timeline tab) or source (location tab) column. */
    detail: JournalLinkView | null;
    isDayEnd: boolean;
    quest: JournalLinkView | null;
    requirements: RequirementRowView[];
    excuse: string | null;
}

export interface EventGroupView {
    /** Group key: the source (timeline) or plain location (location) name, scoped to its adventure; '' for none. */
    key: string;
    /** The plain source / location name ('' for none) — what Go to / Spawn Scene look up. */
    name: string;
    /** The adventure the group belongs to, shown while every graph is listed; null for the campaign. */
    graphLabel: string | null;
    title: JournalLinkView | null;
    /** Langpack key shown when the group has no title (no source / no location). */
    untitledKey: string;
    isCurrent: boolean;
    isFuture: boolean;
    isActiveScene: boolean;
    /** Location tab only: whether a Scene of this name exists to go to, or can be spawned. */
    sceneAction: 'go' | 'spawn' | null;
    resolvedCount: number;
    total: number;
    rows: EventRowView[];
}

/**
 * A vocabulary value as the card prints it (#755): its langpack key when it is in the
 * vocabulary, else the stored text as-is, flagged so the card styles it as a warning.
 */
interface VocabularyLabelView {
    key: string | null;
    raw: string;
    unknown: boolean;
}

interface RelationshipView {
    target: JournalLinkView;
    type: VocabularyLabelView;
    state: VocabularyLabelView;
    toneClass: string;
    triggerName: string | null;
    summary: string;
}

interface AttitudeOptionView {
    value: string;
    labelKey: string;
    selected: boolean;
}

interface AttitudeOptionGroupView {
    labelKey: string;
    options: AttitudeOptionView[];
}

interface PcAttitudeView {
    pc: JournalLinkView;
    pcName: string;
    value: string;
    inputId: string;
    /** The attitude vocabulary, grouped by band, with the stored value selected. */
    groups: AttitudeOptionGroupView[];
    /** A stored value outside the vocabulary (free text from before #755), kept selectable and shown as a warning. */
    unknownValue: string | null;
}

interface NpcCardView {
    name: JournalLinkView;
    npcName: string;
    attitude: VocabularyLabelView | null;
    toneClass: string;
    note: string;
    triggerName: string | null;
    next: { attitude: VocabularyLabelView; triggerName: string } | null;
    relationships: RelationshipView[];
    pcs: PcAttitudeView[];
}

/** An actor on a faction card, with the fields that name the faction (Faction, Subfaction, Allegiance). */
interface FactionMemberView {
    actor: JournalLinkView;
    fieldKeys: string[];
}

/** One faction on the Relations tab (#796): the party's standing, what moves it, and its members. */
interface FactionCardView {
    name: JournalLinkView;
    /** The key the standing is stored under (the journal UUID, else the folded name). */
    factionKey: string;
    /** The standing shown: the GM's, else the authored disposition in force; null when neither. */
    standing: VocabularyLabelView | null;
    toneClass: string;
    /** True when the GM set the standing by hand (it overrides the authored one). */
    standingIsManual: boolean;
    note: string;
    triggerName: string | null;
    next: { attitude: VocabularyLabelView; triggerName: string } | null;
    members: FactionMemberView[];
    standingSelect: { inputId: string; value: string; groups: AttitudeOptionGroupView[]; unknownValue: string | null };
}

interface EventTrackerTabView {
    id: EventTrackerTab;
    labelKey: string;
    icon: string;
    active: boolean;
}

/** One chip of the graph filter: an adventure by name, or the "all" / campaign chip by langpack key. */
interface GraphFilterView {
    id: string;
    label: string;
    labelKey: string | null;
    active: boolean;
}

/** The chip for a loaded graph. */
function graphFilterView(source: GraphSource, activeGraph: string): GraphFilterView {
    const isCampaign = source.id === CAMPAIGN_GRAPH_ID;
    return { id: source.id, label: source.label, labelKey: isCampaign ? 'WH40K.EventTracker.Graph.Campaign' : null, active: source.id === activeGraph };
}

export interface EventTrackerView {
    activeTab: EventTrackerTab;
    tabs: EventTrackerTabView[];
    /** The graph filter chips; empty when only one graph is loaded. */
    graphs: GraphFilterView[];
    day: { value: number; midnight: boolean; number: number; canStepBack: boolean };
    stats: { resolved: number; total: number; available: number };
    groups: EventGroupView[];
    npcs: NpcCardView[];
    factions: FactionCardView[];
    hasPcs: boolean;
}

export interface EventTrackerViewInput {
    graph: EventGraph;
    characters: Readonly<Record<string, CharacterState>> | null;
    resolved: ResolvedState;
    campaignDay: number;
    pcAttitudes: PcAttitudeMap;
    pcNames: readonly string[];
    activeTab: EventTrackerTab;
    /** The loaded graphs: the campaign and each imported adventure (#592). */
    sources: readonly GraphSource[];
    /** The graph shown: a source id, or {@link ALL_GRAPHS}. */
    activeGraph: string;
    /** Name of the active Scene ('' when none). */
    activeSceneName: string;
    /** Names of every Scene in the world. */
    sceneNames: ReadonlySet<string>;
    /** Resolves a named reference to a journal UUID, or null. */
    journalLink: (ref: JournalRef) => string | null;
    /** The campaign's authored faction standings, keyed by faction name (#796). */
    factions: Readonly<Record<string, CharacterState>>;
    /** The factions the world's actors name, with their members (#796). */
    factionRosters: readonly FactionRoster[];
    /** The party's standing per faction as the GM set it, keyed by faction key (#796). */
    factionStandings: FactionStandingMap;
}

interface Context {
    input: EventTrackerViewInput;
    /** The events of the graph shown. */
    shown: EventGraph;
    /** A name as a journal link: `uuid` when the loader already resolved it (adventure references), else looked up. */
    link: (kind: JournalRefKind, name: string, uuid?: string) => JournalLinkView;
    graphLabel: (graphId: string) => string | null;
}

function eventName(graph: EventGraph, id: string): string {
    return lookup(graph, id)?.name ?? id;
}

function requirementRowView(row: RequirementRow, event: EventDef, graph: EventGraph): RequirementRowView {
    const base: RequirementRowView = {
        indentClass: requirementIndentClass(row.depth),
        isAll: row.kind === 'all',
        isAny: row.kind === 'any',
        isEvent: row.kind === 'event',
        isPredicate: row.kind === 'predicate',
        met: false,
        name: '',
        location: '',
        locationKey: '',
        source: '',
        sourceKey: '',
        sourceDay: null,
        excuse: null,
        criteria: '',
    };
    if (row.kind === 'predicate') {
        return { ...base, criteria: row.criteria.map((c) => `${c.dimension}: ${c.values.join(' / ')}`).join('; ') };
    }
    if (row.kind !== 'event') return base;
    const dep = lookup(graph, row.eventId);
    const source = dep === undefined ? '' : eventSourceName(dep);
    const location = dep === undefined ? '' : eventLocationName(dep);
    const depGraph = dep === undefined ? CAMPAIGN_GRAPH_ID : eventGraphId(dep);
    const excuses = event.excuse;
    const excuse =
        excuses !== undefined && excuses !== null && typeof excuses !== 'string' && Object.hasOwn(excuses, row.eventId) ? excuses[row.eventId] ?? null : null;
    return {
        ...base,
        met: row.met,
        name: dep?.name ?? row.eventId,
        location,
        locationKey: groupKey(depGraph, location),
        source,
        sourceKey: groupKey(depGraph, source),
        sourceDay: sourceDayLabel(source),
        excuse,
    };
}

function eventRowView(ctx: Context, id: string, event: EventDef, detailKind: 'location' | 'source'): EventRowView {
    const { graph, resolved } = ctx.input;
    const isDone = isResolved(resolved, id);
    const available = !isDone && isEventAvailable(graph, resolved, id);
    const locked = !isDone && !available;
    const location = eventLocationName(event);
    const source = eventSourceName(event);
    const links = event.links ?? {};
    const detail =
        detailKind === 'location'
            ? location === ''
                ? null
                : ctx.link('location', location, links.location)
            : source === ''
            ? null
            : ctx.link(sourceRefKind(event), source, links.source);
    const quest =
        event.initiates_quest !== undefined && event.initiates_quest !== null && event.initiates_quest !== ''
            ? ctx.link('quest', stripWikiLink(event.initiates_quest), links.quest)
            : null;
    const entry = lookup(resolved, id);
    return {
        id,
        name: event.name,
        resolved: isDone,
        autoResolvedDetail: entry?.origin === 'auto' ? entry.detail ?? '' : null,
        available,
        locked,
        detail,
        isDayEnd: event.is_day_end === true,
        quest,
        requirements: locked ? flattenRequirements(normaliseRequirements(event), resolved).map((row) => requirementRowView(row, event, graph)) : [],
        excuse: locked && typeof event.excuse === 'string' && event.excuse !== '' ? event.excuse : null,
    };
}

/** Events filed under one source or location of one graph. */
interface EventBucket {
    key: string;
    name: string;
    graphId: string;
    events: Array<[string, EventDef]>;
}

function groupEvents(graph: EventGraph, nameOf: (event: EventDef) => string): EventBucket[] {
    const groups = new Map<string, EventBucket>();
    for (const [id, event] of Object.entries(graph)) {
        const name = nameOf(event);
        const graphId = eventGraphId(event);
        const key = groupKey(graphId, name);
        const bucket = groups.get(key) ?? { key, name, graphId, events: [] };
        bucket.events.push([id, event]);
        groups.set(key, bucket);
    }
    return [...groups.values()];
}

function countResolved(events: ReadonlyArray<[string, EventDef]>, resolved: ResolvedState): number {
    return events.filter(([id]) => isResolved(resolved, id)).length;
}

/** A timeline group's day: its first event's (see {@link eventDayNumber}), else undated. */
function bucketDay(bucket: EventBucket): number | null {
    const first = bucket.events.at(0);
    return first === undefined ? null : eventDayNumber(first[1]);
}

function timelineGroups(ctx: Context): EventGroupView[] {
    const { resolved, campaignDay } = ctx.input;
    const sortKey = (bucket: EventBucket): number => bucketDay(bucket) ?? UNDATED_SOURCE_SORT_KEY;
    const groups = groupEvents(ctx.shown, eventSourceName).sort(
        (a, b) => sortKey(a) - sortKey(b) || compareSources(a.name, b.name) || a.key.localeCompare(b.key),
    );
    return groups.map((bucket): EventGroupView => {
        const day = bucketDay(bucket);
        const firstEvent = bucket.events.at(0)?.[1];
        return {
            key: bucket.key,
            name: bucket.name,
            graphLabel: ctx.graphLabel(bucket.graphId),
            title: bucket.name === '' || firstEvent === undefined ? null : ctx.link(sourceRefKind(firstEvent), bucket.name, firstEvent.links?.source),
            // Events with no day plan or quest behind them: a category, not an error (#699).
            untitledKey: 'WH40K.EventTracker.Unscheduled',
            isCurrent: day === campaignDay,
            isFuture: day !== null && day > campaignDay,
            isActiveScene: false,
            sceneAction: null,
            resolvedCount: countResolved(bucket.events, resolved),
            total: bucket.events.length,
            rows: bucket.events.map(([id, event]) => eventRowView(ctx, id, event, 'location')),
        };
    });
}

function locationGroups(ctx: Context): EventGroupView[] {
    const { graph, resolved, activeSceneName, sceneNames } = ctx.input;
    const hasAvailable = (events: ReadonlyArray<[string, EventDef]>): boolean =>
        events.some(([id]) => !isResolved(resolved, id) && isEventAvailable(graph, resolved, id));
    const rank = ({ name, events }: EventBucket): number => {
        if (name !== '' && name === activeSceneName) return 0;
        if (name === '') return 3;
        return hasAvailable(events) ? 1 : 2;
    };
    const groups = groupEvents(ctx.shown, eventLocationName).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
    return groups.map((bucket): EventGroupView => {
        const location = bucket.name;
        const linked = bucket.events.find(([, event]) => event.links?.location !== undefined)?.[1].links?.location;
        return {
            key: bucket.key,
            name: location,
            graphLabel: ctx.graphLabel(bucket.graphId),
            title: location === '' ? null : ctx.link('location', location, linked),
            untitledKey: 'WH40K.EventTracker.NoLocation',
            isCurrent: false,
            isFuture: false,
            isActiveScene: location !== '' && location === activeSceneName,
            sceneAction: location === '' ? null : sceneNames.has(location) ? 'go' : 'spawn',
            resolvedCount: countResolved(bucket.events, resolved),
            total: bucket.events.length,
            rows: bucket.events.map(([id, event]) => eventRowView(ctx, id, event, 'source')),
        };
    });
}

/** The name of the event that set a state, or null when nothing set it. */
function triggerEventName(graph: EventGraph, id: string | undefined): string | null {
    return id === undefined || id === '' ? null : eventName(graph, id);
}

function npcCards(ctx: Context): NpcCardView[] {
    const { characters, graph, resolved, pcNames, pcAttitudes } = ctx.input;
    if (characters === null) return [];
    const triggerName = (id: string | undefined): string | null => triggerEventName(graph, id);
    const computed = computeCharacterStates(characters, resolved);
    const shownGraph = ctx.input.activeGraph;
    const label = (key: string): string => lookup(characters, key)?.label ?? key;
    return Object.keys(characters)
        .filter((name) => shownGraph === ALL_GRAPHS || eventGraphId(lookup(characters, name) ?? {}) === shownGraph)
        .sort((a, b) => label(a).localeCompare(label(b)))
        .map((name, npcIndex): NpcCardView => {
            const data = lookup(characters, name) ?? {};
            const party = (data.dispositions ?? []).filter(isPartyDisposition);
            const active = activeDisposition(party, resolved);
            const next = active === undefined ? undefined : nextDispositionShift(party, active, resolved);
            const attitudes = lookup(pcAttitudes, name) ?? {};
            return {
                name: ctx.link('character', label(name), data.link),
                npcName: name,
                attitude: active === undefined ? null : attitudeLabel(active.attitude),
                toneClass: stateToneClass(active?.attitude ?? ''),
                note: active?.note ?? '',
                triggerName: triggerName(active?.trigger),
                next: next === undefined ? null : { attitude: attitudeLabel(next.attitude), triggerName: eventName(graph, next.trigger) },
                relationships: (lookup(computed, name)?.relationships ?? []).map(
                    (relationship): RelationshipView => ({
                        target: ctx.link('character', relationship.target, relationship.targetLink),
                        type: vocabularyLabel(relationship.type, isRelationshipType(relationship.type), 'WH40K.EventTracker.RelationshipType'),
                        state: vocabularyLabel(
                            relationship.currentState,
                            isRelationshipState(relationship.currentState),
                            'WH40K.EventTracker.RelationshipState',
                        ),
                        toneClass: stateToneClass(relationship.currentState),
                        triggerName: triggerName(relationship.trigger),
                        summary: relationship.summary ?? '',
                    }),
                ),
                pcs: pcNames.map((pc, pcIndex) => {
                    const value = attitudes[pc] ?? '';
                    return {
                        pc: ctx.link('character', pc),
                        pcName: pc,
                        value,
                        inputId: `wh40k-evt-attitude-${npcIndex}-${pcIndex}`,
                        groups: attitudeOptionGroups(value),
                        unknownValue: value === '' || isAttitude(value) ? null : value,
                    };
                }),
            };
        });
}

/** The langpack label of each faction field, for a member's "why they are listed" line. */
const FACTION_FIELD_LABEL_KEYS: Readonly<Record<FactionField, string>> = {
    faction: 'WH40K.NPC.Faction',
    subfaction: 'WH40K.NPC.Subfaction',
    allegiance: 'WH40K.NPC.Allegiance',
};

/** A faction before it becomes a card: the world's roster and the campaign's authored standing, joined by key. */
interface FactionEntry {
    key: string;
    label: string;
    uuid: string | null;
    authored: CharacterState | null;
    roster: FactionRoster | null;
}

/**
 * Every faction the Relations tab lists (#796): each one the world's actors
 * name, joined with each one the campaign authors a standing for. Both sides
 * meet on {@link factionKey}, so an authored faction and the actors that name
 * it (by journal, or by the same name) share one card. An authored faction
 * whose name reaches no journal still joins the roster of a journal by that
 * name.
 */
function factionEntries(ctx: Context): FactionEntry[] {
    const { factions, factionRosters, journalLink } = ctx.input;
    const entries = new Map<string, FactionEntry>();
    for (const roster of factionRosters) entries.set(roster.key, { key: roster.key, label: roster.ref.label, uuid: roster.ref.uuid, authored: null, roster });
    for (const [name, authored] of Object.entries(factions)) {
        const label = authored.label ?? name;
        const uuid = authored.link ?? journalLink({ kind: 'faction', name: label });
        const folded = label.trim().toLocaleLowerCase();
        const roster =
            entries.get(factionKey({ uuid, label }))?.roster ??
            factionRosters.find((candidate) => candidate.ref.label.trim().toLocaleLowerCase() === folded) ??
            null;
        const key = roster?.key ?? factionKey({ uuid, label });
        entries.set(key, { key, label: roster?.ref.label ?? label, uuid: roster?.ref.uuid ?? uuid, authored, roster });
    }
    return Array.from(entries.values()).sort((a, b) => a.label.localeCompare(b.label));
}

function factionCards(ctx: Context): FactionCardView[] {
    const { graph, resolved, factionStandings } = ctx.input;
    return factionEntries(ctx).map((entry, index): FactionCardView => {
        const { key } = entry;
        const party = (entry.authored?.dispositions ?? []).filter(isPartyDisposition);
        const active = activeDisposition(party, resolved);
        const next = active === undefined ? undefined : nextDispositionShift(party, active, resolved);
        // The GM's standing wins; clearing it shows the authored one again.
        const manual = lookup(factionStandings, key) ?? '';
        const shown = manual === '' ? active?.attitude ?? '' : manual;
        return {
            name: { label: entry.label, uuid: entry.uuid },
            factionKey: key,
            standing: shown === '' ? null : attitudeLabel(shown),
            toneClass: stateToneClass(shown),
            standingIsManual: manual !== '',
            note: manual === '' ? active?.note ?? '' : '',
            triggerName: manual === '' ? triggerEventName(graph, active?.trigger) : null,
            next: next === undefined ? null : { attitude: attitudeLabel(next.attitude), triggerName: eventName(graph, next.trigger) },
            members: (entry.roster?.members ?? []).map((member) => ({
                actor: { label: member.name, uuid: member.uuid },
                fieldKeys: member.fields.map((field) => FACTION_FIELD_LABEL_KEYS[field]),
            })),
            standingSelect: {
                inputId: `wh40k-evt-faction-${index}`,
                value: manual,
                groups: attitudeOptionGroups(manual),
                unknownValue: manual === '' || isAttitude(manual) ? null : manual,
            },
        };
    });
}

/** Build the dashboard's template context from a snapshot of the tracker state. */
export function buildEventTrackerView(input: EventTrackerViewInput): EventTrackerView {
    const { activeGraph, sources } = input;
    const shown =
        activeGraph === ALL_GRAPHS ? input.graph : Object.fromEntries(Object.entries(input.graph).filter(([, event]) => eventGraphId(event) === activeGraph));
    // A group names its adventure only while several graphs share the list.
    const listsSeveral = activeGraph === ALL_GRAPHS && sources.length > 1;
    const ctx: Context = {
        input,
        shown,
        // The journal is found by its authored name; the label shows a day plan renumbered (#701).
        link: (kind, name, uuid) => ({ label: displaySourceName(name), uuid: uuid ?? input.journalLink({ kind, name }) }),
        graphLabel: (graphId) => (listsSeveral && graphId !== CAMPAIGN_GRAPH_ID ? sources.find((source) => source.id === graphId)?.label ?? graphId : null),
    };
    const ids = Object.keys(shown);
    const groupsFor: Record<EventTrackerTab, () => EventGroupView[]> = {
        timeline: () => timelineGroups(ctx),
        location: () => locationGroups(ctx),
        relations: () => [],
    };
    return {
        activeTab: input.activeTab,
        tabs: EVENT_TRACKER_TABS.map((id) => ({ id, ...TAB_META[id], active: id === input.activeTab })),
        graphs:
            sources.length > 1
                ? [
                      { id: ALL_GRAPHS, label: '', labelKey: 'WH40K.EventTracker.Graph.All', active: activeGraph === ALL_GRAPHS },
                      ...sources.map((source) => graphFilterView(source, activeGraph)),
                  ]
                : [],
        day: { value: input.campaignDay, ...campaignDayParts(input.campaignDay), canStepBack: input.campaignDay > 0 },
        stats: {
            resolved: ids.filter((id) => isResolved(input.resolved, id)).length,
            total: ids.length,
            available: ids.filter((id) => !isResolved(input.resolved, id) && isEventAvailable(input.graph, input.resolved, id)).length,
        },
        groups: groupsFor[input.activeTab](),
        npcs: input.activeTab === 'relations' ? npcCards(ctx) : [],
        factions: input.activeTab === 'relations' ? factionCards(ctx) : [],
        hasPcs: input.pcNames.length > 0,
    };
}
