import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { clearScreenOverlays, snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B (#751): an origin's granted talents resolve in the actor's own line.
 *
 * An origin that grants the talent "Resistance" by name is applied to an RT and a
 * DH2 character. Each line prints its own Resistance: the RT talent carries no
 * aptitudes, the DH2 one carries Toughness and Defence. Before the fix both
 * characters received the DH2 printing, because the lookup only searched DH2 packs.
 */

const TALENT = 'Resistance';

/** What one character received from the origin. */
interface Granted {
    found: boolean;
    aptitudes: string[];
    sheetId: string;
}

test.describe.serial('origin grants resolve in the actor’s line (Tier B, #751)', () => {
    test.setTimeout(scaledMs(180_000));
    for (const { type, line, expectAptitudes } of [
        { type: 'rt-character', line: 'rt', expectAptitudes: [] as string[] },
        { type: 'dh2-character', line: 'dh2', expectAptitudes: ['Toughness', 'Defence'] },
    ]) {
        test(`a ${line} character receives its own line's ${TALENT}`, async ({ page }) => {
            await joinOrSkip(page);
            const granted = await page.evaluate(
                async ({ actorType, talent }): Promise<Granted> => {
                    interface ItemDoc {
                        id: string;
                        name: string;
                        type: string;
                        system: { aptitudes?: string[] };
                        sheet: { id: string; render: (o: { force: boolean }) => Promise<object> };
                        applyOriginToActor: (actor: ActorDoc, options: { silent: boolean }) => Promise<void>;
                        delete: () => Promise<object>;
                    }
                    interface ActorDoc {
                        items: { contents: ItemDoc[] };
                        delete: () => Promise<object>;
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
                    const origin = await g.Item.create({ name: 'E2E 751 Origin', type: 'originPath', system: { modifiers: { talents: [talent] } } });
                    if (actor == null || origin == null) return { found: false, aptitudes: [], sheetId: '' };
                    await origin.applyOriginToActor(actor, { silent: true });
                    await origin.delete();
                    const item = actor.items.contents.find((i) => i.type === 'talent' && i.name === talent);
                    if (item === undefined) return { found: false, aptitudes: [], sheetId: '' };
                    await item.sheet.render({ force: true });
                    return { found: true, aptitudes: [...(item.system.aptitudes ?? [])], sheetId: item.sheet.id };
                },
                { actorType: type, talent: TALENT },
            );
            try {
                expect(granted.found, `the ${line} character received ${TALENT}`).toBe(true);
                expect([...granted.aptitudes].sort(), `the ${TALENT} printing's aptitudes`).toEqual([...expectAptitudes].sort());
                await clearScreenOverlays(page);
                expect(await snap(page, `origin-grant-line-${line}-resistance`, { selector: `#${granted.sheetId}` })).not.toBeNull();
                recordCoverage('origin.grant-line', line);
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
