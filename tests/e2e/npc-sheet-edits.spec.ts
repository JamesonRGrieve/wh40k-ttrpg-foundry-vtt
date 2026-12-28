import type { Browser, Page } from '@playwright/test';
import { recordCoverage } from './lib/coverage-tracker';
import { holdEvaluations } from './lib/hold-evaluations';
import { joinOrSkip } from './lib/join';
import { clearScreenOverlays, snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B sweep: a GM's hand edits on an NPC sheet are saved (playtest report:
 * "hard-editing NPC sheets that save properly"). For each NPC, the sheet goes into
 * edit mode and every named control on every tab gets a new value, as a GM would
 * type it. The window is then closed with its close button, without leaving edit
 * mode first. Every value must then be on the stored actor, after a world reload,
 * and on a second client. One of the NPCs is imported from a compendium base
 * actor (a canonical_sheet NPC), so the base's data can't win over the edit. An
 * owned item's sheet gets the same sweep (weapons, gear and talents edit there).
 *
 * Each flow records under `npc-sheet-edits.flow`. Keys MUST match
 * NPC_SHEET_EDIT_FLOWS in scripts/e2e-coverage.mjs.
 */

const NPC_SHEET_EDIT_FLOWS = [
    'opens-in-play-mode',
    'hostile-npc',
    'friendly-base-actor-npc',
    'dh1-npc',
    'owned-item',
    'after-reload',
    'second-client',
] as const;
type FlowName = (typeof NPC_SHEET_EDIT_FLOWS)[number];

const PREFIX = 'e2e npc edits';

/**
 * The stat-block fields an NPC sheet in edit mode must offer: wounds, max wounds, the
 * armour mode, and armour (the one value, or each location's).
 */
const STAT_BLOCK_FIELDS: readonly RegExp[] = [
    /^system\.wounds\.value$/,
    /^system\.wounds\.max$/,
    /^system\.armour\.mode$/,
    /^system\.armour\.(total|locations\.\w+)$/,
];

/** One control's edit: the form name and the value written, as a string ('true'/'false' for a checkbox). */
interface Edit {
    name: string;
    value: string;
}

/** What a sweep wrote, and the controls it could not write. */
interface Sweep {
    edits: Edit[];
    skipped: string[];
}

interface DocLike {
    id: string;
    uuid: string;
    name: string;
    _source: object;
    sheet: SheetLike;
    items: { contents: DocLike[] };
    update: (data: object) => Promise<object>;
    delete: () => Promise<object>;
}
interface SheetLike {
    id: string;
    rendered: boolean;
    /** Whether the sheet is in edit mode (it keeps its mode after it closes). */
    inEditMode: boolean;
    element: HTMLElement;
    render: (o: { force: boolean }) => Promise<object>;
    close: () => Promise<object>;
    changeTab?: (tab: string, group: string) => void;
    constructor: { TABS?: Array<{ tab: string; group: string }> };
}
interface PackLike {
    metadata: { type: string; name: string; flags?: { 'wh40k-rpg'?: { line?: string; homebrew?: boolean } } };
    getIndex: () => Promise<Iterable<{ _id: string; name: string }>>;
}
interface Globals {
    Actor: { create: (d: object) => Promise<DocLike | null> };
    fromUuid: (uuid: string) => Promise<DocLike | null>;
    game: {
        actors: {
            get: (id: string) => DocLike | undefined;
            filter: (fn: (a: DocLike) => boolean) => DocLike[];
            importFromCompendium: (pack: PackLike, id: string) => Promise<DocLike>;
        };
        packs: Iterable<PackLike>;
    };
    foundry: { utils: { getProperty: (obj: object, path: string) => string | number | boolean | object | null | undefined } };
}

/**
 * Put `uuid`'s sheet in edit mode, write a new value into every named control on
 * every tab, and close the window with its close button. Runs in the page.
 */
