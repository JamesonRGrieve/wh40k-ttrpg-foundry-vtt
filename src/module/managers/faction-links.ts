/**
 * Faction fields on a sheet (#796): which fields are faction fields, and a
 * journal dropped onto one. The world lookups and rosters are in
 * `faction-rosters.ts`.
 */

import { t } from '../i18n/t.ts';
import { FACTION_FIELDS, type FactionField } from '../rules/faction-ref.ts';
import { type DropData, journalLinkFromDropData } from './actor-journal-link.ts';

/** True when `field` names one of the faction fields. */
export function isFactionField(field: string | undefined): field is FactionField {
    return FACTION_FIELDS.some((known) => known === field);
}

/** The actor surface a faction drop writes through. */
interface FactionWritableActor {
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
