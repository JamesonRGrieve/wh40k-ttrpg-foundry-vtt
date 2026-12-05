/**
 * Tier A regression (D234): "basic" is a valid armour type, the Basic Armour
 * category the DH2 and IM armour chapters print (leathers, robes, bodygloves,
 * chainmail). The schema used to list no "basic", so its migration turned every
 * Basic armour into Flak and the sheet labelled Heavy Leathers as Flak Armour.
 * A type that is genuinely unlisted is still coerced to flak, so a corrupt value
 * never drops the item from its actor.
 */
import { describe, expect, it } from 'vitest';
import { bootFoundryOnce, type FoundryRuntime } from './lib/boot';
import { createItem } from './lib/fixtures';
import { requireOrSkip } from './lib/has-foundry';

const ok = requireOrSkip('A');
const bootResult = await bootFoundryOnce();
const skipAll = !ok || !bootResult.booted;
const runtime: FoundryRuntime = bootResult.runtime ?? ({} as FoundryRuntime);

interface ArmourDoc {
    system: { type: string };
}

async function armourOfType(type: string): Promise<ArmourDoc> {
    return (await createItem(runtime, { name: 'Heavy Leathers', type: 'armour', system: { type } })) as ArmourDoc;
}

describe.skipIf(skipAll)('the Basic armour type (Tier A, D234)', () => {
    it('keeps "basic" as the armour type', async () => {
        expect((await armourOfType('basic')).system.type).toBe('basic');
    });

    it('labels it Basic Armour', () => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: CONFIG is untyped on the booted runtime
        const config = (runtime as unknown as { CONFIG: { wh40k: { armourTypes: Record<string, { label: string }> } } }).CONFIG;
        expect(config.wh40k.armourTypes['basic'].label).toBe('WH40K.ArmourType.Basic');
    });

    it('still coerces an unlisted type to flak', async () => {
        expect((await armourOfType('rags')).system.type).toBe('flak');
    });
});
