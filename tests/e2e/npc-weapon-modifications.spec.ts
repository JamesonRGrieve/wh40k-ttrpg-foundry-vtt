import type { Page } from '@playwright/test';
import { type HarnessScene, installAttackHarness, leanWeapon } from './lib/attack-harness';
import { popOutChatMessage, showChatMessage } from './lib/chat-capture';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { compendiumUuid } from './lib/pack-lookup';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B: modifications fitted to an NPC's own weapon take effect (playtest report:
 * a Targeter and a Hellgun Capacitor on a DH1 Sergeant's Hellpistol did nothing).
 *
 * - The DH1 Targeter, fitted from its compendium, adds its printed +10 to the
 *   attack as a row named for it. Its +10 used to live only in prose, and a fitted
 *   modification's to-hit never reached the attack at all.
 * - A clip modification on the NPC's weapon raises its clip, and a GM's edit to
 *   that modification after fitting reaches the weapon.
 * - Modification effects are data, not a name-keyed table in code: the DH2 Red-Dot
 *   Laser Sight adds its +10 to a single shot, the Compact halves a clip, and Mono
 *   takes the Primitive quality off a blade.
 * - A compendium-fitted modification's values edited on the weapon's own sheet
 *   apply to that weapon only (the compendium entry is unchanged), and reverting
 *   returns the weapon to the modification's values.
 *
 * Each flow records under `npc-weapon-modifications.flow`. Keys MUST match
 * NPC_WEAPON_MODIFICATION_FLOWS in scripts/e2e-coverage.mjs.
 */

const NPC_WEAPON_MODIFICATION_FLOWS = [
    'targeter-in-attack',
    'red-dot-single-shot',
    'clip-raised',
    'compact-halves-clip',
    'mono-loses-primitive',
    'clip-edit-applies',
    'own-values-edited',
    'own-values-reverted',
] as const;
type FlowName = (typeof NPC_WEAPON_MODIFICATION_FLOWS)[number];

const PREFIX = 'e2e npc mods';
const LASGUN = compendiumUuid({ line: 'dh2', category: 'weapons' }, 'z3A4b5C6d7E8f9G0');

interface ItemLike {
    id: string;
    uuid: string;
    name: string;
    type: string;
    system: {
        modifiers: { toHit?: number };
        addedQualities?: Set<string>;
        removedQualities?: Set<string>;
        effectiveSpecial?: Set<string>;
        effectiveClipMax?: number;
        clip?: { max: number };
        clipCapacity?: number;
        activeModeSingleUse?: boolean;
        _modificationModifiers?: { clip: number; clipMultiplier: number };
        modifications: Array<{ name: string; uuid: string; own?: boolean; cachedModifiers?: { clipMultiplier?: number } }>;
        _modificationToHits: Array<{ name: string; toHit: number }>;
    };
    sheet: { id: string; element: HTMLElement | null; render: (options: { force: boolean }) => Promise<object> };
    update: (data: object) => Promise<object>;
    delete: () => Promise<object>;
    prepareData: () => void;
}
interface ActorLike {
    id: string;
    name: string;
    items: { get: (id: string) => ItemLike | undefined; contents: ItemLike[] };
    createEmbeddedDocuments: (type: 'Item', data: object[]) => Promise<ItemLike[]>;
    delete: () => Promise<object>;
}
interface PackLike {
    metadata: { type: string; flags?: { 'wh40k-rpg'?: { line?: string; category?: string; homebrew?: boolean } } };
    getIndex: () => Promise<Iterable<{ _id: string; name: string; uuid: string }>>;
}
interface Globals {
    Actor: { create: (d: object) => Promise<ActorLike | null> };
    Item: { create: (d: object) => Promise<ItemLike | null> };
    fromUuid: (uuid: string) => Promise<ItemLike | null>;
    game: {
        actors: { get: (id: string) => ActorLike | undefined; filter: (fn: (a: ActorLike) => boolean) => ActorLike[] };
        items: { filter: (fn: (i: ItemLike) => boolean) => ItemLike[] };
        packs: Iterable<PackLike>;
    };
    foundry: {
        applications: {
            instances: Map<
                string,
                {
                    id: string;
                    element: HTMLElement;
                    rendered: boolean;
                    actionData?: { rollData?: { weapon?: { id: string }; assembleFinalModifiers?: () => Record<string, number> } };
                    close: () => Promise<object>;
                }
            >;
        };
    };
}

