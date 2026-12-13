/**
 * A GM party roll (#785): one test called for from several characters at once, on
 * one chat card with a row per character that fills in as each of them rolls.
 *
 * This module holds the content-agnostic state and its pure transitions: the rows,
 * recording a row's result, the summary line, and what a hidden roll shows the
 * players. Foundry-free so it is directly unit-testable; the chat side lives in
 * `actions/party-roll-actions.ts`.
 */

import type { OpposingTest } from './opposed-test.ts';

/** The test the GM calls for: a skill (optionally one specialisation of it) or a characteristic. */
export interface PartyRollTest extends OpposingTest {
    /** The specialisation of a specialist skill ("Imperium" for Common Lore), or '' for none. */
    readonly specialisation: string;
}

/** One modifier on a row's target, with where it came from (the hover rows on the card). */
export interface PartyRollComponent {
    readonly label: string;
    readonly value: number;
    readonly source: string;
}

/** What a character rolled. */
export interface PartyRollResult {
    readonly roll: number;
    readonly target: number;
    readonly success: boolean;
    readonly dos: number;
    readonly dof: number;
    /** The tested value before modifiers (the skill or characteristic). */
    readonly base: number;
    readonly components: readonly PartyRollComponent[];
}

/** One character's row. `result` is null until they roll; `rolled` alone is what a hidden roll shows the players. */
export interface PartyRollRow {
    readonly actorUuid: string;
    readonly name: string;
    readonly rolled: boolean;
    readonly result: PartyRollResult | null;
}

/** A party roll as the card carries it. */
export interface PartyRollState {
    readonly id: string;
    readonly test: PartyRollTest;
    /** The difficulty key (`WH40K.difficulties`), preset on each roller's dialog. */
    readonly difficulty: string;
    /** Whether the players see only that a row was rolled; the GM's copy carries the results. */
    readonly hidden: boolean;
    readonly rows: readonly PartyRollRow[];
}

/** A participant, as the request names them. */
export interface PartyRollParticipant {
    readonly actorUuid: string;
    readonly name: string;
}

/** Someone the GM may call on, as the request dialog lists them. */
export interface PartyRollCandidate extends PartyRollParticipant {
    /** A token the GM has selected. */
    readonly controlled: boolean;
    /** A player character: an actor a player owns. */
    readonly playerCharacter: boolean;
    /** A player character with a linked token on the viewed scene. */
    readonly onScene: boolean;
}

/**
 * Who a party roll calls on by default: the selected tokens when the GM has selected
 * any; else the player characters with a linked token on the scene; else every player
 * character.
 */
export function defaultPartyRollParticipants(candidates: readonly PartyRollCandidate[]): string[] {
    const pick = (keep: (candidate: PartyRollCandidate) => boolean): string[] => candidates.filter(keep).map((candidate) => candidate.actorUuid);
    const controlled = pick((candidate) => candidate.controlled);
    if (controlled.length > 0) return controlled;
    const onScene = pick((candidate) => candidate.playerCharacter && candidate.onScene);
    if (onScene.length > 0) return onScene;
    return pick((candidate) => candidate.playerCharacter);
}

/** A new party roll with an empty row per participant, in the order given and without duplicates. */
export function createPartyRoll(
    id: string,
    test: PartyRollTest,
    difficulty: string,
    hidden: boolean,
    participants: readonly PartyRollParticipant[],
): PartyRollState {
    const seen = new Set<string>();
    const rows: PartyRollRow[] = [];
    for (const participant of participants) {
        if (seen.has(participant.actorUuid)) continue;
        seen.add(participant.actorUuid);
        rows.push({ actorUuid: participant.actorUuid, name: participant.name, rolled: false, result: null });
    }
    return { id, test, difficulty, hidden, rows };
}

/** The row for a character, or null when they are not part of the roll. */
export function partyRollRow(state: PartyRollState, actorUuid: string): PartyRollRow | null {
    return state.rows.find((row) => row.actorUuid === actorUuid) ?? null;
}

/**
 * Record a character's result. A row that is missing or already rolled is left as it
 * is (each character rolls once), and the state is returned unchanged.
 */
