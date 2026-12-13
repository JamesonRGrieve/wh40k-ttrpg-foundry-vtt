import { joinOrSkip } from './lib/join';
import { compendiumUuid } from './lib/pack-lookup';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';

/**
 * Extra Reactions from data (#776). A DH2 character with the Step Aside talent, in a
 * started combat, can Dodge twice in a round: its Evasion gate starts at two, the
 * first Dodge spends the Evasion-only Reaction and leaves its general one, and the
 * second spends that. A character without the talent has the one Reaction. The
 * Combat tab's action panel shows the Evasion-only Reaction as an Evasion count while
 * it stands, and drops it once spent (screenshots before and after).
 */

const MODULE_ROOT = '/systems/wh40k-rpg/module';
const STEP_ASIDE = compendiumUuid({ line: 'dh2', category: 'talents' }, 'DH2aTlnt00000055');

interface Probe {
    combatId: string;
    sceneId: string;
    actorIds: string[];
    sheetId: string;
    dodgerId: string;
    start: number | null;
    plain: number | null;
    /** The sheet's Evasion row (#776), read before any Dodge. */
    evasionRow: string | null;
}

interface Spent {
    afterOne: number | null;
    generalAfterOne: number | null;
    afterTwo: number | null;
    /** The Evasion row once both are spent: gone, since nothing is left only for Evasion. */
    evasionRow: string | null;
}

