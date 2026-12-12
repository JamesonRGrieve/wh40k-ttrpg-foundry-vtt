/**
 * World bindings for faction journal links (#796): the lookups the pure
 * {@link readFactionRef} / {@link factionRosters} read, and the world's
 * faction rosters for the Event Tracker's Relations tab.
 *
 * The journal-by-name lookup takes the tracker's resolver as an argument
 * rather than importing the tracker, which opens the dashboard that reads
 * these rosters (an import cycle).
 */

import { t } from '../i18n/t.ts';
import { FACTION_FIELDS, type FactionField, type FactionLookup, type FactionMemberSource, type FactionRoster, factionRosters } from '../rules/faction-ref.ts';
import type { JournalLinkResolver } from './event-graph.ts';

/** The faction lookups over the world: a journal's name by UUID, and a journal by name through `resolve`. */
export function worldFactionLookup(resolve: JournalLinkResolver): FactionLookup {
    return {
        journalName: (uuid) => {
            const found = fromUuidSync(uuid, { strict: false });
            return found !== null && 'name' in found && typeof found.name === 'string' ? found.name : null;
        },
        journalByName: (name) => resolve({ kind: 'faction', name }),
    };
}

/** The label a faction link shows when its journal no longer resolves. */
export function brokenFactionLabel(): string {
    return t('WH40K.Faction.BrokenLink');
}

/** An actor's faction field values, read off its system data (empty for an actor type without them). */
function actorFactionFields(system: object): FactionMemberSource['fields'] {
    const fields: Partial<Record<FactionField, string>> = {};
    for (const field of FACTION_FIELDS) {
        const value = field in system ? (system as Readonly<Partial<Record<FactionField, string | number | boolean | object | null>>>)[field] : undefined;
        if (typeof value === 'string' && value !== '') fields[field] = value;
    }
    return fields;
}

/** Every faction the world's actors name, with its members. */
export function worldFactionRosters(resolve: JournalLinkResolver): FactionRoster[] {
    const sources = Array.from(game.actors, (actor) => ({ name: actor.name, uuid: actor.uuid, fields: actorFactionFields(actor.system) }));
    return factionRosters(sources, worldFactionLookup(resolve), brokenFactionLabel());
}
