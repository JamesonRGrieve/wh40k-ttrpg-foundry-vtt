import type { Page } from '@playwright/test';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { clearScreenOverlays, snap } from './lib/screenshot';
import { createProbeActor, deleteProbeActors } from './lib/sheet-probe';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B: DH2 starting Influence is generated like a characteristic (#807).
 *
 * A real OriginPathBuilder on a dh2-character, at the background step with a home
 * world confirmed, runs its own Roll Influence action:
 * - Highborn (+ Influence) rolls 3d10 keeping the highest two on 20 (22 to 40), and
 *   under point allocation starts Influence at 30;
 * - Feral World (− Influence) rolls 3d10 keeping the lowest two, and starts at 20;
 * - Hive World (no Influence modifier) rolls 2d10 on 20, and starts at 25.
 * No roll is the old 1d5. The builder's Influence label shows the formula.
 *
 * Each home world records under `char-gen.influence`. Keys MUST match
 * INFLUENCE_GENERATION in scripts/e2e-coverage.mjs.
 */
const INFLUENCE_GENERATION = ['highborn-keeps-highest', 'feral-world-keeps-lowest', 'hive-world-rolls-2d10'] as const;
type FlowName = (typeof INFLUENCE_GENERATION)[number];

const BUILDER_URL = '/systems/wh40k-rpg/module/applications/character-creation/origin-path-builder.js';
const BACKGROUND = 'Adeptus Administratum';

/** What the builder's Roll Influence action did for one home world. */
interface InfluenceRead {
    builderId: string;
    /** Every Roll formula the action made in roll mode. */
    rolled: string[];
    rolledValue: number;
    formula: string;
    /** The point-allocation start, and any roll the action made for it. */
    pointBuyValue: number;
    pointBuyRolled: string[];
}

/** Open a DH2 builder for `actorId` at the background step with `homeWorld` confirmed, and run its Roll Influence action. */
async function readInfluence(page: Page, actorId: string, homeWorld: string): Promise<InfluenceRead> {
    return page.evaluate(
        async ({ id, wanted, background, url }) => {
            interface Origin {
                name: string;
                step?: string;
                system: { step?: string };
            }
            interface Builder {
                id: string;
                _charGenMode: string;
                _influenceRolled: number;
                currentStepIndex: number;
                orderedSteps: Array<{ key: string }>;
                allOrigins?: Origin[];
                selections: Map<string, Origin>;
                _loadOrigins: () => Promise<void>;
                _itemToSelectionData: (origin: Origin) => Origin;
                _influenceFormula: () => string;
                render: (options?: object) => Promise<void>;
            }
            type Action = (this: Builder, event: Event, target: HTMLElement) => Promise<void>;
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                Roll: new (formula: string, ...rest: object[]) => object;
                game: { actors: { get: (i: string) => object | undefined } };
            };
            const actor = g.game.actors.get(id);
            if (actor === undefined) throw new Error('probe actor missing');
            const mod = (await import(/* @vite-ignore */ url)) as {
                default: (new (a: object, o: object) => Builder) & { DEFAULT_OPTIONS: { actions: { rollInfluence: Action } } };
            };
            const builder = new mod.default(actor, {});
            if ((builder.allOrigins?.length ?? 0) === 0) await builder._loadOrigins();
            const originNamed = (name: string, step: string): Origin => {
                const origin = builder.allOrigins?.find((o) => o.name === name && (o.step ?? o.system.step) === step);
                if (origin === undefined) throw new Error(`${name} (${step}) not among the builder's ${builder.allOrigins?.length ?? 0} origins`);
                return origin;
            };
            builder.selections.set('homeWorld', builder._itemToSelectionData(originNamed(wanted, 'homeWorld')));
            builder.selections.set('background', builder._itemToSelectionData(originNamed(background, 'background')));
            builder.currentStepIndex = builder.orderedSteps.findIndex((s) => s.key === 'background');
            builder._charGenMode = 'roll';
            const formula = builder._influenceFormula();
            // The button lives on the rendered builder; the action saves its scroll position.
            await builder.render({ force: true });

            const rollInfluence = mod.default.DEFAULT_OPTIONS.actions.rollInfluence;
            // Record the formula of every Roll the action makes.
            const made: string[] = [];
            const Original = g.Roll;
            g.Roll = class extends Original {
                constructor(rollFormula: string, ...rest: object[]) {
                    made.push(rollFormula);
                    super(rollFormula, ...rest);
                }
            };
            /** Click Roll Influence under one generation mode. */
            const rollIn = async (mode: string): Promise<void> => {
                builder._charGenMode = mode;
                await rollInfluence.call(builder, new Event('click'), document.createElement('button'));
            };
            let pointBuyValue: number;
            let pointBuyRolled: string[];
            let rolled: string[];
            let rolledValue: number;
            try {
                await rollIn('point-buy');
                pointBuyRolled = made.splice(0);
                pointBuyValue = builder._influenceRolled;
                await rollIn('roll');
                rolled = made.splice(0);
                rolledValue = builder._influenceRolled;
            } finally {
                g.Roll = Original;
            }

            // Show the unrolled label for the capture: the formula the builder will roll.
            builder._influenceRolled = 0;
            await builder.render({ force: true });
            return { builderId: builder.id, rolled, rolledValue, formula, pointBuyValue, pointBuyRolled };
        },
        { id: actorId, wanted: homeWorld, background: BACKGROUND, url: BUILDER_URL },
    );
}

