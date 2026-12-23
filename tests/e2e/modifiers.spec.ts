import type { Page } from '@playwright/test';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { expect, test } from './lib/test';

/**
 * Coverage of the modifier-template / equipment-effect pipeline. Targets:
 *   - `src/module/data/shared/modifiers-template.ts` (schema + getters)
 *   - `src/module/data/actor/templates/creature.ts` (_computeItemModifiers,
 *     _applyItemModifiers, _applyModifiersToCharacteristics,
 *     _applyModifiersToSkills, _computeArmour)
 *   - `src/module/utils/armour-calculator.ts` (equipped-armour AP aggregation)
 *   - `src/module/data/item/armour.ts` (equipped flag flow)
 *
 * Each flow embeds an item that contributes modifiers (talent, armour, gear),
 * then reads back the actor's prepared derived data and compares against the
 * baseline. Failures are collected into a list and asserted at the end so one
 * broken pipeline doesn't mask issues with the others. Single parent actor
 * created up front and deleted at the end.
 */

const FLOW_TALENT = 'talent-modifier-applies';
const FLOW_ARMOUR_AP = 'armour-equipped-grants-AP';
const FLOW_WEAPON_AE = 'weapon-equipped-active-effect';
const FLOW_UNEQUIP = 'unequip-removes-modifier';
const FLOW_STACK = 'stackable-modifier-stacks';
const FLOW_SKILL = 'modifier-on-skill';
const FLOW_CONDITION_MAG = 'modifier-condition-applied';
const FLOW_ORIGIN_SKILL = 'origin-flat-skill-applies';
const FLOW_ORIGIN_SIT = 'origin-situational-surfaces';

interface ActorRef {
    id: string;
}

interface FlowResult {
    ok: boolean;
    error: string | null;
}

/**
 * Shapes of the Foundry globals accessed from inside `page.evaluate`. These are
 * the browser-context surfaces (`globalThis.Actor`, `globalThis.game`,
 * `globalThis.foundry`) — not part of this repo's type graph, so they cross a
 * framework boundary at the single `as unknown as FoundryWindow` cast below.
 */
interface FoundryActorHandle {
    id?: string;
    delete?: () => Promise<void>;
    createEmbeddedDocuments?: (type: string, data: object[]) => Promise<Array<{ id?: string }>>;
    deleteEmbeddedDocuments?: (type: string, ids: string[]) => Promise<void>;
    items?: { get?: (id: string) => { update?: (data: object) => Promise<void> } | undefined };
    getSituationalModifiers?: (type: string, key?: string) => Array<{ key: string; source: string }>;
}
interface FoundryWindow {
    Actor: { create?: (data: object) => Promise<FoundryActorHandle | null> };
    game: { actors?: { get?: (id: string) => FoundryActorHandle | undefined } };
    foundry: { utils?: { getProperty?: (obj: object, path: string) => number | string | boolean | null | undefined } };
}

async function createParentActor(page: Page): Promise<ActorRef | { error: string }> {
    const result = await page.evaluate(async () => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context globalThis.Actor (Foundry global, no repo type)
        const ActorCls = (globalThis as unknown as FoundryWindow).Actor;
        if (!ActorCls.create) return { id: null, error: 'Actor.create unavailable' };
        try {
            const actor = await ActorCls.create({
                name: 'probe-modifiers-parent',
                type: 'bc-character',
                system: {
                    gameSystem: 'bc',
                    // Set a known non-zero baseline so additive modifiers are observable
                    // and so the unnatural-bonus floor doesn't zero-out subtle deltas.
                    characteristics: {
                        weaponSkill: { base: 30, advance: 0, modifier: 0 },
                        toughness: { base: 30, advance: 0, modifier: 0 },
                        strength: { base: 30, advance: 0, modifier: 0 },
                    },
                },
            });
            if (actor === null) return { id: null, error: 'Actor.create returned null' };
            return { id: actor.id ?? null, error: null };
        } catch (err) {
            return { id: null, error: err instanceof Error ? err.message : String(err) };
        }
    });
    if (result.id === null) return { error: result.error ?? 'unknown create error' };
    return { id: result.id };
}

async function deleteActor(page: Page, actorId: string): Promise<void> {
    await page.evaluate(async (id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context globalThis.game (Foundry global, no repo type)
        const gameGlobal = (globalThis as unknown as FoundryWindow).game;
        const actor = gameGlobal.actors?.get?.(id);
        await actor?.delete?.();
    }, actorId);
}

