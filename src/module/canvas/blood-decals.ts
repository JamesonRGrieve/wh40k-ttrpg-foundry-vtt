/**
 * @file Ground blood decals (#790). When a token takes Critical Damage or gains
 * Blood Loss, and at each of its turns while Blood Loss lasts, the active GM's
 * client drops a blood splat on the ground under it as a scene Drawing: it stays
 * where it fell when the token moves or dies, sits under the tokens, and is
 * deleted like any drawing. A world setting turns it off; a GM tool in the WH40K
 * toolbar clears the scene's decals.
 *
 * Every connected client sees the triggering hooks; only the world writer
 * (`isWorldWriter`) creates the decal, so it falls once.
 */

import { SYSTEM_ID } from '../constants.ts';
import { t } from '../i18n/t.ts';
import { BLOOD_DECAL_FLAG, type BloodDecalDrawing, bloodDecalData, criticalDamageRose, type DecalSource, hasBloodLoss } from '../rules/blood-decal.ts';
import { hooksOn } from '../utils/hooks-on.ts';
import { isWorldWriter } from '../utils/world-writer.ts';
import { WH40KSettings } from '../wh40k-rpg-settings.ts';

/** The update option the initiating client stashes an actor's Critical Damage in before the update. */
const CRITICAL_BEFORE_OPTION = 'wh40kCriticalBefore';

/** A token on a scene, as a decal reads it. */
interface DecalToken {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly elevation: number;
    readonly parent: Scene.Implementation | null;
}

/** The actor surface the hooks read. */
interface BleedingActor {
    readonly uuid: string;
    readonly isToken: boolean;
    readonly token: DecalToken | null;
    readonly statuses: ReadonlySet<string>;
    readonly system: { readonly wounds?: { readonly critical?: number }; readonly bio?: { readonly bloodColour?: string } };
    getActiveTokens: (linked: boolean, document: true) => DecalToken[];
}

/** The update options the critical-damage hooks pass along. */
interface CriticalUpdateOptions {
    [CRITICAL_BEFORE_OPTION]?: number;
}

/** The tokens an actor bleeds under: its own token when unlinked, else every active token on a scene. */
function tokensOf(actor: BleedingActor): DecalToken[] {
    if (actor.isToken) return actor.token === null ? [] : [actor.token];
    return actor.getActiveTokens(true, true);
}

/** A token's scene level (V14), or null on a scene without levels. */
function levelOf(token: DecalToken): string | null {
    // eslint-disable-next-line no-restricted-syntax -- boundary: foundry.utils.getProperty returns unknown; TokenDocument#level (V14) is absent from fvtt-types
    const level: unknown = foundry.utils.getProperty(token, 'level');
    return typeof level === 'string' && level !== '' ? level : null;
}

/** Where a decal falls under a token. */
function decalSource(actor: BleedingActor, token: DecalToken, gridSize: number): DecalSource {
    const width = token.width * gridSize;
    const height = token.height * gridSize;
    return {
        placement: { centerX: token.x + width / 2, centerY: token.y + height / 2, footprint: Math.min(width, height) },
        level: levelOf(token),
        elevation: token.elevation,
        actorUuid: actor.uuid,
        colour: actor.system.bio?.bloodColour ?? '',
    };
}

/** Drop a decal under each of the actor's tokens (world writer only, setting on). */
async function bleed(actor: BleedingActor): Promise<void> {
    if (!isWorldWriter() || !WH40KSettings.bloodDecalsEnabled()) return;
    for (const token of tokensOf(actor)) {
        const scene = token.parent;
        if (scene === null) continue;
        const data: BloodDecalDrawing = bloodDecalData(decalSource(actor, token, scene.grid.size), Math.floor(Math.random() * 0xffffffff), SYSTEM_ID);
        // eslint-disable-next-line no-restricted-syntax, no-await-in-loop -- boundary: Scene.createEmbeddedDocuments('Drawing') takes Foundry's untyped create data; bloodDecalData builds it. One decal per token, in turn.
        await scene.createEmbeddedDocuments('Drawing', [data as never]);
    }
}

/** The blood decals on a scene. */
function decalsOn(scene: Scene.Implementation): string[] {
    return scene.drawings.filter((drawing) => foundry.utils.hasProperty(drawing.flags, `${SYSTEM_ID}.${BLOOD_DECAL_FLAG}`)).map((drawing) => drawing.id ?? '');
}

/** Delete every blood decal on the viewed scene (GM). */
async function clearDecals(): Promise<void> {
    const scene = canvas.scene;
    if (scene === null) return;
    const ids = decalsOn(scene).filter((id) => id !== '');
    if (ids.length > 0) await scene.deleteEmbeddedDocuments('Drawing', ids);
    ui.notifications.info(t('WH40K.BloodDecals.Cleared', { count: ids.length }));
}

/** Register the hooks that drop blood decals, and the GM's clear tool. Call once at init. */
export function registerBloodDecals(): void {
    // The client making the update remembers the Critical Damage it replaces; every client is handed the options.
    hooksOn('preUpdateActor', (actor: BleedingActor, changes: object, options: CriticalUpdateOptions) => {
        if (!foundry.utils.hasProperty(changes, 'system.wounds.critical')) return;
        const before = actor.system.wounds?.critical;
        if (before !== undefined) options[CRITICAL_BEFORE_OPTION] = before;
    });
    hooksOn('updateActor', (actor: BleedingActor, _changes: object, options: CriticalUpdateOptions) => {
        if (criticalDamageRose(options[CRITICAL_BEFORE_OPTION], actor.system.wounds?.critical)) void bleed(actor);
    });
    hooksOn('createActiveEffect', (effect: { readonly statuses: ReadonlySet<string>; readonly parent: BleedingActor | null }) => {
        if (effect.parent !== null && hasBloodLoss(effect.statuses)) void bleed(effect.parent);
    });
    hooksOn('combatTurnChange', (combat: { readonly combatant: { readonly actor: BleedingActor | null } | null }) => {
        const actor = combat.combatant?.actor ?? null;
        if (actor !== null && hasBloodLoss(actor.statuses)) void bleed(actor);
    });
    hooksOn('getSceneControlButtons', (controls: Record<string, foundry.applications.ui.SceneControls.Control>) => {
        if (!game.user.isGM || !('wh40k' in controls)) return;
        const group = controls['wh40k'];
        group.tools['clearBloodDecals'] = {
            name: 'clearBloodDecals',
            title: 'WH40K.SceneControls.ClearBloodDecals',
            icon: 'fa-solid fa-droplet-slash',
            visible: true,
            button: true,
            onChange: () => {
                void clearDecals();
            },
            order: Object.keys(group.tools).length,
        };
    });
}