/** Set the DH2 ruleset variant and return the one it replaced. #807 is the RAW rule; the world defaults to homebrew, whose Influence is not rolled. */
async function setDh2Ruleset(page: Page, ruleset: string): Promise<string> {
    return page.evaluate(async (value: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game.settings` has no shipped types
        const g = globalThis as unknown as {
            game: { settings: { get: (scope: string, key: string) => string; set: (scope: string, key: string, v: string) => Promise<string> } };
        };
        const before = g.game.settings.get('wh40k-rpg', 'dh2-ruleset');
        await g.game.settings.set('wh40k-rpg', 'dh2-ruleset', value);
        return before;
    }, ruleset);
}

/** Close a builder window by its element id. */
async function closeBuilder(page: Page, builderId: string): Promise<void> {
    await page.evaluate(async (id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `foundry.applications.instances` has no shipped types
        const g = globalThis as unknown as { foundry: { applications: { instances: Map<string, { close: () => Promise<void> }> } } };
        await g.foundry.applications.instances.get(id)?.close();
    }, builderId);
}

const CASES: ReadonlyArray<{ flow: FlowName; homeWorld: string; dice: string; start: number; shot: string }> = [
    { flow: 'highborn-keeps-highest', homeWorld: 'Highborn', dice: '3d10kh2', start: 30, shot: 'influence-dh2-highborn-formula' },
    { flow: 'feral-world-keeps-lowest', homeWorld: 'Feral World', dice: '3d10kl2', start: 20, shot: 'influence-dh2-feral-world-formula' },
    { flow: 'hive-world-rolls-2d10', homeWorld: 'Hive World', dice: '2d10', start: 25, shot: 'influence-dh2-hive-world-formula' },
];

test.describe.serial('DH2 starting Influence (Tier B, #807)', () => {
    test.setTimeout(scaledMs(180_000));
    test("Influence rolls the home world's characteristic dice on 20, and starts at 25 / 30 / 20 under point allocation", async ({ page }) => {
        await joinOrSkip(page);
        const passed = new Map<FlowName, string | null>();
        const actors: string[] = [];
        const rulesetBefore = await setDh2Ruleset(page, 'raw');
        try {
            const actorId = await createProbeActor(page, { name: 'e2e-807-dh2', type: 'dh2-character', system: { gameSystem: 'dh2' } });
            if (actorId === null) throw new Error('dh2 probe actor was not created');
            actors.push(actorId);
            for (const c of CASES) {
                // eslint-disable-next-line no-await-in-loop -- one builder at a time, each captured before the next opens
                const read = await readInfluence(page, actorId, c.homeWorld);
                const ok =
                    JSON.stringify(read.rolled) === JSON.stringify([c.dice]) &&
                    read.rolledValue >= 22 &&
                    read.rolledValue <= 40 &&
                    read.formula === `${c.dice} + 20` &&
                    read.pointBuyValue === c.start &&
                    read.pointBuyRolled.length === 0;
                passed.set(c.flow, ok ? null : JSON.stringify(read));
                // eslint-disable-next-line no-await-in-loop -- bring the Influence row and its formula into the capture
                await page.locator(`#${read.builderId} [data-action="rollInfluence"]`).scrollIntoViewIfNeeded();
                // eslint-disable-next-line no-await-in-loop -- capture before the builder closes
                await snap(page, c.shot, { selector: `#${read.builderId}`, closeWindows: true, keepWindow: read.builderId });
                // eslint-disable-next-line no-await-in-loop -- clear before the next builder opens
                await clearScreenOverlays(page);
                // eslint-disable-next-line no-await-in-loop -- one builder open at a time
                await closeBuilder(page, read.builderId);
            }
        } finally {
            await deleteProbeActors(page, actors);
            await setDh2Ruleset(page, rulesetBefore);
        }

        const failures: string[] = [];
        for (const flow of INFLUENCE_GENERATION) {
            const detail = passed.get(flow);
            if (detail === null) recordCoverage('char-gen.influence', flow);
            else failures.push(`flow ${flow}: ${detail ?? 'flow did not run'}`);
        }
        expect(failures, failures.join('\n')).toEqual([]);
    });
});
