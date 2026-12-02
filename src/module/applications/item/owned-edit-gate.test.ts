import { describe, expect, it } from 'vitest';
import { readRepoFile } from '../../testing/repo-file.ts';

/**
 * Which setting lets a character edit its own copy of an item (#571). Equipment
 * answers to Freeform Item Editing, content and origin paths to Freeform Character
 * Editing; the base sheet applies the gate once, so each sheet only names it.
 */
const EQUIPMENT_SHEETS = [
    'weapon-sheet.ts',
    'armour-sheet.ts',
    'gear-sheet.ts',
    'ammo-sheet.ts',
    'cybernetic-sheet.ts',
    'force-field-sheet.ts',
    'weapon-mod-sheet.ts',
    'armour-mod-sheet.ts',
] as const;

const read = (file: string): string => readRepoFile(`src/module/applications/item/${file}`);

describe('owned-edit gates (#571)', () => {
    it.each(EQUIPMENT_SHEETS)('%s gates a character’s own copy on Freeform Item Editing', (file) => {
        expect(read(file)).toMatch(/OWNED_EDIT_GATE: OwnedEditGate = 'freeformItems'|ownedEditGate: 'freeformItems'/);
    });

    it('the backpack sheet passes the equipment gate to its schema-sheet factory', () => {
        expect(read('schema-item-sheets.ts')).toContain("defineSchemaItemSheet(BACKPACK_LAYOUT, 'BackpackSheet', 'freeformItems')");
    });

    it('an origin path stays on Freeform Character Editing', () => {
        expect(read('origin-path-sheet.ts')).toContain("OWNED_EDIT_GATE: OwnedEditGate = 'freeformCharacters'");
    });

    it('the base sheet applies the gate to both edit controls and edit mode, and a factory sheet inherits its base class’s gate', () => {
        const base = read('base-item-sheet.ts');
        expect(base).toContain('return this.isEditable && this.#ownedEditAllowed;');
        expect(base).toContain('return this.#editMode && this.isEditable && this.#ownedEditAllowed;');
        expect(read('define-simple-item-sheet.ts')).toContain('opts.ownedEditGate ?? Base.OWNED_EDIT_GATE');
    });

    it("gates only a character's own copy: an NPC's items are its stat block, edited freely by the GM", () => {
        expect(read('base-item-sheet.ts')).toContain("const ownedByCharacter = this.item.actor?.type.endsWith('-character') ?? false;");
    });
});