interface SetUp {
    actorId: string;
    weaponId: string;
    clipModId: string;
    knifeId: string;
    compactId: string;
    targeter: boolean;
    /** The DH2 Red-Dot Laser Sight's fitted entry, for the harness lasgun; null when its compendium entry is missing. */
    redDot: object | null;
    missing: string[];
}

/**
 * A DH1 NPC with a 20-round hellpistol (the DH1 Targeter from its compendium and a
 * world clip modification fitted), a primitive knife with the DH2 Mono, and a
 * 20-round pistol with the DH2 Compact.
 */
async function setUp(page: Page): Promise<SetUp> {
    return page.evaluate(async (prefix: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as Globals;
        // A fitted-modification entry, as the weapon sheet's fitting writes it.
        const makeEntry = (uuid: string, name: string, modifiers: object): object => ({
            uuid,
            name,
            active: true,
            category: 'sight',
            cachedModifiers: modifiers,
        });
        // A compendium modification's entry: its numbers and quality changes, cached as fitting caches them.
        const listOf = (set: Set<string> | undefined): string[] => (set === undefined ? [] : [...set]);
        const entryOf = (doc: ItemLike): object =>
            makeEntry(doc.uuid, doc.name, {
                ...doc.system.modifiers,
                addedQualities: listOf(doc.system.addedQualities),
                removedQualities: listOf(doc.system.removedQualities),
            });
        const findMod = async (line: string, name: string): Promise<ItemLike | null> => {
            for (const pack of g.game.packs) {
                const flags = pack.metadata.flags?.['wh40k-rpg'];
                if (pack.metadata.type !== 'Item' || flags?.line !== line || flags.category !== 'weapon-mods' || flags.homebrew === true) continue;
                // eslint-disable-next-line no-await-in-loop -- one pack at a time, stopping at the modification
                const hit = [...(await pack.getIndex())].find((row) => row.name === name);
                // eslint-disable-next-line no-await-in-loop -- its document, for the modifiers the fitting caches
                if (hit !== undefined) return g.fromUuid(hit.uuid);
            }
            return null;
        };
        const targeter = await findMod('dh1', 'Targeter');
        const [redDot, mono, compact] = await Promise.all([findMod('dh2', 'Red-Dot Laser Sight'), findMod('dh2', 'Mono'), findMod('dh2', 'Compact')]);
        const missing = Object.entries({ redDot, mono, compact }).flatMap(([key, doc]) => (doc === null ? [key] : []));
        const clipMod = await g.Item.create({
            name: `${prefix} capacitor`,
            type: 'weaponModification',
            system: { category: 'magazine', modifiers: { clip: 10 } },
        });
        const actor = await g.Actor.create({ name: `${prefix} sergeant`, type: 'dh1-npc' });
        if (actor === null || clipMod === null) throw new Error('probe documents not created');
        const created = await actor.createEmbeddedDocuments('Item', [
            {
                name: `${prefix} hellpistol`,
                type: 'weapon',
                system: { class: 'pistol', clip: { max: 20, value: 20 }, damage: { formula: '1d10+3' }, attack: { range: { value: 35 } } },
            },
            {
                name: `${prefix} knife`,
                type: 'weapon',
                system: { class: 'melee', melee: true, special: ['primitive-8'], damage: { formula: '1d5' } },
            },
            {
                name: `${prefix} compact pistol`,
                type: 'weapon',
                system: { class: 'pistol', clip: { max: 20, value: 20 }, damage: { formula: '1d10+2' }, attack: { range: { value: 30 } } },
            },
        ]);
        // Foundry returns created documents in any order: find each weapon by its name.
        const named = (name: string): (typeof created)[number] | undefined => created.find((item) => item.name === `${prefix} ${name}`);
        const [weapon, knife, compactPistol] = [named('hellpistol'), named('knife'), named('compact pistol')];
        if (weapon === undefined || knife === undefined || compactPistol === undefined) throw new Error('weapons not created');
        const fitted = [makeEntry(clipMod.uuid, clipMod.name, { clip: 10 })];
        if (targeter !== null) fitted.push(makeEntry(targeter.uuid, targeter.name, targeter.system.modifiers));
        await weapon.update({ 'system.modifications': fitted });
        if (mono !== null) await knife.update({ 'system.modifications': [entryOf(mono)] });
        if (compact !== null) await compactPistol.update({ 'system.modifications': [entryOf(compact)] });
        await globalThis.wh40kE2E.settle(500);
        return {
            actorId: actor.id,
            weaponId: weapon.id,
            clipModId: clipMod.id,
            knifeId: knife.id,
            compactId: compactPistol.id,
            targeter: targeter !== null,
            redDot: redDot === null ? null : entryOf(redDot),
            missing,
        };
    }, PREFIX);
}

