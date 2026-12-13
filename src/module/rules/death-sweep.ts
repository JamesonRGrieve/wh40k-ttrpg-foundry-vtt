/**
 * @file What death ends (#771). When an actor gains the `dead` status, every effect
 * that needs a living subject stops: a corpse is not Fatigued, Stunned, Pinned or
 * Poisoned, and a buff or psychic effect on it lapses. Effects that act on the body
 * or the area (On Fire, a lost limb, vacuum) carry on.
 *
 * Which conditions survive is DATA: the condition document's `system.survivesDeath`
 * (Direction #7), read through the catalog. Nothing here names a condition.
 *
 * The ended effects are kept on the `dead` effect (its {@link ENDED_BY_DEATH_FLAG}
 * flag), so removing the dead status (a GM's revive) restores them.
 *
 * A LEAF: pure decisions over a narrow view of the effects, no Foundry globals.
 */

/** The flag on the `dead` effect holding the effects its death ended. */
export const ENDED_BY_DEATH_FLAG = 'endedByDeath';

/** An effect on a dying actor, as far as death's sweep reads it. */
export interface DeathSweepEffect {
    readonly id: string;
    readonly name: string;
    /** The effect's status ids. */
    readonly statuses: ReadonlySet<string>;
    /** True for an effect an owned item carries onto its bearer (armour, a talent): part of the body's kit, never swept. */
    readonly fromItem: boolean;
    /** True for an effect with a duration (a buff, a psychic power's effect). */
    readonly temporary: boolean;
}

/**
 * Whether a status survives death: true or false for a catalog condition, null for a
 * status the catalog doesn't know (left as it is, since nothing says it needs a living subject).
 */
export type SurvivesDeath = (status: string) => boolean | null;

/**
 * Whether death ends one effect.
 * - The death marker itself, and anything an owned item carries, stay.
 * - An effect with a condition that survives death stays (a burning corpse keeps burning).
 * - An effect with a condition that doesn't survive death ends.
 * - An effect with no known condition ends only when it is temporary: a buff or a
 *   psychic effect lapses; a permanent marker the system doesn't recognise stays.
 */
export function endsWithDeath(effect: DeathSweepEffect, deadStatus: string, survivesDeath: SurvivesDeath): boolean {
    if (effect.statuses.has(deadStatus) || effect.fromItem) return false;
    let knownCondition = false;
    for (const status of effect.statuses) {
        const survives = survivesDeath(status);
        if (survives === true) return false;
        if (survives === false) knownCondition = true;
    }
    return knownCondition || effect.temporary;
}

/**
 * The effects death ends, in their order on the actor.
 * @param effects       The dying actor's effects.
 * @param deadStatus    The dead status id.
 * @param survivesDeath The catalog's answer per status.
 */
export function effectsEndedByDeath<T extends DeathSweepEffect>(effects: Iterable<T>, deadStatus: string, survivesDeath: SurvivesDeath): T[] {
    return [...effects].filter((effect) => endsWithDeath(effect, deadStatus, survivesDeath));
}
