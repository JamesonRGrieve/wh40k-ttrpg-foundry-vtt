/**
 * Tier A (user report, 0.4.0): a GM unlocked a compendium and its item sheets still
 * refused to add or remove a career's rows. An item sheet follows Foundry's own
 * `isEditable`, which is false while the pack is locked, and adds no compendium block.
 */
import { describe, expect, it, vi } from 'vitest';
import { bootFoundryOnce, type FoundryRuntime } from './lib/boot';
import { requireOrSkip } from './lib/has-foundry';

const ok = requireOrSkip('A');
const bootResult = await bootFoundryOnce();
const skipAll = !ok || !bootResult.booted;
const runtime: FoundryRuntime = bootResult.runtime ?? ({} as FoundryRuntime);

interface EditGates {
    canEdit: boolean;
    inEditMode: boolean;
}

/** A sheet class's edit gates, read on a sheet of a compendium item whose Foundry `isEditable` is `editable`. */
async function gatesFor(load: () => Promise<{ default: object }>, type: string, editable: boolean): Promise<EditGates> {
    const { default: Sheet } = (await load()) as { default: new (options: object) => EditGates };
    const { Item: itemConfig } = runtime.CONFIG as { Item: { documentClass: new (data: object, context: object) => object } };
    // The lookup reads `CONFIG.Item.sheetClasses`, which Foundry fills only once the game is set up; this tier never is.
    vi.spyOn(foundry.applications.apps.DocumentSheetConfig, 'getSheetThemeForDocument').mockReturnValue('');
    const document = new itemConfig.documentClass({ _id: 'packItem00000001', name: 'Pack item', type }, { pack: 'world.pack' });
    const sheet = new Sheet({ document });
    Object.defineProperty(sheet, 'isEditable', { value: editable });
    return { canEdit: sheet.canEdit, inEditMode: sheet.inEditMode };
}

describe.skipIf(skipAll)('compendium item sheets (Tier A)', () => {
    const sheets = [
        ['origin path', 'originPath', async () => import('../../src/module/applications/item/origin-path-sheet')],
        ['malignancy, whose copies the Freeform setting gates', 'malignancy', async () => import('../../src/module/applications/item/malignancy-sheet')],
    ] as const;

    it.each(sheets)('an unlocked compendium edits its %s', async (_label, type, load) => {
        expect(await gatesFor(load, type, true)).toEqual({ canEdit: true, inEditMode: true });
    });

    it.each(sheets)('a locked compendium does not edit its %s', async (_label, type, load) => {
        expect(await gatesFor(load, type, false)).toEqual({ canEdit: false, inEditMode: false });
    });
});