async function clipMax(page: Page, actorId: string, weaponId: string): Promise<number> {
    return page.evaluate(
        (args: { actorId: string; weaponId: string }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const weapon = (globalThis as unknown as Globals).game.actors.get(args.actorId)?.items.get(args.weaponId);
            weapon?.prepareData();
            return weapon?.system.effectiveClipMax ?? -1;
        },
        { actorId, weaponId },
    );
}

/** What a weapon's effective clip is made of, for a failing clip flow's message. */
async function clipParts(page: Page, actorId: string, weaponId: string): Promise<string> {
    return page.evaluate(
        (args: { actorId: string; weaponId: string }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const system = (globalThis as unknown as Globals).game.actors.get(args.actorId)?.items.get(args.weaponId)?.system;
            if (system === undefined) return 'weapon missing';
            return JSON.stringify({
                clipMax: system.clip?.max,
                capacity: system.clipCapacity,
                singleUse: system.activeModeSingleUse,
                summed: system._modificationModifiers,
                fitted: system.modifications.map((m) => ({ uuid: m.uuid, cachedClipMultiplier: m.cachedModifiers?.clipMultiplier })),
            });
        },
        { actorId, weaponId },
    );
}

async function cleanup(page: Page): Promise<void> {
    await page.evaluate(async (prefix: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as Globals;
        // Only document sheets: closing every application also closes core UI (the sidebar).
        for (const app of g.foundry.applications.instances.values()) if ('document' in app) await app.close();
        await Promise.all(g.game.actors.filter((a) => a.name.startsWith(prefix)).map(async (a) => a.delete()));
        await Promise.all(g.game.items.filter((i) => i.name.startsWith(prefix)).map(async (i) => i.delete()));
    }, PREFIX);
}

