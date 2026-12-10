/**
 * Structured vs narrative time (#772). A running (started) combat is structured
 * time; everything else is narrative time. Rules that change between the two —
 * DH2's fatigue halving is the first — read this one predicate.
 */

/** The `game` surface this reads; absent under unit tests. */
interface CombatGlobal {
    game?: { combat?: { started?: boolean } | null };
}

/** Whether the game is in structured time: a combat has been started. */
export function isStructuredTime(): boolean {
    // eslint-disable-next-line no-restricted-syntax -- boundary: `game` is the Foundry runtime global (game.combat); absent under unit tests
    return (globalThis as CombatGlobal).game?.combat?.started === true;
}
