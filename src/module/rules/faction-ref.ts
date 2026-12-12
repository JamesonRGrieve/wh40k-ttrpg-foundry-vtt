/**
 * Faction references (#796).
 *
 * An NPC's Faction, Subfaction and Allegiance each hold one string: a
 * JournalEntry / JournalEntryPage UUID (the journal is the faction), or free
 * text for a faction that has no journal yet. The value says which it is, so a
 * string written before journal links existed reads as free text and needs no
 * migration. A free-text name still links when a journal of that name exists,
 * so a faction imported as a name finds its journal once that journal arrives.
 *
 * Everything here is pure: the journal lookups are injected.
 */

import { isJournalLinkUuid } from '../managers/event-graph.ts';

/** The actor fields that name a faction, in display order. */
export const FACTION_FIELDS = ['faction', 'subfaction', 'allegiance'] as const;

export type FactionField = (typeof FACTION_FIELDS)[number];

/** A faction field's stored value, read. */
export interface FactionRef {
    /** The journal the value links, or null. */
    uuid: string | null;
    /** The display name: the journal's name for a link, the text itself otherwise. */
    label: string;
}

/** How a faction value reaches its journal. */
export interface FactionLookup {
    /** The name of the journal at `uuid`, or null when it does not resolve. */
    journalName: (uuid: string) => string | null;
    /** The journal named `name` (registered resolver, vault identity, exact name), or null. */
    journalByName: (name: string) => string | null;
}

/**
 * Read a faction field's value. A stored UUID links that journal; free text
 * links the journal of that name when there is one. Empty reads as null.
 * A stored UUID that no longer resolves keeps its link and shows `brokenLabel`,
 * so the GM sees the dead reference rather than losing it.
 */
export function readFactionRef(value: string, lookup: FactionLookup, brokenLabel: string): FactionRef | null {
    const text = value.trim();
    if (text === '') return null;
    if (isJournalLinkUuid(text)) return { uuid: text, label: lookup.journalName(text) ?? brokenLabel };
    return { uuid: lookup.journalByName(text), label: text };
}

/** The identity two references to one faction share: the journal when linked, else the name, case folded. */
export function factionKey(ref: FactionRef): string {
    return ref.uuid ?? `name:${ref.label.trim().toLocaleLowerCase()}`;
}

/** An actor as the member scan reads it. */
export interface FactionMemberSource {
    name: string;
    uuid: string;
    /** The actor's faction field values, keyed by field. */
    fields: Readonly<Partial<Record<FactionField, string>>>;
}

/** An actor that belongs to a faction, with the fields that put it there. */
export interface FactionMember {
    name: string;
    uuid: string;
    fields: FactionField[];
}

/** One faction the world's actors name, with every actor naming it. */
export interface FactionRoster {
    key: string;
    ref: FactionRef;
    members: FactionMember[];
}

/**
 * Group actors by the factions their fields name. An actor naming one faction
 * in two fields (Faction and Allegiance both) is listed once, with both
 * fields. Factions sort by label; members by name.
 */
export function factionRosters(actors: Iterable<FactionMemberSource>, lookup: FactionLookup, brokenLabel: string): FactionRoster[] {
    const rosters = new Map<string, FactionRoster>();
    for (const actor of actors) {
        for (const field of FACTION_FIELDS) {
            const ref = readFactionRef(actor.fields[field] ?? '', lookup, brokenLabel);
            if (ref === null) continue;
            const key = factionKey(ref);
            const roster = rosters.get(key) ?? { key, ref, members: [] };
            rosters.set(key, roster);
            const member = roster.members.find((entry) => entry.uuid === actor.uuid);
            if (member === undefined) roster.members.push({ name: actor.name, uuid: actor.uuid, fields: [field] });
            else member.fields.push(field);
        }
    }
    const list = Array.from(rosters.values());
    for (const roster of list) roster.members.sort((a, b) => a.name.localeCompare(b.name));
    return list.sort((a, b) => a.ref.label.localeCompare(b.ref.label));
}

/** A faction field as a sheet renders it. */
export interface FactionFieldView {
    /** The field, for the drop target and the unlink button. */
    field: FactionField;
    /** The form path, e.g. `system.faction`. */
    name: string;
    /** The stored value, for the text input. */
    value: string;
    /** The linked journal, or null when the value is free text with no journal (or empty). */
    link: FactionRef | null;
    /** Whether this user may change it: type into it, drop a journal on it, unlink it. */
    editable: boolean;
}

/** What a sheet knows when it renders a faction field. */
export interface FactionFieldContext {
    lookup: FactionLookup;
    brokenLabel: string;
    editable: boolean;
}

/** The view of one faction field: a link when it reaches a journal, the text input otherwise. */
export function factionFieldView(field: FactionField, value: string, context: FactionFieldContext): FactionFieldView {
    const ref = readFactionRef(value, context.lookup, context.brokenLabel);
    return { field, name: `system.${field}`, value, link: ref === null || ref.uuid === null ? null : ref, editable: context.editable };
}
