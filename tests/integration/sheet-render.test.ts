import { describe, expect, it } from 'vitest';
import { bootFoundryOnce, type FoundryRuntime } from './lib/boot';
import { createActor } from './lib/fixtures';
import { requireOrSkip } from './lib/has-foundry';

const ok = requireOrSkip('A');

const bootResult = await bootFoundryOnce();
const skipAll = !ok || !bootResult.booted;
const runtime: FoundryRuntime = bootResult.runtime ?? ({} as FoundryRuntime);

interface DataModelClass {
    name: string;
}

interface FoundryConfigSurface {
    Actor?: {
        dataModels?: Record<string, DataModelClass>;
        sheetClasses?: Record<string, Record<string, { name: string }>>;
    };
}

describe.skipIf(skipAll)('sheet render (Tier A)', () => {
    it('constructs a character document and prepareData runs without throwing', async () => {
        const actor = await createActor(runtime, {
            type: 'dh2-character',
            name: 'SheetRender Actor',
        });
        expect(actor).toBeDefined();
    });

    it('registers a system sheet for every actor type, so none opens on the bare fallback', async () => {
        // Read from the table hooks-manager registers: under V14 registrations reach
        // CONFIG.Actor.sheetClasses only once the game is set up, which this tier never is.
        const { ACTOR_SHEETS } = await import('../../src/module/applications/actor/actor-sheet-registry');
        const cfg = runtime.CONFIG as FoundryConfigSurface;
        const registered = new Set(ACTOR_SHEETS.flatMap((entry) => entry.types));
        expect(Object.keys(cfg.Actor?.dataModels ?? {}).filter((type) => !registered.has(type))).toEqual([]);
    });

    it('registers a DataModel for every declared actor type', () => {
        const cfg = runtime.CONFIG as FoundryConfigSurface;
        const models = cfg.Actor?.dataModels;
        expect(models).toBeDefined();
        const types = Object.keys(models ?? {});
        expect(types.length).toBeGreaterThan(0);
        for (const type of types) {
            const model = models?.[type];
            expect(model).toBeDefined();
            expect(model?.name).toBeTruthy();
        }
    });
});
