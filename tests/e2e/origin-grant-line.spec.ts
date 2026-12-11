import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { clearScreenOverlays, snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B (#751): applying an origin to a character of any line completes and adds
 * only the origin.
 *
 * An origin's skills and talents come from `system.grants`; `applyOriginToActor`
 * grants none by name. Its `modifiers.skills` is the schema's skill-bonus map, which
 * an earlier change iterated as a name list and threw on. An RT and a DH2 character
 * each take an origin carrying a skill bonus and a wounds modifier: the apply
 * completes, the wounds modifier lands, and the origin is the only item added.
 */

/** What applying the origin did to one character. */
interface Applied {
    error: string;
    woundsMax: number;
    items: string[];
    sheetId: string;
}

test.describe.serial('applying an origin on every line (Tier B, #751)', () => {
    test.setTimeout(scaledMs(180_000));
    for (const { type, line } of [
        { type: 'rt-character', line: 'rt' },
        { type: 'dh2-character', line: 'dh2' },
    ]) {
        test(`a ${line} character takes an origin and gains only the origin`, async ({ page }) => {
            await joinOrSkip(page);
            const applied = await page.evaluate(async (actorType): Promise<Applied> => {
                interface ItemDoc {
                    type: string;
                    applyOriginToActor: (actor: ActorDoc, options: { silent: boolean }) => Promise<void>;
                    delete: () => Promise<object>;
                }
                interface ActorDoc {
                    system: { wounds: { max: number } };
                    items: { contents: Array<{ type: string; name: string; system: { grantedByDefault?: boolean } }> };
                    sheet: { id: string; render: (o: { force: boolean }) => Promise<object> };
                }
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `Actor` / `Item` globals have no browser-side types
                const g = globalThis as unknown as {
                    Actor: { create: (data: object) => Promise<ActorDoc | null | undefined> };
                    Item: { create: (data: object) => Promise<ItemDoc | null | undefined> };
                };
                const actor = await g.Actor.create({
                    name: `E2E 751 ${actorType}`,
                    type: actorType,
                    flags: { 'wh40k-rpg': { e2e751: true, sheetSource: 'authored-build' } },
                });
                const origin = await g.Item.create({
                    name: 'E2E 751 Origin',
                    type: 'originPath',
                    system: { modifiers: { skills: { dodge: 10 }, resources: { wounds: 2 } } },
                });
                if (actor == null || origin == null) return { error: 'create failed', woundsMax: -1, items: [], sheetId: '' };
                const woundsBefore = actor.system.wounds.max;
                // A new character gains default items (Unarmed) from a createActor hook that
                // nothing awaits, so they can land during the apply: only what the apply adds counts.
                const itemsBefore = new Set(actor.items.contents.map((i) => `${i.type}:${i.name}`));
                let error = '';
                try {
                    await origin.applyOriginToActor(actor, { silent: true });
                } catch (err) {
                    error = err instanceof Error ? err.message : String(err);
                }
                await origin.delete();
                await actor.sheet.render({ force: true });
                return {
                    error,
                    woundsMax: actor.system.wounds.max - woundsBefore,
                    items: actor.items.contents
                        .filter((i) => i.system.grantedByDefault !== true)
                        .map((i) => `${i.type}:${i.name}`)
                        .filter((key) => !itemsBefore.has(key)),
                    sheetId: actor.sheet.id,
                };
            }, type);
            try {
                expect(applied.error, 'applying the origin throws nothing').toBe('');
                expect(applied.woundsMax, "the origin's wounds modifier").toBe(2);
                expect(applied.items, 'the only item added is the origin').toEqual(['originPath:E2E 751 Origin']);
                await clearScreenOverlays(page, applied.sheetId);
                expect(await snap(page, `origin-apply-${line}`, { selector: `#${applied.sheetId}` })).not.toBeNull();
                recordCoverage('origin.apply-line', line);
            } finally {
                await page.evaluate(async () => {
                    interface Doc {
                        flags: { 'wh40k-rpg'?: { e2e751?: boolean } };
                        delete: () => Promise<object>;
                    }
                    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game.actors` has no browser-side types
                    const g = globalThis as unknown as { game: { actors: { contents: Doc[] } } };
                    for (const actor of g.game.actors.contents.filter((a) => a.flags['wh40k-rpg']?.e2e751 === true)) {
                        // eslint-disable-next-line no-await-in-loop -- each test's actors are deleted in turn
                        await actor.delete();
                    }
                });
            }
        });
    }
});
