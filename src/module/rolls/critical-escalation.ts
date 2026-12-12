/**
 * @file Raise a Critical Effect's severity for a creature's body plan (#791).
 *
 * No line prints hit-location tables for creatures without a human shape. The rules
 * have the GM raise a Critical Effect's severity until it suits the location struck,
 * or describe it to fit. When a homebrew body plan names a location its table does
 * not describe, the damage card offers the first of those. Each press reads the same
 * table one severity up and whispers the result to the GM, who applies whichever fits.
 */

import { t } from '../i18n/t.ts';
import { clampCriticalSeverity, type CriticalDamageRecord, getCriticalDamageRecord } from '../rules/critical-damage.ts';
import type { I18nKey } from '../types/i18n-keys';

/** What an escalate button carries. */
interface EscalationRequest {
    actorUuid: string;
    damageType: string;
    /** The location id whose table the effect was read on. */
    location: string;
    /** The severity the effect was read at. */
    severity: number;
    /** The creature's own name for the location. */
    label: string;
}

/** The card the next severity posts. */
interface EscalationCard {
    actorName: string;
    actorUuid: string;
    damageType: string;
    location: string;
    label: string;
    /** The localized name of the table read. */
    table: string;
    severity: number;
    effect: string;
}

/** Read an escalate button's dataset; null when it is incomplete or already at the top severity. */
export function parseEscalationRequest(dataset: DOMStringMap): EscalationRequest | null {
    const { actorUuid, damageType, location, label } = dataset;
    const severity = Number.parseInt(dataset['severity'] ?? '', 10);
    if (actorUuid === undefined || actorUuid === '' || location === undefined || location === '' || !Number.isFinite(severity)) return null;
    if (severity >= 10) return null;
    return { actorUuid, damageType: damageType ?? '', location, severity, label: label ?? '' };
}

/** Reads a table's row; the damage path's own lookup, which tests replace. */
export type EscalationLookup = (damageType: string, location: string, severity: number, systemId: string) => Promise<CriticalDamageRecord | null>;

/**
 * The card for the severity one above the request's, or null when the table has no
 * row there (no content pack, or a location without a table).
 */
export async function escalationCard(
    request: EscalationRequest,
    actor: { name: string; gameSystem: string },
    lookup: EscalationLookup = getCriticalDamageRecord,
): Promise<EscalationCard | null> {
    const severity = clampCriticalSeverity(request.severity + 1);
    const record = await lookup(request.damageType, request.location, severity, actor.gameSystem);
    if (record === null || record.effect === '') return null;
    const tableKey: I18nKey = `WH40K.BodyPart.${record.bodyPart}`;
    return {
        actorName: actor.name,
        actorUuid: request.actorUuid,
        damageType: record.damageType,
        location: request.location,
        label: request.label,
        table: t(tableKey),
        severity: record.severity,
        effect: record.effect,
    };
}
