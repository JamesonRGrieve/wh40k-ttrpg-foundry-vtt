/**
 * Tier A regression: a Rogue Trader character reaches its Dynasty tab (Profit
 * Factor, acquisitions, endeavour, colony). The sidebar consolidation dropped the
 * tab, which left those fields with no way in. It is restored for Rogue Trader
 * characters only, through the tab's own `condition`, so no other line gains an
 * empty Dynasty tab.
 */
import { describe, expect, it } from 'vitest';
import type CharacterSheet from '../../src/module/applications/actor/character-sheet';
import { readRepoFile } from '../lib/repo-file';
import { bootFoundryOnce, type FoundryRuntime } from './lib/boot';
import { createActor } from './lib/fixtures';
import { requireOrSkip } from './lib/has-foundry';

const ok = requireOrSkip('A');
const bootResult = await bootFoundryOnce();
const skipAll = !ok || !bootResult.booted;
const runtime: FoundryRuntime = bootResult.runtime ?? ({} as FoundryRuntime);

async function characterSheet(): Promise<typeof CharacterSheet> {
    return (await import('../../src/module/applications/actor/character-sheet')).default;
}

describe.skipIf(skipAll)('the Rogue Trader Dynasty tab (Tier A)', () => {
    it('has a part whose template exists', async () => {
        const { PARTS } = await characterSheet();
        const template = Object.entries(PARTS).find(([part]) => part === 'dynasty')?.[1].template ?? '';
        expect(template).toBe('systems/wh40k-rpg/templates/actor/player/tab-dynasty.hbs');
        // The tab section takes its id from the tab descriptor, and holds the Profit Factor panel.
        const source = readRepoFile(template.replace('systems/wh40k-rpg/', 'src/'));
        expect(source).toContain('data-tab="{{ tab.id }}"');
        expect(source).toContain('profitFactor');
    });

    it.each([
        ['rt-character', true],
        ['dh2-character', false],
        ['dw-character', false],
        ['bc-character', false],
        ['ow-character', false],
        ['dh1-character', false],
    ])('shows on a %s: %s', async (type, shown) => {
        const { TABS } = await characterSheet();
        const dynasty = TABS.find((tab) => tab.tab === 'dynasty');
        const actor = (await createActor(runtime, { type })) as Parameters<NonNullable<NonNullable<typeof dynasty>['condition']>>[0];
        expect(dynasty?.condition?.(actor)).toBe(shown);
    });
});
