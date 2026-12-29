/**
 * @file Undo on combat chat cards: a damage application and an attack roll.
 *
 * Just before a hit or an attack changes anything, the values it may change are
 * snapshotted (the target's wounds, fatigue, critical damage, magnitude and
 * structure; the attacker's weapon clip, magazine, jam, break and recharge, and
 * Fate), with the items and effects each document holds. Once it has run, the
 * snapshot becomes the card's undo record: the values to put back and the items and
 * effects it created. The record rides on the card's flags, so Undo still works
 * after a reload. An attack's record also names the actions it spent (`spent`), given
 * back while it is still the same turn. Undo writes the values back, deletes what was created, and marks
 * the card undone; it is offered once, to the GM or to the card's author when that
 * user owns every document it changed.
 */

import { SYSTEM_ID } from '../constants.ts';
import type { ActionKind } from './action-budget.ts';
import { type CarriedAim, parseCarriedAim } from './carried-aim.ts';
import { ARMED_TEST_HOOKS_FLAG } from './dynamic-modifiers.ts';
import type { FlagValue } from './scene-mechanisms.ts';

/** The actor flag a hit sets for good armour's once-a-round AP (assign-damage-data). */
const HIT_THIS_ROUND_FLAG = 'hitThisRound';

const ACTION_KINDS: readonly ActionKind[] = ['full', 'half', 'free', 'reaction'];

/** The card flag holding the undo record. */
export const CARD_UNDO_FLAG = 'cardUndo';

/** What a card's undo puts back on one document, and what it removes from it. */
export interface UndoTarget {
    readonly uuid: string;
    /** Dotted paths and the values they held before. */
    readonly restore: Readonly<Record<string, FlagValue>>;
    readonly createdItems: readonly string[];
    readonly createdEffects: readonly string[];
}

/** The turn an attack was made in and what it spent there. */
export interface AttackSpend {
    readonly combatantUuid: string;
    readonly round: number;
    readonly kinds: readonly ActionKind[];
    /** The attack as the turn recorded it, dropped again by an undo. */
    readonly weaponId: string;
    readonly action: string;
    /** The Aim taken beforehand that the attack used up. */
    readonly aim: CarriedAim | null;
}

/** A card's undo record. */
export interface CardUndo {
    readonly kind: 'damage' | 'attack';
    readonly targets: readonly UndoTarget[];
    readonly undone: boolean;
    /** What the attack spent from its turn; null when it spent none (out of combat, out of turn, or a damage card). */
    readonly spent: AttackSpend | null;
}

/** The paths a damage application may change on its target. */
export const DAMAGE_UNDO_PATHS: readonly string[] = [
    'system.wounds.value',
    'system.wounds.critical',
    'system.fatigue.value',
    'system.horde.magnitude.current',
    'system.integrity.value',
    'system.integrity.critical',
    `flags.${SYSTEM_ID}.${HIT_THIS_ROUND_FLAG}`,
    `flags.${SYSTEM_ID}.${ARMED_TEST_HOOKS_FLAG}`,
];

/** The paths an attack may change on the weapon it fires. */
export const WEAPON_UNDO_PATHS: readonly string[] = [
    'system.clip.value',
    'system.clip.magazine',
    'system.secondaryUsed',
    'system.jammed',
    'system.state.broken',
    'system.rechargeMark',
];

/** The paths an attack may change on the attacker. */
export const ATTACKER_UNDO_PATHS: readonly string[] = ['system.fate.value'];

/** A document as the snapshot reads it. */
export interface UndoDoc {
    readonly uuid: string;
    readonly _source: object;
    readonly items?: Iterable<{ readonly id: string | null }>;
    readonly effects?: Iterable<{ readonly id: string | null }>;
}

/** A document's state before a change: its values at the paths, and the ids it held. */
export interface UndoSnapshot {
    readonly uuid: string;
    readonly values: Readonly<Record<string, FlagValue>>;
    readonly itemIds: readonly string[];
    readonly effectIds: readonly string[];
}

/** A dotted-path read over a plain source object; undefined where the path is absent. */
export function readSourcePath(source: object, path: string): FlagValue {
    let value: FlagValue = source;
    for (const part of path.split('.')) {
        if (typeof value !== 'object' || value === null || !(part in value)) return undefined;
        value = (value as { readonly [key: string]: FlagValue })[part];
    }
    return value;
}

