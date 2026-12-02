import type { Page } from '@playwright/test';
import { recordCoverage } from './lib/coverage-tracker';
import { closeAllWindows, dh1Character, listed, openAdvancement, STEP } from './lib/dh1-advancement';
import { joinOrSkip } from './lib/join';
import { compendiumUuid } from './lib/pack-lookup';
import { snap } from './lib/screenshot';
import { deleteProbeActors } from './lib/sheet-probe';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B: a DH1 character takes an alternative career (operator choice 2026-12-02).
 *
 * An alternative career is a career doc whose `alternativeTo` names its host
 * careers; the career cache merges it onto each host. The spec adds one to the
 * running cache's Guardsman table, opened from rank 5 with a Corruption ceiling,
 * named by its printed plural ("Guardsmen"). A tainted Guardsman sees it closed
 * with the reason; a clean rank-6 Guardsman takes it, the rank is stored, and from
 * there its advances replace the Guardsman's.
 *
 * Each flow records under `alternative-careers.flow`. Keys MUST match
 * ALTERNATIVE_CAREER_FLOWS in scripts/e2e-coverage.mjs.
 */

const ALTERNATIVE_CAREER_FLOWS = ['listed-for-host', 'closed-by-requirement', 'taken-at-rank', 'advances-replaced'] as const;
type FlowName = (typeof ALTERNATIVE_CAREER_FLOWS)[number];

const GUARDSMAN = compendiumUuid({ line: 'dh1', category: 'origins' }, '50246daaaf45cce5');
const ALTERNATIVE = 'e2e-templar';

interface CareerTableLike {
    CAREER_INFO: { name: string };
    ALTERNATIVES: object[];
}

/** Add the test's alternative career to the running cache's Guardsman table. */
async function addAlternative(page: Page): Promise<boolean> {
    return page.evaluate(async (key: string) => {
        const url = '/systems/wh40k-rpg/module/config/advancements/career-advancement-cache.js';
        const cache = (await import(/* @vite-ignore */ url)) as {
            careerAdvancementIndexReady: () => Promise<void>;
            getCareerAdvancementRegistry: (line: string) => Record<string, CareerTableLike>;
        };
        await cache.careerAdvancementIndexReady();
        const guardsman = Object.values(cache.getCareerAdvancementRegistry('dh1')).find((table) => table.CAREER_INFO.name === 'Guardsman');
        if (guardsman === undefined) return false;
        const advance = (name: string): object => ({ name, cost: 100, type: 'skill', prerequisites: [] });
        guardsman.ALTERNATIVES.push({
            key,
            name: 'E2E Templar',
            fromRank: 5,
            requirements: [{ type: 'corruption', key: 'corruption', max: 9 }],
            requirementsText: 'Guardsman, rank 5 or higher, fewer than 10 Corruption Points',
            ranks: [{ rank: 6, branch: '', title: 'Templar', minXp: 6000, advances: [advance('Psyniscience')] }],
            costs: {},
        });
        return true;
    }, ALTERNATIVE);
}

async function takenAlternatives(page: Page, actorId: string): Promise<Array<{ identifier: string; rank: number }>> {
    return page.evaluate((id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as {
            game: { actors: { get: (i: string) => { system: { alternativeCareers?: Array<{ identifier: string; rank: number }> } } | undefined } };
        };
        return g.game.actors.get(id)?.system.alternativeCareers ?? [];
    }, actorId);
}

test.describe.serial('DH1 alternative careers (Tier B)', () => {
    test.setTimeout(scaledMs(300_000));
    test('a Guardsman is offered an alternative career, a tainted one is refused it, and a clean one takes it', async ({ page }) => {
        await joinOrSkip(page);
        expect(await addAlternative(page), 'the Guardsman career table is in the cache').toBe(true);
        const results: Array<{ name: FlowName; ok: boolean; detail: string }> = [];
        const record = (name: FlowName, ok: boolean, detail: string): void => {
            results.push({ name, ok, detail });
        };
        const actors: string[] = [];
        try {
            // A Guardsman with 12 Corruption: listed, but closed with the reason.
            const tainted = await dh1Character(page, 'e2e-alt-tainted', 6000, [GUARDSMAN], { corruption: 12 });
            actors.push(tainted);
            let appId = await openAdvancement(page, tainted);
            const row = page.locator(`#${appId} [data-alternative-row="${ALTERNATIVE}"]`);
            const listedForHost = (await row.count()) === 1;
            const reason = listedForHost ? await row.innerText() : '';
            const disabled = listedForHost && (await row.locator('[data-action="takeAlternativeCareer"]').isDisabled());
            record('listed-for-host', listedForHost && reason.includes('Guardsman, rank 5 or higher'), `row ${listedForHost ? 'shown' : 'missing'}: ${reason}`);
            record('closed-by-requirement', disabled && reason.includes('Corruption'), `take ${disabled ? 'disabled' : 'enabled'}; ${reason}`);
            await snap(page, 'dh1-alternative-career-closed', { selector: `#${appId}`, closeWindows: true, keepWindow: appId });
            await closeAllWindows(page);

            // A clean rank-6 Guardsman takes it, at rank 6.
            const veteran = await dh1Character(page, 'e2e-alt-veteran', 6000, [GUARDSMAN]);
            actors.push(veteran);
            appId = await openAdvancement(page, veteran);
            const before = await listed(page, appId, 'skills');
            await snap(page, 'dh1-alternative-career-offered', { selector: `#${appId}`, closeWindows: true, keepWindow: appId });
            await page.locator(`#${appId} [data-action="takeAlternativeCareer"][data-alternative="${ALTERNATIVE}"]`).click(STEP);
            await page.locator('.confirmation-dialog').last().locator('[data-action="confirm"]').click(STEP);
            await expect.poll(async () => takenAlternatives(page, veteran)).toEqual([{ identifier: ALTERNATIVE, rank: 6 }]);
            const takenRow = (await page.locator(`#${appId} [data-action="takeAlternativeCareer"]`).count()) === 0;
            record('taken-at-rank', takenRow, `stored ${JSON.stringify(await takenAlternatives(page, veteran))}; offer ${takenRow ? 'gone' : 'still shown'}`);

            // From rank 6 its advances replace the Guardsman's: its skill appears, rank 6's paths go.
            const after = await listed(page, appId, 'skills');
            await snap(page, 'dh1-alternative-career-taken', { selector: `#${appId}`, closeWindows: true, keepWindow: appId });
            const replaced =
                after.some((name) => name.startsWith('Psyniscience')) &&
                !before.some((name) => name.startsWith('Psyniscience')) &&
                after.length <= before.length + 1;
            record('advances-replaced', replaced, `before [${before.join(', ')}]; after [${after.join(', ')}]`);
        } finally {
            await closeAllWindows(page);
            await deleteProbeActors(page, actors);
        }

        const failures: string[] = [];
        for (const flow of ALTERNATIVE_CAREER_FLOWS) {
            const result = results.find((r) => r.name === flow);
            if (result?.ok === true) recordCoverage('alternative-careers.flow', flow);
            else failures.push(`flow ${flow}: ${result?.detail ?? 'flow did not run'}`);
        }
        expect(failures, failures.join('\n')).toEqual([]);
    });
});