/**
 * Read the prepared derived value at a dotted path on the live actor.
 */
async function readActorPath(page: Page, actorId: string, path: string): Promise<number | null> {
    return page.evaluate(
        ({ actorId: actorIdArg, path: pathArg }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context globalThis (Foundry game/foundry globals, no repo type)
            const win = globalThis as unknown as FoundryWindow;
            const actor = win.game.actors?.get?.(actorIdArg);
            const getPropertyUtil = win.foundry.utils?.getProperty;
            if (actor === undefined || getPropertyUtil === undefined) return null;
            const v = getPropertyUtil(actor, pathArg);
            const num = Number(v);
            return Number.isFinite(num) ? num : null;
        },
        { actorId, path },
    );
}

/**
 * Embed one or more items on the actor; return created IDs (or empty on error).
 */
async function createItems(page: Page, actorId: string, items: object[]): Promise<string[]> {
    return page.evaluate(
        async ({ actorId: actorIdArg, items: itemsArg }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context globalThis.game (Foundry global, no repo type)
            const gameGlobal = (globalThis as unknown as FoundryWindow).game;
            const actor = gameGlobal.actors?.get?.(actorIdArg);
            if (!actor?.createEmbeddedDocuments) return [];
            try {
                const created = await actor.createEmbeddedDocuments('Item', itemsArg);
                return created.map((c) => c.id).filter((id): id is string => typeof id === 'string');
            } catch {
                return [];
            }
        },
        { actorId, items },
    );
}

async function deleteItems(page: Page, actorId: string, itemIds: string[]): Promise<void> {
    if (itemIds.length === 0) return;
    await page.evaluate(
        async ({ actorId: actorIdArg, itemIds: itemIdsArg }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context globalThis.game (Foundry global, no repo type)
            const gameGlobal = (globalThis as unknown as FoundryWindow).game;
            const actor = gameGlobal.actors?.get?.(actorIdArg);
            try {
                await actor?.deleteEmbeddedDocuments?.('Item', itemIdsArg);
            } catch {
                /* best-effort */
            }
        },
        { actorId, itemIds },
    );
}

async function updateItem(page: Page, actorId: string, itemId: string, patch: object): Promise<boolean> {
    return page.evaluate(
        async ({ actorId: actorIdArg, itemId: itemIdArg, patch: patchArg }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context globalThis.game (Foundry global, no repo type)
            const gameGlobal = (globalThis as unknown as FoundryWindow).game;
            const actor = gameGlobal.actors?.get?.(actorIdArg);
            const item = actor?.items?.get?.(itemIdArg);
            try {
                await item?.update?.(patchArg);
                return true;
            } catch {
                return false;
            }
        },
        { actorId, itemId, patch },
    );
}

/**
 * Talent with a +5 weaponSkill characteristic modifier — should land in
 * `actor.characteristics.weaponSkill.total` via
 * CreatureTemplate._applyModifiersToCharacteristics → _getTotalCharacteristicModifier.
 */
async function probeTalentModifier(page: Page, actorId: string): Promise<FlowResult> {
    const baseline = (await readActorPath(page, actorId, 'system.characteristics.weaponSkill.total')) ?? 0;
    const ids = await createItems(page, actorId, [
        {
            name: 'probe-talent-ws-bonus',
            type: 'talent',
            system: { modifiers: { characteristics: { weaponSkill: 5 } } },
        },
    ]);
    if (ids.length === 0) return { ok: false, error: 'talent item create failed' };
    try {
        const after = (await readActorPath(page, actorId, 'system.characteristics.weaponSkill.total')) ?? 0;
        const ok = after === baseline + 5;
        return { ok, error: ok ? null : `expected ${baseline + 5} after talent, got ${after}` };
    } finally {
        await deleteItems(page, actorId, ids);
    }
}

/**
 * Equipped armour with `armourPoints.head: 4` should bump
 * `actor.system.armour.head.total` by 4 (max-per-location aggregation
 * in computeArmour). Coverage is on armour-calculator.ts.
 */