test('a Step Aside bearer gets a second Reaction for Evasion only (#776)', async ({ page }) => {
    await joinOrSkip(page, 'no Gamemaster user available in this test world');

    const probe = await page.evaluate(
        async ({ root, talentUuid }): Promise<Probe> => {
            interface ProbeActor {
                id: string;
                token: { id: string | null } | null;
                sheet: { id: string; render: (force: boolean) => Promise<object>; changeTab: (tab: string, group: string) => void } | null;
                getTokenDocument: (data: object) => Promise<{ toObject: () => object }>;
                createEmbeddedDocuments: (type: string, data: object[]) => Promise<object[]>;
            }
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                Actor: { create: (data: object) => Promise<ProbeActor | null> };
                Scene: {
                    create: (data: object) => Promise<{ id: string; createEmbeddedDocuments: (t: string, d: object[]) => Promise<Array<{ id: string }>> }>;
                };
                Combat: {
                    create: (
                        d: object,
                    ) => Promise<{ id: string; createEmbeddedDocuments: (t: string, d: object[]) => Promise<object[]>; startCombat: () => Promise<object> }>;
                };
                fromUuid: (uuid: string) => Promise<{ toObject: () => object } | null>;
            };
            const { pollUntil, scaledMs } = globalThis.wh40kE2E;
            const flow = (await import(/* @vite-ignore */ `${root}/rolls/evasion-flow.js`)) as {
                evasionGateFor: (actor: object) => { reactionRemaining: number | null };
            };

            const dodger = await g.Actor.create({
                name: 'Step Aside Probe',
                type: 'dh2-character',
                system: { gameSystem: 'dh2' },
                prototypeToken: { actorLink: true },
            });
            const plain = await g.Actor.create({
                name: 'Plain Probe',
                type: 'dh2-character',
                system: { gameSystem: 'dh2' },
                prototypeToken: { actorLink: true },
            });
            if (dodger === null || plain === null) throw new Error('Actor.create returned null');
            const talent = await g.fromUuid(talentUuid);
            if (talent === null) throw new Error('Step Aside is missing from the compendium');
            await dodger.createEmbeddedDocuments('Item', [talent.toObject()]);

            const scene = await g.Scene.create({ name: 'Reaction Grant Probe', width: 800, height: 800 });
            const tokens = await scene.createEmbeddedDocuments('Token', [
                (await dodger.getTokenDocument({ x: 200, y: 200 })).toObject(),
                (await plain.getTokenDocument({ x: 400, y: 200 })).toObject(),
            ]);
            const combat = await g.Combat.create({ scene: scene.id, active: true });
            await combat.createEmbeddedDocuments(
                'Combatant',
                tokens.map((token) => ({ tokenId: token.id, sceneId: scene.id })),
            );
            await combat.startCombat();
            await pollUntil(() => flow.evasionGateFor(dodger).reactionRemaining !== null, scaledMs(10_000));

            const start = flow.evasionGateFor(dodger).reactionRemaining;
            const sheet = dodger.sheet;
            if (sheet === null) throw new Error('no sheet');
            await sheet.render(true);
            sheet.changeTab('combat', 'primary');
            const rowSelector = `#${sheet.id} [data-evasion-reactions]`;
            await pollUntil(() => document.querySelector(rowSelector) !== null, scaledMs(10_000));
            return {
                dodgerId: dodger.id,
                start,
                plain: flow.evasionGateFor(plain).reactionRemaining,
                evasionRow: document.querySelector(rowSelector)?.textContent ?? null,
                combatId: combat.id,
                sceneId: scene.id,
                actorIds: [dodger.id, plain.id],
                sheetId: sheet.id,
            };
        },
        { root: MODULE_ROOT, talentUuid: STEP_ASIDE },
    );

    try {
        expect(probe.plain, 'without the talent: one Reaction').toBe(1);
        expect(probe.start, 'Step Aside: two Evasions').toBe(2);
        expect(probe.evasionRow, 'the sheet shows two Reactions for Evasion').toMatch(/2/);
        await snap(page, 'reaction-grants-step-aside-fresh', { selector: `#${probe.sheetId}`, closeWindows: true, keepWindow: probe.sheetId });

        const spent = await page.evaluate(
            async ({ root, dodgerId, sheetId }): Promise<Spent> => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                const g = globalThis as unknown as {
                    game: { actors: { get: (i: string) => { sheet: { render: (force: boolean) => Promise<object> } | null } | undefined } };
                };
                const { pollUntil, scaledMs } = globalThis.wh40kE2E;
                const economy = (await import(/* @vite-ignore */ `${root}/rules/action-economy.js`)) as {
                    spendEvasionForActor: (actorId: string, tokenId?: string | null) => object | null;
                    actionBudgetForActor: (actorId: string, tokenId?: string | null) => { reactionRemaining: number } | null;
                };
                const flow = (await import(/* @vite-ignore */ `${root}/rolls/evasion-flow.js`)) as {
                    evasionGateFor: (actor: object) => { reactionRemaining: number | null };
                };
                const dodger = g.game.actors.get(dodgerId);
                if (dodger === undefined) throw new Error('the dodger is gone');
                const before = flow.evasionGateFor(dodger).reactionRemaining;
                economy.spendEvasionForActor(dodgerId);
                await pollUntil(() => flow.evasionGateFor(dodger).reactionRemaining !== before, scaledMs(10_000));
                const afterOne = flow.evasionGateFor(dodger).reactionRemaining;
                const generalAfterOne = economy.actionBudgetForActor(dodgerId)?.reactionRemaining ?? null;
                economy.spendEvasionForActor(dodgerId);
                await pollUntil(() => flow.evasionGateFor(dodger).reactionRemaining !== afterOne, scaledMs(10_000));
                const afterTwo = flow.evasionGateFor(dodger).reactionRemaining;
                await dodger.sheet?.render(true);
                const rowSelector = `#${sheetId} [data-evasion-reactions]`;
                await pollUntil(() => document.querySelector(rowSelector) === null, scaledMs(10_000));
                return { afterOne, generalAfterOne, afterTwo, evasionRow: document.querySelector(rowSelector)?.textContent ?? null };
            },
            { root: MODULE_ROOT, dodgerId: probe.dodgerId, sheetId: probe.sheetId },
        );

        expect(spent.afterOne, 'one Dodge leaves one').toBe(1);
        expect(spent.generalAfterOne, 'the first Dodge used the Evasion-only Reaction').toBe(1);
        expect(spent.afterTwo, 'two Dodges spend both').toBe(0);
        expect(spent.evasionRow, 'nothing is left only for Evasion, so the row is gone').toBeNull();
        await snap(page, 'reaction-grants-step-aside-spent', { selector: `#${probe.sheetId}`, closeWindows: true, keepWindow: probe.sheetId });
    } finally {
        await page.evaluate(async ({ combatId, sceneId, actorIds }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                game: {
                    combats: { get: (i: string) => { delete: () => Promise<object> } | undefined };
                    scenes: { get: (i: string) => { delete: () => Promise<object> } | undefined };
                    actors: { get: (i: string) => { delete: () => Promise<object> } | undefined };
                };
            };
            await g.game.combats.get(combatId)?.delete();
            await g.game.scenes.get(sceneId)?.delete();
            for (const id of actorIds) await g.game.actors.get(id)?.delete();
        }, probe);
    }
});
