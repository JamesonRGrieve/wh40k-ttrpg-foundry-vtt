/**
 * @file Death ends what needs a living subject, and a revive restores it (#771).
 * The decisions are `rules/death-sweep.ts`; this applies them to an actor. The
 * GM who writes the death (the first active GM, like the #477 pile conversion)
 * runs both halves.
 */

import { DEAD_STATUS_ID, SYSTEM_ID } from '../constants.ts';
import { t } from '../i18n/t.ts';
import { bearerLine, conditionMechanicsFor } from '../rules/condition-registry.ts';
import { type DeathSweepEffect, ENDED_BY_DEATH_FLAG, effectsEndedByDeath } from '../rules/death-sweep.ts';
import { FATIGUE_SYNC_OPTION } from '../rules/fatigue-icons.ts';
import { hooksOn } from '../utils/hooks-on.ts';

/** An effect on the actor, as far as the sweep touches it. */
interface SweptEffect {
    readonly id: string | null;
    readonly name: string;
    readonly statuses: ReadonlySet<string>;
    readonly isTemporary: boolean;
    readonly parent: object | null;
    toObject: () => object;
    // eslint-disable-next-line no-restricted-syntax -- boundary: ActiveEffect#getFlag returns unknown; keptEffects narrows it on the next read
    getFlag: (scope: string, key: string) => unknown;
    setFlag: (scope: string, key: string, value: object[]) => Promise<object>;
}

/** The dying actor, as far as the sweep touches it. */
interface SweptActor {
    readonly name: string;
    readonly system?: object | undefined;
    readonly effects: Iterable<SweptEffect>;
    deleteEmbeddedDocuments: (type: 'ActiveEffect', ids: string[], options: SweepWriteOptions) => Promise<object[]>;
    createEmbeddedDocuments: (type: 'ActiveEffect', data: object[], options: SweepWriteOptions & { keepId: boolean }) => Promise<object[]>;
}

/**
 * The options of the sweep's own writes. They carry the fatigue sync's marker (#773), so
 * ending or restoring the Fatigued icons leaves the fatigue track where it was: a death does
 * not wipe a character's fatigue, and a revive does not count it from the icons.
 */
type SweepWriteOptions = Record<typeof FATIGUE_SYNC_OPTION, boolean>;

/** The sweep's view of one effect. */
function sweepView(effect: SweptEffect, actor: SweptActor): DeathSweepEffect & { readonly effect: SweptEffect } {
    return { id: effect.id ?? '', name: effect.name, statuses: effect.statuses, fromItem: effect.parent !== actor, temporary: effect.isTemporary, effect };
}

/** Post the GM's note of what a death ended, or a revive restored. */
async function postDeathSweepNote(text: string): Promise<void> {
    await ChatMessage.create({ user: game.user.id, content: `<p>${text}</p>`, whisper: ChatMessage.getWhisperRecipients('GM') });
}

/**
 * End every effect on a newly dead actor that needs a living subject, and keep
 * them on the `dead` effect for a revive. Lists them for the GM.
 * @param actor  The actor that just gained the dead status.
 * @param dead   Its `dead` effect.
 */
export async function endEffectsOnDeath(actor: SweptActor, dead: SweptEffect): Promise<void> {
    const line = bearerLine(actor);
    const ended = effectsEndedByDeath(
        [...actor.effects].map((effect) => sweepView(effect, actor)),
        DEAD_STATUS_ID,
        (status) => conditionMechanicsFor(status, line)?.survivesDeath ?? null,
    ).filter((view) => view.id !== '');
    if (ended.length === 0) return;
    await dead.setFlag(
        SYSTEM_ID,
        ENDED_BY_DEATH_FLAG,
        ended.map((view) => view.effect.toObject()),
    );
    await actor.deleteEmbeddedDocuments(
        'ActiveEffect',
        ended.map((view) => view.id),
        { [FATIGUE_SYNC_OPTION]: true },
    );
    await postDeathSweepNote(t('WH40K.Death.EffectsEnded', { actor: actor.name, effects: ended.map((view) => view.name).join(', ') }));
}

/** The effects a `dead` effect kept when its death ended them. */
function keptEffects(dead: SweptEffect): object[] {
    const kept = dead.getFlag(SYSTEM_ID, ENDED_BY_DEATH_FLAG);
    if (!Array.isArray(kept)) return [];
    return kept.filter((entry): entry is object => typeof entry === 'object' && entry !== null);
}

/** An effect's name from its stored data. */
function keptName(data: object): string {
    return 'name' in data && typeof data.name === 'string' ? data.name : '';
}

/**
 * Restore the effects a death ended, when the GM removes the dead status (a revive).
 * @param actor  The actor that lost the dead status.
 * @param dead   The removed `dead` effect.
 */
export async function restoreEffectsOnRevive(actor: SweptActor, dead: SweptEffect): Promise<void> {
    const kept = keptEffects(dead);
    if (kept.length === 0) return;
    await actor.createEmbeddedDocuments('ActiveEffect', kept, { keepId: true, [FATIGUE_SYNC_OPTION]: true });
    await postDeathSweepNote(t('WH40K.Death.EffectsRestored', { actor: actor.name, effects: kept.map(keptName).join(', ') }));
}

/** A `dead` effect from a document hook, before it is narrowed. */
// eslint-disable-next-line no-restricted-syntax -- boundary: ActiveEffect#parent is a Foundry Document union (Actor | Item); deathPair narrows it
type HookEffect = { readonly parent?: unknown; readonly statuses?: ReadonlySet<string> };

/** The actor and its `dead` effect, when the hook's effect is one on an actor. */
function deathPair(effect: HookEffect): { actor: SweptActor; dead: SweptEffect } | null {
    if (effect.statuses?.has(DEAD_STATUS_ID) !== true) return null;
    const parent = effect.parent;
    if (typeof parent !== 'object' || parent === null || !('effects' in parent) || !('deleteEmbeddedDocuments' in parent)) return null;
    // ActiveEffect hook payloads are Foundry documents; the parent is narrowed above to an actor.
    return { actor: parent as SweptActor, dead: effect as SweptEffect };
}

/** The death half, from the `createActiveEffect` hook (the caller has already picked the GM who writes). */
export async function endEffectsOnDeathFromHook(effect: HookEffect): Promise<void> {
    const pair = deathPair(effect);
    if (pair !== null) await endEffectsOnDeath(pair.actor, pair.dead);
}

/** The revive half: removing the dead status restores what the death ended (active GM only). */
export function registerDeathRevive(): void {
    hooksOn('deleteActiveEffect', (effect: HookEffect) => {
        if (game.users.activeGM?.isSelf !== true) return;
        const pair = deathPair(effect);
        if (pair !== null) void restoreEffectsOnRevive(pair.actor, pair.dead);
    });
}
