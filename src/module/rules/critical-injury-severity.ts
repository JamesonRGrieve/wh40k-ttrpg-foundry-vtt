/**
 * The severity levels a critical injury's sheet edits (#734).
 *
 * An injury stores one effect per severity level it defines. The sheet edits
 * each stored level and offers the next one after the highest, so an author can
 * add a level without editing JSON. Content-agnostic: no fixed level count.
 */
export function editableSeverities(stored: readonly number[]): number[] {
    const levels = [...new Set(stored.filter((level) => Number.isInteger(level) && level > 0))].sort((a, b) => a - b);
    return [...levels, (levels.at(-1) ?? 0) + 1];
}

/**
 * The Critical damage an actor carries after critical injuries are removed (#792).
 *
 * An injury's severity is the actor's Critical damage when it was taken, so the
 * worst injury left still accounts for that much. Removing injuries lowers
 * Critical damage to the worst remaining severity (0 when none remain), but only
 * when a removed injury was at least as severe as every one left; it never raises
 * it. Content-agnostic: severities are whatever the injuries store.
 * @param current    The actor's Critical damage now.
 * @param removed    Severities of the injuries just removed.
 * @param remaining  Severities of the injuries still on the actor.
 */
export function criticalDamageAfterInjuryRemoval(current: number, removed: readonly number[], remaining: readonly number[]): number {
    const valid = (level: number): boolean => Number.isFinite(level) && level > 0;
    const worstRemoved = Math.max(0, ...removed.filter(valid));
    const worstRemaining = Math.max(0, ...remaining.filter(valid));
    if (worstRemoved === 0 || worstRemoved < worstRemaining) return current;
    return Math.max(0, Math.min(current, worstRemaining));
}
