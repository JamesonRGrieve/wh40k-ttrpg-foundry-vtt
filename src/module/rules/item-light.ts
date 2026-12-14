/**
 * Token light from item data (#784).
 *
 * A glow-globe, stablight, lantern or welding torch declares the light it sheds
 * as structured `modifiers.light` profiles authored in the compendium `_source`
 * (Direction #7). An item may carry several profiles (a combined glow-globe /
 * stablight document carries one per device); the bearer picks one with
 * `system.state.lightProfile` and switches it on with `system.state.activated`.
 * This module folds an actor's lit items into the token `light` update. No item
 * name, type or radius is held here: radii are metres on the item, converted to
 * the scene's units at the moment of the update.
 */

import { metresToSceneUnits } from '../utils/token-footprint.ts';

/** One authored light profile (`modifiers.light[]`). */
export interface LightProfile {
    /** The profile's display name, authored with the content ("Glow-globe", "Stablight"). */
    name: string;
    /** Dim radius in metres. */
    dim: number;
    /** Bright radius in metres. */
    bright: number;
    /** Emission angle in degrees; 360 is a full circle, less is a cone. */
    angle: number;
    /** A CSS hex colour, or `''` for the scene's default light colour. */
    color: string;
    /** A Foundry light-animation id, or `''` for none. */
    animation: string;
}

/** The facts about one owned item the resolver reads. */
export interface LightBearer {
    profiles: readonly LightProfile[];
    activated: boolean;
    /** Index into `profiles` of the profile the bearer has chosen. */
    profile: number;
}

/** The slice of an owned item's system data a light hook lives on. */
interface LightCarryingSystem {
    modifiers: { light: readonly LightProfile[] };
    state: { activated: boolean; lightProfile?: number; equipped?: boolean };
}

/** Does this item system carry both the `modifiers.light` channel and the activation state? */
function carriesLight(system: object): system is LightCarryingSystem {
    if (!('modifiers' in system) || !('state' in system)) return false;
    const { modifiers, state } = system;
    if (typeof modifiers !== 'object' || modifiers === null || !('light' in modifiers) || !Array.isArray(modifiers.light)) return false;
    return typeof state === 'object' && state !== null && 'activated' in state;
}

/**
 * The light bearers among an actor's owned items: every item that authors at
 * least one light profile, lit or not.
 * @param items  The actor's owned items.
 */
export function lightBearersOf(items: Iterable<{ system: object }>): LightBearer[] {
    const bearers: LightBearer[] = [];
    for (const item of items) {
        const system = item.system;
        if (!carriesLight(system) || system.modifiers.light.length === 0) continue;
        bearers.push({ profiles: system.modifiers.light, activated: system.state.activated, profile: system.state.lightProfile ?? 0 });
    }
    return bearers;
}

/** Whether an item system authors any light profile (the light button shows only then). */
export function hasLight(system: object): boolean {
    return carriesLight(system) && system.modifiers.light.length > 0;
}

/**
 * The state one press of an item's light button moves it to: off → its first
 * profile → each later profile → off. `null` when the item authors no light.
 * @param system  The item's system data.
 */
export function nextLightState(system: object): { activated: boolean; profile: number; equip: boolean } | null {
    if (!carriesLight(system) || system.modifiers.light.length === 0) return null;
    // Lighting a lamp takes it in hand: an unequipped lamp is equipped as it is lit.
    if (!system.state.activated) return { activated: true, profile: 0, equip: system.state.equipped === false };
    const next = (system.state.lightProfile ?? 0) + 1;
    return next < system.modifiers.light.length ? { activated: true, profile: next, equip: false } : { activated: false, profile: 0, equip: false };
}

/**
 * Whether an update puts a lit lamp down: it unequips an item whose light is on.
 * Unequipping puts the light out, as dropping or giving it away does.
 * @param system   The item's system data after the update.
 * @param changed  The update's changes.
 */
export function unequipsLitLamp(system: object, changed: object): boolean {
    if (!carriesLight(system) || system.modifiers.light.length === 0 || !system.state.activated) return false;
    if (!('system' in changed) || typeof changed.system !== 'object' || changed.system === null) return false;
    const state = 'state' in changed.system ? changed.system.state : null;
    return typeof state === 'object' && state !== null && 'equipped' in state && state.equipped === false;
}

/** The profile a bearer has chosen, falling back to its first when the index is out of range. */
export function chosenProfile(bearer: LightBearer): LightProfile | null {
    return bearer.profiles.at(bearer.profile) ?? bearer.profiles.at(0) ?? null;
}

/**
 * The single light a token sheds: the widest-reaching chosen profile among the
 * lit bearers, or `null` when none is lit. A token holds one light source, so two
 * lit lamps do not add up; the stronger one shows. Pure: the caller walks the items.
 * @param bearers  From {@link lightBearersOf}.
 */
export function resolveLight(bearers: Iterable<LightBearer>): LightProfile | null {
    let best: LightProfile | null = null;
    for (const bearer of bearers) {
        if (!bearer.activated) continue;
        const profile = chosenProfile(bearer);
        if (profile === null) continue;
        if (best === null || profile.dim > best.dim || (profile.dim === best.dim && profile.bright > best.bright)) best = profile;
    }
    return best;
}

/** The token `light` fields this rule owns, as a nested token update. */
export interface TokenLightUpdate {
    light: { dim: number; bright: number; angle: number; color: string | null; animation: { type: string | null } };
}

/**
 * The token update for a resolved light, in the scene's units. With no lit item
 * the token goes dark: both radii 0, a full circle, no colour or animation.
 * @param light  From {@link resolveLight}.
 * @param units  The scene's `grid.units` label.
 */
export function tokenLightUpdate(light: LightProfile | null, units: string | null | undefined): TokenLightUpdate {
    if (light === null) return { light: { dim: 0, bright: 0, angle: 360, color: null, animation: { type: null } } };
    return {
        light: {
            dim: metresToSceneUnits(light.dim, units),
            bright: metresToSceneUnits(light.bright, units),
            angle: light.angle,
            color: light.color === '' ? null : light.color,
            animation: { type: light.animation === '' ? null : light.animation },
        },
    };
}
