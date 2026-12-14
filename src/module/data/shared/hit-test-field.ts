import { RIDER_TEST_CHARACTERISTICS } from '../../rules/grenade-rider.ts';
import { HIT_TEST_DAMAGE_THRESHOLDS, HIT_TEST_DURATION_KINDS, HIT_TEST_ROUNDINGS, HIT_TEST_TIMINGS } from '../../rules/hit-test.ts';

/**
 * The fields of a test a hit demands of its target (#769), as `rules/hit-test.ts` reads
 * them: each entry of a weapon quality's `system.hitTests` and of a Critical Damage
 * row's `tests`. Every field defaults to "absent", so a quality with no test on its target
 * stores none of it.
 */
export function hitTestSchemaFields(): Record<string, foundry.data.fields.DataField.Any> {
    const fields = foundry.data.fields;
    return {
        characteristic: new fields.StringField({ required: true, blank: true, initial: '', choices: ['', ...RIDER_TEST_CHARACTERISTICS] }),
        modifier: new fields.NumberField({ required: true, initial: 0, integer: true }),
        modifierPerLevel: new fields.NumberField({ required: true, initial: 0, integer: true }),
        modifierPerDamage: new fields.NumberField({ required: true, initial: 0, integer: true }),
        modifierPerArmour: new fields.NumberField({ required: true, initial: 0, integer: true }),
        modifierPerAttackDegree: new fields.NumberField({ required: true, initial: 0, integer: true }),
        damageThreshold: new fields.StringField({ required: true, blank: true, initial: '', choices: [...HIT_TEST_DAMAGE_THRESHOLDS] }),
        timing: new fields.StringField({ required: true, blank: true, initial: '', choices: [...HIT_TEST_TIMINGS] }),
        condition: new fields.StringField({ required: true, blank: true, initial: '' }),
        duration: new fields.SchemaField({
            kind: new fields.StringField({ required: true, blank: true, initial: '', choices: [...HIT_TEST_DURATION_KINDS] }),
            base: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
            formula: new fields.StringField({ required: true, blank: true, initial: '' }),
            divisor: new fields.NumberField({ required: true, initial: 1, min: 1, integer: true }),
            round: new fields.StringField({ required: true, blank: false, initial: 'up', choices: [...HIT_TEST_ROUNDINGS] }),
        }),
        failDamage: new fields.SchemaField({
            formula: new fields.StringField({ required: true, blank: true, initial: '' }),
            damageType: new fields.StringField({ required: true, blank: true, initial: '' }),
            ignoresArmour: new fields.BooleanField({ required: true, initial: false }),
            ignoresToughness: new fields.BooleanField({ required: true, initial: false }),
        }),
        characteristicDamage: new fields.SchemaField({
            characteristic: new fields.StringField({ required: true, blank: true, initial: '', choices: ['', ...RIDER_TEST_CHARACTERISTICS] }),
            formula: new fields.StringField({ required: true, blank: true, initial: '' }),
            perDegree: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
        }),
        fatigue: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
        effectTable: new fields.StringField({ required: true, blank: true, initial: '' }),
        sharedRoll: new fields.BooleanField({ required: true, initial: false }),
    };
}
