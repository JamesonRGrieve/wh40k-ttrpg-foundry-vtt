import type { Page } from '@playwright/test';
import { joinOrSkip } from './lib/join';
import { expect, test } from './lib/test';

/**
 * Tier B: a homebrew cross-system conversion renders the adapted-homebrew
 * (`fa-shuffle`) icon in the DH2 origin-path builder.
 *
 * Homeworlds that are official (`raw`) in OW/RT/DH1 but carry a `provenance:
 * "homebrew"` `dh2` variant (e.g. Fortress World, Imperial World) have no stub in
 * DH2's packs; the DH2 builder discovers them from their own line's origin packs
 * (content#38). For
 * those, `originProvenanceFlags(origin, 'dh2')` → `isAdaptedHomebrew`, and the
 * card template (origin-path-builder.hbs) renders an `<i class="fa-shuffle">`
 * badge with a "Homebrew conversion" tooltip. This spec drives the real builder
 * on a dh2-character and asserts both the classification and the rendered DOM.
 */

const ORIGIN_BUILDER_MODULE_URL = '/systems/wh40k-rpg/module/applications/character-creation/origin-path-builder.js';
const BUILDER_SUPPORT_MODULE_URL = '/systems/wh40k-rpg/module/applications/character-creation/origin-path/builder-support.js';

interface IconProbeResult {
    created: boolean;
    createError: string | null;
    originCount: number;
    adaptedHomebrewOrigins: string[];
    shuffleIconCount: number;
    conversionTooltipCount: number;
}

async function probeConversionIcon(page: Page): Promise<IconProbeResult> {
    const result = await page.evaluate(
        async ({ moduleUrl, supportUrl }) => {
            interface ActorDoc {
                delete?: () => Promise<void>;
            }
            interface ActorCtorShape {
                create?: (data: object) => Promise<ActorDoc | null>;
            }
            interface OriginEntry {
                name?: string;
                officialLines?: string[];
                system?: { step?: string };
            }
            interface BuilderShape {
                allOrigins?: OriginEntry[];
                currentStepIndex: number;
                element: HTMLElement | null;
                render: (force?: boolean) => Promise<void>;
                close?: () => Promise<void>;
                _loadOrigins?: () => Promise<void>;
            }
            interface BuilderCtor {
                new (actor: ActorDoc, options: object): BuilderShape;
            }
            type ProvFlags = { isPureHomebrew: boolean; isAdaptedHomebrew: boolean; adaptedFromLabel: string };
            interface BuilderModule {
                default?: BuilderCtor;
            }
            interface SupportModule {
                originProvenanceFlags?: (origin: OriginEntry, activeSystem: string) => ProvFlags;
            }
            interface FoundryGlobal {
                Actor?: ActorCtorShape;
            }
            const fail = (createError: string): IconProbeResult => ({
                created: false,
                createError,
                originCount: 0,
                adaptedHomebrewOrigins: [],
                shuffleIconCount: 0,
                conversionTooltipCount: 0,
            });

            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime global, no browser type surface
            const { Actor: ActorCls } = globalThis as unknown as FoundryGlobal;
            if (ActorCls?.create == null) return fail('Actor.create unavailable');

            let actor: ActorDoc | null;
            try {
                actor = await ActorCls.create({ name: 'homebrew-icon-probe', type: 'dh2-character', system: { gameSystem: 'dh2' } });
            } catch (err) {
                return fail(`Actor.create: ${String(err instanceof Error ? err.message : err)}`);
            }
            if (actor == null) return fail('Actor.create returned null');
            const seededActor = actor;

            let mod: BuilderModule;
            let support: SupportModule;
            try {
                mod = (await import(moduleUrl)) as BuilderModule;
                support = (await import(supportUrl)) as SupportModule;
            } catch (err) {
                await seededActor.delete?.().catch(() => undefined);
                return fail(`import builder: ${String(err instanceof Error ? err.message : err)}`);
            }
            const OriginPathBuilder = mod.default;
            const provFlags = support.originProvenanceFlags;
            if (typeof OriginPathBuilder !== 'function' || typeof provFlags !== 'function') {
                await seededActor.delete?.().catch(() => undefined);
                return fail('builder default export / originProvenanceFlags missing');
            }

            let builder: BuilderShape;
            try {
                builder = new OriginPathBuilder(seededActor, {});
                // Pin the homeWorld step (the default) before rendering; the re-render
                // below populates its card grid once origins have loaded.
                builder.currentStepIndex = 0;
                await builder.render(true);
                // _prepareContext → _loadOrigins is async; wait for the origins (loaded below if they never arrive).
                await globalThis.wh40kE2E.pollUntil(() => (builder.allOrigins?.length ?? 0) > 0);
                if ((builder.allOrigins?.length ?? 0) === 0 && typeof builder._loadOrigins === 'function') {
                    await builder._loadOrigins().catch(() => undefined);
                }
                await builder.render();
                await globalThis.wh40kE2E.settle(150);
            } catch (err) {
                await seededActor.delete?.().catch(() => undefined);
                return fail(`builder.render: ${String(err instanceof Error ? err.message : err)}`);
            }

            const origins = builder.allOrigins ?? [];
            const homeWorldOrigins = origins.filter((o) => o.system?.step === 'homeWorld');
            const adaptedHomebrewOrigins = homeWorldOrigins.filter((o) => provFlags(o, 'dh2').isAdaptedHomebrew).map((o) => String(o.name ?? ''));

            const root = builder.element;
            const shuffleIconCount = root?.querySelectorAll('[data-tooltip] > i.fa-shuffle').length ?? 0;
            const conversionTooltipCount = root?.querySelectorAll('[data-tooltip^="Homebrew conversion"]').length ?? 0;

            await builder.close?.().catch(() => undefined);
            await seededActor.delete?.().catch(() => undefined);

            return {
                created: true,
                createError: null,
                originCount: origins.length,
                adaptedHomebrewOrigins,
                shuffleIconCount,
                conversionTooltipCount,
            };
        },
        { moduleUrl: ORIGIN_BUILDER_MODULE_URL, supportUrl: BUILDER_SUPPORT_MODULE_URL },
    );
    return result;
}

test.describe.serial('origin homebrew-conversion icon (Tier B)', () => {
    test('DH2 builder renders the fa-shuffle adapted-homebrew badge for converted homeworlds', async ({ page }) => {
        await joinOrSkip(page);

        const probe = await probeConversionIcon(page);
        expect(probe.createError, 'the builder starts').toBeNull();
        expect(probe.originCount, 'origins the builder loaded').toBeGreaterThan(0);

        // The DH2 homeworld pool must include at least one homebrew conversion
        // (Fortress World, Imperial World, …), and the builder must render its
        // fa-shuffle / "Homebrew conversion" badge in the DOM.
        expect(
            probe.adaptedHomebrewOrigins.length,
            `expected ≥1 adapted-homebrew homeworld, got: ${probe.adaptedHomebrewOrigins.join(', ') || 'none'}`,
        ).toBeGreaterThan(0);
        // The filter chip above the cards has the same icon, so only a card's own badge counts.
        expect(probe.shuffleIconCount, 'card badges with the fa-shuffle icon').toBe(probe.adaptedHomebrewOrigins.length);
        expect(probe.conversionTooltipCount, 'card badges with the "Homebrew conversion" tooltip').toBe(probe.adaptedHomebrewOrigins.length);
    });
});
