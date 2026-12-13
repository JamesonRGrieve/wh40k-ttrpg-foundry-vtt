import type { Page } from '@playwright/test';
import { createActor, deleteDocuments, prepareStage, restoreSettings, setWorldSettings } from './combat-resolution-flow';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { compendiumUuid } from './lib/pack-lookup';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';

/**
 * Tier B — reloading from carried ammunition with standard ammunition tracked (#786).
 *
 * The homebrew `standard-ammo-tracking` setting is on, so a reload draws on an
 * ammunition item in the bearer's inventory. Three bearers, each reloading from
 * the weapon sheet's Reload control:
 *
 *   1. A gunner carrying an Autogun Magazine (a full compendium copy) is refused for
 *      a Laspistol: the magazine is solid-projectile ammunition, not a charge pack.
 *   2. A second gunner carries the magazine as the lean stub a live character stores
 *      (join key and quantity only, joined in memory). It is refused for the
 *      Laspistol too, and reads its weapon types from the compendium.
 *   3. The first gunner's Autogun reloads from the magazine.
 *   4. A bearer carrying no ammunition at all is told so, not that none fits.
 *
 * Each step records a `reload-ammunition.flow` coverage key; keep RELOAD_FLOWS in
 * sync with the denominator in scripts/e2e-coverage.mjs.
 */

const RELOAD_FLOWS = ['wrong-type-refused', 'lean-wrong-type-refused', 'own-type-reloads', 'none-carried'] as const;

const AUTOGUN = compendiumUuid({ line: 'dh2', category: 'weapons' }, 'r5S6t7U8v9W0x1Y2');
const LASPISTOL = compendiumUuid({ line: 'dh2', category: 'weapons' }, 'f1G2h3I4j5K6l7M8');
/** The notification the last reload raised, as {@link reloadFromSheet} marks it. */
const NOTICE = '[data-e2e-reload-notice]';
const AUTOGUN_MAGAZINE = compendiumUuid({ line: 'dh2', category: 'ammo', homebrew: true }, 'AutogunMagDh2001');

/** What a reload left behind: the warning or notice it raised, the weapon's clip and the ammunition's quantity. */
interface ReloadOutcome {
    notice: string;
    clip: number;
    ammoLeft: number | null;
}

/**
 * Empty a weapon's clip, open its sheet and click Reload, as a player does; returns
 * the notification the reload raised and what it left in the clip and the ammunition.
 */
async function reloadFromSheet(page: Page, actorId: string, weaponId: string, ammoId: string | null): Promise<ReloadOutcome> {
    return page.evaluate(
        async ({ actor, weapon, ammo }) => {
            interface ItemDoc {
                id: string;
                system: { clip?: { value: number }; quantity?: number };
                update: (data: object) => Promise<object>;
                sheet: { id: string; element: HTMLElement | null; render: (force: boolean) => Promise<object>; close: () => Promise<object> };
            }
            interface ActorDoc {
                items: { get: (id: string) => ItemDoc | undefined };
            }
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
            const g = globalThis as unknown as { game: { actors: { get: (id: string) => ActorDoc | undefined } } };
            const owner = g.game.actors.get(actor);
            const item = owner?.items.get(weapon);
            if (owner === undefined || item === undefined) throw new Error('weapon not on the actor');
            await item.update({ 'system.clip.value': 0 });
            await item.sheet.render(true);
            await globalThis.wh40kE2E.waitFor(() => (item.sheet.element?.querySelector('[data-action="reload"]') ?? null) !== null, 'the weapon sheet');
            const before = new Set(Array.from(document.querySelectorAll('#notifications .notification')));
            item.sheet.element?.querySelector<HTMLElement>('[data-action="reload"]')?.click();
            let notice = '';
            for (const old of Array.from(document.querySelectorAll('[data-e2e-reload-notice]'))) old.removeAttribute('data-e2e-reload-notice');
            await globalThis.wh40kE2E.waitFor(() => {
                const fresh = Array.from(document.querySelectorAll('#notifications .notification')).find((el) => !before.has(el));
                notice = fresh?.textContent.trim() ?? '';
                // Marked so the capture frames this notification; the list holding it has no box of its own.
                fresh?.setAttribute('data-e2e-reload-notice', '');
                return notice !== '';
            }, 'the reload notification');
            await globalThis.wh40kE2E.settle(200);
            const clip = owner.items.get(weapon)?.system.clip?.value ?? -1;
            const ammoLeft = ammo === null ? null : owner.items.get(ammo)?.system.quantity ?? null;
            await item.sheet.close();
            return { notice, clip, ammoLeft };
        },
        { actor: actorId, weapon: weaponId, ammo: ammoId },
    );
}

/** The localized text of a langpack key, formatted with `data`, on the page's client. */
async function localized(page: Page, key: string, data: Record<string, string>): Promise<string> {
    return page.evaluate(
        ({ k, d }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
            const g = globalThis as unknown as { game: { i18n: { format: (key: string, data: object) => string } } };
            return g.game.i18n.format(k, d);
        },
        { k: key, d: data },
    );
}

