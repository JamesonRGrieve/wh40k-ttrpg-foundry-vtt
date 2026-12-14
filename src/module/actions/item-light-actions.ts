/**
 * @file Lights the bearer's tokens from their lit items (#784). The plan is
 * `rules/item-light.ts`; this applies it. Switching a light on or off, choosing a
 * profile, or gaining or losing a lit item re-lights every token of the bearer;
 * unequipping, dropping or giving away a lit lamp puts it out.
 * Only the active GM writes, so a change is applied once.
 */

import { hasLight, lightBearersOf, nextLightState, resolveLight, tokenLightUpdate, unequipsLitLamp } from '../rules/item-light.ts';
import { hooksOn } from '../utils/hooks-on.ts';

/** Every token the actor's light shows on: its own synthetic token, or every token linked to it in the world. */
function tokensOf(actor: Actor.Implementation): TokenDocument.Implementation[] {
    if (actor.isToken) return actor.token === null ? [] : [actor.token];
    const tokens: TokenDocument.Implementation[] = [];
    for (const scene of game.scenes) {
        for (const token of scene.tokens) {
            if (token.actorLink && token.actorId === actor.id) tokens.push(token);
        }
    }
    return tokens;
}

/** Re-light every token of an actor from its lit items. */
async function syncTokenLight(actor: Actor.Implementation): Promise<void> {
    const light = resolveLight(lightBearersOf(actor.items));
    await Promise.all(tokensOf(actor).map(async (token) => token.update(tokenLightUpdate(light, token.parent?.grid.units))));
}

/**
 * Step an item's light: off, then each of its profiles in turn, then off again.
 * One button serves a single lamp and a combined glow-globe/stablight alike.
 */
export async function cycleItemLight(item: Item.Implementation): Promise<void> {
    const next = nextLightState(item.system);
    if (next === null) return;
    const state = next.equip
        ? { activated: next.activated, lightProfile: next.profile, equipped: true }
        : { activated: next.activated, lightProfile: next.profile };
    await item.update({ system: { state } });
}

/** Whether this client writes for the world: the active GM, exactly once. */
function isWorldWriter(): boolean {
    return game.users.activeGM?.isSelf === true;
}

/** Whether an update's changes touch an item's light: its activation, chosen profile or profiles. */
function changesLight(changed: object): boolean {
    if (!('system' in changed)) return false;
    const system = changed.system;
    if (typeof system !== 'object' || system === null) return false;
    if ('state' in system && typeof system.state === 'object' && system.state !== null) {
        if ('activated' in system.state || 'lightProfile' in system.state) return true;
    }
    return 'modifiers' in system && typeof system.modifiers === 'object' && system.modifiers !== null && 'light' in system.modifiers;
}

/** Re-light the tokens of the actor that owns a light-bearing item. */
function relight(item: Item.Implementation): void {
    if (!isWorldWriter() || !hasLight(item.system)) return;
    const actor = item.actor;
    if (actor !== null) void syncTokenLight(actor);
}

/**
 * Keep every bearer's tokens lit from its items (#784): switching a light, choosing
 * a profile, or gaining or losing a light-bearing item re-lights the bearer's tokens.
 */
export function registerItemLightSync(): void {
    hooksOn('updateItem', (item: Item.Implementation, changed: object) => {
        // Unequipping a lit lamp puts it out; that write re-lights the tokens in turn.
        if (isWorldWriter() && unequipsLitLamp(item.system, changed)) {
            void item.update({ system: { state: { activated: false } } });
            return;
        }
        if (changesLight(changed)) relight(item);
    });
    hooksOn('createItem', (item: Item.Implementation) => relight(item));
    hooksOn('deleteItem', (item: Item.Implementation) => relight(item));
}
