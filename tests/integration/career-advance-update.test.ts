/**
 * Tier A: a hand-made career's advance edit survives the client's update steps.
 *
 * Foundry's client backend cleans an update with migration on, then dry-runs it
 * through `updateSource` with no fallback; a failure there is only a fading
 * notice and the update is dropped. The sheet's own pre-submit validation runs
 * without migration, so a change can pass it and still be dropped here: a
 * career advance's name, typed in play, never saved.
 */
import { describe, expect, it } from 'vitest';
import type { FormObject } from '../../src/module/applications/item/reference-list-edits';
import { bootFoundryOnce, type FoundryRuntime } from './lib/boot';
import { requireOrSkip } from './lib/has-foundry';

const ok = requireOrSkip('A');
const bootResult = await bootFoundryOnce();
const skipAll = !ok || !bootResult.booted;
const runtime: FoundryRuntime = bootResult.runtime ?? ({} as FoundryRuntime);

/** The parts of a Foundry Item the client's update steps use. */
interface ProbeItem {
    readonly _source: FormObject;
    updateSource: (changes: FormObject, options: { clean: true; dryRun: true; fallback: false }) => FormObject;
}

interface ItemClass {
    new (data: FormObject): ProbeItem;
    cleanData: (
        source: FormObject,
        options: { migrate: true; sanitize: true; partial: true },
        state: { creation: false; model: ProbeItem; source: FormObject },
    ) => FormObject;
}

/** A DH1 career made in play, with one rank holding one blank advance (the sheet's Add buttons). */
const CAREER: FormObject = {
    name: 'Probe Career',
    type: 'originPath',
    system: {
        step: 'career',
        stepIndex: 1,
        gameSystem: 'dh1',
        careerAdvancement: { ranks: [{ rank: 1, advances: [{ name: '', cost: 0, type: 'skill' }] }] },
    },
};

/** The advance as the sheet submits it once its name is typed. */
const DODGE = { name: 'Dodge', cost: 0, type: 'skill', specialization: '', multiplier: null, chooseSpecialization: false, level: null, prerequisites: [] };

/** The client backend's pre-update steps: migrating clean, then a dry run with no fallback. Returns the diff, or throws. */
function clientUpdateDiff(itemClass: ItemClass, item: ProbeItem, update: FormObject): FormObject {
    const changes = itemClass.cleanData(update, { migrate: true, sanitize: true, partial: true }, { creation: false, model: item, source: item._source });
    return item.updateSource(changes, { clean: true, dryRun: true, fallback: false });
}

describe.skipIf(skipAll)("a hand-made career's advance saves through the client update path (Tier A)", () => {
    const itemClass = (runtime.CONFIG as { Item: { documentClass: ItemClass } }).Item.documentClass;
    const ranks = [{ rank: 1, branch: '', title: '', minXp: null, advances: [DODGE] }];

    it("keeps the advance's name", () => {
        const item = new itemClass(CAREER);
        const diff = clientUpdateDiff(itemClass, item, { system: { careerAdvancement: { characteristicCosts: {}, ranks } } });
        expect(JSON.stringify(diff)).toContain('"name":"Dodge"');
    });

    it('keeps it when the alternative-career block comes too, as the sheet sent it before the switch', () => {
        const item = new itemClass(CAREER);
        const alternativeTo = {
            hostNames: [],
            hosts: [],
            excludedHostNames: [],
            fromRank: 1,
            span: 'rank',
            startingOnly: false,
            costsScope: 'alongside',
            requirementsText: '',
        };
        const diff = clientUpdateDiff(itemClass, item, { system: { careerAdvancement: { characteristicCosts: {}, ranks, alternativeTo } } });
        expect(JSON.stringify(diff)).toContain('"name":"Dodge"');
    });
});
