import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';

/**
 * Death ends what needs a living subject (#771). A DH2 NPC that is Fatigued,
 * Pinned and On Fire gains the dead status: Fatigued and Pinned end, Fire keeps
 * burning, and the GM gets a note naming what ended. Removing the dead status
 * (a revive) restores the ended conditions.
 */

interface ProbeEffect {
    statuses: Set<string>;
}
interface ProbeActor {
    id: string;
    statuses: Set<string>;
    effects: { contents: ProbeEffect[] };
    toggleStatusEffect: (id: string, options: { active: boolean }) => Promise<object | undefined>;
    sheet: { render: (force: boolean) => Promise<object> };
    delete: () => Promise<object>;
}
interface ProbeMessage {
    content: string;
    whisper: string[];
}
interface ProbeGlobal {
    Actor: { create: (data: object) => Promise<ProbeActor | null> };
    game: { messages: { contents: ProbeMessage[] }; actors: { get: (id: string) => ProbeActor | undefined } };
}

interface DeathState {
    statuses: string[];
    note: string;
    whispered: boolean;
}

test('death ends Fatigued and Pinned, keeps Fire, and a revive restores them (#771)', async ({ page }) => {
    await joinOrSkip(page, 'no Gamemaster user available in this test world');

    const actorId = await page.evaluate(async (): Promise<string> => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const g = globalThis as unknown as ProbeGlobal;
        const actor = await g.Actor.create({ name: 'Death Sweep Probe', type: 'dh2-npc', system: { gameSystem: 'dh2' } });
        if (actor === null) throw new Error('Actor.create returned null');
        for (const status of ['fatigued', 'pinned', 'on-fire']) await actor.toggleStatusEffect(status, { active: true });
        await actor.sheet.render(true);
        return actor.id;
    });

    const state = async (): Promise<DeathState> =>
        page.evaluate((id: string): DeathState => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
            const g = globalThis as unknown as ProbeGlobal;
            const actor = g.game.actors.get(id);
            const note = g.game.messages.contents.findLast((message) => message.content.includes('Death Sweep Probe'));
            return { statuses: [...(actor?.statuses ?? [])].sort(), note: note?.content ?? '', whispered: (note?.whisper.length ?? 0) > 0 };
        }, actorId);

    await expect.poll(async () => (await state()).statuses).toEqual(['fatigued', 'on-fire', 'pinned']);
    await snap(page, 'death-ends-conditions-alive');

    await page.evaluate(async (id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        await (globalThis as unknown as ProbeGlobal).game.actors.get(id)?.toggleStatusEffect('dead', { active: true });
    }, actorId);

    await expect.poll(async () => (await state()).statuses, { message: 'death ends Fatigued and Pinned, Fire keeps burning' }).toEqual(['dead', 'on-fire']);
    const dead = await state();
    expect(dead.note).toContain("Death Sweep Probe's death ends: Fatigued, Pinned.");
    expect(dead.whispered, 'the note is whispered to the GM').toBe(true);
    await snap(page, 'death-ends-conditions-dead');

    await page.evaluate(async (id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        await (globalThis as unknown as ProbeGlobal).game.actors.get(id)?.toggleStatusEffect('dead', { active: false });
    }, actorId);

    await expect.poll(async () => (await state()).statuses, { message: 'the revive restores what death ended' }).toEqual(['fatigued', 'on-fire', 'pinned']);
    expect((await state()).note).toContain('Death Sweep Probe is no longer dead; restored: Fatigued, Pinned.');
    await snap(page, 'death-ends-conditions-revived');

    await page.evaluate(async (id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        await (globalThis as unknown as ProbeGlobal).game.actors.get(id)?.delete();
    }, actorId);
});
