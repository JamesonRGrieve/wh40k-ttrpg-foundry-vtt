/**
 * Runtime bindings for faction journal links (#796): the world lookups the
 * pure {@link readFactionRef} / {@link factionRosters} read, the faction
 * drop onto a sheet's faction field, and the world's faction rosters for the
 * Event Tracker's Relations tab.
 */

import { t } from '../i18n/t.ts';
import { FACTION_FIELDS, type FactionField, type FactionLookup, type FactionMemberSource, type FactionRoster, factionRosters } from '../rules/faction-ref.ts';
import { type DropData, journalLinkFromDropData } from './actor-journal-link.ts';
import { EventTracker } from './event-tracker.ts';

/** True when `field` names one of the faction fields. */
export function isFactionField(field: string | undefined): field is FactionField {
    return FACTION_FIELDS.some((known) => known === field);
}

/** The faction lookups over the world: a journal's name by UUID, and a journal by name through the tracker's resolver. */
export function worldFactionLookup(): FactionLookup {
    return {
        journalName: (uuid) => {
            const found = fromUuidSync(uuid, { strict: false });
            return found !== null && 'name' in found && typeof found.name === 'string' ? found.name : null;
        },
        journalByName: (name) => EventTracker.resolveJournalLink({ kind: 'faction', name }),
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
export function worldFactionRosters(): FactionRoster[] {
    const sources = Array.from(game.actors, (actor) => ({ name: actor.name, uuid: actor.uuid, fields: actorFactionFields(actor.system) }));
    return factionRosters(sources, worldFactionLookup(), brokenFactionLabel());
}

/** The actor surface a faction drop writes through. */
export interface FactionWritableActor {
    readonly name: string;
    readonly isOwner: boolean;
    update: (data: { [path: string]: string }) => Promise<object | undefined>;
}

/**
 * Apply a drop onto a faction field: a journal sets that field to its UUID
 * (owners only). Returns true when the drop was a journal and is handled here,
 * false when it should take the sheet's normal drop path.
 */
export async function applyFactionJournalDrop(actor: FactionWritableActor, field: FactionField, data: DropData): Promise<boolean> {
    const uuid = journalLinkFromDropData(data);
    if (uuid === null) return false;
    if (!actor.isOwner) {
        ui.notifications.warn(t('WH40K.Portrait.Journal.OwnerOnly', { actor: actor.name }));
        return true;
    }
    await actor.update({ [`system.${field}`]: uuid });
    return true;
}
