/**
 * @file This turn's moves, kept so one can be undone (#768). Each move records where it
 * started, how far it went and what had been declared before it; undoing back to a position
 * drops that move and every later one, and gives back the actions they spent.
 *
 * Pure: `movement-enforcement.ts` keeps the list on the combatant.
 */

import type { DeclaredMove } from './move-declaration.ts';
import type { FlagValue } from './scene-mechanisms.ts';

/** One move this turn. */
export interface TurnMove {
    /** Where the token stood before it. */
    readonly x: number;
    readonly y: number;
    readonly metres: number;
    /** The turn's declaration before it. */
    readonly before: DeclaredMove;
}

const DECLARED: readonly DeclaredMove[] = ['none', 'half', 'twoHalves', 'full', 'run', 'disengage'];

/** A stored declaration, or 'none' when it is not one. */
export function parseDeclaredMove(raw: FlagValue): DeclaredMove {
    return DECLARED.find((declared) => declared === raw) ?? 'none';
}

/** This turn's moves from their combatant flag; malformed entries are dropped. */
export function parseTurnMoves(raw: FlagValue): TurnMove[] {
    if (!Array.isArray(raw)) return [];
    return (raw as readonly FlagValue[]).flatMap((entry) => {
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return [];
        const { x, y, metres, before } = entry as { readonly [field: string]: FlagValue };
        if (typeof x !== 'number' || typeof y !== 'number' || typeof metres !== 'number') return [];
        return [{ x, y, metres, before: parseDeclaredMove(before) }];
    });
}

/** Metres moved this turn. */
export function movedMetres(moves: readonly TurnMove[]): number {
    return moves.reduce((sum, move) => sum + move.metres, 0);
}

/** The actions a declaration has spent on moving (Disengage is paid for as its own action). */
function actionsOf(declared: DeclaredMove): Array<'half' | 'full'> {
    if (declared === 'half') return ['half'];
    if (declared === 'twoHalves') return ['half', 'half'];
    return declared === 'full' || declared === 'run' ? ['full'] : [];
}

/** What undoing to `to` leaves: the moves kept, the declaration restored, and the actions given back. */
export interface UndoneMoves {
    readonly moves: readonly TurnMove[];
    readonly declared: DeclaredMove;
    readonly refund: ReadonlyArray<'half' | 'full'>;
}

/** Undo back to position `to`; null when no move this turn started there. */
export function undoMoves(moves: readonly TurnMove[], declared: DeclaredMove, to: { readonly x: number; readonly y: number }): UndoneMoves | null {
    const index = moves.findLastIndex((move) => move.x === to.x && move.y === to.y);
    const undone = moves.at(index);
    if (index < 0 || undone === undefined) return null;
    return { moves: moves.slice(0, index), declared: undone.before, refund: actionsOf(declared).slice(actionsOf(undone.before).length) };
}

/** Whether this turn held a Move action (a Half or Full Move, not a Run or a Disengage). */
export function tookMoveAction(declared: DeclaredMove, moves: readonly TurnMove[], declarationsAsked: boolean): boolean {
    if (declared === 'half' || declared === 'twoHalves' || declared === 'full') return true;
    // Where moves are not asked for their action, any move is taken as one.
    return !declarationsAsked && declared === 'none' && moves.length > 0;
}
