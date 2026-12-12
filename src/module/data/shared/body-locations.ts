/**
 * @file Shared body-location schema helper
 * Produces a SchemaField covering the six hit locations used by armour and cybernetics.
 */

/** The six standard hit locations, in canonical iteration order — the single source of location ids. */
export const BODY_LOCATIONS = ['head', 'body', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'] as const;

/** Stable hit-location identifier: the schema key of an `armour` / `armourPoints` block. */
export type BodyLocationId = (typeof BODY_LOCATIONS)[number];

/**
 * The optional homebrew body plan of a creature (#791): per location, the name it
 * goes by on this creature (blank keeps the standard name) and whether the creature
 * lacks it, in which case its hits land on the Body. RAW keeps the six standard
 * locations, so the plan is off until the GM switches it on.
 * @returns {SchemaField}
 */
export function bodyPlanSchema(): foundry.data.fields.SchemaField.Any {
    const fields = foundry.data.fields;
    const location = (): foundry.data.fields.SchemaField.Any =>
        new fields.SchemaField({
            label: new fields.StringField({ required: true, initial: '', blank: true }),
            absent: new fields.BooleanField({ required: true, initial: false }),
        });
    return new fields.SchemaField({
        enabled: new fields.BooleanField({ required: true, initial: false }),
        locations: new fields.SchemaField(Object.fromEntries(BODY_LOCATIONS.map((id) => [id, location()]))),
    });
}

/**
 * Build a SchemaField for the six standard body locations.
 * @returns {SchemaField}
 */
export function bodyLocationsSchema(): foundry.data.fields.SchemaField.Any {
    const fields = foundry.data.fields;
    return new fields.SchemaField({
        head: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
        leftArm: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
        rightArm: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
        body: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
        leftLeg: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
        rightLeg: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
    });
}