export function recordPartyRollResult(state: PartyRollState, actorUuid: string, result: PartyRollResult): PartyRollState {
    const row = partyRollRow(state, actorUuid);
    if (row === null || row.rolled) return state;
    return {
        ...state,
        rows: state.rows.map((candidate) => (candidate.actorUuid === actorUuid ? { ...candidate, rolled: true, result } : candidate)),
    };
}

/** What a hidden roll shows the players: each row's name and whether it has rolled, never the result. */
export function partyRollPublicView(state: PartyRollState): PartyRollState {
    if (!state.hidden) return state;
    return { ...state, rows: state.rows.map((row) => ({ ...row, result: null })) };
}

/** The collapsed summary line: how many have rolled, how many passed, and the best success. */
export interface PartyRollSummary {
    readonly total: number;
    readonly rolled: number;
    readonly passed: number;
    /** The success with the most degrees (ties to the lower roll), or null when nobody has passed or the results are hidden. */
    readonly best: { readonly name: string; readonly dos: number } | null;
    readonly complete: boolean;
}

export function partyRollSummary(state: PartyRollState): PartyRollSummary {
    let passed = 0;
    let best: { name: string; dos: number; roll: number } | null = null;
    for (const row of state.rows) {
        const result = row.result;
        if (result === null || !result.success) continue;
        passed += 1;
        if (best === null || result.dos > best.dos || (result.dos === best.dos && result.roll < best.roll)) {
            best = { name: row.name, dos: result.dos, roll: result.roll };
        }
    }
    const rolled = state.rows.filter((row) => row.rolled).length;
    return {
        total: state.rows.length,
        rolled,
        passed,
        best: best === null ? null : { name: best.name, dos: best.dos },
        complete: rolled === state.rows.length,
    };
}

// eslint-disable-next-line no-restricted-syntax -- boundary: Foundry ChatMessage flags are an untyped JSON bag
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// eslint-disable-next-line no-restricted-syntax -- boundary: Foundry ChatMessage flags are an untyped JSON bag
function readComponent(value: unknown): PartyRollComponent | null {
    if (!isRecord(value)) return null;
    const { label, value: amount, source } = value;
    if (typeof label !== 'string' || typeof amount !== 'number') return null;
    return { label, value: amount, source: typeof source === 'string' ? source : '' };
}

// eslint-disable-next-line no-restricted-syntax -- boundary: Foundry ChatMessage flags are an untyped JSON bag
export function readPartyRollResult(value: unknown): PartyRollResult | null {
    if (!isRecord(value)) return null;
    const { roll, target, success, dos, dof, base, components } = value;
    if (typeof roll !== 'number' || typeof target !== 'number' || typeof success !== 'boolean' || typeof dos !== 'number' || typeof dof !== 'number') {
        return null;
    }
    const rows = Array.isArray(components) ? components.map(readComponent).filter((row): row is PartyRollComponent => row !== null) : [];
    return { roll, target, success, dos, dof, base: typeof base === 'number' ? base : target, components: rows };
}

// eslint-disable-next-line no-restricted-syntax -- boundary: Foundry ChatMessage flags are an untyped JSON bag
function readRow(value: unknown): PartyRollRow | null {
    if (!isRecord(value)) return null;
    const { actorUuid, name, rolled, result } = value;
    if (typeof actorUuid !== 'string' || actorUuid === '') return null;
    const parsed = readPartyRollResult(result);
    return { actorUuid, name: typeof name === 'string' ? name : '', rolled: rolled === true || parsed !== null, result: parsed };
}

/**
 * The party roll a message carries, or null when the flag is absent or malformed.
 * @param flag  `message.flags['wh40k-rpg'].partyRoll`.
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: Foundry ChatMessage flags are an untyped JSON bag
export function readPartyRoll(flag: unknown): PartyRollState | null {
    if (!isRecord(flag)) return null;
    const { id, test, difficulty, hidden, rows } = flag;
    if (typeof id !== 'string' || typeof difficulty !== 'string' || !isRecord(test) || !Array.isArray(rows)) return null;
    const { kind, key, specialisation } = test;
    if ((kind !== 'skill' && kind !== 'characteristic') || typeof key !== 'string' || key === '') return null;
    return {
        id,
        difficulty,
        hidden: hidden === true,
        test: { kind, key, specialisation: typeof specialisation === 'string' ? specialisation : '' },
        rows: rows.map(readRow).filter((row): row is PartyRollRow => row !== null),
    };
}