async function probeArmourAP(page: Page, actorId: string): Promise<FlowResult> {
    const baseline = (await readActorPath(page, actorId, 'system.armour.head.total')) ?? 0;
    const ids = await createItems(page, actorId, [
        {
            name: 'probe-armour-head-4',
            type: 'armour',
            system: {
                state: { equipped: true },
                armourPoints: { head: 4, body: 0, leftArm: 0, rightArm: 0, leftLeg: 0, rightLeg: 0 },
                coverage: ['head'],
            },
        },
    ]);
    if (ids.length === 0) return { ok: false, error: 'armour item create failed' };
    try {
        const after = (await readActorPath(page, actorId, 'system.armour.head.total')) ?? 0;
        const ok = after === baseline + 4;
        return { ok, error: ok ? null : `expected ${baseline + 4} head AP after equip, got ${after}` };
    } finally {
        await deleteItems(page, actorId, ids);
    }
}

/**
 * Weapon item with a transferred ActiveEffect adding +3 weaponSkill modifier.
 * Verifies the ActiveEffect transfer pipeline for items the actor "wields".
 */
async function probeWeaponAE(page: Page, actorId: string): Promise<FlowResult> {
    const baseline = (await readActorPath(page, actorId, 'system.characteristics.weaponSkill.total')) ?? 0;
    const ids = await createItems(page, actorId, [
        {
            name: 'probe-weapon-ae',
            type: 'weapon',
            // Since #265, PC weapons are no longer blanket force-equipped in
            // prepareDerivedData — state.equipped is the player's authoritative
            // draw-state. A transferred AE on an equippable item is suppressed
            // while unequipped (base-actor item-AE equip gate), so the carrier
            // must be explicitly equipped for the +3 to reach the actor.
            system: { state: { equipped: true } },
            effects: [
                {
                    name: 'probe-weapon-bonus',
                    transfer: true,
                    disabled: false,
                    changes: [
                        {
                            key: 'system.characteristics.weaponSkill.modifier',
                            value: '3',
                            mode: 2 /* ADD */,
                        },
                    ],
                },
            ],
        },
    ]);
    if (ids.length === 0) return { ok: false, error: 'weapon item create failed' };
    try {
        const after = (await readActorPath(page, actorId, 'system.characteristics.weaponSkill.total')) ?? 0;
        const ok = after === baseline + 3;
        return { ok, error: ok ? null : `expected ${baseline + 3} after weapon AE transfer, got ${after}` };
    } finally {
        await deleteItems(page, actorId, ids);
    }
}

/**
 * Cybernetic item flagged equipped with +2 toughness modifier; toggle equipped
 * off and verify the modifier drops away (covers _computeItemModifiers'
 * `item.system.equipped === true` branch). Cybernetic is used because it
 * mixes both EquippableTemplate AND ModifiersTemplate — gear has Equippable
 * but no Modifiers schema, so a `system.modifiers.*` field is dropped on
 * create and the round-trip never observes a delta.
 */
async function probeUnequipRollback(page: Page, actorId: string): Promise<FlowResult> {
    const baseline = (await readActorPath(page, actorId, 'system.characteristics.toughness.total')) ?? 0;
    const ids = await createItems(page, actorId, [
        {
            name: 'probe-cybernetic-tough-2',
            type: 'cybernetic',
            system: {
                state: { equipped: true },
                modifiers: { characteristics: { toughness: 2 } },
            },
        },
    ]);
    if (ids.length === 0) return { ok: false, error: 'cybernetic item create failed' };
    const itemId = ids[0];
    try {
        const equipped = (await readActorPath(page, actorId, 'system.characteristics.toughness.total')) ?? 0;
        if (equipped !== baseline + 2) {
            return { ok: false, error: `expected +2 when equipped, baseline=${baseline}, got=${equipped}` };
        }
        const ok = await updateItem(page, actorId, itemId, { 'system.state.equipped': false });
        if (!ok) return { ok: false, error: 'item.update({equipped:false}) threw' };
        const unequipped = (await readActorPath(page, actorId, 'system.characteristics.toughness.total')) ?? 0;
        if (unequipped !== baseline) {
            return { ok: false, error: `expected rollback to ${baseline} on unequip, got ${unequipped}` };
        }
        return { ok: true, error: null };
    } finally {
        await deleteItems(page, actorId, ids);
    }
}

/**
 * Two talents each with +4 strength — the modifier-source accumulator should
 * sum them. Covers _getTotalCharacteristicModifier's reduce loop with >1 entry.
 */
