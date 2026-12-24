import type { FatigueModelDef } from '../config/game-systems/types.ts';
import { DEAD_STATUS_ID, SYSTEM_ID, UNCONSCIOUS_STATUS_ID } from '../constants.ts';
import { buildSpecialAbilityLookup, migrateLegacyDistinctionLists, specialAbilityIndexEntries } from '../data/actor/legacy-distinction-lists.ts';
import { applyEffectiveCharacteristicFields, computeCharacteristicTotals } from '../data/shared/characteristic-math.ts';
import { isEffectSuppressedByEquipState, isWeaponAttackBlockedByEquip } from '../data/shared/equip-state.ts';
import { computeMovement } from '../data/shared/movement-math.ts';
import { resolveSkillCharacteristic, skillKeysForSystem } from '../data/shared/skill-definitions.ts';
import { type RawSubtletyAdjuster, subtletyAdjusterEffectOf } from '../data/shared/subtlety-adjuster.ts';
import type D100Roll from '../dice/d100-roll.ts';
import { toCamelCase } from '../handlebars/handlebars-helpers.ts';
import { t } from '../i18n/t.ts';
import { ITEM_RESOURCE_DELTAS_FLAG, itemResourceHolders, ORIGIN_RESOURCE_PATHS, reconcileItemResourceDeltas } from '../origin-grant-ledger.ts';
import { comradeMirrorTestFor, SimpleSkillData } from '../rolls/action-data.ts';
import { comradeOrderModifiersFor } from '../rolls/comrade-order-modifiers.ts';
import type { ExtendedTestState } from '../rolls/extended-test-data.ts';
import { openRollPrompt } from '../rolls/roll-prompt.ts';
import { type AddictionTier, resolveAddictionCheck } from '../rules/addiction.ts';
import { bearerLine, conditionEffectData } from '../rules/condition-registry.ts';
import { criticalDamageAfterInjuryRemoval } from '../rules/critical-injury-severity.ts';
import { clampDisposition, type DispositionState } from '../rules/disposition.ts';
import { ARMED_TEST_HOOKS_FLAG, endBearerTurnForArmedHooks, readArmedTestHooks } from '../rules/dynamic-modifiers.ts';
import { ENCOUNTER_GRANT_FLAG } from '../rules/fanatic.ts';
import { fateBreakdownRows } from '../rules/fate.ts';
import { fatigueThresholdBonus, fatigueTimeEffect, getFatigueAfterRest, isFatigueDeath, isFatigueUnconscious } from '../rules/fatigue.ts';
import { clampFearRating, getFearTestPenalty } from '../rules/fear.ts';
import { COMRADE_ORDER_BUCKET } from '../rules/ow-orders.ts';
import { resolveEscapePinningTest, resolvePinningTest } from '../rules/pinning.ts';
import { type PortraitActorLike, rerollSpawnPortrait, togglePinnedIndex } from '../rules/portrait-spawn.ts';
import { type RerollOption, type RerollRollContext, type RerollSpec, rerollApplies, rerollLedgerKey, rerollUseAvailable } from '../rules/reroll.ts';
import {
    actorEnvironmentContext,
    collectZeroGravityManoeuvreModifiers,
    currentCombatTurn,
    ENVIRONMENT_BUCKET,
    environmentAgilityBonus,
    GRAVITY_LABEL_KEYS,
    readCombatTurnStamp,
    ZERO_GRAVITY_TEST_FLAG,
    zeroGravityTestRolledThisTurn,
} from '../rules/scene-environment.ts';
import { isStructuredTime } from '../rules/structured-time.ts';
import {
    type DesiredSubtletyAdjusterEffect,
    desiredSubtletyAdjusterEffects,
    type ExistingSubtletyAdjusterEffect,
    planSubtletyAdjusterEffects,
    SUBTLETY_EFFECT_FLAG_KEY,
    SUBTLETY_EFFECT_FLAG_SCOPE,
    SUBTLETY_EFFECT_ICON,
    type SubtletyAdjusterEffectPlan,
} from '../rules/subtlety-adjuster-effects.ts';
import { type CollectedAdjuster, clampSubtletyLoss, isSubtletyPrimitive, type SubtletySourceRef } from '../rules/subtlety-adjusters.ts';
import { parseTokenArtMode, TOKEN_ART_FLAG, type TokenArtMode, tokenArtWrites } from '../rules/token-art.ts';
import { weaponFireBlockReason } from '../rules/weapon-jam.ts';
import { isRecharging, type RechargeMark } from '../rules/weapon-recharge.ts';
import type { WH40KActorSystemData, WH40KCharacteristic, WH40KModifierEntry, WH40KSkill, WH40KStatBreakdown } from '../types/global.d.ts';
import { findCharacteristic } from '../utils/characteristic-lookup.ts';
import { firstSystemId } from '../utils/chat-system-id.ts';
import { addressCompendiumUpdates, materializeOwnedItemSources, trackLineVariants } from '../utils/item-variant-utils.ts';
import { canonicalClipMax, fullMagazineFor, loadableFromSource } from '../utils/magazine-load.ts';
import { handleTalentRemoval, processTalentGrants } from '../utils/talent-grants.ts';
import { FRIENDLY, newTokenDisposition } from '../utils/token-disposition.ts';
import { uuidNameCache } from '../utils/uuid-name-cache.ts';
import { WH40KSettings } from '../wh40k-rpg-settings.ts';
import { isActorWritable } from './actor-liveness.ts';
import { isCharacterActorType } from './actor-types.ts';
import { documentActions } from './document-actions.ts';
import type { WH40KItem } from './item.ts';
import { creatableActorTypes, legacyConversionUpdate, requestedTypes } from './legacy-actor-types.ts';

/* eslint-disable no-restricted-syntax -- boundary: these utility types intersect with Record<string, unknown> to allow index access on opaque roll/characteristic/skill data models */
type RollDataLike = Record<string, unknown> & {
    actor?: WH40KBaseActor;
    sourceActor?: WH40KBaseActor;
    nameOverride?: string;
    type?: string;
    rollKey?: string;
    baseTarget?: number;
    /**
     * Effective training rank of the *specific* thing being rolled (0 = untrained,
     * >0 = trained at some tier). Set for specialist-skill rolls so the roll dialog
     * reads the rolled specialisation entry's rank rather than the parent skill's
     * advance (which is ~0 for specialist skills). See #225.
     */
    skillRank?: number;
    /** The specialisation a specialist-skill roll tests, which a line's untrained-skill rule can name (#757). */
    skillSpecialisation?: string;
    baseLabel?: string;
    testedSkill?: string;
    modifiers: { modifier: number; situational?: number; [key: string]: number | undefined };
    /** Sourced parts of a lumped modifier bucket, which the chat card expands into provenance rows. */
    expandedBuckets: Record<string, SourcedModifierComponent[]>;
};

/** One provenance-bearing part of a modifier bucket — structurally a `RollModifierComponent`. */
interface SourcedModifierComponent {
    key: string;
    label: string;
    value: number;
    source: string;
}

type CharacteristicLike = Record<string, unknown> & WH40KCharacteristic;
type SkillLike = Record<string, unknown> & WH40KSkill;
/* eslint-enable no-restricted-syntax */
/** A specialist skill offered by the add-specialisation dialog. */
export interface SpecialistSkillOption {
    key: string;
    label: string;
    /** Short code of the characteristic it rolls on. */
    characteristic: string;
}

type ItemModifierCarrier = WH40KItem & {
    system: WH40KItem['system'] & {
        modifiers?: {
            characteristics?: Record<string, number>;
            skills?: Record<string, number>;
            other?: Array<{ key: string; value: number }>;
        };
    };
};

/** Re-exported from its leaf module so existing `base-actor` importers keep working. */
export { isCharacterActorType };

export class WH40KBaseActor extends Actor {
    declare system: Actor['system'] & WH40KActorSystemData;
    declare items: Actor['items'] & foundry.utils.Collection<WH40KItem>;

    /**
     * Resolve embedded items' per-line variant containers to THIS actor's line.
     *
     * Foundry migrates the whole actor source here before it recurses into the
     * embedded `items` collection, where each item's `_migrateData` runs with no
     * actor context and would collapse its containers to the world line (an
     * owned item stored with containers — e.g. a pack actor's inline item —
     * would then load with another line's values on every reload).
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Document.migrateData receives the raw, unvalidated actor source
    static override migrateData(source: Record<string, unknown>): Record<string, unknown> {
        // #171: the retired Distinction id lists become owned special-ability items.
        migrateLegacyDistinctionLists(source, () => buildSpecialAbilityLookup(typeof game === 'undefined' ? [] : specialAbilityIndexEntries(game.packs)));
        materializeOwnedItemSources(source);
        return super.migrateData(source);
    }

    /**
     * Address an unlocked compendium actor's edit to its line's stored copy, as an item's is
     * (see {@link addressCompendiumUpdates}): its description and source are stored per line.
     */
    static override async _preUpdateOperation(documents: never, operation: never, user: User.Stored): Promise<boolean | undefined> {
        if ((await super._preUpdateOperation(documents, operation, user)) === false) return false;
        addressCompendiumUpdates(documents, operation);
        return undefined;
    }

    /** Keep a compendium actor's per-line copies in step with its flattened source (see {@link trackLineVariants}). */
    static override cleanData(
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry V14 cleanData receives the raw source bag
        source: Record<string, unknown> = {},
        options: DataModelV14.CleaningOptions = {},
        _state: DataModelV14.UpdateState = {},
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry V14 cleanData returns the raw source bag
    ): Record<string, unknown> {
        trackLineVariants(_state.model instanceof WH40KBaseActor ? _state.model : undefined, source, options);
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- super.cleanData signature is too narrow at compile time; runtime accepts _state
        return (super.cleanData as DataModelV14.CleanDataSignature)(source, options, _state);
    }

    /**
     * The create-actor dialog never offers a legacy type (#701): `rt-starship`
     * stays registered so existing ships open, but every new ship is `rt-voidcraft`.
     * A caller's own type restriction is kept, minus the legacy types.
     */
    static override async createDialog(...args: Parameters<typeof Actor.createDialog>): ReturnType<typeof Actor.createDialog> {
        // `rest` carries V14's fourth `renderOptions` argument through, which fvtt-types v13 does not declare.
        const [data, createOptions, dialogOptions, ...rest] = args;
        // V14's `options.types` (client-document.mjs:756) is absent from fvtt-types v13's CreateDialogOptions, so it is read by guard.
        const restrict = requestedTypes(dialogOptions);
        // eslint-disable-next-line no-restricted-syntax -- boundary: V14 ClientDocument.createDialog `options.types`, absent from fvtt-types v13 CreateDialogOptions
        const restricted = { ...dialogOptions, types: creatableActorTypes(this.TYPES, restrict) } as typeof dialogOptions;
        return super.createDialog(data, createOptions, restricted, ...rest);
    }

    /**
     * Convert this actor in place from a legacy type to the type that replaced it
     * (#701): same id, items, system data and token links; only the type changes.
     * @returns The type it now has, or null when it was not of a legacy type.
     */
    async convertLegacyType(): Promise<string | null> {
        // eslint-disable-next-line no-restricted-syntax -- boundary: V14 foundry.data.operators.ForcedReplacement (operators.mjs:92), absent from fvtt-types v13's foundry.data
        const { ForcedReplacement } = (foundry.data as unknown as { operators: { ForcedReplacement: { create: (value: object) => object } } }).operators;
        const update = legacyConversionUpdate(this.type, this.system.toObject(), (system) => ForcedReplacement.create(system));
        if (update === null) return null;
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Actor.update payload; a type change pairs `type` with a ForcedReplacement `system` fvtt-types cannot express
        await this.update(update as unknown as Actor.UpdateData);
        return update.type;
    }

    /**
     * A quick (dialog-free, chat-free) characteristic test — how any actor, NPC
     * included, rolls the target side of an opposed power or contest. Null when
     * the actor has no such characteristic; the contest then leaves the
     * initiator's result standing.
     */
    async rollCharacteristicCheck(characteristic: string): Promise<D100Roll | null> {
        const char = this.getCharacteristicFuzzy(characteristic);
        if (char === undefined) {
            game.wh40k.error('Unable to perform characteristic test. Could not find provided characteristic.', characteristic);
            return null;
        }
        return this.rollCheck(char.total);
    }

    /**
     * A quick d100 test against a fixed target number, without dialog or chat.
     * Reaches D100Roll through `game.wh40k` because this module cannot import the
     * dice classes (they sit on the roll stack, which imports the actor).
     */
    async rollCheck(targetNumber: number): Promise<D100Roll | null> {
        return game.wh40k.D100Roll.quickCheck(this, targetNumber);
    }

    /** A quick skill test; actors with a skill table (acolytes) override it. */
    async rollSkillCheck(_skillKey: string): Promise<D100Roll | null> {
        return Promise.resolve(null);
    }

    // eslint-disable-next-line no-restricted-syntax -- boundary: base class stub returns unknown; subclasses override with concrete roll results
    async rollWeaponAction(item: WH40KItem): Promise<unknown> {
        return this.rollItem(item.id ?? '');
    }

    // eslint-disable-next-line no-restricted-syntax -- boundary: base class stub returns unknown; subclasses override with concrete roll results
    async rollPsychicPower(item: WH40KItem): Promise<unknown> {
        return this.rollItem(item.id ?? '');
    }

    async spendFate(): Promise<void> {}

