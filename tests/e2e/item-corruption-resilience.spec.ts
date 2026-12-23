import type { Page } from '@playwright/test';
import { joinAsGM } from './lib/join';
import { expect, test } from './lib/test';

/**
 * Tier B regression for the 2026-05 "empty inventories" incident on the live
 * Solenne PCs. Owned items had been imported as raw multi-system compendium blobs
 * (`type: { dh2: "las", … }`). Under V14 strict validation each such item failed
 * `_initialize` and was dropped from the actor, silently emptying the inventory.
 *
 * This asserts the DataModel `_migrateData` flattens per-line variant containers to
 * the active line, so the item LOADS (is not dropped) and renders on the Equipment tab.
 */

interface ItemSystem {
    class?: string;
    type?: string;
    discipline?: string;
    disciplineTree?: string;
}
interface ItemDoc {
    id?: string;
    name?: string;
    type?: string;
    system?: ItemSystem;
}
interface ItemSource {
    name: string;
    type: string;
    system: Record<string, string | { dh2: string }>;
}
interface SheetRef {
    render?: (force?: boolean) => Promise<void>;
    close?: () => Promise<void>;
    element?: HTMLElement | null;
}
interface ActorDoc {
    id?: string;
    items?: { size: number; contents: ItemDoc[] };
    sheet?: SheetRef;
    createEmbeddedDocuments?: (type: string, data: ItemSource[]) => Promise<ItemDoc[]>;
    delete?: () => Promise<void>;
}
interface ActorStatic {
    create: (data: { name: string; type: string }) => Promise<ActorDoc>;
}

interface ProbeResult {
    created: number;
    liveCount: number;
    allNamedPresent: boolean;
    weaponBlobType: string | undefined;
    psychicDiscipline: string | undefined;
    psychicDisciplineTree: string | undefined;
    backpackRows: number;
}

async function probe(page: Page): Promise<ProbeResult> {
    const result = await page.evaluate(async (): Promise<ProbeResult> => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry's global `Actor` document class is untyped inside page.evaluate
        const g = globalThis as unknown as { Actor: ActorStatic };
        const actor = await g.Actor.create({ name: 'ZZItemCorruptionTest', type: 'dh2-character' });
        const sources: ItemSource[] = [
            // raw per-line variant blob — must be flattened to the active line then validate
            { name: 'Blob Laspistol', type: 'weapon', system: { class: { dh2: 'pistol' }, type: { dh2: 'las' } } },
            { name: 'Flak Vest', type: 'armour', system: { type: { dh2: 'flak' } } },
            // title-case psychic discipline — production token-drop crash, must load and keep its printed name
            { name: 'TitleCase Power', type: 'psychicPower', system: { discipline: 'Telepathy' } },
            // control: a plain valid item
            { name: 'Plain Sack', type: 'gear', system: {} },
        ];
        const created = (await actor.createEmbeddedDocuments?.('Item', sources)) ?? [];
        const byName = (n: string): ItemDoc | undefined => actor.items?.contents.find((i) => i.name === n);

        let backpackRows = 0;
        const sheet = actor.sheet;
        if (sheet?.render) {
            await sheet.render(true);
            const countBackpackRows = (): number => {
                const root = sheet.element ?? null;
                const equip = root?.querySelector('section[data-tab="equipment"]') ?? root?.querySelector('.tab[data-tab="equipment"]');
                return equip?.querySelectorAll('tbody tr').length ?? 0;
            };
            // Wait for the inventory rows to render (the assertion reports a miss).
            await globalThis.wh40kE2E.pollUntil(() => countBackpackRows() >= 3);
            backpackRows = countBackpackRows();
            await sheet.close?.();
        }

        const out: ProbeResult = {
            created: created.length,
            liveCount: actor.items?.size ?? 0,
            // The drop regression manifests as a created item VANISHING; a valid
            // item may legitimately spawn a companion (e.g. ammo for a ranged
            // weapon), so assert "every source name survives", not an exact count.
            allNamedPresent: sources.every((s) => byName(s.name) !== undefined),
            weaponBlobType: byName('Blob Laspistol')?.system?.type,
            psychicDiscipline: byName('TitleCase Power')?.system?.discipline,
            psychicDisciplineTree: byName('TitleCase Power')?.system?.disciplineTree,
            backpackRows,
        };
        await actor.delete?.();
        return out;
    });
    return result;
}

test('multi-system-blob items load and render (not dropped)', async ({ page }) => {
    const joined = await joinAsGM(page);
    expect(joined, 'GM join must succeed').toBe(true);

    const r = await probe(page);

    // None of the 4 items may be dropped — this is the empty-inventory regression.
    expect(r.created, 'all 4 items created').toBe(4);
    expect(r.allNamedPresent, 'every created item still present (none dropped)').toBe(true);
    expect(r.liveCount, 'collection not emptied').toBeGreaterThanOrEqual(4);

    // Per-line blob flattened to the dh2 scalar.
    expect(r.weaponBlobType, 'per-system blob flattened to active line').toBe('las');
    // A title-case psychic discipline is kept as printed, not dropped (content#35,
    // 5567cd505): `discipline` stores the book's name, and `disciplineTree` carries the
    // lowercase tree the rules key on.
    expect(r.psychicDiscipline, 'Telepathy kept as printed').toBe('Telepathy');
    expect(r.psychicDisciplineTree, 'Telepathy keys the telepathy tree').toBe('telepathy');

    // Equipment tab renders rows for the loaded items (weapon + armour + gear).
    expect(r.backpackRows, 'inventory renders rows, not empty').toBeGreaterThanOrEqual(3);
});
