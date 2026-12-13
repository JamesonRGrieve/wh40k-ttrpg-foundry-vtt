/**
 * @file Keeps an actor's Fatigued icons and its fatigue track in step (#773). The
 * plan is `rules/fatigue-icons.ts`; this applies it. Only the active GM writes, and
 * every write carries {@link FATIGUE_SYNC_OPTION}, in its own options object, so the hooks that call these skip
 * the sync's own changes.
 */

import { bearerLine, conditionEffectData } from '../rules/condition-registry.ts';
import { FATIGUE_SYNC_OPTION, FATIGUED_STATUS_ID, type FatigueIcon, fatigueIconPlan } from '../rules/fatigue-icons.ts';
import { hooksOn } from '../utils/hooks-on.ts';

/** An effect, as far as the sync reads it. */
interface SyncedEffect {
    readonly id: string | null;
    readonly statuses: ReadonlySet<string>;
    readonly changes: readonly object[];
}

/** An actor with a fatigue track, as far as the sync touches it. */
interface FatigueBearer {
    readonly system?: object | undefined;
    readonly effects: Iterable<SyncedEffect>;
    update: (data: { 'system.fatigue.value': number }, options: Record<typeof FATIGUE_SYNC_OPTION, boolean>) => Promise<object | undefined>;
    createEmbeddedDocuments: (type: 'ActiveEffect', data: object[], options: Record<typeof FATIGUE_SYNC_OPTION, boolean>) => Promise<object[]>;
    deleteEmbeddedDocuments: (type: 'ActiveEffect', ids: string[], options: Record<typeof FATIGUE_SYNC_OPTION, boolean>) => Promise<object[]>;
}

/**
 * Fresh operation options for one sync write. Foundry writes into the options object a
 * write is given (`parent`, `parentUuid`, `pack`, …), so one shared object carried the
 * icon create's `parentUuid` (the actor's own) into the next `actor.update`, which
 * Foundry then refused as an Actor embedded in an Actor: removing an icon by hand never
 * moved the number (#773).
 */
function syncOptions(): Record<typeof FATIGUE_SYNC_OPTION, boolean> {
    return { [FATIGUE_SYNC_OPTION]: true };
}

/** The actor's fatigue level, or null when it has no fatigue track. */
export function fatigueTrackLevel(actor: object): number | null {
    if (!('system' in actor)) return null;
    const system = actor.system;
    if (typeof system !== 'object' || system === null || !('fatigue' in system)) return null;
    const fatigue = system.fatigue;
    if (typeof fatigue !== 'object' || fatigue === null || !('value' in fatigue) || typeof fatigue.value !== 'number') return null;
    return fatigue.value;
}

/** The actor's Fatigued effects. */
function fatigueIcons(actor: FatigueBearer): FatigueIcon[] {
    const icons: FatigueIcon[] = [];
    for (const effect of actor.effects) {
        if (effect.id !== null && effect.statuses.has(FATIGUED_STATUS_ID)) icons.push({ id: effect.id, hasChanges: effect.changes.length > 0 });
    }
    return icons;
}

/** Add or remove Fatigued icons until there is one per level of the track. */
export async function syncFatigueIcons(actor: FatigueBearer): Promise<void> {
    const level = fatigueTrackLevel(actor);
    if (level === null) return;
    const plan = fatigueIconPlan(level, fatigueIcons(actor));
    if (plan.remove.length > 0) await actor.deleteEmbeddedDocuments('ActiveEffect', plan.remove, syncOptions());
    if (plan.add === 0) return;
    const full = conditionEffectData(FATIGUED_STATUS_ID, bearerLine(actor));
    if (full === null) return;
    const icons = Array.from({ length: plan.add }, (_, index) => (index === 0 && plan.addFull ? full : { ...full, changes: [] }));
    await actor.createEmbeddedDocuments('ActiveEffect', icons, syncOptions());
}

/** Set the track to the number of Fatigued icons, after one was added or removed by hand. */
export async function syncFatigueTrack(actor: FatigueBearer): Promise<void> {
    const level = fatigueTrackLevel(actor);
    if (level === null) return;
    const count = fatigueIcons(actor).length;
    if (count !== level) await actor.update({ 'system.fatigue.value': count }, syncOptions());
}

/** Whether this client writes for the world: the active GM, exactly once. */
function isWorldWriter(): boolean {
    return game.users.activeGM?.isSelf === true;
}

/** Whether a hook's operation options mark the sync's own write. */
function isSyncWrite(options: object): boolean {
    return FATIGUE_SYNC_OPTION in options && options[FATIGUE_SYNC_OPTION] === true;
}

/** Whether an update's changes touch the fatigue track. */
function changesFatigue(changed: object): boolean {
    if (!('system' in changed)) return false;
    const system = changed.system;
    return typeof system === 'object' && system !== null && 'fatigue' in system;
}

/** The actor an effect belongs to, when its parent is a fatigue bearer. */
function bearerOf(effect: { readonly parent?: object | null; readonly statuses?: ReadonlySet<string> }): FatigueBearer | null {
    if (effect.statuses?.has(FATIGUED_STATUS_ID) !== true) return null;
    const parent = effect.parent;
    if (parent === null || parent === undefined || !('effects' in parent) || fatigueTrackLevel(parent) === null) return null;
    // ActiveEffect#parent is a Document union (Actor | Item); narrowed above to an actor with a fatigue track.
    return parent as FatigueBearer;
}

/**
 * Keep every actor's Fatigued icons and fatigue track in step (#773): a change to the
 * number re-draws the icons; an icon added or removed by hand moves the number.
 */
export function registerFatigueIconSync(): void {
    hooksOn('updateActor', (actor: FatigueBearer, changed: object, options: object) => {
        if (!isWorldWriter() || isSyncWrite(options) || !changesFatigue(changed)) return;
        void syncFatigueIcons(actor);
    });
    const onIconChange = (effect: { readonly parent?: object | null; readonly statuses?: ReadonlySet<string> }, options: object): void => {
        if (!isWorldWriter() || isSyncWrite(options)) return;
        const actor = bearerOf(effect);
        if (actor !== null) void syncFatigueTrack(actor);
    };
    hooksOn('createActiveEffect', (effect: Parameters<typeof onIconChange>[0], options: object) => onIconChange(effect, options));
    hooksOn('deleteActiveEffect', (effect: Parameters<typeof onIconChange>[0], options: object) => onIconChange(effect, options));
}