    /**
     * Re-roll this actor's portrait from its pool (#567): a fresh random pick
     * over the effective pool (the default `img` plus `system.portraits.variants`),
     * ignoring any pinned index. Applies the chosen image and its token-bust
     * frame (`prototypeToken.flags.wh40k-rpg.tokenFrame`). Exposes the
     * "GM re-roll on a placed actor" action as a Document API surface.
     *
     * @param rng injected RNG in [0, 1); defaults to Math.random.
     * @returns true if a new portrait was applied, false if the pool has no
     *   alternatives to roll.
     */
    async rerollPortrait(rng: () => number = Math.random): Promise<boolean> {
        // eslint-disable-next-line no-restricted-syntax -- boundary: narrow `this` to the portrait-pool surface (img / system.portraits / prototypeToken); WH40KActorSystemData does not model the schema-only `portraits` slot
        const chosen = rerollSpawnPortrait(this as unknown as PortraitActorLike, rng);
        if (chosen === null) return false;
        // Flat dotted flag key (matching the `flags.wh40k-rpg.*` update idiom
        // elsewhere in this file) so Foundry's typed flags shape accepts it.
        await this.update({ 'img': chosen.img, 'prototypeToken.flags.wh40k-rpg.tokenFrame': chosen.tokenFrame });
        return true;
    }

    /**
     * Toggle the portrait-pool pin (#567): pin spawn to the portrait currently
     * showing (so every spawn of this actor uses it and the random roll stops),
     * or, when already pinned, clear the pin to resume the random roll. Writes
     * `system.portraits.pinned` (the current portrait's pool index, or `null`).
     * The "pin / unpin on a placed actor" GM action as a Document API surface.
     *
     * @returns true if the pin state changed, false when there is nothing to pin
     *   (the current image is not part of the actor's pool).
     */
    async togglePortraitPin(): Promise<boolean> {
        // eslint-disable-next-line no-restricted-syntax -- boundary: narrow `this` to the portrait-pool surface (img / system.portraits); WH40KActorSystemData does not model the schema-only `portraits` slot
        const next = togglePinnedIndex(this as unknown as PortraitActorLike);
        if (next === undefined) return false;
        await this.update({ 'system.portraits.pinned': next });
        return true;
    }

    /**
     * How this actor's tokens draw its art: the circular bust or the whole
     * image (`rules/token-art.ts`). A token's sheet reads its own token first,
     * then the prototype; a world actor reads its prototype token.
     */
    get tokenArtMode(): TokenArtMode {
        const own = this.isToken ? this.token?.getFlag(SYSTEM_ID, TOKEN_ART_FLAG) : undefined;
        return parseTokenArtMode(own ?? this.prototypeToken.getFlag(SYSTEM_ID, TOKEN_ART_FLAG));
    }

    /**
     * Switch this actor's tokens between the circular bust and the whole image.
     * A token's sheet switches that one token. A world actor switches its
     * prototype token (tokens placed later) and every placed token of it this
     * user may update; the `updateToken` hook redraws each.
     */
    async setTokenArtMode(mode: TokenArtMode): Promise<void> {
        if (this.isToken) {
            await this.token?.setFlag(SYSTEM_ID, TOKEN_ART_FLAG, mode);
            return;
        }
        await this.update({ 'prototypeToken.flags.wh40k-rpg.tokenArt': mode });
        const actorId = this.id;
        if (actorId === null) return;
        await Promise.all(
            Array.from(game.scenes).flatMap((scene) => {
                const placed = Array.from(scene.tokens, (token) => ({
                    id: token.id,
                    actorId: token.actorId,
                    isOwner: token.isOwner,
                    art: token.getFlag(SYSTEM_ID, TOKEN_ART_FLAG),
                }));
                const writes = tokenArtWrites(placed, actorId, mode);
                return writes.length > 0 ? [scene.updateEmbeddedDocuments('Token', writes)] : [];
            }),
        );
    }

    /**
     * Apply fatigue to the actor ("Fatigue"). Knock-Down, Forced
     * Marching, Suppressing Fire, and several conditions all push fatigue
     * without going through the full damage pipeline. Clamps at the
     * fatigue threshold (typically `2 × TB`) but does NOT auto-knock the
     * actor unconscious — surface that decision to the GM via chat
     * notification when the cap is reached.
     *
     * @param amount Positive integers add fatigue; negative integers
     *   remove it (clamped at 0).
     */
    async applyFatigue(amount: number): Promise<void> {
        if (!Number.isFinite(amount) || amount === 0) return;
        // eslint-disable-next-line no-restricted-syntax -- boundary: actor.system shape varies by subclass; the fatigue slot is guaranteed by `creature.ts` for the relevant subclasses
        const fatigue = (this.system as { fatigue?: { value: number; max: number } }).fatigue;
        if (!fatigue) return;
        const next = Math.max(0, fatigue.value + Math.trunc(amount));
        await this.update({ 'system.fatigue.value': next });
        await this.checkFatigueThresholds();
    }