test.describe.serial("modifications on an NPC's weapon (Tier B)", () => {
    test.setTimeout(scaledMs(240_000));
    test("an NPC's fitted Targeter adds +10 to the attack, and its clip modification raises the clip", async ({ page }) => {
        await joinOrSkip(page);
        await installAttackHarness(page);
        await cleanup(page);
        const ids = await setUp(page);
        expect(ids.targeter, 'the DH1 Targeter is in its compendium').toBe(true);
        expect(ids.missing, 'the DH2 Red-Dot Laser Sight, Mono and Compact are in their compendium').toEqual([]);
        const results: Array<{ name: FlowName; ok: boolean; detail: string }> = [];

        // A real single-shot attack with the NPC's lasgun, the Targeter and the Red-Dot Laser
        // Sight fitted: its card has a Targeter +10 row and, as a single shot, a Red-Dot +10 row.
        const targeterMods = await page.evaluate((actorId: string) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as Globals;
            const fitted = g.game.actors.get(actorId)?.items.contents.flatMap((i) => i.system.modifications) ?? [];
            return fitted.find((m) => m.name === 'Targeter') ?? null;
        }, ids.actorId);
        const scene: HarnessScene = await page.evaluate(
            async (args: { lasgun: object; mods: object[]; prefix: string }) =>
                globalThis.wh40kAttack.setup({
                    width: 1200,
                    height: 800,
                    tokens: [
                        {
                            key: 'firer',
                            name: `${args.prefix} marksman`,
                            type: 'dh1-npc',
                            x: 300,
                            y: 400,
                            items: [{ ...args.lasgun, system: { clip: { value: 30 }, modifications: args.mods } }],
                        },
                        { key: 'target', name: `${args.prefix} target`, type: 'dh1-npc', x: 700, y: 400, disposition: -1 },
                    ],
                }),
            { lasgun: leanWeapon('Lasgun', LASGUN, 30), mods: [targeterMods, ids.redDot].filter((m): m is object => m !== null), prefix: PREFIX },
        );
        const attack = await page.evaluate(async (a) => globalThis.wh40kAttack.attack(a), {
            firer: scene.tokens['firer'] ?? '',
            target: scene.tokens['target'] ?? '',
            weaponName: 'Lasgun',
            faces: [[50, 100] satisfies [number, number]],
        });
        // Each card the attack posted, shown in the chat log and read as the player sees it.
        const cards: string[] = [];
        for (const id of attack.messageIds) {
            // eslint-disable-next-line no-await-in-loop -- one card after another into view
            const selector = await showChatMessage(page, id);
            // eslint-disable-next-line no-await-in-loop -- its text once it is in view
            cards.push(await page.locator(selector).innerText());
        }
        const card = cards.join(' ').replace(/\s+/g, ' ');
        results.push({
            name: 'targeter-in-attack',
            ok: /Targeter\s*\+?10/.test(card),
            detail: `card: ${card.slice(0, 400)}; notices: ${attack.notices.join(' | ')}`,
        });
        results.push({ name: 'red-dot-single-shot', ok: /Red[- ]Dot Laser Sight\s*\+?10/.test(card), detail: `card: ${card.slice(0, 400)}` });
        const cardId = attack.messageIds.at(0);
        if (cardId !== undefined) await snap(page, 'npc-weapon-targeter-attack-card', { selector: await popOutChatMessage(page, cardId) });
        await page.evaluate(async () => globalThis.wh40kAttack.teardown());

        const raised = await clipMax(page, ids.actorId, ids.weaponId);
        results.push({ name: 'clip-raised', ok: raised === 30, detail: `clip max ${raised}` });

        // The DH2 Compact halves a 20-round clip; the DH2 Mono takes Primitive (8) off a knife.
        const halved = await clipMax(page, ids.actorId, ids.compactId);
        const halvedParts = halved === 10 ? '' : ` (${await clipParts(page, ids.actorId, ids.compactId)})`;
        results.push({ name: 'compact-halves-clip', ok: halved === 10, detail: `clip max ${halved}${halvedParts}` });
        const knifeQualities = await page.evaluate(
            (args: { actorId: string; knifeId: string }) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                const knife = (globalThis as unknown as Globals).game.actors.get(args.actorId)?.items.get(args.knifeId);
                knife?.prepareData();
                return [...(knife?.system.effectiveSpecial ?? [])];
            },
            { actorId: ids.actorId, knifeId: ids.knifeId },
        );
        results.push({
            name: 'mono-loses-primitive',
            ok: !knifeQualities.some((q) => q.startsWith('primitive')),
            detail: `knife qualities ${JSON.stringify(knifeQualities)}`,
        });
        await page.evaluate(async (id: string) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const mod = (globalThis as unknown as Globals).game.items.filter((i) => i.id === id).at(0);
            await mod?.update({ 'system.modifiers.clip': 180 });
        }, ids.clipModId);
        const edited = await clipMax(page, ids.actorId, ids.weaponId);
        results.push({ name: 'clip-edit-applies', ok: edited === 200, detail: `clip max after the edit ${edited}` });

        // The compendium Targeter's to-hit edited on this weapon's sheet: the weapon
        // applies its own +20, the compendium entry keeps its +10, and reverting
        // returns the weapon to it.
        const sheetId = await page.evaluate(async (args: { actorId: string; weaponId: string }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const weapon = (globalThis as unknown as Globals).game.actors.get(args.actorId)?.items.get(args.weaponId);
            if (weapon === undefined) return '';
            await weapon.sheet.render({ force: true });
            await globalThis.wh40kE2E.pollUntil(() => weapon.sheet.element?.querySelector('[data-action="toggleEditMode"]') != null);
            return weapon.sheet.id;
        }, ids);
        const sheet = page.locator(`#${sheetId}`);
        await sheet
            .locator('[data-action="toggleEditMode"]')
            .first()
            .click({ timeout: scaledMs(15_000) });
        const targeterRow = sheet.locator('[data-mod-row="1"]');
        await targeterRow.waitFor({ state: 'attached', timeout: scaledMs(15_000) });
        // The sheet opens with its details folded away: Show Details first.
        if ((await sheet.locator('.wh40k-weapon-body.collapsed').count()) > 0) await sheet.locator('[data-action="toggleBody"]').click();
        await targeterRow.locator('[data-action="customiseModification"]').click({ timeout: scaledMs(15_000) });
        const toHitInput = targeterRow.locator('input[name="system.modifications.1.cachedModifiers.toHit"]');
        await toHitInput.waitFor({ timeout: scaledMs(15_000) });
        await toHitInput.fill('20');
        await toHitInput.press('Tab');
        const readTargeter = async (): Promise<{ own: boolean; applied: number; compendium: number }> =>
            page.evaluate(async (args: { actorId: string; weaponId: string }) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                const g = globalThis as unknown as Globals;
                const weapon = g.game.actors.get(args.actorId)?.items.get(args.weaponId);
                const entry = weapon?.system.modifications.at(1);
                const source = entry === undefined ? null : await g.fromUuid(entry.uuid);
                return {
                    own: entry?.own ?? false,
                    applied: weapon?.system._modificationToHits.find((row) => row.name === 'Targeter')?.toHit ?? 0,
                    compendium: source?.system.modifiers.toHit ?? -1,
                };
            }, ids);
        await expect.poll(async () => (await readTargeter()).applied, { timeout: scaledMs(15_000) }).toBe(20);
        const ownValues = await readTargeter();
        results.push({
            name: 'own-values-edited',
            ok: ownValues.own && ownValues.applied === 20 && ownValues.compendium === 10,
            detail: JSON.stringify(ownValues),
        });
        await snap(page, 'npc-weapon-modification-own-values', { selector: `#${sheetId}` });
        await targeterRow.locator('[data-action="revertModification"]').click({ timeout: scaledMs(15_000) });
        await expect.poll(async () => (await readTargeter()).own, { timeout: scaledMs(15_000) }).toBe(false);
        const reverted = await readTargeter();
        results.push({ name: 'own-values-reverted', ok: !reverted.own && reverted.applied === 10, detail: JSON.stringify(reverted) });

        await cleanup(page);
        const failures: string[] = [];
        for (const flow of NPC_WEAPON_MODIFICATION_FLOWS) {
            const result = results.find((r) => r.name === flow);
            if (result?.ok === true) recordCoverage('npc-weapon-modifications.flow', flow);
            else failures.push(`flow ${flow}: ${result?.detail ?? 'flow did not run'}`);
        }
        expect(failures, failures.join('\n')).toEqual([]);
    });
});