async function sweepSheet(page: Page, uuid: string, tag: string, actorSheet: boolean): Promise<Sweep> {
    return page.evaluate(
        async (args: { uuid: string; tag: string; actorSheet: boolean }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as Globals;
            const { waitFor, settle, scaledMs: scale } = globalThis.wh40kE2E;
            const doc = await g.fromUuid(args.uuid);
            if (doc === null) throw new Error(`no ${args.uuid}`);
            const sheet = doc.sheet;
            await sheet.render({ force: true });
            await waitFor(() => sheet.rendered, 'sheet render', scale(10_000));
            await settle(400);
            // The GM's edit switch: an actor sheet's slide toggle in the window header, an
            // item sheet's edit button.
            // A sheet keeps its mode after it closes: switch only when it is not editing yet,
            // then wait for edit mode and its re-render (an NPC's characteristic inputs).
            if (!sheet.inEditMode) {
                const toggle = sheet.element.querySelector<HTMLElement>(args.actorSheet ? '.window-header .mode-slider' : '[data-action="toggleEditMode"]');
                if (toggle === null) throw new Error('no edit switch on the sheet');
                toggle.click();
            }
            await waitFor(() => sheet.inEditMode, 'edit mode', scale(10_000));
            if (args.actorSheet)
                await waitFor(() => sheet.element.querySelector('input[name^="system.characteristics."]') !== null, 'edit-mode inputs', scale(10_000));
            await settle(scale(800));
            const edits = new Map<string, string>();
            const skipped: string[] = [];
            const tabs = sheet.constructor.TABS ?? [{ tab: '', group: 'primary' }];
            let n = 0;
            for (const { tab, group } of tabs) {
                if (tab !== '') {
                    // A tab the sheet lists but does not render for this document is skipped.
                    try {
                        sheet.changeTab?.(tab, group);
                    } catch {
                        continue;
                    }
                }
                // eslint-disable-next-line no-await-in-loop -- one tab after another, as a GM would
                await settle(300);
                type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
                const selector = 'input[name], select[name], textarea[name]';
                // Each change re-renders the sheet, so the controls are found again by name
                // before each edit: a node from before the re-render is no longer on the page.
                // The armour mode goes last: switching it renames the armour inputs.
                const isMode = (name: string): number => (name === 'system.armour.mode' ? 1 : 0);
                const names = [...new Set(Array.from(sheet.element.querySelectorAll<Control>(selector)).map((c) => c.name))].sort(
                    (a, b) => isMode(a) - isMode(b),
                );
                for (const name of names) {
                    if (edits.has(name) || !(name === 'name' || name.startsWith('system.'))) continue;
                    const control = Array.from(sheet.element.querySelectorAll<Control>(selector)).find((c) => c.name === name && c.offsetParent !== null);
                    if (control === undefined) continue;
                    if (control instanceof HTMLInputElement && ['hidden', 'file', 'button', 'submit', 'search', 'radio'].includes(control.type)) continue;
                    if (control.disabled || ('readOnly' in control && control.readOnly)) {
                        skipped.push(`${name} (${control.disabled ? 'disabled' : 'read-only'})`);
                        continue;
                    }
                    n += 1;
                    let value: string;
                    if (control instanceof HTMLSelectElement) {
                        const other = Array.from(control.options).find((o) => o.value !== '' && o.value !== control.value);
                        if (other === undefined) continue;
                        value = other.value;
                        control.value = value;
                    } else if (control instanceof HTMLInputElement && control.type === 'checkbox') {
                        control.checked = !control.checked;
                        value = String(control.checked);
                    } else if (control instanceof HTMLInputElement && control.type === 'number') {
                        const current = Number(control.value === '' ? 0 : control.value);
                        const max = control.max === '' ? Infinity : Number(control.max);
                        const min = control.min === '' ? -Infinity : Number(control.min);
                        const next = current + 1 <= max ? current + 1 : current - 1;
                        if (next < min) continue;
                        value = String(next);
                        control.value = value;
                    } else if (control instanceof HTMLInputElement && control.type === 'color') {
                        // A colour input holds only a #rrggbb value (the blood colour, #790).
                        value = control.value === '#123456' ? '#654321' : '#123456';
                        control.value = value;
                    } else {
                        value = `${args.tag} ${n}`;
                        control.value = value;
                    }
                    edits.set(name, value);
                    control.dispatchEvent(new Event('input', { bubbles: true }));
                    control.dispatchEvent(new Event('change', { bubbles: true }));
                    // The GM types one field, then the next: wait for this one's save to land
                    // (briefly: a field that never saves is what the check after the sweep reports).
                    const saved = (): boolean => {
                        const stored = g.foundry.utils.getProperty(doc._source, name);
                        return (typeof stored === 'object' ? JSON.stringify(stored) : String(stored)) === value;
                    };
                    try {
                        // eslint-disable-next-line no-await-in-loop -- one field after another
                        await waitFor(saved, `save ${name}`, scale(1500));
                    } catch {
                        // Left for the stored-value check to report.
                    }
                }
            }
            // The window's own close button, without leaving edit mode first.
            const close = sheet.element.querySelector<HTMLElement>('.window-header [data-action="close"]');
            if (close === null) await sheet.close();
            else close.click();
            await waitFor(() => !sheet.rendered, 'sheet close', scale(10_000));
            await settle(1500);
            return { edits: [...edits].map(([name, value]) => ({ name, value })), skipped };
        },
        { uuid, tag, actorSheet },
    );
}