    /**
     * Read this actor's fatigue level, threshold model, and TB/WPB (#431). Returns
     * null for actors with no fatigue model (the fatigue rules do not apply).
     */
    #fatigueState(): { level: number; def: FatigueModelDef; toughnessBonus: number; willpowerBonus: number } | null {
        // eslint-disable-next-line no-restricted-syntax -- boundary: the fatigue slot + model resolver live on creature.ts; narrow structurally
        const sys = this.system as {
            fatigue?: { value: number };
            characteristics?: Partial<Record<'toughness' | 'willpower', { bonus: number; bonusModifier?: number }>>;
            _resolveFatigueModel?: () => FatigueModelDef;
        };
        const thresholdBonus = (key: 'toughness' | 'willpower'): number => {
            const characteristic = sys.characteristics?.[key];
            return characteristic === undefined ? 0 : fatigueThresholdBonus(characteristic);
        };
        if (sys.fatigue === undefined || typeof sys._resolveFatigueModel !== 'function') return null;
        return {
            level: sys.fatigue.value,
            def: sys._resolveFatigueModel(),
            toughnessBonus: thresholdBonus('toughness'),
            willpowerBonus: thresholdBonus('willpower'),
        };
    }

    /**
     * The characteristic a skill test of this actor calls on. An actor with no
     * skill rows takes the skill catalog's (`dodge` → agility); a character and
     * an NPC override this to read their own row first (#785: an NPC keeps its
     * skills in `trainedSkills`, not `skills`).
     */
    skillCharacteristicKey(skillKey: string): string {
        return resolveSkillCharacteristic(skillKey);
    }

    /**
     * Whether fatigue slows a task testing this characteristic (#772): under the
     * halving model, in narrative time, a fatigued characteristic keeps its value
     * but the task takes twice as long. False in structured time (the value is
     * halved instead) and on the flat / condition models.
     */
    isTaskSlowedByFatigue(characteristicKey: string): boolean {
        const state = this.#fatigueState();
        const characteristic = characteristicKey === '' ? undefined : this.getCharacteristicFuzzy(characteristicKey);
        if (state === null || characteristic === undefined) return false;
        return fatigueTimeEffect(state.def, characteristic.bonus, state.level, isStructuredTime()) === 'slowed';
    }

    /**
     * Apply the RAW fatigue consequences (#431, follow-up to #114): a character whose
     * fatigue exceeds their threshold falls Unconscious; on the halving-model lines,
     * passing 2× the threshold is fatigue-death. The Unconscious condition is applied
     * (and removed when fatigue drops back under threshold) automatically, tagged so
     * this method owns exactly the effect it created; death is surfaced to the GM.
     */
    async checkFatigueThresholds(): Promise<void> {
        // Reached after an awaited `this.update()` round-trip, so the actor may
        // already be gone — a deleted actor has no unconsciousness to reconcile.
        if (!isActorWritable(this)) return;
        const state = this.#fatigueState();
        if (state === null) return;
        const input = { fatigueLevel: state.level, toughnessBonus: state.toughnessBonus, willpowerBonus: state.willpowerBonus };
        const unconscious = isFatigueUnconscious(input, state.def);

        // The fatigue-applied Unconscious effect this method owns (flag-tagged).
        const existing = this.effects.find((e) => {
            const flags = e.flags as { 'wh40k-rpg'?: { fatigueUnconscious?: boolean } };
            return flags['wh40k-rpg']?.fatigueUnconscious === true;
        });

        if (unconscious && existing === undefined) {
            // Build the Unconscious condition from its compendium document (#495),
            // resolved for this actor's line — never a hand-built copy, which drifts
            // and sets no `statuses` (invisible to the token and the rules engine).
            //
            // Imported from `rules/condition-registry.ts` — the LEAF that owns the
            // catalog and its pure builders. Reaching for it through
            // `rules/active-effects.ts` (the impure writer hub) closed a depcruise
            // `no-circular` cycle, which is why the catalog lives on its own.
            const data = conditionEffectData(UNCONSCIOUS_STATUS_ID, bearerLine(this), {
                name: game.i18n.localize('WH40K.Fatigue.UnconsciousLabel'),
                flags: { 'wh40k-rpg': { fatigueUnconscious: true } },
            });
            if (data !== null) {
                // eslint-disable-next-line no-restricted-syntax -- boundary: createEmbeddedDocuments accepts Foundry's untyped embedded-document create schema
                await this.createEmbeddedDocuments('ActiveEffect', [data] as unknown as Parameters<typeof this.createEmbeddedDocuments<'ActiveEffect'>>[1]);
                ui.notifications.warn(game.i18n.format('WH40K.Fatigue.Unconscious', { actor: this.name }));
            }
        } else if (!unconscious && existing?.id != null) {
            await this.deleteEmbeddedDocuments('ActiveEffect', [existing.id]);
        }

        if (isFatigueDeath(input, state.def)) {
            // Fatigue death sets the SAME `dead` status damage death does (#495),
            // so the token defeated overlay, the combat tracker and the #477 pile
            // conversion see it — previously this route only emitted a chat
            // notice and left the actor mechanically alive.
            if (!this.statuses.has(DEAD_STATUS_ID)) {
                const dead = conditionEffectData(DEAD_STATUS_ID, bearerLine(this));
                if (dead !== null) {
                    // eslint-disable-next-line no-restricted-syntax -- boundary: createEmbeddedDocuments accepts Foundry's untyped embedded-document create schema
                    await this.createEmbeddedDocuments('ActiveEffect', [dead] as unknown as Parameters<typeof this.createEmbeddedDocuments<'ActiveEffect'>>[1]);
                }
            }
            ui.notifications.warn(game.i18n.format('WH40K.Fatigue.Death', { actor: this.name }));
        }
    }

    /**
     * Reduce fatigue as in-universe time passes (#431 + #455): resting for `hours`
     * removes fatigue per the active model (`getFatigueAfterRest`), then re-checks the
     * thresholds (waking from fatigue-unconsciousness). Driven by the GM clock, so
     * advancing world time lets fatigue recover. No-op with no fatigue model / no rest.
     * Returns the levels before and after when fatigue changed (the world-time undo
     * records them, #703), else null.
     */
    async recoverFatigueOverTime(hours: number): Promise<{ before: number; after: number } | null> {
        if (!(hours > 0)) return null;
        const state = this.#fatigueState();
        if (state === null || state.level <= 0) return null;
        const next = getFatigueAfterRest(state.level, hours, state.def);
        if (next === state.level) return null;
        await this.update({ 'system.fatigue.value': next });
        await this.checkFatigueThresholds();
        return { before: state.level, after: next };
    }

    /** This actor's current fatigue level, or null when its line has no fatigue model (#703). */
    get fatigueLevel(): number | null {
        return this.#fatigueState()?.level ?? null;
    }

    /**
     * Put fatigue back to `level` (the world-time undo, #703) and re-check the
     * thresholds, so Unconscious returns if the restored level calls for it.
     */
    async restoreFatigueLevel(level: number): Promise<void> {
        await this.update({ 'system.fatigue.value': level });
        await this.checkFatigueThresholds();
    }

    /**
     * Read this actor's in-universe time-gate **expiry** for `key` (#455) — the world
     * time at which a time-limited rule stops blocking them (e.g. `firstAid`).
     * `null` when unset, i.e. the gate is open. The shared mechanism behind every
     * per-target RAW cooldown, so no rule invents its own flag.
     */
    getTimeGate(key: string): number | null {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Actor#flags is Foundry's untyped per-module flag bag
        const gates = (this.flags as { 'wh40k-rpg'?: { timeGates?: Record<string, number> } })['wh40k-rpg']?.timeGates;
        const expiry = gates?.[key];
        return typeof expiry === 'number' ? expiry : null;
    }

    /**
     * Close this actor's in-universe time gate for `key` until `expiry` (#455) —
     * an absolute world time, so fixed windows (First Aid: now + 24h) and random
     * ones (Interrogation: now + 1d5 days) share one mechanism.
     */
    async setTimeGate(key: string, expiry: number): Promise<void> {
        await this.setFlag('wh40k-rpg', `timeGates.${key}`, Math.trunc(expiry));
    }

    /**
     * Clear this actor's in-universe time gate for `key` (#455) — e.g. a GM
     * releasing a lockout by hand, or a rule whose blocking state ended.
     */
    async clearTimeGate(key: string): Promise<void> {
        await this.unsetFlag('wh40k-rpg', `timeGates.${key}`);
    }

    /**
     * Read this actor's in-progress Extended Test ladder for `key` (#59), or `null`
     * when no test is running. `key` is the roll key the test exercises, so two
     * concurrent Extended Tests on different skills do not share a ladder.
     *
     * An Extended Test accumulates degrees of success across SEPARATE rolls, so its
     * state cannot live in the roll dialog — that instance dies when the dialog
     * closes. It is persisted here for the same reason time gates are: one shared
     * mechanism instead of a per-rule flag.
     */
    getExtendedTest(key: string): ExtendedTestState | null {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Actor#flags is Foundry's untyped per-module flag bag
        const tests = (this.flags as { 'wh40k-rpg'?: { extendedTests?: Record<string, ExtendedTestState> } })['wh40k-rpg']?.extendedTests;
        return tests?.[key] ?? null;
    }

    /** Persist the Extended Test ladder for `key` (#59) after an attempt is recorded. */
    async setExtendedTest(key: string, state: ExtendedTestState): Promise<void> {
        await this.setFlag('wh40k-rpg', `extendedTests.${key}`, state);
    }

    /**
     * Clear this actor's Extended Test ladder for `key` (#59) — the test completed,
     * blew its failure budget, or the GM abandoned it. The next attempt starts a
     * fresh ladder rather than resuming a finished one.
     */
    async clearExtendedTest(key: string): Promise<void> {
        await this.unsetFlag('wh40k-rpg', `extendedTests.${key}`);
    }

    /**
     * Apply a consumed dose's granted effects to this actor as one timed
     * ActiveEffect (#457). A world-time duration is stamped at the current world
     * time so the dose wears off as the GM advances the clock (and counts down on
     * the effects panel, #456); a rounds duration expires with combat instead.
     */
    async applyDoseEffect(
        name: string,
        changes: ReadonlyArray<{ key: string; mode: number; value: number }>,
        duration: { seconds?: number; rounds?: number },
    ): Promise<void> {
        if (changes.length === 0) return;
        const data = {
            name,
            icon: 'icons/svg/aura.svg',
            changes: changes.map((c) => ({ key: c.key, mode: c.mode, value: c.value })),
            duration: {
                ...(duration.seconds !== undefined ? { seconds: duration.seconds, startTime: Number(game.time.worldTime) } : {}),
                ...(duration.rounds !== undefined ? { rounds: duration.rounds } : {}),
            },
        };
        // eslint-disable-next-line no-restricted-syntax -- boundary: createEmbeddedDocuments accepts Foundry's untyped embedded-document create schema
        await this.createEmbeddedDocuments('ActiveEffect', [data] as unknown as Parameters<typeof this.createEmbeddedDocuments<'ActiveEffect'>>[1]);
    }

    /**
     * Move one embedded item from this actor to `destination` (#442) — the inventory
     * transfer behind Sleight of Hand's plant/steal. Creates a copy on the destination
     * and deletes the original here, so possession actually changes hands. Returns the
     * moved item's name for the chat readout, or null when the item id is not found.
     */
    async transferItemTo(itemId: string, destination: WH40KBaseActor): Promise<string | null> {
        const item = this.items.get(itemId);
        if (item === undefined) return null;
        const name = item.name;
        // eslint-disable-next-line no-restricted-syntax -- boundary: Item#toObject returns Foundry's source payload; createEmbeddedDocuments takes the untyped create schema
        const data = (item as { toObject: () => Record<string, unknown> }).toObject();
        // eslint-disable-next-line no-restricted-syntax -- boundary: createEmbeddedDocuments accepts Foundry's untyped embedded-document create schema
        await destination.createEmbeddedDocuments('Item', [data] as unknown as Parameters<typeof destination.createEmbeddedDocuments<'Item'>>[1]);
        await this.deleteEmbeddedDocuments('Item', [itemId]);
        return name;
    }

    /** This actor's current Addiction tier for a substance (#457); `none` when unrecorded. */
    getAddictionTier(substanceKey: string): AddictionTier {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Actor#flags is Foundry's untyped per-module flag bag
        const bag = (this.flags as { 'wh40k-rpg'?: { addiction?: Record<string, AddictionTier> } })['wh40k-rpg']?.addiction;
        return bag?.[substanceKey] ?? 'none';
    }

    /**
     * Resolve the Addiction test for one dose of an addictive substance (#457),
     * running the existing `rules/addiction.ts` resolver its header always intended
     * to be wired: the target is Willpower reduced by the substance's rating, and a
     * failed test escalates this actor's tier for that substance one step.
     */
    async resolveDoseAddiction(substanceKey: string, rating: number): Promise<void> {
        // eslint-disable-next-line no-restricted-syntax -- boundary: actor.system shape varies by subclass; willpower is guaranteed by creature.ts for the relevant subclasses
        const willpower = (this.system as { characteristics?: { willpower?: { total?: number } } }).characteristics?.willpower?.total ?? 0;
        const currentTier = this.getAddictionTier(substanceKey);
        const { target, nextTierOnFailure } = resolveAddictionCheck({ willpowerTotal: willpower, substanceRating: rating, currentTier });

        const roll = new Roll('1d100');
        await roll.evaluate();
        const passed = (roll.total ?? 100) <= target;
        if (passed) return;

        await this.setFlag('wh40k-rpg', `addiction.${substanceKey}`, nextTierOnFailure);
        ui.notifications.warn(game.i18n.format('WH40K.Addiction.Escalated', { actor: this.name, tier: nextTierOnFailure }));
    }

    /**
     * Apply a temporary combat modifier to this actor as an ActiveEffect (#447) —
     * e.g. War Cry's −10 to defence for a round. Mirrors the `createCombatEffect`
     * change shape but lives actor-side so the roll layer can apply it via the
     * actor handle it already holds; importing `rules/active-effects` from
     * `rolls/action-data` would close a rolls↔rules cycle (roll-helpers type-imports
     * ActionData).
     */
    async applyCombatModifier(type: string, value: number, opts: { name: string; rounds?: number }): Promise<void> {
        if (!Number.isFinite(value) || value === 0) return;
        const data = {
            name: opts.name,
            icon: 'icons/svg/combat.svg',
            changes: [{ key: `system.combat.${type}`, mode: CONST.ACTIVE_EFFECT_MODES.ADD, value }],
            duration: opts.rounds !== undefined ? { rounds: opts.rounds } : {},
        };
        // eslint-disable-next-line no-restricted-syntax -- boundary: createEmbeddedDocuments accepts Foundry's untyped embedded-document create schema
        await this.createEmbeddedDocuments('ActiveEffect', [data] as unknown as Parameters<typeof this.createEmbeddedDocuments<'ActiveEffect'>>[1]);
    }

    /**
     * Apply recoverable characteristic damage ("Characteristic
     * Damage"). The damage slot lives on each characteristic; the actor's
     * effective value is `total − damage`. Always non-negative.
     *
     * @param characteristic Lowercase characteristic key
     *   (e.g. `'weaponSkill'`, `'toughness'`).
     * @param amount Positive integers add damage; negative integers
     *   heal it (clamped at 0).
     */
    async applyCharacteristicDamage(characteristic: string, amount: number): Promise<void> {
        if (!Number.isFinite(amount) || amount === 0) return;
        // eslint-disable-next-line no-restricted-syntax -- boundary: characteristics is a dynamic record keyed by characteristic slug
        const chars = (this.system as { characteristics?: Record<string, { damage?: number } | undefined> }).characteristics;
        const slot = chars?.[characteristic];
        if (!slot) return;
        const current = slot.damage ?? 0;
        const next = Math.max(0, current + Math.trunc(amount));
        await this.update({ [`system.characteristics.${characteristic}.damage`]: next });
    }

    /**
     * Adjust the actor's Shock counter ("Shock And Snapping
     * Out Of It"). Positive amounts add shock; negative amounts (e.g.
     * after a successful Snap-Out test) reduce it. Clamps at 0.
     */
    async applyShock(amount: number): Promise<void> {
        if (!Number.isFinite(amount) || amount === 0) return;
        // eslint-disable-next-line no-restricted-syntax -- boundary: shock slot is optional and per-subclass
        const shock = (this.system as { shock?: { value: number } }).shock;
        if (!shock) return;
        const next = Math.max(0, shock.value + Math.trunc(amount));
        await this.update({ 'system.shock.value': next });
    }

    /**
     * Tree-walk the actor's owned items (origin-path steps are materialized as
     * `originPath` items, so this covers homeworld clamps too) and collect
     * every Subtlety adjuster declared on a governing compendium entry.
     *
     * Mechanic values come straight from each item's `system.subtletyAdjuster`
     * (authored on the compendium document, kept current on owned items by the
     * boot-time compendium→world resync). Nothing is hardcoded here per
     * CLAUDE.md Direction #7. `passive` adjusters that require an equipped
     * carrier (e.g. a Daemon Weapon) are only collected while wielded.
     */
    collectSubtletyAdjusters(): CollectedAdjuster[] {
        const out: CollectedAdjuster[] = [];
        for (const item of this.items) {
            // eslint-disable-next-line no-restricted-syntax -- boundary: subtletyAdjuster/equipped live on specific item DataModels; the mixin static type is not surfaced through SystemDataModel.mixin
            const sys = item.system as { subtletyAdjuster?: RawSubtletyAdjuster; state?: { equipped?: boolean } } | undefined;
            const effect = subtletyAdjusterEffectOf(sys?.subtletyAdjuster);
            if (effect === null) continue;
            // If `requiresEquipped` is set, the carrier item must expose an
            // explicit `equipped: true`. Items that don't declare an
            // `equipped` field at all (e.g. talents) are treated as
            // always-on, so they pass this gate when the adjuster does not
            // require equipping.
            if (effect.kind === 'passive' && effect.requiresEquipped && !('equipped' in (sys?.state ?? {}) && sys?.state?.equipped === true)) continue;
            const sourceUuid = WH40KBaseActor.#compendiumSourceUuidOf(item);
            out.push({
                sourceUuid,
                primitive: null,
                // Owned-item name mirrors the compendium document (resync keeps
                // it synced); never a hardcoded string.
                label: item.name,
                kind: effect.kind,
                delta: effect.delta,
                minAbsoluteDelta: effect.minAbsoluteDelta,
            });
        }
        return out;
    }

    /** Compendium-source UUID an owned item was created from, or `null`. */
    static #compendiumSourceUuidOf(item: WH40KItem): string | null {
        // eslint-disable-next-line no-restricted-syntax -- boundary: _stats is Foundry-managed document metadata not in our schema
        const stats = (item as { _stats?: { compendiumSource?: string | null } })._stats;
        const src = stats?.compendiumSource;
        return typeof src === 'string' && src.length > 0 ? src : null;
    }

    /**
     * Resolve a Subtlety attribution to a display label. Content sources
     * resolve to the live compendium document name (single source of truth,
     * via the owned item or `uuidNameCache`); non-content primitives resolve
     * to their langpack string OUTSIDE the content namespace.
     */
    subtletySourceLabel(ref: SubtletySourceRef): string {
        if (isSubtletyPrimitive(ref)) {
            return ref === 'manual' ? t('WH40K.Subtlety.ManualAdjustment') : t('WH40K.Subtlety.Inquest');
        }
        const found = this.collectSubtletyAdjusters().find((a) => a.sourceUuid === ref);
        return found?.label ?? uuidNameCache.getName(ref);
    }

    /**
     * Adjust the actor's Subtlety pool (DH2-only, "Influence
     * And Subtlety"). Positive amounts raise the warband's subtlety;
     * negative amounts (most common, since missions usually erode it)
     * lower it. Clamps at 0..max.
     *
     * Any "resist Subtlety loss" clamp the actor carries (e.g. Quarantine
     * World) is applied to losses first — discovered by
     * tree-walking owned items, with the minimum retained loss read from the
     * governing compendium entry rather than hardcoded.
     *
     * @param source Optional attribution: a compendium UUID (label resolved
     *   from the live document) or a non-content primitive. Stored on
     *   `flags.wh40k-rpg.lastSubtletySource` so the activity-log layer can
     *   group entries by cause.
     */
    async applySubtlety(amount: number, source?: SubtletySourceRef): Promise<void> {
        if (!Number.isFinite(amount) || amount === 0) return;
        // Subtlety is a single warband-wide, world-scoped pool (#64), DH2-only.
        // The current value mirrors that world setting on `system.subtlety.value`
        // (see CharacterData#_syncWarbandSubtlety); the actor's own carried clamps
        // still shape how far THIS player's action moves the shared pool.
        // eslint-disable-next-line no-restricted-syntax -- boundary: subtlety + gameSystem live on character.ts only
        const system = this.system as { subtlety?: { value: number; max: number }; gameSystem?: string };
        const subtlety = system.subtlety;
        if (!subtlety || system.gameSystem !== 'dh2') return;
        let delta = Math.trunc(amount);
        if (delta < 0) {
            for (const adj of this.collectSubtletyAdjusters()) {
                if (adj.kind === 'clamp' && adj.minAbsoluteDelta > 0) {
                    delta = clampSubtletyLoss(delta, adj.minAbsoluteDelta);
                }
            }
        }
        if (delta === 0) return;
        // Base the new pool on the LIVE world setting, not system.subtlety.value:
        // that field is a per-actor mirror only re-synced on prep, so two
        // applySubtlety calls within a single tick (no re-prep between) would both
        // compute from the same stale baseline and lose one delta. The setting is
        // the source of truth and reflects the prior call immediately.
        const current = WH40KSettings.getWarbandSubtlety();
        const next = Math.max(0, Math.min(subtlety.max, current + delta));
        // Persist to the shared world setting: it propagates to every connected
        // client and its onChange re-renders open sheets so all acolytes show the
        // same pool. Attribution stays on the acting actor's flag for the
        // activity-log layer.
        await WH40KSettings.setWarbandSubtlety(next);
        if (source !== undefined) await this.update({ 'flags.wh40k-rpg.lastSubtletySource': source });
    }

    /**
     * Apply the one-shot Subtlety hit declared by a compendium-backed source
     * the actor owns (e.g. a Dark Pact talent being discovered). The delta is
     * read from that entry's `subtletyAdjuster` (`kind: 'event'`) and scaled
     * by `scale`. `passive` and `clamp` adjusters are NOT applied here — they
     * are standing effects surfaced by `collectSubtletyAdjusters()` for
     * display/aggregation, applying them as one-shots would double-count.
     */
    async applySubtletyFromSource(sourceUuid: string, scale = 1): Promise<void> {
        const adj = this.collectSubtletyAdjusters().find((a) => a.sourceUuid === sourceUuid);
        if (adj?.kind !== 'event') return;
        const delta = Math.trunc(adj.delta * scale);
        if (delta === 0) return;
        await this.applySubtlety(delta, sourceUuid);
    }

    /**
     * Reconcile the actor's standing Subtlety adjusters into display-only
     * Foundry ActiveEffects so they appear in the sheet's Active Effects
     * section (DH2-only — issue #391). One effect per governing source (e.g.
     * the Quarantine World loss clamp); each carries NO `changes`, so the pool
     * math stays single-sourced in `applySubtlety` / `clampSubtletyLoss` and is
     * never double-applied.
     *
     * Idempotent: effects whose source is still owned are left untouched,
     * effects whose source is gone are removed, and missing ones are created.
     * Called from the owned-item descendant hooks under a single-writer guard.
     */
    async syncSubtletyAdjusterEffects(): Promise<void> {
        // eslint-disable-next-line no-restricted-syntax -- boundary: gameSystem lives on character.ts only
        if ((this.system as { gameSystem?: string }).gameSystem !== 'dh2') return;
        // Fire-and-forget off the descendant hooks, so the actor can already be
        // on its way out by the time this runs — see documents/actor-liveness.ts.
        if (!isActorWritable(this)) return;

        const desired = desiredSubtletyAdjusterEffects(this.collectSubtletyAdjusters());
        const existing: ExistingSubtletyAdjusterEffect[] = [];
        for (const effect of this.effects) {
            // ActiveEffect#getFlag's scope union excludes our system id, so read the
            // per-module flag bag directly (boundary: effect.flags is untyped).
            const flag = (effect.flags as { 'wh40k-rpg'?: { subtletyAdjuster?: { sourceKey?: string } } })[SUBTLETY_EFFECT_FLAG_SCOPE]?.[
                SUBTLETY_EFFECT_FLAG_KEY
            ];
            if (typeof flag?.sourceKey === 'string' && typeof effect.id === 'string') {
                existing.push({ id: effect.id, sourceKey: flag.sourceKey });
            }
        }

        const plan: SubtletyAdjusterEffectPlan = planSubtletyAdjusterEffects(desired, existing);
        if (plan.toDeleteIds.length > 0) {
            await this.deleteEmbeddedDocuments('ActiveEffect', plan.toDeleteIds);
        }
        if (plan.toCreate.length > 0) {
            // The delete above is a socket round-trip; re-check rather than
            // dispatch a create at an actor that went away during it.
            if (!isActorWritable(this)) return;
            const data = plan.toCreate.map((descriptor) => WH40KBaseActor.#subtletyEffectCreateData(descriptor));
            // eslint-disable-next-line no-restricted-syntax -- boundary: createEmbeddedDocuments accepts Foundry's untyped embedded-document create schema
            await this.createEmbeddedDocuments('ActiveEffect', data as unknown as Parameters<typeof this.createEmbeddedDocuments<'ActiveEffect'>>[1]);
        }
    }

    /** The pending item-resource ledger work, so each run reads what the previous one wrote. */
    #itemResourceWork: Promise<void> = Promise.resolve();

    /** Queue `work` behind the pending item-resource ledger work; the returned promise settles when it has run. */
    async #queueItemResourceWork(work: () => Promise<void>): Promise<void> {
        this.#itemResourceWork = this.#itemResourceWork.then(work).catch((err: Error) => {
            // A failed write must not wedge every later reconcile behind it.
            console.warn(`[wh40k-rpg] item resource ledger: reconcile failed on actor "${this.name}".`, err);
        });
        return this.#itemResourceWork;
    }

    /**
     * Apply every owned item's `modifiers.resources` to the stored Wounds, Fate,
     * Corruption and Insanity through the item resource ledger (#691): once,
     * recorded per item, reversed when the item is removed, stops applying or
     * changes its value, and never stacked on a re-run. Characters only: an NPC's
     * printed totals already count its talents. Reads the stored (`_source`)
     * totals, since the prepared Wounds can carry a derived origin formula.
     * Queued, so concurrent calls run one after another.
     *
     * A character with no ledger yet (one that predates it, or one created with
     * its items) is seeded on its first run: the items it owns are recorded as
     * already counted and its totals stay put. Only `freshItemIds`, the items
     * the triggering change just added, are applied then.
     * @param freshItemIds  Items just added by the change that triggered this run.
     */
    async syncItemResourceDeltas(freshItemIds: ReadonlySet<string> = new Set()): Promise<void> {
        return this.#queueItemResourceWork(async () => {
            if (!isCharacterActorType(this.type) || !isActorWritable(this)) return;
            const { updates, staleKeys } = reconcileItemResourceDeltas(
                this._source.system as object,
                this.flags,
                itemResourceHolders(this.items),
                ORIGIN_RESOURCE_PATHS,
                freshItemIds,
            );
            if (Object.keys(updates).length > 0) await this.update(updates);
            if (staleKeys.length === 0 || !isActorWritable(this)) return;
            await Promise.all(staleKeys.map(async (key) => this.unsetFlag(SYSTEM_ID, `${ITEM_RESOURCE_DELTAS_FLAG}.${key}`)));
        });
    }

    /** Build the Foundry ActiveEffect create payload for a derived descriptor. */
    static #subtletyEffectCreateData(descriptor: DesiredSubtletyAdjusterEffect): {
        name: string;
        icon: string;
        description: string;
        changes: never[];
        disabled: boolean;
        transfer: boolean;
        flags: { 'wh40k-rpg': { subtletyAdjuster: { sourceKey: string } } };
    } {
        const description =
            descriptor.kind === 'clamp'
                ? t('WH40K.SubtletyPanel.EffectClampDescription', { value: descriptor.minAbsoluteDelta })
                : t('WH40K.SubtletyPanel.EffectPassiveDescription', { value: descriptor.delta });
        return {
            name: descriptor.name,
            icon: SUBTLETY_EFFECT_ICON,
            description,
            // No `changes`: this effect is display-only, so it never modifies the
            // Subtlety pool — the math stays sourced from applySubtlety.
            changes: [],
            disabled: false,
            transfer: false,
            flags: { [SUBTLETY_EFFECT_FLAG_SCOPE]: { [SUBTLETY_EFFECT_FLAG_KEY]: { sourceKey: descriptor.sourceKey } } },
        };
    }

    /**
     * This actor's Disposition toward the player characters and its line's rule
     * set (#73), or `null` for an actor that has none (only NPCs do).
     */
    get dispositionState(): DispositionState | null {
        return null;
    }

    /**
     * Shift an NPC's Disposition by `delta` on its line's scale (#73), clamped to
     * the scale. Returns the value before and after, or `null` when the actor has
     * no Disposition. The scale is written with the value so the write is never
     * mistaken for a pre-#73 record by the migration.
     */
    async adjustDisposition(delta: number): Promise<{ before: number; after: number } | null> {
        const state = this.dispositionState;
        if (state === null || state.model.model === 'none') return null;
        const before = state.value;
        const after = clampDisposition(before + (Number.isFinite(delta) ? Math.trunc(delta) : 0), state.model);
        if (after !== before) await this.update({ 'system.disposition.value': after, 'system.disposition.scale': state.model.model });
        return { before, after };
    }

    /* -------------------------------------------- */
    /*  Descendant Document Hooks                   */
    /* -------------------------------------------- */

    /**
     * Handle the creation of descendant documents (items).
     * @override
     */
    protected override _onCreateDescendantDocuments(...args: Actor.OnCreateDescendantDocumentsArgs): void {
        super._onCreateDescendantDocuments(...args);
        const [, collection, documents, , , userId] = args;
        // eslint-disable-next-line no-restricted-syntax -- boundary: _onCreateDescendantDocuments documents arg is untyped; cast to WH40KItem[] is necessary
        const items = documents as unknown as WH40KItem[];
        if (collection === 'items') {
            this._onItemsChanged();

            // Process talent grants for newly added talents
            if (game.user.id === userId) {
                for (const item of items) {
                    if (item.type === 'talent' && (item.system as { hasGrants?: boolean }).hasGrants === true) {
                        // Deferred 100 ms, which is a wide window for the actor to
                        // be deleted underneath the grant — re-check at fire time.
                        setTimeout(() => {
                            if (!isActorWritable(this)) return;
                            void processTalentGrants(item, this);
                        }, 100);
                    }
                }
                // Surface any standing Subtlety adjuster the new item carries
                // (e.g. the Quarantine World loss clamp) as an ActiveEffect (#391).
                void this.syncSubtletyAdjusterEffects();
                // Apply the new item's Wounds / Fate / Corruption / Insanity (#691).
                const freshIds = new Set(items.map((item) => item.id).filter((id): id is string => typeof id === 'string'));
                void this.syncItemResourceDeltas(freshIds);
            }
        }
    }

    /**
     * Handle the update of descendant documents (items).
     * @override
     */
    protected override _onUpdateDescendantDocuments(...args: Actor.OnUpdateDescendantDocumentsArgs): void {
        super._onUpdateDescendantDocuments(...args);
        const [, collection, , , , userId] = args;
        if (collection === 'items') {
            this._onItemsChanged();
            // An equip toggle can switch a `requiresEquipped` passive adjuster
            // on or off, so re-reconcile its display-only effect (#391).
            if (game.user.id === userId) {
                void this.syncSubtletyAdjusterEffects();
                // An equip toggle or an edited resource moves the item's
                // contribution to the stored totals (#691).
                void this.syncItemResourceDeltas();
            }
        }
    }

    /**
     * Handle the deletion of descendant documents (items).
     * @override
     */
    protected override _onDeleteDescendantDocuments(...args: Actor.OnDeleteDescendantDocumentsArgs): void {
        const [, collection, documents, , , userId] = args;
        // eslint-disable-next-line no-restricted-syntax -- boundary: _onDeleteDescendantDocuments documents arg is untyped; cast to WH40KItem[] is necessary
        const items = documents as unknown as WH40KItem[];
        if (collection === 'items' && game.user.id === userId) {
            for (const item of items) {
                if (item.type === 'talent' && (item.system as { hasGrants?: boolean }).hasGrants === true) {
                    // As above: the removal is deferred, the actor may not survive it.
                    setTimeout(() => {
                        if (!isActorWritable(this)) return;
                        void handleTalentRemoval(item, this);
                    }, 100);
                }
            }
        }

        super._onDeleteDescendantDocuments(...args);
        if (collection === 'items') {
            this._onItemsChanged();
            // Removing the source item (e.g. a home-world origin step) must
            // retire its display-only Subtlety effect (#391).
            if (game.user.id === userId) {
                void this.syncSubtletyAdjusterEffects();
                // Reverse what the removed item added to the stored totals (#691).
                void this.syncItemResourceDeltas();
                // A removed critical injury takes its Critical damage with it (#792).
                const injuries = items.filter((item) => item.type === 'criticalInjury');
                if (injuries.length > 0) void this.syncCriticalDamageAfterInjuryRemoval(injuries);
            }
        }
    }

    /**
     * Lower Critical damage to match the critical injuries left once some are
     * removed (#792), so a deleted injury no longer leaves the actor Critically
     * Damaged (and First Aid no longer charges for it). Never raises it. The user
     * who removed the injury is told what changed.
     * @param removed  The critical injuries just removed.
     */
    async syncCriticalDamageAfterInjuryRemoval(removed: readonly WH40KItem[]): Promise<void> {
        if (!isActorWritable(this)) return;
        const severity = (item: WH40KItem): number => {
            const { severity: level } = item.system as { severity?: number };
            return typeof level === 'number' ? level : 0;
        };
        const current = this.wounds.critical;
        const remaining = this.items.filter((item) => item.type === 'criticalInjury').map(severity);
        const next = criticalDamageAfterInjuryRemoval(current, removed.map(severity), remaining);
        if (next === current) return;
        await this.update({ 'system.wounds.critical': next });
        ui.notifications.info(
            t('WH40K.CriticalInjury.CriticalLowered', {
                injury: removed.map((item) => item.name).join(', '),
                actor: this.name,
                from: current,
                to: next,
            }),
        );
    }

    /**
     * Called when items are created, updated, or deleted.
     * Triggers recalculation of item-based data via prepareEmbeddedData.
     */
    _onItemsChanged(): void {
        const system = this.system as { _initializeModifierTracking?: () => void };
        if (typeof system._initializeModifierTracking === 'function') {
            system._initializeModifierTracking();
        }
        this._runEmbeddedDataPrep();
    }

    protected override async _preCreate(data: never, options: never, user: User.Internal.Implementation): Promise<boolean | undefined> {
        await super._preCreate(data, options, user as never);
        // eslint-disable-next-line no-restricted-syntax -- boundary: _preCreate data/options typed as never; cast to Record is necessary to access fields
        const createData = data as Record<string, unknown>;
        // eslint-disable-next-line no-restricted-syntax -- boundary: _preCreate options typed as never; cast to Record is necessary to access fields
        const preCreateOptions = options as Record<string, unknown>;
        void preCreateOptions;
        // Token defaults are written under `prototypeToken`, NOT the V9-era `token`
        // key (#479). `token` was only ever a `migrateData` shim and is gone in V14;
        // `updateSource` does not run `migrateData`, so every `token.*` key here was
        // a silent no-op and Foundry's own schema initials won won out instead —
        // which is why new actors landed unlinked (actorLink initial `false`) and
        // HOSTILE (disposition initial `TOKEN_DISPOSITIONS.HOSTILE`) despite the
        // intent encoded below. Fixing the prefix makes these defaults actually apply.
        // eslint-disable-next-line no-restricted-syntax -- boundary: token init data passed to updateSource; Record<string, unknown> is the correct boundary type
        const initData: Record<string, unknown> = {
            'prototypeToken.bar1': { attribute: 'wounds' },
            'prototypeToken.bar2': { attribute: 'fate' },
            'prototypeToken.displayName': CONST.TOKEN_DISPLAY_MODES.OWNER_HOVER,
            'prototypeToken.displayBars': CONST.TOKEN_DISPLAY_MODES.OWNER_HOVER,
            'prototypeToken.disposition': newTokenDisposition(data, CONST.TOKEN_DISPOSITIONS.NEUTRAL),
            'prototypeToken.name': createData['name'],
        };

        // Seed system.gameSystem from the concrete DataModel's static, so a
        // freshly-created dh2-character / dh1-character / etc actor reflects
        // its actual ruleset instead of inheriting the 'rt' schema default.
        const actorType = typeof createData['type'] === 'string' ? createData['type'] : null;
        if (actorType !== null) {
            const dataModels = CONFIG.Actor.dataModels as { [key: string]: { gameSystem?: string } | undefined };
            const dataModelClass = dataModels[actorType];
            const staticGameSystem = dataModelClass?.gameSystem;
            const currentSystem = (this.system as { gameSystem?: string } | undefined)?.gameSystem;
            if (typeof staticGameSystem === 'string' && staticGameSystem !== '' && currentSystem !== staticGameSystem) {
                initData['system.gameSystem'] = staticGameSystem;
            } else if ((staticGameSystem === undefined || staticGameSystem === '') && (currentSystem === undefined || currentSystem === 'rt')) {
                // Generic (non-line-specific) actor type: inherit the world's primary line.
                initData['system.gameSystem'] = WH40KSettings.getPrimaryGameSystem();
            }
        }
        const createType = createData['type'];
        if (
            typeof createType === 'string' &&
            (createType.includes('terracraft') || createType.includes('aircraft') || createType.includes('watercraft') || createType.includes('vehicle'))
        ) {
            // Conventional craft track structural `integrity`; voidcraft use
            // `hullIntegrity` and set their own bars in WH40KVoidcraft._preCreate.
            initData['prototypeToken.bar1'] = { attribute: 'integrity' };
            // `bar2.attribute` is a nullable StringField — null clears the bar.
            // `undefined` would merely leave the schema initial in place.
            initData['prototypeToken.bar2'] = { attribute: null };
        }
        // Character-class actors are LINKED by default (#479): a placed token must be
        // a live view of the one canonical Actor, not a forked unlinked copy. The gate
        // previously tested `=== 'acolyte' || === 'character'`, but `acolyte` is not a
        // registered actor type at all and `character` is only the generic fallback —
        // so every real per-line type (`dh2-character`, `bc-character`, …) fell through
        // and never got linked. Match the whole family by suffix instead.
        // NPCs deliberately stay unlinked: one bestiary entry commonly places many
        // independent mook tokens, which linking would fuse into a single shared statblock.
        if (typeof createType === 'string' && isCharacterActorType(createType)) {
            initData['prototypeToken.sight.enabled'] = true;
            initData['prototypeToken.actorLink'] = true;
            // The party's side: engagement and assistance read a neutral token as a bystander.
            initData['prototypeToken.disposition'] = newTokenDisposition(data, FRIENDLY);

            // Set default favorite skills for new characters
            if (this.getFlag('wh40k-rpg', 'favoriteSkills') === undefined || this.getFlag('wh40k-rpg', 'favoriteSkills') === null) {
                initData['flags.wh40k-rpg.favoriteSkills'] = ['dodge', 'awareness', 'scrutiny', 'inquiry', 'commerce', 'techUse', 'command', 'medicae'];
            }
        }
        this.updateSource(initData);
        await this.#loadEmbeddedMagazines();
        return undefined;
    }

    /**
     * Weapons embedded in the creation data (a compendium import, a duplicate)
     * arrive with a full magazine (#574). Their creation never passes through
     * `WH40KItem.createDocuments`, which loads weapons added to an existing actor.
     * A pending embedded item shares its source with this actor's, so its
     * `updateSource` lands in the actor's creation payload.
     */
    async #loadEmbeddedMagazines(): Promise<void> {
        await Promise.all(
            this.items.contents.map(async (item) => {
                const rounds = await fullMagazineFor(loadableFromSource(item._source), canonicalClipMax);
                if (rounds !== null) item.updateSource({ system: { clip: { value: rounds } } });
            }),
        );
    }

    /**
     * The skill keys this actor's game line uses, or null for an actor with no
     * line (vehicles, craft). Sheets read it here rather than importing the skill
     * catalog from the data layer (#714).
     */
    systemSkillKeys(): Set<string> | null {
        // eslint-disable-next-line no-restricted-syntax -- boundary: gameSystem lives on the creature DataModels only; vehicle and craft systems lack it
        const gameSystem = (this.system as { gameSystem?: string }).gameSystem;
        return typeof gameSystem === 'string' && gameSystem !== '' ? skillKeysForSystem(gameSystem) : null;
    }

    get characteristics(): Record<string, WH40KCharacteristic> {
        return this.system.characteristics;
    }

    get initiative(): { base: number; bonus: number; characteristic?: string } {
        return this.system.initiative;
    }

    /**
     * Foundry's default `Actor.getRollData()` returns the raw `this.system`;
     * delegate to the system DataModel's enriched `getRollData()` so characteristic
     * short-keys (`@WS`), bonuses (`@WSB`), full keys (`@weaponSkill`) and `@pr`
     * resolve in roll formulas and enriched HTML wherever actor roll data is
     * consumed (e.g. ProseMirror enrichment in the sheet).
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry's Actor.getRollData returns the untyped system object; the per-system DataModel adds the @-key enrichment via its own getRollData
    override getRollData(): Record<string, unknown> {
        // eslint-disable-next-line no-restricted-syntax -- boundary: this.system is Foundry's untyped document data; narrow to detect the per-system DataModel's own getRollData
        const system = this.system as { getRollData?: () => Record<string, unknown> };
        if (typeof system.getRollData === 'function') return system.getRollData();
        return super.getRollData();
    }

    get wounds(): { value: number; max: number; critical: number } {
        return this.system.wounds;
    }

    get size(): number {
        return Number.parseInt(String(this.system.size), 10);
    }

    get movement(): { half: number; full: number; charge: number; run: number } {
        return this.system.movement;
    }

    override prepareData(): void {
        super.prepareData();

        // Skip legacy calculations if a DataModel is handling data preparation
        // DataModels have their own prepareDerivedData that already ran
        const hasDataModel = typeof this.system.prepareDerivedData === 'function';
        if (!hasDataModel) {
            this._computeCharacteristics();
            this._computeMovement();
        }
    }

    /**
     * Gate transferred Active Effects on equip state (#333): an effect that
     * lives on an equippable item (armour / gear / cybernetic / weapon / force
     * field) applies only while that item is equipped. Effects on the actor
     * itself and on always-on items (talents / traits / conditions / origin
     * paths) are unaffected. This makes Foundry's native effect transfer follow
     * the same rule already enforced for item stat modifiers (creature template)
     * and passive Subtlety adjusters (collectSubtletyAdjusters), so unequipping
     * a piece of gear removes its bonuses and re-equipping restores them.
     *
     * `applyActiveEffects()` (invoked from the super `prepareData`) consumes this
     * generator, so filtering here suppresses the effect's changes wholesale.
     */
    override *allApplicableEffects(): Generator<ActiveEffect.Implementation, void, undefined> {
        for (const effect of super.allApplicableEffects()) {
            const parent = effect.parent;
            if (parent?.documentName === 'Item') {
                // eslint-disable-next-line no-restricted-syntax -- boundary: item.system.state lives on EquippableTemplate DataModels, not the base Item type
                const sys = (parent as { system?: { state?: { equipped?: boolean } } }).system;
                if (isEffectSuppressedByEquipState(sys)) continue;
            }
            yield effect;
        }
    }

    /**
     * Roll an item action (weapon attack, psychic power, etc.) by item ID.
     * Override in subclasses with item-type-specific behavior.
     */
    async rollItem(_itemId: string): Promise<void> {
        // Base implementation does nothing; subclasses override.
    }

    /**
     * Roll a weapon attack by item id. This is the public entry point used by
     * the combat quick panel and any other UI surface that wants to fire a
     * specific weapon. It routes through the same per-item dispatch as the
     * sheet (`rollItem`), which in turn drives the targeted-action manager —
     * so target selection (Foundry `game.user.targets`), distance, and the
     * full attack→damage pipeline all apply identically.
     *
     * Defined on the base actor so it is available for all seven game systems
     * and both PC and NPC subclasses (which override `rollItem`). Previously
     * this method did not exist, so the quick-panel's `actor?.rollWeaponAttack?.(…)`
     * optional-chained call silently no-opped and the attack buttons did nothing.
     *
     * @param weaponId The id of the weapon item to attack with.
     * @param _options Reserved for future per-call overrides (rate of fire,
     *        skip-dialog). The unified roll dialog is the single source of
     *        truth for attack options today, so these are accepted but not yet
     *        consumed; the parameter keeps the call sites stable.
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: caller-supplied options bag is an opaque cross-cutting config consumed by per-system roll dialogs
    async rollWeaponAttack(weaponId: string, _options: Record<string, unknown> = {}): Promise<void> {
        await this.rollItem(weaponId);
    }

    rollCharacteristic(characteristicName: string, override?: string): void {
        const characteristic = this.characteristics[characteristicName];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: characteristics[key] may be undefined at runtime
        if (characteristic === undefined) return;

        const simpleSkillData = this._buildSimpleSkillRoll({
            key: characteristicName,
            type: 'characteristic',
            label: characteristic.label,
            target: characteristic.total,
            ...(override !== undefined ? { typeOverride: override } : {}),
            // A Comrade Order in force this Turn (Ranged Volley's +5 BS, OW, #152).
            sourcedModifiers: { bucket: COMRADE_ORDER_BUCKET, components: comradeOrderModifiersFor(this, characteristicName) },
            opposable: true,
        });
        openRollPrompt(simpleSkillData);
    }

    /**
     * A characteristic test made for a specific purpose: titled after it, carrying its
     * own sourced modifiers and routed through an action subclass that acts on the
     * result (a door forced open). The skill-side counterpart is `rollSkill`'s options.
     * @param characteristicName  The characteristic key (`strength`).
     * @param options  The card title, the sourced modifier rows and the acting subclass.
     */
    rollCharacteristicTest(
        characteristicName: string,
        options: { label: string; instance: SimpleSkillData; sourcedModifiers: { bucket: string; components: readonly SourcedModifierComponent[] } },
    ): void {
        const characteristic = this.characteristics[characteristicName];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: characteristics[key] may be undefined at runtime
        if (characteristic === undefined) {
            ui.notifications.warn(game.i18n.format('WH40K.Notify.Npc.UnknownCharacteristic', { characteristic: characteristicName }));
            return;
        }
        openRollPrompt(
            this._buildSimpleSkillRoll({
                key: characteristicName,
                type: 'characteristic',
                label: options.label,
                target: characteristic.total,
                instance: options.instance,
                sourcedModifiers: options.sourcedModifiers,
            }),
        );
    }

    /**
     * Roll a Fear (X) resist test for this actor (the observer). Routes through the
     * unified roll pipeline (`type='Characteristic'`, `rollKey='willpower'`,
     * `situationalKey='willpower'`) so conditional Willpower talents/traits —
     * Resistance(Fear), Jaded, etc. — surface as selectable situational modifiers
     * BEFORE the test resolves. The Fear-rating penalty (−10 × (X − 1)) is applied as a
     * visible named modifier on the card. No-op at rating 0 (no Fear trait).
     */
    rollFearTest(fearRating: number): void {
        const rating = clampFearRating(fearRating);
        if (rating === 0) return;
        const willpower = this.characteristics['willpower'];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: characteristics[key] may be undefined at runtime
        if (willpower === undefined) return;

        const simpleSkillData = this._buildSimpleSkillRoll({
            key: 'willpower',
            type: 'characteristic',
            label: t('WH40K.Fear.TestLabel', { rating }),
            target: willpower.total,
            situationalKey: 'willpower',
            extraModifiers: { fear: -getFearTestPenalty(rating) },
            // An Only War PC's Comrade passes or fails with it (OW, #152).
            instance: comradeMirrorTestFor(this, 'fear'),
        });
        openRollPrompt(simpleSkillData);
    }

    /**
     * Roll the Agility test a Charge or Run demands in zero gravity (#604): Hard
     * (−20) in every line, carried as a named Environment row on the card; failure
     * leaves the character Prone. A no-op outside a zero-gravity scene, or in a line
     * the environment rules do not model.
     *
     * A Charge is one manoeuvre and one test however it was declared. With
     * `oncePerTurn` (the automatic prompts: a token's Charge / Run move mode, a
     * Charge attack) the test is skipped when it was already rolled in this
     * combat turn; the widget's explicit button passes false and always rolls.
     * Every roll in combat stamps the turn.
     * @param oncePerTurn  Skip the prompt when the test was already rolled this combat turn.
     */
    async rollZeroGravityManoeuvreTest(oncePerTurn: boolean): Promise<void> {
        const agility = this.characteristics['agility'];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: characteristics[key] may be undefined at runtime
        if (agility === undefined) return;
        const { env, line } = actorEnvironmentContext(this);
        const components = collectZeroGravityManoeuvreModifiers(env, line, (key) => game.i18n.localize(key));
        if (components.length === 0) return;

        const now = currentCombatTurn(game.combat);
        if (oncePerTurn && zeroGravityTestRolledThisTurn(readCombatTurnStamp(this.getFlag(SYSTEM_ID, ZERO_GRAVITY_TEST_FLAG)), now)) return;
        if (now !== null) await this.setFlag(SYSTEM_ID, ZERO_GRAVITY_TEST_FLAG, now);

        const simpleSkillData = this._buildSimpleSkillRoll({
            key: 'agility',
            type: 'characteristic',
            label: t('WH40K.Environment.ZeroGravityTest'),
            target: agility.total,
            situationalKey: 'agility',
            sourcedModifiers: { bucket: ENVIRONMENT_BUCKET, components },
        });
        openRollPrompt(simpleSkillData);
    }

    /**
     * Roll a Pinning resist test (Challenging +0 Willpower, plus an optional trigger
     * modifier from the source — e.g. Suppressing Fire). Routes through the unified
     * pipeline with `situationalKey='willpower'` so Willpower talents/traits surface
     * before resolving. `resolvePinningTest` composes the WP target (the previously
     * orphaned rule now has a live caller).
     */
    rollPinningTest(triggerModifier = 0): void {
        const willpower = this.characteristics['willpower'];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: characteristics[key] may be undefined at runtime
        if (willpower === undefined) return;

        const { target } = resolvePinningTest({ willpowerTotal: willpower.total, triggerModifier });
        const simpleSkillData = this._buildSimpleSkillRoll({
            key: 'willpower',
            type: 'characteristic',
            label: t('WH40K.Pinning.TestLabel'),
            target,
            situationalKey: 'willpower',
            // An Only War PC's Comrade passes or fails with it (OW, #152).
            instance: comradeMirrorTestFor(this, 'pinning'),
        });
        openRollPrompt(simpleSkillData);
    }

    /**
     * Roll the end-of-turn auto-escape-from-pinning test (+30 favourable bonus if in
     * cover OR not shot at this round). Routes through the unified pipeline so
     * Willpower talents/traits surface before resolving.
     */
    rollEscapePinningTest(opts: { notBeingShotAt: boolean; inCover: boolean }): void {
        const willpower = this.characteristics['willpower'];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: characteristics[key] may be undefined at runtime
        if (willpower === undefined) return;

        const { target } = resolveEscapePinningTest({
            willpowerTotal: willpower.total,
            notBeingShotAt: opts.notBeingShotAt,
            inCover: opts.inCover,
        });
        const simpleSkillData = this._buildSimpleSkillRoll({
            key: 'willpower',
            type: 'characteristic',
            label: t('WH40K.Pinning.EscapeLabel'),
            target,
            situationalKey: 'willpower',
        });
        openRollPrompt(simpleSkillData);
    }

    /* -------------------------------------------- */
    /*  Re-roll variants                            */
    /* -------------------------------------------- */

    /**
     * Collect the re-roll options for a just-resolved roll: every owned
     * talent/trait whose `reroll` block applies (by test type/key + success
     * state) and still has uses left, plus any variant a
     * `wh40k.collectRerollOptions` hook listener contributes, plus the global
     * Spend-Fate re-roll. Surfaced on the roll-result chat card as buttons
     * SEPARATE from Spend Fate. `this` is the source (rolling) actor.
     */
    getRerollOptions(rollData: RerollRollContext): RerollOption[] {
        const options: RerollOption[] = [];
        const ledger = this._rerollLedger();

        for (const item of this.items) {
            if (!(item.isTalent || item.isTrait)) continue;
            // eslint-disable-next-line no-restricted-syntax -- boundary: the `reroll` block is declared on the talent/trait DataModel templates; the item.system union does not surface it here
            const spec = (item.system as { reroll?: RerollSpec }).reroll;
            if (spec === undefined || !rerollApplies(spec, rollData)) continue;
            const id = rerollLedgerKey(item.id, spec.frequency);
            options.push({
                id,
                kind: 'item',
                label: spec.label !== '' ? spec.label : item.name,
                modifier: spec.modifier,
                source: item.name,
                disabled: !rerollUseAvailable(spec, ledger[id] ?? 0),
                frequency: spec.frequency,
            });
        }

        // Let modules / external code contribute variants before the global Fate option.
        // eslint-disable-next-line no-restricted-syntax -- boundary: Hooks.callAll accepts arbitrary variadic args; the custom hook name is outside fvtt-types' HookConfig keyof constraint
        (Hooks as { callAll: (hook: string, ...args: unknown[]) => boolean }).callAll('wh40k.collectRerollOptions', { actor: this, rollData, options });

        // eslint-disable-next-line no-restricted-syntax -- boundary: fate pool is optional on the typed system union; cast through a narrow shape is necessary
        const fate = (this.system as { fate?: { value?: number } }).fate?.value ?? 0;
        if (fate > 0) {
            options.push({
                id: 'fate',
                kind: 'fate',
                label: t('WH40K.FateReroll'),
                modifier: 0,
                source: t('WH40K.Reroll.FateSource'),
                disabled: false,
                frequency: 'at-will',
            });
        }

        return options;
    }

    /** Read the per-actor windowed re-roll-use ledger (variant id → uses consumed). */
    private _rerollLedger(): Record<string, number> {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry getFlag returns unknown; the reroll-uses ledger is a number map keyed by variant id
        const raw = this.getFlag(SYSTEM_ID, 'rerollUses') as Record<string, number> | undefined;
        return raw ?? {};
    }

    /**
     * Consume one use of a windowed re-roll variant (no-op for `at-will`/`fate`).
     * Persists to the actor flag ledger reset by the per-encounter / per-session
     * hooks.
     */
    async consumeRerollUse(variantId: string): Promise<void> {
        if (variantId === 'fate' || variantId.endsWith(':at-will')) return;
        const ledger = this._rerollLedger();
        await this.setFlag(SYSTEM_ID, `rerollUses.${variantId}`, (ledger[variantId] ?? 0) + 1);
    }

    /**
     * Clear windowed re-roll uses whose variant id ends with the given frequency
     * suffix (`:per-round` on a new combat round, `:per-encounter` on combat end,
     * `:per-session` on the session marker). Other windows are left untouched.
     */
    async resetRerollUses(frequency: 'per-round' | 'per-encounter' | 'per-session'): Promise<void> {
        const ledger = this._rerollLedger();
        const suffix = `:${frequency}`;
        const next: Record<string, number> = {};
        let changed = false;
        for (const [key, value] of Object.entries(ledger)) {
            if (key.endsWith(suffix)) {
                changed = true;
                continue;
            }
            next[key] = value;
        }
        if (changed) await this.setFlag(SYSTEM_ID, 'rerollUses', next);
    }

    /**
     * Clear the state that lasts only for one encounter, called when the
     * encounter Combat is deleted: items granted for the encounter (the Hatred
     * a Fanatic's "Death to All Who Oppose Me!" confers against his foe) and
     * any `onDamaged` test hooks still armed (Penitent's Cleansing Pain).
     */
    async clearEncounterScopedState(): Promise<void> {
        const grantIds = this.items.filter((item) => item.getFlag(SYSTEM_ID, ENCOUNTER_GRANT_FLAG) === true).map((item) => item.id);
        if (grantIds.length > 0) await this.deleteEmbeddedDocuments('Item', grantIds);
        if (this.getFlag(SYSTEM_ID, ARMED_TEST_HOOKS_FLAG) !== undefined) await this.unsetFlag(SYSTEM_ID, ARMED_TEST_HOOKS_FLAG);
    }

    /**
     * Count the end of this actor's own combat turn against its turn-bound armed
     * test hooks (a `turns` duration), lapsing any with no turns left. Called when
     * the combat moves past this actor's turn.
     */
    async endTurnForArmedTestHooks(): Promise<void> {
        const raw = this.getFlag(SYSTEM_ID, ARMED_TEST_HOOKS_FLAG);
        if (raw === undefined) return;
        await this.update({ [`flags.${SYSTEM_ID}.${ARMED_TEST_HOOKS_FLAG}`]: endBearerTurnForArmedHooks(readArmedTestHooks(raw)) });
    }

    /* -------------------------------------------- */
    /*  Roll Builders                               */
    /* -------------------------------------------- */

    /**
     * Build a populated SimpleSkillData for a unified roll. Centralises the boilerplate
     * shared by `rollCharacteristic` / `rollSkill` / `rollSimpleWeapon` across PC and NPC
     * actors.
     *
     * Asymmetry: PCs (acolyte) honour situational modifiers from items; NPCs do not.
     * Pass `situationalKey` (with the matching `type`) to opt-in to PC-style situational
     * modifier collection. Omit it for NPC-style direct rolls.
     */
    protected _buildSimpleSkillRoll(opts: {
        key: string;
        type: 'characteristic' | 'skill' | 'simpleWeapon';
        label: string;
        target: number;
        situationalKey?: string | undefined;
        nameOverride?: string | undefined;
        skillRank?: number | undefined;
        /** The specialisation a specialist-skill roll tests (#757). */
        skillSpecialisation?: string | undefined;
        /** Free-form flavor for `rollData.type` (e.g. a weapon name), overriding the per-`type` literal. */
        typeOverride?: string | undefined;
        /**
         * Extra named modifiers folded into `rollData.modifiers` (e.g. a Fear-rating
         * penalty or a Pinning trigger modifier). Each key surfaces on the chat-card
         * breakdown and is summed into the final target alongside the dialog-managed
         * difficulty / situational modifiers. Zero-valued entries are skipped.
         */
        extraModifiers?: Record<string, number> | undefined;
        /**
         * A Path B modifier bucket and its provenance-bearing parts (e.g. the scene
         * environment's rows). The bucket sums into `rollData.modifiers` and the
         * card expands it into one hoverable row per part. Empty parts are skipped.
         */
        sourcedModifiers?: { bucket: string; components: readonly SourcedModifierComponent[] } | undefined;
        /**
         * A pre-constructed action-data instance to populate instead of a fresh
         * `SimpleSkillData` — lets a caller route a skill roll through a subclass
         * (e.g. `MedicaeActionData`) while reusing this shared setup (#432).
         */
        instance?: SimpleSkillData | undefined;
        /**
         * For a test titled after something other than its skill (#677): the skill
         * rolled ("Operate (Surface), untrained"), shown as the subtitle, and the
         * base row's provenance (the characteristic and that skill).
         */
        tested?: { skill: string; baseLabel: string } | undefined;
        /** A plain test the roll dialog offers to make opposed against a chosen opponent (#787). */
        opposable?: boolean | undefined;
    }): SimpleSkillData {
        const TYPE_LITERAL: Record<typeof opts.type, string> = {
            characteristic: 'Characteristic',
            skill: 'Skill',
            simpleWeapon: 'Attack',
        };

        const simpleSkillData = opts.instance ?? new SimpleSkillData();
        if (opts.opposable === true) simpleSkillData.offersOpposedTest = true;
        // eslint-disable-next-line no-restricted-syntax -- boundary: SimpleSkillData.rollData is opaque; cast to RollDataLike is necessary to access typed fields
        const rollData = simpleSkillData.rollData as unknown as RollDataLike;
        rollData.actor = this;
        rollData.sourceActor = this;
        rollData.nameOverride = opts.nameOverride ?? opts.label;
        rollData.type = opts.typeOverride ?? TYPE_LITERAL[opts.type];
        rollData.rollKey = opts.key;
        rollData.baseTarget = opts.target;
        if (opts.skillRank !== undefined) rollData.skillRank = opts.skillRank;
        if (opts.skillSpecialisation !== undefined && opts.skillSpecialisation !== '') rollData.skillSpecialisation = opts.skillSpecialisation;
        if (opts.tested !== undefined) {
            rollData.testedSkill = opts.tested.skill;
            rollData.baseLabel = opts.tested.baseLabel;
        }
        rollData.modifiers.modifier = 0;

        if (opts.situationalKey !== undefined) {
            const sitMod = this._collectSituationalModifierTotal(opts.type, opts.situationalKey);
            if (sitMod !== 0) rollData.modifiers.situational = sitMod;
        }

        if (opts.extraModifiers !== undefined) {
            for (const [key, value] of Object.entries(opts.extraModifiers)) {
                if (value !== 0) rollData.modifiers[key] = value;
            }
        }

        if (opts.sourcedModifiers !== undefined && opts.sourcedModifiers.components.length > 0) {
            const { bucket, components } = opts.sourcedModifiers;
            rollData.modifiers[bucket] = components.reduce((total, component) => total + component.value, 0);
            rollData.expandedBuckets[bucket] = [...components];
        }

        return simpleSkillData;
    }

    /**
     * Sum situational modifiers for a roll. Subclasses (e.g. WH40KAcolyte) expose the
     * per-type modifier collectors; if they are not available, this returns 0 — matching
     * the NPC path where situational modifiers are intentionally not consulted.
     * @private
     */
    private _collectSituationalModifierTotal(type: 'characteristic' | 'skill' | 'simpleWeapon', key: string): number {
        // eslint-disable-next-line no-restricted-syntax -- boundary: situational modifier methods are system extensions not declared on WH40KBaseActor; cast through unknown is necessary
        const provider = this as unknown as {
            getCharacteristicSituationalModifiers?: (k: string) => Array<{ value: number }>;
            getSkillSituationalModifiers?: (k: string) => Array<{ value: number }>;
            getCombatSituationalModifiers?: (k: string) => Array<{ value: number }>;
        };
        let modifiers: Array<{ value: number }> | undefined;
        if (type === 'characteristic') {
            modifiers = provider.getCharacteristicSituationalModifiers?.(key);
        } else if (type === 'skill') {
            modifiers = provider.getSkillSituationalModifiers?.(key);
        } else {
            modifiers = provider.getCombatSituationalModifiers?.(key);
        }
        if (modifiers === undefined || modifiers.length === 0) return 0;
        let total = 0;
        for (const mod of modifiers) total += mod.value;
        return total;
    }

    /**
     * Shared weapon / psychic-power / default-vocalize roll dispatch. Centralises
     * the near-identical state machine that lived on both WH40KAcolyte and WH40KNPC.
     * PCs pass `enforceEquipped: true` (and handle their forceField branch before
     * delegating); NPCs pass `false`.
     */
    protected async _dispatchItemRoll(item: WH40KItem, { enforceEquipped }: { enforceEquipped: boolean }): Promise<void> {
        if (item.type === 'weapon') {
            if (isWeaponAttackBlockedByEquip(item.system, enforceEquipped)) {
                ui.notifications.warn(t('WH40K.Warning.WeaponNotEquipped'));
                return;
            }
            // Gate firing on jam / empty state (#410, #411). A jammed weapon can't
            // fire until cleared; a dry weapon can't fire until reloaded. Reasons
            // are resolved from the weapon DataModel getters via the pure,
            // system-agnostic classifier so the gate holds across all 7 lines.
            const weaponState = item.system as { isMeleeWeapon?: boolean; isJammed?: boolean; isOutOfAmmo?: boolean; rechargeMark?: RechargeMark };
            const combat = game.combat;
            const combatRound = combat?.id != null && combat.started ? { id: combat.id, round: combat.round } : null;
            const fireBlock = weaponFireBlockReason({
                isMelee: weaponState.isMeleeWeapon === true,
                jammed: weaponState.isJammed === true,
                outOfAmmo: weaponState.isOutOfAmmo === true,
                recharging: weaponState.rechargeMark !== undefined && isRecharging(weaponState.rechargeMark, combatRound),
            });
            if (fireBlock === 'jammed') {
                ui.notifications.warn(game.i18n.localize('WH40K.Warning.WeaponJammed'));
                return;
            }
            if (fireBlock === 'recharging') {
                ui.notifications.warn(game.i18n.localize('WH40K.Warning.WeaponRecharging'));
                return;
            }
            if (fireBlock === 'empty') {
                ui.notifications.warn(game.i18n.localize('WH40K.Warning.WeaponEmpty'));
                return;
            }
            if (WH40KSettings.isSimpleAttackRolls()) {
                this.rollCharacteristic(item.isRanged ? 'ballisticSkill' : 'weaponSkill', item.name);
            } else {
                documentActions().performWeaponAttack(this, item);
            }
            return;
        }
        if (item.type === 'psychicPower') {
            if (WH40KSettings.isSimplePsychicRolls()) {
                this.rollCharacteristic('willpower', item.name);
            } else {
                documentActions().performPsychicCast(this, item);
            }
            return;
        }
        // Navigator powers, ship orders and rituals roll through their own engine
        // (#194): the sheet's Use Power / Execute Order / Perform Ritual buttons
        // arrive here, and used to fall through to the description vocalize.
        if (item.isNavigatorPower || item.isOrder || item.isRitual) {
            await item.performAction();
            return;
        }
        // A scanner (an auspex, #759) rolls its test and, on a success, sweeps the canvas.
        if (item.scanner !== null) {
            documentActions().performAuspexScan(this, item);
            return;
        }
        await this._vocalizeItem(item);
    }

    /**
     * Vocalize an item's benefit/description in chat (the default rollItem branch
     * for non-weapon/non-psychic items). Shared by PC and NPC.
     */
    protected async _vocalizeItem(item: WH40KItem): Promise<void> {
        // eslint-disable-next-line no-restricted-syntax -- boundary: benefit/description are per-item-type fields not on the shared system union; narrowed inline before string-vs-object dispatch
        const system = item.system as { benefit?: unknown; description?: unknown };
        const benefit = system.benefit;
        const description = system.description;
        const rawDescription =
            (typeof benefit === 'string' ? benefit : null) ??
            (typeof description === 'string'
                ? description
                : typeof description === 'object' && description !== null && 'value' in description
                ? // eslint-disable-next-line no-restricted-syntax -- boundary: description-object shape is per-item-type; narrowed inline
                  (description as { value?: string }).value ?? ''
                : '');
        const psyRating = this._rollPsyRating();
        await documentActions().sendItemVocalizeChat({
            _gameSystemId: firstSystemId(this),
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition, no-restricted-syntax -- this.name is a Foundry document property that may be null; boundary: ?? is necessary here, not a DataModel schema gap
            actor: this.name ?? '',
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- item.name may be null per fvtt-types; ?? guard is intentional
            name: item.name ?? '',
            type: item.type.toUpperCase(),
            // eslint-disable-next-line @typescript-eslint/no-deprecated -- TextEditor is the V14 global; migration to foundry.applications.ux.TextEditor tracked separately
            description: await TextEditor.enrichHTML(rawDescription, {
                rollData: { actor: this, item, ...(psyRating !== undefined ? { pr: psyRating } : {}) },
            }),
        });
    }

    /**
     * Psy rating exposed to vocalized-item enrichHTML rollData (`@pr`). Base/NPC
     * actors have none; WH40KAcolyte overrides to return its psy rating.
     */
    protected _rollPsyRating(): number | undefined {
        return undefined;
    }

    /**
     * Run the DataModel's embedded-data preparation if it defines one. Shared by the
     * per-subclass `prepareData` hooks and `_onItemsChanged`.
     */
    protected _runEmbeddedDataPrep(): void {
        const system = this.system as { prepareEmbeddedData?: () => void };
        if (typeof system.prepareEmbeddedData === 'function') {
            system.prepareEmbeddedData();
        }
    }

    /** The characteristic named by key or short name (`intelligence`, `Int`), in any case. */
    getCharacteristicFuzzy(char: string): WH40KCharacteristic | undefined {
        // A starship or vehicle has no characteristics: it names none (the action economy's Reaction grants ask every combatant, #776).
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- characteristics may be undefined on actors without a DataModel; guard is intentional
        if (this.characteristics === undefined) return undefined;
        return findCharacteristic(this.characteristics, char);
    }

    /**
     * Compute characteristic totals and bonuses.
     * Used for actor types that don't have a DataModel (NPC, Vehicle, Starship).
     * @protected
     */
    _computeCharacteristics(): void {
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- characteristics may be undefined on actors without a DataModel; guard is intentional
        if (this.characteristics === undefined) return;

        // eslint-disable-next-line no-restricted-syntax -- boundary: characteristics is typed as Record<string, WH40KCharacteristic>; cast to include starting/advances fields is necessary for legacy actors
        const charRecord = this.characteristics as Record<string, WH40KCharacteristic & { starting?: number; advances?: number }>;
        for (const [, characteristic] of Object.entries(charRecord)) {
            // eslint-disable-next-line no-restricted-syntax -- boundary: characteristic has legacy fields (base, starting, advances) not in WH40KCharacteristic type; cast is necessary
            const charAny = characteristic as unknown as Record<string, unknown>;
            const base = Number(charAny['base'] ?? charAny['starting'] ?? 0);
            const advance = Number(charAny['advance'] ?? charAny['advances'] ?? 0);
            const modifier = Number(charAny['modifier'] ?? 0);
            const unnatural = Number(charAny['unnatural'] ?? 0);

            // Single-sourced through the shared characteristic math (#337); the
            // PC-style advance*5 term is folded in via `extra`.
            const { total, bonus } = computeCharacteristicTotals(base, modifier, unnatural, advance * 5);
            characteristic.total = total;
            characteristic.bonus = bonus;
            // Populate the base-vs-effective split on this legacy (DataModel-less)
            // path too, so `effectiveBonus` is present on EVERY actor's
            // characteristics — the DataModel paths (creature/npc) already do this.
            // Without it, outcome consumers reading `effectiveBonus` (weapon damage,
            // dynamic-modifier scaling — #415) would fall back to base here only.
            applyEffectiveCharacteristicFields(characteristic);
        }

        const initChar = this.initiative.characteristic;
        if (initChar !== undefined && initChar !== '') {
            const charEntry = this.characteristics[initChar];
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: characteristics[key] may be undefined at runtime
            if (charEntry !== undefined) {
                this.initiative.bonus = charEntry.bonus;
            }
        }
    }

    _computeMovement(): void {
        const chars = this.characteristics as Record<string, WH40KCharacteristic> | undefined | null;
        const agility = chars !== undefined && chars !== null ? chars['agility'] : undefined;
        // Skip movement calculation if agility is not available (e.g., for starships)
        if (agility === undefined) return;
        const size = this.size;
        // Single-sourced through the shared movement math (#337); the floors
        // (1/2/3/6 minimums) were missing from this copy and the helper restores
        // them — these actor types (NPC / Vehicle / Starship) take the floors.
        this.system.movement = computeMovement(agility.bonus, size, true);
    }

    // eslint-disable-next-line no-restricted-syntax -- boundary: return type is unknown because the characteristic object shape varies by actor type
    _findCharacteristic(short: string): unknown {
        for (const characteristic of Object.values(this.characteristics)) {
            if (characteristic.short === short) {
                return characteristic;
            }
        }
        return { total: 0 };
    }

    /** The specialist skills a specialisation can be added to, by label. */
    get specialistSkillOptions(): SpecialistSkillOption[] {
        return Object.entries(this.system.skills)
            .filter(([, skill]) => Array.isArray(skill.entries))
            .map(([key, skill]) => ({ key, label: skill.label ?? key, characteristic: skill.characteristic }))
            .sort((a, b) => a.label.localeCompare(b.label));
    }

    async addSpecialitySkill(skill: string, speciality: string): Promise<void> {
        const parent = this.system.skills[skill];
        const specialityKey = toCamelCase(speciality);
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: skills[key] may be undefined; null check is for runtime safety
        if (parent === undefined || parent === null) {
            ui.notifications.warn(t('WH40K.Warning.SkillNotSpecified'));
            return;
        }

        const entries = Array.isArray(parent.entries) ? [...parent.entries] : [];

        if (
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- entry.name may be undefined per noUncheckedIndexedAccess; check is intentional
            entries.some((entry) => (entry.name !== undefined ? entry.name.toLowerCase() === speciality.toLowerCase() : false) || entry.slug === specialityKey)
        ) {
            ui.notifications.warn(t('WH40K.Notify.Actor.SpecialityExists'));
            return;
        }

        const isAdvanced = parent.advanced;
        entries.push({
            name: speciality,
            slug: specialityKey,
            characteristic: parent.characteristic,
            advanced: isAdvanced,
            basic: !isAdvanced,
            trained: false,
            plus10: false,
            plus20: false,
            bonus: 0,
            notes: '',
            cost: 0,
            current: 0,
        });

        await this.update({
            [`system.skills.${skill}.entries`]: entries,
        });
    }

    /* -------------------------------------------- */
    /*  Stat Breakdown System                       */
    /* -------------------------------------------- */

    /**
     * Get a breakdown of a stat showing base value and all modifiers.
     * Used by StatBreakdownMixin to display detailed stat calculations.
     * @param {string} statKey - The stat to break down (characteristic name, skill name, etc.)
     * @returns {Object|null} Breakdown object or null if stat not found
     */
    getStatBreakdown(statKey: string): WH40KStatBreakdown | null {
        // Try characteristic
        /* eslint-disable no-restricted-syntax -- boundary: system fields accessed via index; cast to Record<string, unknown> is necessary for dynamic stat lookup */
        const sysChars = (this.system as Record<string, unknown>)['characteristics'] as Record<string, unknown> | null | undefined;
        /* eslint-enable no-restricted-syntax */
        // A craft or voidcraft has no creature profile: its `characteristics` is null (#689 freeze).
        const characteristic = sysChars == null ? undefined : sysChars[statKey];
        if (characteristic !== undefined && characteristic !== null) {
            return this.#getCharacteristicBreakdown(statKey, characteristic as CharacteristicLike);
        }

        // Try skill
        /* eslint-disable no-restricted-syntax -- boundary: system fields accessed via index; cast to Record<string, unknown> is necessary for dynamic stat lookup */
        const sysSkills = (this.system as Record<string, unknown>)['skills'] as Record<string, unknown> | null | undefined;
        /* eslint-enable no-restricted-syntax */
        const skill = sysSkills == null ? undefined : sysSkills[statKey];
        if (skill !== undefined && skill !== null) {
            return this.#getSkillBreakdown(statKey, skill as SkillLike);
        }

        // Try derived stats (wounds, initiative, etc.)
        if (statKey === 'wounds') {
            return this.#getWoundsBreakdown();
        }
        if (statKey === 'initiative') {
            return this.#getInitiativeBreakdown();
        }
        if (statKey === 'fate') {
            return this.#getFateBreakdown();
        }

        // Armour locations
        if (statKey.startsWith('armour.')) {
            const location = statKey.split('.')[1];
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: split result element may be undefined
            if (location === undefined) return null;
            return this.#getArmourBreakdown(location);
        }

        return null;
    }

    /**
     * Get breakdown for a characteristic
     * @param {string} charKey - Characteristic key
     * @param {Object} characteristic - Characteristic data
     * @returns {Object} Breakdown object
     * @private
     */
    #getCharacteristicBreakdown(charKey: string, characteristic: CharacteristicLike): WH40KStatBreakdown {
        // eslint-disable-next-line no-restricted-syntax -- boundary: CharacteristicLike has legacy fields (base, starting, advances) accessed via index
        const charAny = characteristic as Record<string, unknown>;
        const base = Number(charAny['base'] ?? charAny['starting'] ?? 0);
        const advance = Number(charAny['advance'] ?? charAny['advances'] ?? 0);
        const modifierValue = Number(charAny['modifier'] ?? 0);

        const breakdown: WH40KStatBreakdown = {
            label: characteristic.label !== '' ? characteristic.label : charKey.toUpperCase(),
            base,
            modifiers: [],
            total: Number(characteristic.total),
        };

        // Add advances
        if (advance > 0) {
            breakdown.modifiers.push({
                source: `Advances (${advance})`,
                value: advance * 5,
                icon: 'fa-solid fa-arrow-up',
            });
        }

        // Add modifier from items/effects
        if (modifierValue !== 0) {
            // Collect modifiers from items
            this.#collectCharacteristicModifiers(charKey, breakdown.modifiers);
        }

        return breakdown;
    }

    /**
     * Get breakdown for a skill
     * @param {string} skillKey - Skill key
     * @param {Object} skill - Skill data
     * @returns {Object} Breakdown object
     * @private
     */
    #getSkillBreakdown(skillKey: string, skill: SkillLike): WH40KStatBreakdown {
        const charShort = skill.characteristic;
        const characteristic = this._findCharacteristic(charShort) as { total?: number };
        const baseTarget = Number(characteristic.total ?? 0);

        const breakdown: WH40KStatBreakdown = {
            label: skill.label !== undefined && skill.label !== '' ? skill.label : skillKey,
            base: baseTarget,
            modifiers: [],
            total: Number(skill.current !== 0 ? skill.current : baseTarget),
        };

        // Add training modifiers
        if (skill.trained) {
            breakdown.modifiers.push({
                source: 'Trained',
                value: skill.advanced ? 20 : 0, // Advanced skills get +20 when trained (removes -20 penalty)
                icon: 'fa-solid fa-graduation-cap',
            });
        } else if (skill.advanced) {
            breakdown.modifiers.push({
                source: 'Untrained (Advanced)',
                value: -20,
                icon: 'fa-solid fa-ban',
            });
        }

        if (skill.plus10) {
            breakdown.modifiers.push({
                source: '+10 Training',
                value: 10,
                icon: 'fa-solid fa-star',
            });
        }

        if (skill.plus20) {
            breakdown.modifiers.push({
                source: '+20 Training',
                value: 20,
                icon: 'fa-solid fa-star',
            });
        }

        // Add skill bonus
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- skill.bonus may be undefined per noUncheckedIndexedAccess on SkillLike
        if (skill.bonus !== 0 && skill.bonus !== undefined) {
            this.#collectSkillModifiers(skillKey, breakdown.modifiers);
        }

        return breakdown;
    }

    /**
     * Get breakdown for wounds
     * @returns {Object} Breakdown object
     * @private
     */
    #getWoundsBreakdown(): WH40KStatBreakdown {
        const wounds = this.system.wounds;
        // eslint-disable-next-line no-restricted-syntax -- boundary: characteristics accessed via index on untyped system; cast is necessary for dynamic breakdown lookup
        const sysChars = (this.system as Record<string, unknown>)['characteristics'] as Record<string, WH40KCharacteristic> | undefined;
        const toughness = sysChars !== undefined ? sysChars['toughness'] : undefined;
        const strength = sysChars !== undefined ? sysChars['strength'] : undefined;
        const willpower = sysChars !== undefined ? sysChars['willpower'] : undefined;

        const breakdown: WH40KStatBreakdown = {
            label: game.i18n.localize('WH40K.Resource.Wounds'),
            base: 0,
            modifiers: [],
            total: wounds.max,
        };

        // Base calculation varies by actor type, but typically TB + 2xSB + 2xWPB for characters
        if (toughness !== undefined) {
            breakdown.modifiers.push({
                source: 'Toughness Bonus',
                value: toughness.bonus,
                icon: 'fa-solid fa-shield-halved',
            });
        }

        if (strength !== undefined) {
            breakdown.modifiers.push({
                source: 'Strength Bonus ×2',
                value: strength.bonus * 2,
                icon: 'fa-solid fa-dumbbell',
            });
        }

        if (willpower !== undefined) {
            breakdown.modifiers.push({
                source: 'Willpower Bonus ×2',
                value: willpower.bonus * 2,
                icon: 'fa-solid fa-brain',
            });
        }

        // Collect modifiers from talents/traits
        this.#collectWoundsModifiers(breakdown.modifiers);

        return breakdown;
    }

    /**
     * Get breakdown for initiative
     * @returns {Object} Breakdown object
     * @private
     */
    #getInitiativeBreakdown(): WH40KStatBreakdown {
        const initiative = this.system.initiative;
        // eslint-disable-next-line no-restricted-syntax -- boundary: characteristics accessed via index on untyped system; cast is necessary for dynamic breakdown lookup
        const sysCharsI = (this.system as Record<string, unknown>)['characteristics'] as Record<string, WH40KCharacteristic> | undefined;
        const agility = sysCharsI !== undefined ? sysCharsI['agility'] : undefined;

        const breakdown: WH40KStatBreakdown = {
            label: game.i18n.localize('WH40K.Combat.Initiative'),
            base: agility !== undefined ? agility.bonus : 0,
            modifiers: [],
            total: initiative.bonus,
        };

        // Collect modifiers from items
        this.#collectInitiativeModifiers(breakdown.modifiers);

        // The scene's gravity (#604): the same shift the DataModel folds into the bonus.
        if (agility !== undefined && initiative.characteristic === 'agility') {
            const { env, line } = actorEnvironmentContext(this);
            const effectiveBonus = agility.effectiveBonus ?? agility.bonus;
            const shift = environmentAgilityBonus(effectiveBonus, env, line, 'initiative') - effectiveBonus;
            if (shift !== 0) breakdown.modifiers.push({ source: t(GRAVITY_LABEL_KEYS[env.gravity]), value: shift, icon: 'fa-solid fa-globe' });
        }

        return breakdown;
    }

    /**
     * Get breakdown for fate points
     * @returns {Object} Breakdown object
     * @private
     */
    #getFateBreakdown(): WH40KStatBreakdown | null {
        const { fate, modifierSources } = this.system;
        // An actor with no Fate (a vehicle, a craft) has no breakdown, so no tooltip.
        if (fate === undefined) return null;
        const label = game.i18n.localize('WH40K.Resource.FatePoints');

        // Each source of Fate is its own row, named after that source (#689): every
        // origin path, then every talent, trait or other item.
        const origins = this.system.originFateSources === undefined ? [] : this.system.originFateSources();
        const items = modifierSources?.fate ?? [];
        const { base, rows } = fateBreakdownRows(fate.max, origins, items, (uuid, fallback) => uuidNameCache.nameOr(uuid, fallback));
        const modifiers: WH40KModifierEntry[] = rows.map((row) => ({
            source: row.source,
            value: row.value,
            uuid: row.uuid ?? null,
            icon: row.kind === 'origin' ? 'fa-solid fa-route' : 'fa-solid fa-sparkles',
        }));
        return { label, base, modifiers, total: fate.max };
    }

    /**
     * Get breakdown for armour at a specific location
     * @param {string} location - Body location (head, body, leftArm, etc.)
     * @returns {Object} Breakdown object
     * @private
     */
    #getArmourBreakdown(location: string): WH40KStatBreakdown | null {
        // eslint-disable-next-line no-restricted-syntax -- boundary: armour is a system field accessed via index; cast is necessary for dynamic breakdown
        const sysArmour = (this.system as Record<string, unknown>)['armour'] as
            | Record<string, { value?: number; total?: number; toughnessBonus?: number; traitBonus?: number }>
            | undefined;
        const armour = sysArmour !== undefined ? sysArmour[location] : undefined;
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: sysArmour[location] may be undefined; null check for runtime safety
        if (armour === undefined || armour === null) return null;

        const breakdown: WH40KStatBreakdown = {
            label: game.i18n.format('WH40K.Tooltip.ArmourLocation', { location }),
            base: 0,
            modifiers: [],
            total: armour.value ?? 0,
        };

        const total = armour.total ?? 0;
        const toughnessBonus = armour.toughnessBonus ?? 0;
        const traitBonus = armour.traitBonus ?? 0;

        if (total > 0) {
            breakdown.modifiers.push({
                source: 'Equipped Armour',
                value: total,
                icon: 'fa-solid fa-vest',
            });
        }

        if (toughnessBonus > 0) {
            breakdown.modifiers.push({
                source: 'Toughness Bonus',
                value: toughnessBonus,
                icon: 'fa-solid fa-shield-halved',
            });
        }

        if (traitBonus > 0) {
            breakdown.modifiers.push({
                source: 'Trait Bonuses',
                value: traitBonus,
                icon: 'fa-solid fa-bolt',
            });
        }

        return breakdown;
    }

    /**
     * Walk owned items, pick a single modifier value per item via `pick`, and
     * push a breakdown entry for every non-zero result. The four per-stat
     * collectors below differ only in the pick function.
     * @private
     */
    #collectItemModifiers(modifiersArray: WH40KModifierEntry[], pick: (modifiers: ItemModifierCarrier['system']['modifiers']) => number | undefined): void {
        for (const item of [...this.items] as ItemModifierCarrier[]) {
            const value = pick(item.system.modifiers);
            if (value !== undefined && value !== 0) {
                modifiersArray.push({
                    source: item.name,
                    value: value,
                    uuid: item.uuid,
                    icon: this.#getItemIcon(item),
                });
            }
        }
    }

    /**
     * Collect characteristic modifiers from items
     * @param {string} charKey - Characteristic key
     * @param {Array} modifiersArray - Array to push modifiers to
     * @private
     */
    #collectCharacteristicModifiers(charKey: string, modifiersArray: WH40KModifierEntry[]): void {
        this.#collectItemModifiers(modifiersArray, (m) => m?.characteristics?.[charKey]);
    }

    /**
     * Collect skill modifiers from items
     * @param {string} skillKey - Skill key
     * @param {Array} modifiersArray - Array to push modifiers to
     * @private
     */
    #collectSkillModifiers(skillKey: string, modifiersArray: WH40KModifierEntry[]): void {
        this.#collectItemModifiers(modifiersArray, (m) => m?.skills?.[skillKey]);
    }

    /**
     * Collect wounds modifiers from items
     * @param {Array} modifiersArray - Array to push modifiers to
     * @private
     */
    #collectWoundsModifiers(modifiersArray: WH40KModifierEntry[]): void {
        this.#collectItemModifiers(modifiersArray, (m) => m?.other?.find((x) => x.key === 'wounds' || x.key === 'wounds.max')?.value);
    }

    /**
     * Collect initiative modifiers from items
     * @param {Array} modifiersArray - Array to push modifiers to
     * @private
     */
    #collectInitiativeModifiers(modifiersArray: WH40KModifierEntry[]): void {
        this.#collectItemModifiers(modifiersArray, (m) => m?.other?.find((x) => x.key === 'initiative')?.value);
    }

    /**
     * Get appropriate icon for an item type
     * @param {Item} item - The item
     * @returns {string} Font Awesome icon class
     * @private
     */
    #getItemIcon(item: WH40KItem): string {
        const iconMap: Record<string, string> = {
            talent: 'fa-solid fa-star',
            trait: 'fa-solid fa-dna',
            condition: 'fa-solid fa-circle-exclamation',
            weapon: 'fa-solid fa-gun',
            armour: 'fa-solid fa-vest',
            gear: 'fa-solid fa-box',
        };
        return iconMap[item.type] ?? 'fa-solid fa-circle';
    }
}
