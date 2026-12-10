/**
 * Re-derive fatigued actors when the game moves between structured and narrative
 * time (#772). DH2's fatigue halving applies only while a combat runs, so a
 * fatigued actor's characteristics change the moment a combat starts or ends —
 * nothing on the actor itself changed, so Foundry would not re-prepare it.
 */

import { hooksOn } from '../utils/hooks-on.ts';

/** The slice of an actor this pass reads and refreshes. */
export interface RefreshableActor {
    system: { fatigue?: { value: number } | undefined };
    reset: () => void;
    sheet?: { rendered: boolean; render: () => Promise<object> } | null;
}

/** The actors a time switch affects: those carrying any fatigue, each once. */
export function fatiguedActors(actors: Iterable<RefreshableActor | null | undefined>): RefreshableActor[] {
    const seen = new Set<RefreshableActor>();
    for (const actor of actors) {
        if (actor === null || actor === undefined || seen.has(actor)) continue;
        if ((actor.system.fatigue?.value ?? 0) > 0) seen.add(actor);
    }
    return [...seen];
}

/** Re-prepare each fatigued actor (world and unlinked token actors) and redraw its open sheet. */
function refreshFatiguedActors(): void {
    // eslint-disable-next-line no-restricted-syntax -- boundary: game.actors.contents is typed loosely by fvtt-types; narrowed to the surface this pass touches
    const world = game.actors.contents as unknown as RefreshableActor[];
    // eslint-disable-next-line no-restricted-syntax -- boundary: canvas.tokens.placeables is the framework token layer; each placeable's `.actor` is its synthetic (unlinked) or world actor
    const tokens = (canvas.tokens?.placeables ?? []).map((token) => token.actor as unknown as RefreshableActor | null);
    for (const actor of fatiguedActors([...world, ...tokens])) {
        actor.reset();
        if (actor.sheet?.rendered === true) void actor.sheet.render();
    }
}

/** The part of a combat update that can move the game between narrative and structured time. */
export interface CombatTimeChange {
    active?: boolean | undefined;
    round?: number | null | undefined;
}

/**
 * Whether a combat update can switch structured time on or off: a change of round (a combat
 * starts when its round leaves 0, and is reset when it returns there) or of which combat is
 * active. Foundry's `combatStart` hook is no signal: it fires before the update that sets
 * round 1, while the combat still reads as not started.
 */
export function changesStructuredTime(changed: CombatTimeChange): boolean {
    return 'active' in changed || 'round' in changed;
}

/** Refresh when a combat starts or resets (its round changes), changes which combat is active, or ends. */
export function registerStructuredTimeRefresh(): void {
    hooksOn('deleteCombat', refreshFatiguedActors);
    hooksOn('updateCombat', (_combat: Combat, changed: CombatTimeChange) => {
        if (changesStructuredTime(changed)) refreshFatiguedActors();
    });
}