async function probeStackable(page: Page, actorId: string): Promise<FlowResult> {
    const baseline = (await readActorPath(page, actorId, 'system.characteristics.strength.total')) ?? 0;
    const ids = await createItems(page, actorId, [
        {
            name: 'probe-talent-str-a',
            type: 'talent',
            system: { modifiers: { characteristics: { strength: 4 } } },
        },
        {
            name: 'probe-talent-str-b',
            type: 'talent',
            system: { modifiers: { characteristics: { strength: 4 } } },
        },
    ]);
    if (ids.length < 2) return { ok: false, error: `stack create returned ${ids.length} ids` };
    try {
        const after = (await readActorPath(page, actorId, 'system.characteristics.strength.total')) ?? 0;
        const ok = after === baseline + 8;
        return { ok, error: ok ? null : `expected ${baseline + 8} after stacked talents, got ${after}` };
    } finally {
        await deleteItems(page, actorId, ids);
    }
}

/**
 * Talent with a skill modifier (+10 dodge) — verify it lands on
 * skills.dodge.current via _applyModifiersToSkills.
 */
async function probeSkillModifier(page: Page, actorId: string): Promise<FlowResult> {
    const baseline = (await readActorPath(page, actorId, 'system.skills.dodge.current')) ?? 0;
    const ids = await createItems(page, actorId, [
        {
            name: 'probe-talent-dodge-10',
            type: 'talent',
            system: { modifiers: { skills: { dodge: 10 } } },
        },
    ]);
    if (ids.length === 0) return { ok: false, error: 'skill-mod talent create failed' };
    try {
        const after = (await readActorPath(page, actorId, 'system.skills.dodge.current')) ?? 0;
        const ok = after === baseline + 10;
        return { ok, error: ok ? null : `expected ${baseline + 10} skills.dodge.current, got ${after}` };
    } finally {
        await deleteItems(page, actorId, ids);
    }
}

/**
 * Origin path with a flat skill modifier (+10 dodge) — verify it lands on
 * skills.dodge.current via `_registerOriginPathSkillSources` (#432). Origin
 * characteristics stay char-gen-baked (not runtime-applied), so only the skill
 * channel is exercised here.
 */
async function probeOriginSkillModifier(page: Page, actorId: string): Promise<FlowResult> {
    const baseline = (await readActorPath(page, actorId, 'system.skills.dodge.current')) ?? 0;
    const ids = await createItems(page, actorId, [
        {
            name: 'probe-origin-dodge-10',
            type: 'originPath',
            system: { modifiers: { skills: { dodge: 10 } } },
        },
    ]);
    if (ids.length === 0) return { ok: false, error: 'origin skill-mod create failed' };
    try {
        const after = (await readActorPath(page, actorId, 'system.skills.dodge.current')) ?? 0;
        const ok = after === baseline + 10;
        return { ok, error: ok ? null : `expected ${baseline + 10} skills.dodge.current from origin, got ${after}` };
    } finally {
        await deleteItems(page, actorId, ids);
    }
}

/**
 * Origin path with a scoped (situational) skill modifier — verify it surfaces via
 * `WH40KAcolyte.getSituationalModifiers('skills')` as a roll-dialog toggle (#432).
 */
async function probeOriginSituational(page: Page, actorId: string): Promise<FlowResult> {
    const ids = await createItems(page, actorId, [
        {
            name: 'probe-origin-situational',
            type: 'originPath',
            system: { modifiers: { situational: { skills: [{ key: 'navigate', value: 20, condition: 'In an enclosed space' }] } } },
        },
    ]);
    if (ids.length === 0) return { ok: false, error: 'origin situational create failed' };
    try {
        const found = await page.evaluate((idArg: string) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context globalThis.game (Foundry global, no repo type)
            const gameGlobal = (globalThis as unknown as FoundryWindow).game;
            const actor = gameGlobal.actors?.get?.(idArg);
            if (typeof actor?.getSituationalModifiers !== 'function') return false;
            return actor.getSituationalModifiers('skills').some((m) => m.key === 'navigate' && m.source === 'probe-origin-situational');
        }, actorId);
        return { ok: found, error: found ? null : 'origin situational navigate toggle did not surface via getSituationalModifiers' };
    } finally {
        await deleteItems(page, actorId, ids);
    }
}