/** Capture every tab of `uuid`'s actor sheet in edit mode, then close it. */
async function snapTabsInEditMode(page: Page, uuid: string, label: string): Promise<void> {
    const opened = await page.evaluate(async (id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const doc = await (globalThis as unknown as Globals).fromUuid(id);
        if (doc === null) return null;
        const { waitFor, settle, scaledMs: scale } = globalThis.wh40kE2E;
        await doc.sheet.render({ force: true });
        await waitFor(() => doc.sheet.rendered, 'sheet render', scale(10_000));
        await settle(400);
        if (!doc.sheet.inEditMode) doc.sheet.element.querySelector<HTMLElement>('.window-header .mode-slider')?.click();
        await waitFor(() => doc.sheet.element.querySelector('input[name^="system.characteristics."]') !== null, 'edit-mode inputs', scale(10_000));
        await settle(scale(800));
        return { appId: doc.sheet.id, tabs: (doc.sheet.constructor.TABS ?? []).map((t) => t.tab) };
    }, uuid);
    if (opened === null) throw new Error(`no ${uuid}`);
    for (const tab of opened.tabs) {
        // eslint-disable-next-line no-await-in-loop -- one tab after another on the same window
        await page.evaluate(
            async (args: { id: string; tab: string }) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                const doc = await (globalThis as unknown as Globals).fromUuid(args.id);
                doc?.sheet.changeTab?.(args.tab, 'primary');
                await globalThis.wh40kE2E.settle(500);
            },
            { id: uuid, tab },
        );
        // eslint-disable-next-line no-await-in-loop -- clear overlays before each capture
        await clearScreenOverlays(page, opened.appId);
        // eslint-disable-next-line no-await-in-loop -- one capture per tab
        await snap(page, `${label}-${tab}`, { selector: `#${opened.appId}`, keepWindow: opened.appId });
        const psyker = page.locator(`#${opened.appId} .wh40k-combat-psyker-controls`);
        // eslint-disable-next-line no-await-in-loop -- the psychic panel sits below the fold of the Combat tab
        if (tab === 'combat' && (await psyker.count()) > 0) {
            // eslint-disable-next-line no-await-in-loop -- scroll, then capture
            await psyker.scrollIntoViewIfNeeded();
            // eslint-disable-next-line no-await-in-loop -- scroll, then capture
            await snap(page, `${label}-psyker`, { selector: `#${opened.appId}`, keepWindow: opened.appId });
        }
    }
    await page.evaluate(async (id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const doc = await (globalThis as unknown as Globals).fromUuid(id);
        await doc?.sheet.close();
    }, uuid);
}

/** The edits whose value is not on the stored document. */
async function unsaved(page: Page, uuid: string, edits: readonly Edit[]): Promise<string[]> {
    return page.evaluate(
        async (args: { uuid: string; edits: Edit[] }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as Globals;
            const doc = await g.fromUuid(args.uuid);
            if (doc === null) return ['<document missing>'];
            return args.edits.flatMap(({ name, value }) => {
                const stored = g.foundry.utils.getProperty(doc._source, name);
                const text = typeof stored === 'string' || typeof stored === 'number' || typeof stored === 'boolean' ? String(stored) : JSON.stringify(stored);
                return text === value ? [] : [`${name}: wrote ${value}, stored ${text}`];
            });
        },
        { uuid, edits: [...edits] },
    );
}

