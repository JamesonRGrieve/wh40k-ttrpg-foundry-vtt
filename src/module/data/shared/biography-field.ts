import { DEFAULT_BLOOD_COLOUR } from '../../rules/blood-decal.ts';

/**
 * An actor's biography: identity and appearance as the sheet's Biography tab edits
 * them. Characters and NPCs share the tab, so both carry this one schema; an NPC
 * leaves `playerName` blank.
 *
 * - `ageMode` picks how age is kept: typed (`age`) or from a `birthdate` against the
 *   campaign clock (characters derive `age` from it).
 * - `notes` is free rich text.
 * - `bloodColour` is what the actor bleeds onto the ground (#790): red unless set, e.g. ichor for a xenos.
 */
export interface BiographyData {
    playerName: string;
    gender: string;
    ageMode: string;
    birthdate: string;
    age: string;
    biologicalAge: string;
    build: string;
    complexion: string;
    hair: string;
    eyes: string;
    bloodColour: string;
    quirks: string;
    superstition: string;
    mementos: string;
    notes: string;
}

/** The biography sub-schema (see {@link BiographyData}). */
export function biographyField(): foundry.data.fields.SchemaField.Any {
    const fields = foundry.data.fields;
    const text = { required: false, blank: true } as const;
    return new fields.SchemaField({
        playerName: new fields.StringField(text),
        gender: new fields.StringField(text),
        ageMode: new fields.StringField({ required: true, initial: 'age', choices: ['age', 'birthdate'] }),
        birthdate: new fields.StringField(text),
        // Standard (calendar) age: a character derives it from the birthdate and the
        // campaign clock; it is typed when there is no birthdate.
        age: new fields.StringField(text),
        biologicalAge: new fields.StringField(text),
        build: new fields.StringField(text),
        complexion: new fields.StringField(text),
        hair: new fields.StringField(text),
        eyes: new fields.StringField(text),
        bloodColour: new fields.ColorField({ required: true, nullable: false, initial: DEFAULT_BLOOD_COLOUR }),
        quirks: new fields.StringField(text),
        superstition: new fields.StringField(text),
        mementos: new fields.StringField(text),
        notes: new fields.HTMLField({ required: false, blank: true }),
    });
}