/**
 * Verify a condition-style AE with a NEGATIVE characteristic modifier lands at
 * the expected magnitude. Mirrors `createConditionEffect`'s Blinded definition
 * (system.characteristics.weaponSkill.modifier -= 30) by creating the AE
 * directly so the test doesn't depend on the rules/active-effects.ts helper
 * being importable from page.evaluate.
 */
async function probeConditionMagnitude(page: Page, actorId: string): Promise<FlowResult> {
    const baseline = (await readActorPath(page, actorId, 'system.characteristics.weaponSkill.total')) ?? 0;
    const result = await page.evaluate(async (actorIdArg: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context globalThis.game (Foundry global, no repo type)
        const gameGlobal = (globalThis as unknown as FoundryWindow).game;
        const actor = gameGlobal.actors?.get?.(actorIdArg);
        if (!actor?.createEmbeddedDocuments) return { effectId: null, error: 'actor missing createEmbeddedDocuments' };
        try {
            const created = await actor.createEmbeddedDocuments('ActiveEffect', [
                {
                    name: 'probe-stunned-magnitude',
                    disabled: false,
                    changes: [{ key: 'system.characteristics.weaponSkill.modifier', value: '-30', mode: 2 /* ADD */ }],
                },
            ]);
            const id = created[0]?.id ?? null;
            return { effectId: id, error: null };
        } catch (err) {
            return { effectId: null, error: err instanceof Error ? err.message : String(err) };
        }
    }, actorId);
    if (result.effectId === null) return { ok: false, error: `condition AE create failed: ${result.error ?? 'unknown'}` };
    const effectId = result.effectId;
    try {
        const after = (await readActorPath(page, actorId, 'system.characteristics.weaponSkill.total')) ?? 0;
        const ok = after === baseline - 30;
        return { ok, error: ok ? null : `expected ${baseline - 30} after -30 condition mod, got ${after}` };
    } finally {
        await page
            .evaluate(
                async ({ actorId: actorIdCleanup, effectId: effectIdCleanup }) => {
                    // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context globalThis.game (Foundry global, no repo type)
                    const gameGlobal = (globalThis as unknown as FoundryWindow).game;
                    const actor = gameGlobal.actors?.get?.(actorIdCleanup);
                    try {
                        await actor?.deleteEmbeddedDocuments?.('ActiveEffect', [effectIdCleanup]);
                    } catch {
                        /* best-effort */
                    }
                },
                { actorId, effectId },
            )
            .catch(() => undefined);
    }
}

test.describe.serial('modifiers / equipment-effect pipeline (Tier B)', () => {
    test('every supported modifier flow lands on actor derived data', async ({ page }) => {
        await joinOrSkip(page);

        const parent = await createParentActor(page);
        expect('id' in parent, `parent actor create failed: ${'error' in parent ? parent.error : 'unknown'}`).toBe(true);
        const actorId = (parent as ActorRef).id;

        const failures: string[] = [];
        try {
            const probes: Array<{ flow: string; run: () => Promise<FlowResult> }> = [
                { flow: FLOW_TALENT, run: async () => probeTalentModifier(page, actorId) },
                { flow: FLOW_ARMOUR_AP, run: async () => probeArmourAP(page, actorId) },
                { flow: FLOW_WEAPON_AE, run: async () => probeWeaponAE(page, actorId) },
                { flow: FLOW_UNEQUIP, run: async () => probeUnequipRollback(page, actorId) },
                { flow: FLOW_STACK, run: async () => probeStackable(page, actorId) },
                { flow: FLOW_SKILL, run: async () => probeSkillModifier(page, actorId) },
                { flow: FLOW_ORIGIN_SKILL, run: async () => probeOriginSkillModifier(page, actorId) },
                { flow: FLOW_ORIGIN_SIT, run: async () => probeOriginSituational(page, actorId) },
                { flow: FLOW_CONDITION_MAG, run: async () => probeConditionMagnitude(page, actorId) },
            ];
            for (const probe of probes) {
                const result = await probe.run();
                if (result.ok) {
                    recordCoverage('modifier.flow', probe.flow);
                } else {
                    failures.push(`${probe.flow}: ${result.error ?? 'unknown error'}`);
                }
            }
        } finally {
            await deleteActor(page, actorId).catch(() => undefined);
        }

        expect(failures, `${failures.length} modifier flow(s) failed:\n  - ${failures.join('\n  - ')}`).toEqual([]);
    });
});
