/**
 * Regression guard: the pack validator knows every `system.modifiers` field a
 * weapon modification carries.
 *
 * The validator warns `modifier-subfield-unknown` ("Foundry drops it on load") for
 * a modifiers key it does not list. When the multipliers and conditional to-hit
 * replaced the name-keyed effects table, the list was not extended, so every
 * converted Compact, Red-Dot and Modified Stock warned falsely (PDF Parser
 * reported 33). The fields come from the cached block the weapon reads, which
 * mirrors `WeaponModificationData.modifiers`, so a field added there fails here
 * until the validator lists it.
 */

import { describe, expect, it } from 'vitest';
import { cacheModificationModifiers } from '../src/module/rules/weapon-modification.ts';
import { type SchemaWarning, validateDocument } from '../src/packs/validate-schema.cjs';

/** The modifier fields of a weapon modification (its qualities sit beside `modifiers`, not in it). */
const MODIFIER_FIELDS = Object.keys(cacheModificationModifiers(undefined)).filter((key) => key !== 'addedQualities' && key !== 'removedQualities');

/** The rules a weapon modification with these modifiers trips. */
function rulesFor(modifiers: object): string[] {
    const warnings: SchemaWarning[] = [];
    validateDocument(
        {
            name: 'Test Modification',
            _id: 'TestWeaponModId1',
            type: 'weaponModification',
            system: { modifiers, source: { dh2: { provenance: 'homebrew' } } },
        },
        'test.json',
        warnings,
    );
    return warnings.filter((w) => w.rule === 'modifier-subfield-unknown').map((w) => w.detail);
}

describe('weapon modification modifiers', () => {
    it('lists every field the weapon reads, the multipliers and conditional to-hit included', () => {
        expect(MODIFIER_FIELDS).toEqual(expect.arrayContaining(['clipMultiplier', 'weightMultiplier', 'toHitWhen']));
        expect(rulesFor(Object.fromEntries(MODIFIER_FIELDS.map((key) => [key, 0])))).toEqual([]);
    });

    it('passes the converted Compact and Red-Dot shapes', () => {
        expect(rulesFor({ damage: -1, rangeMultiplier: 0.5, clipMultiplier: 0.5, weightMultiplier: 0.5 })).toEqual([]);
        expect(rulesFor({ toHitWhen: [{ trigger: 'singleShot', value: 10 }] })).toEqual([]);
    });

    it('still flags a misspelt field', () => {
        expect(rulesFor({ clipMultipler: 0.5 })).toHaveLength(1);
    });
});
