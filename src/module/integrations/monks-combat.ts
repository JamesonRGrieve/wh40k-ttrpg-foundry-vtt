/**
 * @file Monk's modules that act on wounds, statuses and defeat, made to read this
 * system's actors. Our own code against the modules' public surface; every part is a
 * no-op when its module is absent.
 *
 * - Monk's Combat Details marks a combatant defeated from `system.attributes.hp.value`,
 *   a path no actor here has. Its own check is called with our Wounds instead.
 * - Monk's Bloodsplats spares only the actor type `character` from being drawn as a
 *   splat. Player characters here are `<line>-character`, so they are spared by type,
 *   and a splat takes the colour set on the actor's Biography.
 * - Monk's Little Details clears statuses through `Token#toggleEffect`, which Foundry
 *   V14 removed.
 */

import { isCharacterActorType } from '../documents/actor-types.ts';
import { hooksOn } from '../utils/hooks-on.ts';
import { moduleSetting } from '../utils/module-setting.ts';
import { isWorldWriter } from '../utils/world-writer.ts';

const COMBAT_DETAILS_ID = 'monks-combat-details';
const LITTLE_DETAILS_ID = 'monks-little-details';

/** The wounds an actor stores. */
export interface WoundsLike {
    readonly value?: number | undefined;
    readonly critical?: number | undefined;
}

/** The actor surface Combat Details is handed. */
interface WoundedActor {
    readonly system: { readonly wounds?: WoundsLike | undefined };
    readonly token: object | null;
}

/** An `updateActor` delta, as far as wounds go. */
interface WoundsDelta {
    readonly system?: { readonly wounds?: WoundsLike | undefined } | undefined;
}

/**
 * The hit points Combat Details should judge. Its `…-zero` choices ask for exactly 0
 * and its `…-negative` ones for less than 0. Wounds here stop at 0 and the excess is
 * Critical Damage, so below zero is the Critical Damage taken.
 */
export function combatDetailsHitPoints(wounds: WoundsLike, choice: string): number | undefined {
    if (wounds.value === undefined) return undefined;
    if (!choice.endsWith('negative') || wounds.value > 0) return wounds.value;
    const critical = wounds.critical ?? 0;
    return critical > 0 ? -critical : 0;
}

/** Let Combat Details judge an actor whose Wounds or Critical Damage changed. */
export function judgeDefeated(actor: WoundedActor, delta: WoundsDelta): void {
    const changed = delta.system?.wounds;
    const wounds = actor.system.wounds;
    if (wounds === undefined || (changed?.value === undefined && changed?.critical === undefined) || !isWorldWriter()) return;
    const details = game.MonksCombatDetails;
    if (details?.AutoDefeated === undefined) return;
    const hitPoints = combatDetailsHitPoints(wounds, moduleSetting(COMBAT_DETAILS_ID, 'auto-defeated'));
    void details.AutoDefeated(hitPoints, actor, actor.token);
}

/** The token surface Bloodsplats passes to its own checks. */
export interface SplatToken {
    readonly actor?: { readonly type: string; readonly system: { readonly bio?: { readonly bloodColour?: string } } } | null | undefined;
    readonly document?: { readonly flags?: { readonly 'monks-bloodsplats'?: { readonly 'bloodsplat-colour'?: string } } } | undefined;
}

/** What Bloodsplats draws a splat with. */
export interface SplatBlood {
    type?: string;
    color?: string;
    size?: number;
}

/** The statics of Bloodsplats' class this file wraps. */
export interface BloodsplatsApi {
    isDefeated: (token: SplatToken) => boolean;
    getBloodType: (token: SplatToken) => SplatBlood;
}

/** Spare player characters, and bleed each actor's own colour. A colour set on the token still wins. */
export function adaptBloodsplats(api: BloodsplatsApi): void {
    const isDefeated = api.isDefeated.bind(api);
    const getBloodType = api.getBloodType.bind(api);
    api.isDefeated = (token) => !isCharacterActorType(token.actor?.type ?? '') && isDefeated(token);
    api.getBloodType = (token) => {
        const blood = getBloodType(token);
        const own = token.actor?.system.bio?.bloodColour ?? '';
        const onToken = token.document?.flags?.['monks-bloodsplats']?.['bloodsplat-colour'];
        return own === '' || onToken !== undefined ? blood : { ...blood, color: own };
    };
}

/** A token as `Token#toggleEffect` sees it. */
export interface EffectToken {
    readonly actor: { toggleStatusEffect: (id: string) => Promise<object | boolean | undefined> } | null;
}

/** The token prototype, which has the method only when a module or an older Foundry supplies it. */
export interface EffectTokenPrototype {
    toggleEffect?: (this: EffectToken, effect: { id?: string } | string) => Promise<boolean>;
}

/** Give tokens back the status toggle Little Details' Clear All calls, unless something else has. */
export function restoreToggleEffect(prototype: EffectTokenPrototype): void {
    if (prototype.toggleEffect !== undefined) return;
    prototype.toggleEffect = async function toggleEffect(effect) {
        const id = typeof effect === 'string' ? effect : effect.id;
        if (id === undefined || this.actor === null) return false;
        await this.actor.toggleStatusEffect(id);
        return true;
    };
}

/** Whether a module is installed and on. */
function isActive(id: string): boolean {
    return game.modules.get(id)?.active === true;
}

/** Hook up whichever of these modules is active. Call at `setup`: the modules publish themselves at `init`. */
export function registerMonksCombat(): void {
    if (isActive(COMBAT_DETAILS_ID)) hooksOn('updateActor', judgeDefeated);
    if (game.MonksBloodsplats !== undefined) adaptBloodsplats(game.MonksBloodsplats);
    // The typings still list the method Foundry removed, so the prototype is taken untyped.
    const tokenPrototype: object = CONFIG.Token.objectClass.prototype;
    if (isActive(LITTLE_DETAILS_ID)) restoreToggleEffect(tokenPrototype);
}
