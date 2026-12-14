import { afterAll, describe, expect, it } from 'vitest';
import { noHitTest } from '../../rules/hit-test.ts';
import { installFoundryDataStub, LeafField, SchemaRecord } from '../../testing/foundry-data-stub.ts';
import { hitTestSchemaFields } from './hit-test-field.ts';

/**
 * The stored shape of a test a hit demands (#769) against what the rules read: every
 * field `rules/hit-test.ts` resolves has a schema field, and every schema default is the
 * rules' "no test" value, so an entry stored with defaults reads as no test at all.
 */

afterAll(installFoundryDataStub());

interface Defaults {
    [key: string]: Defaults | string | number | boolean | null | undefined;
}

/** The value each field of a stub schema starts with, nested as the schema is. */
function defaultsOf(fields: Record<string, object>): Defaults {
    const out: Defaults = {};
    for (const [key, field] of Object.entries(fields)) {
        if (field instanceof SchemaRecord) {
            out[key] = defaultsOf(field.fields);
        } else if (field instanceof LeafField) {
            const initial = field.options.initial;
            out[key] = typeof initial === 'object' && initial !== null ? undefined : initial;
        }
    }
    return out;
}

/** A leaf field's choices; none for any other field. */
function choicesOf(field: object | undefined): readonly string[] {
    return field instanceof LeafField ? (field.options.choices ?? []) : [];
}

describe('hitTestSchemaFields', () => {
    it('stores every field the rules read, each starting at the "no test" value', () => {
        expect(defaultsOf(hitTestSchemaFields())).toEqual(noHitTest());
    });

    it("offers the rules' own choices for the characteristic and the damage threshold", () => {
        const fields = hitTestSchemaFields();
        expect(choicesOf(fields['characteristic'])).toContain('toughness');
        expect(choicesOf(fields['damageThreshold'])).toEqual(['', 'any', 'strengthBonus']);
    });
});
