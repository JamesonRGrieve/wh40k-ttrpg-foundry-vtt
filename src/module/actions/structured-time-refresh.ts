/**
 * Re-derive fatigued actors when the game moves between structured and narrative
 * time (#772). DH2's fatigue halving applies only while a combat runs, so a
 * fatigued actor's characteristics change the moment a combat starts or ends —
 * nothing on the actor itself changed, so Foundry would not re-prepare it.
 */

/** The slice of an actor this pass reads and refreshes. */
export interface RefreshableActor {
    system: { fatigue?: { value: number } };
    reset(): void;
    sheet?: { rendered: boolean; render(): unknown } | null;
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
    const world = game.actors.contents as unknown as RefreshableActor[];
    const tokens = (canvas?.tokens?.placeables ?? []).map((token) => token.actor as unknown as RefreshableActor | null);
    for (const actor of fatiguedActors([...world, ...tokens])) {
        actor.reset();
        if (actor.sheet?.rendered === true) void actor.sheet.render();
    }
}

/** Refresh on combat start, combat end, and a change of which combat is active. */
export function registerStructuredTimeRefresh(): void {
    Hooks.on('combatStart', refreshFatiguedActors);
    Hooks.on('deleteCombat', refreshFatiguedActors);
    Hooks.on('updateCombat', (_combat: Combat, changed: { active?: boolean; round?: number }) => {
        if ('active' in changed || changed.round === 0) refreshFatiguedActors();
    });
}