/** The probe NPCs: a hostile one, a friendly one imported from a compendium base actor, and a DH1 one. */
async function createNpcs(page: Page): Promise<{ hostile: string; friendly: string; dh1: string; item: string }> {
    return page.evaluate(async (prefix: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as Globals;
        const hostile = await g.Actor.create({ name: `${prefix} hostile`, type: 'dh2-npc', prototypeToken: { disposition: -1 } });
        const dh1 = await g.Actor.create({ name: `${prefix} dh1`, type: 'dh1-npc', prototypeToken: { disposition: -1 } });
        // A canonical_sheet NPC is its compendium base actor brought into the world:
        // the first one that carries items.
        const importBaseActor = async (): Promise<DocLike | null> => {
            for (const pack of g.game.packs) {
                const line = pack.metadata.flags?.['wh40k-rpg'];
                if (pack.metadata.type !== 'Actor' || line?.line !== 'dh2' || line.homebrew === true) continue;
                // eslint-disable-next-line no-await-in-loop -- stop at the first base actor with items
                for (const entry of await pack.getIndex()) {
                    // eslint-disable-next-line no-await-in-loop -- one import at a time
                    const imported = await g.game.actors.importFromCompendium(pack, entry._id);
                    if (imported.items.contents.length > 0) return imported;
                    // eslint-disable-next-line no-await-in-loop -- discard one without items
                    await imported.delete();
                }
            }
            return null;
        };
        const friendly = await importBaseActor();
        if (hostile === null || dh1 === null || friendly === null) throw new Error('probe NPCs not created');
        await friendly.update({ 'name': `${prefix} friendly`, 'prototypeToken.disposition': 1 });
        const item = friendly.items.contents.at(0);
        if (item === undefined) throw new Error('base actor has no items');
        await globalThis.wh40kE2E.settle(800);
        return { hostile: hostile.uuid, friendly: friendly.uuid, dh1: dh1.uuid, item: item.uuid };
    }, PREFIX);
}

async function cleanup(page: Page): Promise<void> {
    await page.evaluate(async (prefix: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as Globals;
        await Promise.all(g.game.actors.filter((a) => a.name.startsWith(prefix)).map(async (a) => a.delete()));
    }, PREFIX);
}

/** A second client: another browser context joined as the GM, reading the stored values. */
async function secondClientUnsaved(browser: Browser, checks: ReadonlyArray<{ uuid: string; edits: Edit[] }>): Promise<string[]> {
    const context = await browser.newContext();
    try {
        const other = await context.newPage();
        holdEvaluations(other);
        await joinOrSkip(other, 'second client could not join');
        const all = await Promise.all(checks.map(async ({ uuid, edits }) => unsaved(other, uuid, edits)));
        return all.flat();
    } finally {
        await context.close();
    }
}

