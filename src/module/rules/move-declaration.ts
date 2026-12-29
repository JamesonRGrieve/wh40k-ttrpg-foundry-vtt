/**
 * Declaring a move in combat (#805).
 *
 * Every line's Move action: a Half Action moves up to the Half Move (AB metres), a
 * Full Action up to the Full Move. Run is its own Full Action, up to the Run Move,
 * declared when the character moves (until its next turn, ranged attacks against it
 * take −20 and melee attacks +20). Disengage is a Full Action that allows a Half Move
 * out of melee.
 *
 * Operator (2026-11-24, 2026-12-28): the first move of a turn asks which action it is:
 * a Half Move when the move is within it, a Full Move or a Run. Full is offered on a short
 * first step too, so a character walking square by square can declare it up front. After a
 * Half Move, moving again offers the other Half Action for a second Half Move.
 *
 * Pure: what the move asks for, given what has been declared and moved this turn.
 */

/** The combatant flag holding the move declared this turn. */
export const DECLARED_MOVE_FLAG = 'moveDeclared';

/** What the character has declared this turn. */
export type DeclaredMove = 'none' | 'half' | 'twoHalves' | 'full' | 'run' | 'disengage';

/** A move action the first-move prompt can offer. */
export type MoveChoice = 'half' | 'full' | 'run';

/** The character's movement rates, in metres. */
export interface MoveRates {
    readonly half: number;
    readonly full: number;
    readonly run: number;
}

/** What a requested move needs. */
export type MovePrompt =
    | { readonly kind: 'allow' }
    | { readonly kind: 'declare'; readonly choices: readonly MoveChoice[] }
    | { readonly kind: 'secondHalf' }
    | { readonly kind: 'refuse'; readonly remaining: number }
    /** The distance is allowed, but the turn's actions left cannot pay for it (#768). */
    | { readonly kind: 'noActions' };

/** How far a declaration lets the character move this turn. */
export function allowanceFor(declared: DeclaredMove, rates: MoveRates): number {
    const allowance: Record<DeclaredMove, number> = {
        none: 0,
        half: rates.half,
        disengage: rates.half,
        twoHalves: rates.half * 2,
        full: rates.full,
        run: rates.run,
    };
    return allowance[declared];
}

const EPSILON = 0.01;

/** Whether the action points left pay for a choice; null when no budget applies. */
function pays(choice: MoveChoice | 'secondHalf', pointsLeft: number | null): boolean {
    return pointsLeft === null || pointsLeft >= (actionCostOf(choice) === 'full' ? 2 : 1);
}

/**
 * How many more metres the character can move this turn, after `moved` under `declared`: what is
 * declared, or the farthest move its actions can still buy (a first move, or a second Half Move).
 */
export function metresLeft(declared: DeclaredMove, moved: number, rates: MoveRates, pointsLeft: number | null = null): number {
    const bought = (['half', 'full', 'run'] as const).filter((choice) => pays(choice, pointsLeft)).map((choice) => rates[choice]);
    let reach = allowanceFor(declared, rates);
    if (declared === 'none') reach = Math.max(0, ...bought);
    if (declared === 'half' && pays('secondHalf', pointsLeft)) reach = rates.half * 2;
    return Math.max(0, reach - moved);
}

/**
 * What a move of `requested` metres needs, after `moved` metres this turn under `declared`.
 * `pointsLeft` is the action points left (a Full is two, a Half one); null when no budget applies.
 */
export function movePrompt(declared: DeclaredMove, moved: number, requested: number, rates: MoveRates, pointsLeft: number | null = null): MovePrompt {
    const total = moved + requested;
    if (declared === 'none') {
        const paid = (['half', 'full', 'run'] as const).filter((choice) => pays(choice, pointsLeft));
        if (paid.length === 0) return { kind: 'noActions' };
        const choices = paid.filter((choice) => total <= rates[choice] + EPSILON);
        return choices.length > 0 ? { kind: 'declare', choices } : { kind: 'refuse', remaining: metresLeft(declared, moved, rates, pointsLeft) };
    }
    if (total <= allowanceFor(declared, rates) + EPSILON) return { kind: 'allow' };
    // After one Half Move, the other Half Action buys a second.
    const second = declared === 'half' && pays('secondHalf', pointsLeft);
    if (second && total <= rates.half * 2 + EPSILON) return { kind: 'secondHalf' };
    const remaining = metresLeft(declared, moved, rates, pointsLeft);
    return declared === 'half' && !second && remaining <= EPSILON ? { kind: 'noActions' } : { kind: 'refuse', remaining };
}

/** The action a choice spends. */
export function actionCostOf(choice: MoveChoice | 'secondHalf'): 'half' | 'full' {
    return choice === 'half' || choice === 'secondHalf' ? 'half' : 'full';
}