function ids(docs: Iterable<{ readonly id: string | null }> | undefined): string[] {
    return [...(docs ?? [])].flatMap((doc) => (doc.id === null ? [] : [doc.id]));
}

/** Snapshot a document's values at `paths` (a path it lacks is left out) and the items and effects it holds. */
export function snapshotForUndo(doc: UndoDoc, paths: readonly string[]): UndoSnapshot {
    const values: Record<string, FlagValue> = {};
    for (const path of paths) {
        const value = readSourcePath(doc._source, path);
        // A flag the change may set where there was none is put back as null (unset).
        if (value !== undefined) values[path] = structuredClone(value);
        else if (path.startsWith('flags.')) values[path] = null;
    }
    return { uuid: doc.uuid, values, itemIds: ids(doc.items), effectIds: ids(doc.effects) };
}

/** The undo target a snapshot becomes once the change has run: its values, and what appeared since. */
export function undoTargetAfter(before: UndoSnapshot, after: UndoDoc): UndoTarget {
    const hadItems = new Set(before.itemIds);
    const hadEffects = new Set(before.effectIds);
    return {
        uuid: before.uuid,
        restore: before.values,
        createdItems: ids(after.items).filter((id) => !hadItems.has(id)),
        createdEffects: ids(after.effects).filter((id) => !hadEffects.has(id)),
    };
}

/**
 * The card flags that carry an undo record, unscoped: the chat helpers store a card's
 * flags under the system's scope themselves (`flags['wh40k-rpg']`).
 */
export function undoFlags(kind: CardUndo['kind'], targets: readonly UndoTarget[], spent: AttackSpend | null = null): Record<string, CardUndo> {
    return { [CARD_UNDO_FLAG]: { kind, targets, undone: false, spent } };
}

/** The attack's spend from its stored record, or null when it has none or it is malformed. */
function parseAttackSpend(raw: FlagValue): AttackSpend | null {
    if (!isFlagObject(raw)) return null;
    const combatantUuid = readSourcePath(raw, 'combatantUuid');
    const round = readSourcePath(raw, 'round');
    const weaponId = readSourcePath(raw, 'weaponId');
    const action = readSourcePath(raw, 'action');
    if (typeof combatantUuid !== 'string' || typeof round !== 'number' || typeof weaponId !== 'string' || typeof action !== 'string') return null;
    const kinds = stringList(readSourcePath(raw, 'kinds')).flatMap((kind) => ACTION_KINDS.filter((known) => known === kind));
    return { combatantUuid, round, kinds, weaponId, action, aim: parseCarriedAim(readSourcePath(raw, 'aim')) };
}

function isFlagObject(value: FlagValue): value is object {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringList(value: FlagValue): string[] {
    return Array.isArray(value) ? (value as readonly FlagValue[]).filter((entry): entry is string => typeof entry === 'string') : [];
}

/** A card's undo record from its flag, or null when it has none or it is malformed. */
export function parseCardUndo(raw: FlagValue): CardUndo | null {
    if (!isFlagObject(raw)) return null;
    const kind = readSourcePath(raw, 'kind');
    if (kind !== 'damage' && kind !== 'attack') return null;
    const rawTargets = readSourcePath(raw, 'targets');
    const targets: UndoTarget[] = (Array.isArray(rawTargets) ? (rawTargets as readonly FlagValue[]) : []).flatMap((entry) => {
        if (!isFlagObject(entry)) return [];
        const uuid = readSourcePath(entry, 'uuid');
        const restore = readSourcePath(entry, 'restore');
        if (typeof uuid !== 'string' || uuid === '') return [];
        return [
            {
                uuid,
                restore: isFlagObject(restore) ? (restore as Readonly<Record<string, FlagValue>>) : {},
                createdItems: stringList(readSourcePath(entry, 'createdItems')),
                createdEffects: stringList(readSourcePath(entry, 'createdEffects')),
            },
        ];
    });
    if (targets.length === 0) return null;
    return { kind, targets, undone: readSourcePath(raw, 'undone') === true, spent: parseAttackSpend(readSourcePath(raw, 'spent')) };
}