test.describe.serial('NPC sheet hand edits are saved (Tier B)', () => {
    test.setTimeout(scaledMs(600_000));
    test('every NPC-sheet field a GM edits survives closing the window, a reload and a second client', async ({ page, browser }) => {
        await joinOrSkip(page);
        await cleanup(page);
        const ids = await createNpcs(page);
        const results: Array<{ name: FlowName; ok: boolean; detail: string }> = [];
        const sweeps: Array<{ flow: FlowName; uuid: string; sweep: Sweep }> = [];

        const run = async (flow: FlowName, uuid: string, actorSheet: boolean): Promise<void> => {
            const sweep = await sweepSheet(page, uuid, flow, actorSheet);
            sweeps.push({ flow, uuid, sweep });
            const missing = await unsaved(page, uuid, sweep.edits);
            // An NPC's stat block must be editable at all: every characteristic, wounds
            // and max wounds, and armour on every location.
            const names = sweep.edits.map((e) => e.name);
            const absent = actorSheet ? STAT_BLOCK_FIELDS.filter((field) => !names.some((name) => field.test(name))).map(String) : [];
            const characteristics = names.filter((name) => /^system\.characteristics\.\w+\.base$/.test(name)).length;
            const result = {
                name: flow,
                ok: sweep.edits.length > 0 && missing.length === 0 && absent.length === 0 && (!actorSheet || characteristics >= 9),
                detail: `${sweep.edits.length} edited (${names.join(', ')}); ${characteristics} characteristics; not offered: ${
                    absent.join(', ') || 'none'
                }; unsaved: ${missing.join('; ') || 'none'}; not editable: ${sweep.skipped.join(', ') || 'none'}`,
            };
            results.push(result);
            test.info().annotations.push({ type: 'npc-sheet-edits', description: `${flow}: ${result.detail}` });
            // In the run's log as each flow ends, so a run that times out still shows how far it got.
            process.stderr.write(`[npc-sheet-edits] ${flow}: ${result.detail}\n`);
        };
        // A fresh NPC's sheet opens in play mode (operator's choice), its header offering
        // the edit switch: values show, nothing is an input until the GM switches.
        const opened = await page.evaluate(async (uuid: string) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const doc = await (globalThis as unknown as Globals).fromUuid(uuid);
            if (doc === null) return { inEditMode: true, pressed: null, inputs: -1 };
            await doc.sheet.render({ force: true });
            await globalThis.wh40kE2E.waitFor(() => doc.sheet.rendered, 'sheet render', globalThis.wh40kE2E.scaledMs(10_000));
            await globalThis.wh40kE2E.settle(400);
            const toggle = doc.sheet.element.querySelector('.window-header .mode-slider');
            const result = {
                inEditMode: doc.sheet.inEditMode,
                pressed: toggle?.getAttribute('aria-pressed') ?? null,
                inputs: doc.sheet.element.querySelectorAll('input[name^="system.characteristics."]').length,
            };
            await doc.sheet.close();
            return result;
        }, ids.hostile);
        results.push({
            name: 'opens-in-play-mode',
            ok: !opened.inEditMode && opened.pressed === 'false' && opened.inputs === 0,
            detail: JSON.stringify(opened),
        });

        // What a GM sees in edit mode on every tab of a compendium NPC.
        await snapTabsInEditMode(page, ids.friendly, 'npc-sheet-edit-mode');
        await run('hostile-npc', ids.hostile, true);
        await run('friendly-base-actor-npc', ids.friendly, true);
        await run('dh1-npc', ids.dh1, true);
        await run('owned-item', ids.item, false);

        // The edited friendly NPC, reopened: the captures show the saved values.
        await page.evaluate(async (uuid: string) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const doc = await (globalThis as unknown as Globals).fromUuid(uuid);
            await doc?.sheet.render({ force: true });
            await globalThis.wh40kE2E.settle(800);
        }, ids.friendly);
        const sheetId = await page.evaluate(async (uuid: string) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const doc = await (globalThis as unknown as Globals).fromUuid(uuid);
            return doc?.sheet.id ?? '';
        }, ids.friendly);
        await clearScreenOverlays(page, sheetId);
        await snap(page, 'npc-sheet-edits-reopened', { selector: `#${sheetId}` });

        // A world reload: the values come from the server, not this client's memory.
        await page.reload();
        await joinOrSkip(page);
        const afterReload = (await Promise.all(sweeps.map(async ({ uuid, sweep }) => unsaved(page, uuid, sweep.edits)))).flat();
        results.push({ name: 'after-reload', ok: afterReload.length === 0, detail: afterReload.join('; ') });

        const second = await secondClientUnsaved(
            browser,
            sweeps.map(({ uuid, sweep }) => ({ uuid, edits: sweep.edits })),
        );
        results.push({ name: 'second-client', ok: second.length === 0, detail: second.join('; ') });

        await cleanup(page);
        const failures: string[] = [];
        for (const flow of NPC_SHEET_EDIT_FLOWS) {
            const result = results.find((r) => r.name === flow);
            if (result?.ok === true) recordCoverage('npc-sheet-edits.flow', flow);
            else failures.push(`flow ${flow}: ${result?.detail ?? 'flow did not run'}`);
        }
        for (const result of results.slice(-2)) test.info().annotations.push({ type: 'npc-sheet-edits', description: `${result.name}: ${result.detail}` });
        expect(failures, failures.join('\n')).toEqual([]);
    });
});
