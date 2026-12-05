/**
 * Tier A regression: a psychic power's printed action subtypes (`system.subtype`)
 * are a declared field. The DataModel used to declare none, so the value the packs
 * carry was dropped on load and the sheet could neither show nor save it. A printed
 * "Yes" for Sustained used to load as false, since a boolean field reads every
 * string but "true" as false.
 */
import { describe, expect, it } from 'vitest';
import { bootFoundryOnce, type FoundryRuntime } from './lib/boot';
import { createItem } from './lib/fixtures';
import { requireOrSkip } from './lib/has-foundry';

const ok = requireOrSkip('A');
const bootResult = await bootFoundryOnce();
const skipAll = !ok || !bootResult.booted;
const runtime: FoundryRuntime = bootResult.runtime ?? ({} as FoundryRuntime);

interface PowerDoc {
    system: { subtype: string[]; sustained: boolean };
}

async function power(system: object): Promise<PowerDoc> {
    return (await createItem(runtime, { name: 'Smite', type: 'psychicPower', system })) as PowerDoc;
}

describe.skipIf(skipAll)('psychic power subtypes (Tier A)', () => {
    it('loads the printed line as its words', async () => {
        expect((await power({ subtype: 'Attack, Concentration' })).system.subtype).toEqual(['Attack', 'Concentration']);
    });

    it('loads a lower-case list in the printed case', async () => {
        expect((await power({ subtype: ['concentration', 'attack'] })).system.subtype).toEqual(['Concentration', 'Attack']);
    });

    it('defaults to no subtypes', async () => {
        expect((await power({})).system.subtype).toEqual([]);
    });

    it('reads a printed Sustained "Yes" as true and "No" as false', async () => {
        expect((await power({ sustained: 'Yes' })).system.sustained).toBe(true);
        expect((await power({ sustained: 'No' })).system.sustained).toBe(false);
    });
});