/** The weapon types an owned ammunition item reads at runtime (after the in-memory join). */
async function ammoWeaponTypes(page: Page, actorId: string, ammoId: string): Promise<string[]> {
    return page.evaluate(
        ({ actor, ammo }) => {
            interface AmmoDoc {
                system: { weaponTypes: Set<string> };
            }
            interface ActorDoc {
                items: { get: (id: string) => AmmoDoc | undefined };
            }
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
            const g = globalThis as unknown as { game: { actors: { get: (id: string) => ActorDoc | undefined } } };
            return Array.from(g.game.actors.get(actor)?.items.get(ammo)?.system.weaponTypes ?? []);
        },
        { actor: actorId, ammo: ammoId },
    );
}

test.describe.serial('Reloading from carried ammunition (Tier B, DH2)', () => {
    test('a magazine reloads its own weapon, not another type, and a bearer without ammunition is told so (#786)', async ({ page }) => {
        await joinOrSkip(page);
        await prepareStage(page);
        const settings = await setWorldSettings(page, { 'standard-ammo-tracking': true });
        const gunner = await createActor(page, {
            data: { name: 'Magazine Gunner', type: 'dh2-character', img: 'icons/svg/mystery-man.svg', system: { gameSystem: 'dh2' } },
            compendiumItems: [{ uuid: AUTOGUN }, { uuid: LASPISTOL }, { uuid: AUTOGUN_MAGAZINE, system: { quantity: 30 } }],
        });
        const lean = await createActor(page, {
            data: { name: 'Lean Gunner', type: 'dh2-character', img: 'icons/svg/mystery-man.svg', system: { gameSystem: 'dh2' } },
            compendiumItems: [{ uuid: LASPISTOL }],
            items: [{ name: 'Autogun Magazine', type: 'ammunition', _stats: { compendiumSource: AUTOGUN_MAGAZINE }, system: { quantity: 30 } }],
        });
        const empty = await createActor(page, {
            data: { name: 'Empty Gunner', type: 'dh2-character', img: 'icons/svg/mystery-man.svg', system: { gameSystem: 'dh2' } },
            compendiumItems: [{ uuid: AUTOGUN }],
        });
        try {
            const gunnerAutogun = gunner.items['Autogun'] ?? '';
            const gunnerLaspistol = gunner.items['Laspistol'] ?? '';
            const gunnerMagazine = gunner.items['Autogun Magazine'] ?? '';
            const leanLaspistol = lean.items['Laspistol'] ?? '';
            const leanMagazine = lean.items['Autogun Magazine'] ?? '';
            const emptyAutogun = empty.items['Autogun'] ?? '';

            /* ---- 1. The magazine does not fit a Laspistol ---- */
            const noFit = await localized(page, 'WH40K.Reload.NoCompatibleAmmo', { name: 'Laspistol' });
            const wrongType = await reloadFromSheet(page, gunner.id, gunnerLaspistol, gunnerMagazine);
            expect(wrongType.notice, 'an Autogun Magazine is refused for a Laspistol').toBe(noFit);
            expect(wrongType.clip, 'the Laspistol stays empty').toBe(0);
            expect(wrongType.ammoLeft, 'the magazine keeps its rounds').toBe(30);
            await snap(page, 'reload-wrong-type-refused', { selector: NOTICE });
            recordCoverage('reload-ammunition.flow', 'wrong-type-refused');

            /* ---- 2. The lean, joined magazine reads its weapon types and is refused too ---- */
            const leanTypes = await ammoWeaponTypes(page, lean.id, leanMagazine);
            expect(leanTypes, 'the lean magazine reads its weapon types from the compendium').toEqual(['solid-projectile']);
            const leanWrongType = await reloadFromSheet(page, lean.id, leanLaspistol, leanMagazine);
            expect(leanWrongType.notice, 'a lean Autogun Magazine is refused for a Laspistol').toBe(noFit);
            expect(leanWrongType.ammoLeft, 'the lean magazine keeps its rounds').toBe(30);
            recordCoverage('reload-ammunition.flow', 'lean-wrong-type-refused');

            /* ---- 3. The magazine reloads the Autogun ---- */
            const ownType = await reloadFromSheet(page, gunner.id, gunnerAutogun, gunnerMagazine);
            expect(ownType.clip, 'the Autogun is reloaded to a full clip').toBe(30);
            expect(ownType.ammoLeft, 'the magazine gave up its rounds').toBe(0);
            await snap(page, 'reload-own-type', { selector: NOTICE });
            recordCoverage('reload-ammunition.flow', 'own-type-reloads');

            /* ---- 4. A bearer with no ammunition is told so ---- */
            const noneCarried = await localized(page, 'WH40K.Reload.NoAmmunitionCarried', { actor: 'Empty Gunner', name: 'Autogun' });
            const nothing = await reloadFromSheet(page, empty.id, emptyAutogun, null);
            expect(nothing.notice, 'a bearer with no ammunition is told they carry none').toBe(noneCarried);
            expect(nothing.clip, 'the Autogun stays empty').toBe(0);
            await snap(page, 'reload-none-carried', { selector: NOTICE });
            recordCoverage('reload-ammunition.flow', 'none-carried');
            expect(RELOAD_FLOWS).toHaveLength(4);
        } finally {
            await restoreSettings(page, settings);
            await deleteDocuments(page, { actors: [gunner.id, lean.id, empty.id] });
        }
    });
});
