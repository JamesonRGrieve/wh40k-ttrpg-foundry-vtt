/**
 * Unit coverage for the read-only passive-modifier row selection (#484).
 *
 * This is the display half of the passive-modifier pipeline: talents / traits /
 * curses / drugs / conditions fold their flat numbers into the actor's values
 * (via `creature.ts _applyItemModifiers`) AND record provenance in
 * `system.modifierSources`; the Roll Test dialog reads the bucket matching the
 * roll and shows each contribution read-only. A bucket/key mismatch here is the
 * exact "Superior Chirurgeon is applied but shows up nowhere" failure #484 was
 * reopened for — previously only the licensed Tier-B suite exercised it.
 */

import { describe, expect, it } from 'vitest';
import {
    type ModifierSourcesShape,
    passiveBaseKind,
    passiveModifierNoteKey,
    selectPassiveModifierRows,
    skillFatigueRows,
    splitPassiveBase,
} from './passive-modifiers.ts';

const superiorChirurgeon: ModifierSourcesShape = {
    skills: { medicae: [{ name: 'Superior Chirurgeon', type: 'talent', value: 20 }] },
    characteristics: { intelligence: [{ name: 'Unnatural Intelligence', type: 'trait', value: 10 }] },
    // Keyed by the schema's own combat key (`attack`), as creature.ts now seeds it.
    combat: { attack: [{ name: 'Deadeye Shot', type: 'talent', value: 10 }] },
};

describe('selectPassiveModifierRows (#484 read-only passive display)', () => {
    it('surfaces a skill talent modifier for the matching skill roll (Superior Chirurgeon → Medicae +20)', () => {
        const rows = selectPassiveModifierRows('Skill', 'medicae', superiorChirurgeon);
        expect(rows).toEqual([{ label: 'Superior Chirurgeon', value: 20, valueLabel: '–', type: 'talent' }]);
    });

    it('reads the characteristics bucket for a Characteristic roll', () => {
        const rows = selectPassiveModifierRows('Characteristic', 'intelligence', superiorChirurgeon);
        expect(rows).toEqual([{ label: 'Unnatural Intelligence', value: 10, valueLabel: '–', type: 'trait' }]);
    });

    it('reads the combat bucket for a non-skill / non-characteristic (attack) roll', () => {
        const rows = selectPassiveModifierRows('Attack', 'attack', superiorChirurgeon);
        expect(rows).toEqual([{ label: 'Deadeye Shot', value: 10, valueLabel: '–', type: 'talent' }]);
    });

    it('shows a weapon attack the passive modifiers baked into its base characteristic (no rollKey, BS base)', () => {
        const sources: ModifierSourcesShape = {
            characteristics: { ballisticSkill: [{ name: 'Bionic Eye', type: 'gear', value: 5 }] },
            combat: { attack: [{ name: 'Deadeye Shot', type: 'talent', value: 10 }] },
        };
        // The combat `attack` bucket is added to the target as its own rows, so it is NOT listed here.
        expect(selectPassiveModifierRows('Attack', '', sources, 'ballisticSkill')).toEqual([{ label: 'Bionic Eye', value: 5, valueLabel: '–', type: 'gear' }]);
    });

    it('prefers the rollKey over the base characteristic when both are set', () => {
        expect(selectPassiveModifierRows('Skill', 'medicae', superiorChirurgeon, 'intelligence')).toEqual([
            { label: 'Superior Chirurgeon', value: 20, valueLabel: '–', type: 'talent' },
        ]);
    });

    it('returns nothing for a roll with neither a rollKey nor a base characteristic', () => {
        expect(selectPassiveModifierRows('Attack', '', superiorChirurgeon, '')).toEqual([]);
    });

    it('returns nothing for a skill with no recorded provenance', () => {
        expect(selectPassiveModifierRows('Skill', 'awareness', superiorChirurgeon)).toEqual([]);
    });

    it('returns nothing for an empty rollKey or absent modifierSources', () => {
        expect(selectPassiveModifierRows('Skill', '', superiorChirurgeon)).toEqual([]);
        expect(selectPassiveModifierRows('Skill', 'medicae', undefined)).toEqual([]);
    });

    it('does not cross buckets: a skill key is not found in the combat bucket', () => {
        // A skill roll must read `skills`, never `combat` — the reopened bug shape.
        expect(selectPassiveModifierRows('Attack', 'medicae', superiorChirurgeon)).toEqual([]);
    });

    it('drops zero-valued entries but keeps every non-zero contribution (a curse and a talent together)', () => {
        const sources: ModifierSourcesShape = {
            skills: {
                medicae: [
                    { name: 'Superior Chirurgeon', type: 'talent', value: 20 },
                    { name: 'Unsteady Hands', type: 'malignancy', value: -10 },
                    { name: 'Placebo', type: 'drug', value: 0 },
                ],
            },
        };
        const rows = selectPassiveModifierRows('Skill', 'medicae', sources);
        expect(rows.map((r) => r.value)).toEqual([20, -10]);
        expect(rows.map((r) => r.label)).toEqual(['Superior Chirurgeon', 'Unsteady Hands']);
    });

    it('defaults a missing name / type to empty strings rather than dropping the row', () => {
        const sources: ModifierSourcesShape = { skills: { medicae: [{ value: 5 }] } };
        expect(selectPassiveModifierRows('Skill', 'medicae', sources)).toEqual([{ label: '', value: 5, valueLabel: '–', type: '' }]);
    });
});

/**
 * The note under the passive rows names the base they are folded into (#525): a
 * weapon attack rolls a characteristic (WS / BS), so "Included in base skill."
 * was wrong there.
 */
describe('passiveBaseKind / passiveModifierNoteKey — the note names the right base (#525)', () => {
    it('a skill test reads "Included in base skill."', () => {
        expect(passiveBaseKind('Skill', 'medicae')).toBe('skill');
        expect(passiveModifierNoteKey('skill')).toBe('WH40K.PassiveModifiers.AlreadyApplied');
    });

    it('a weapon attack (no rollKey, a characteristic base) reads "Included in base characteristic."', () => {
        expect(passiveBaseKind('Attack', '')).toBe('characteristic');
        expect(passiveModifierNoteKey(passiveBaseKind('Attack', ''))).toBe('WH40K.PassiveModifiers.AlreadyAppliedCharacteristic');
    });

    it('a characteristic test reads the characteristic note', () => {
        expect(passiveBaseKind('Characteristic', 'ballisticSkill')).toBe('characteristic');
    });

    it('agrees with the bucket the rows are drawn from', () => {
        // An attack's rows come from the characteristic bucket, so its note must too.
        expect(selectPassiveModifierRows('Attack', '', superiorChirurgeon, 'intelligence')).toHaveLength(1);
        expect(passiveBaseKind('Attack', '')).toBe('characteristic');
    });
});

describe('splitPassiveBase (#781)', () => {
    it('reads "Base 35 +20 (Superior Chirurgeon)" instead of "Base 55"', () => {
        const split = splitPassiveBase(55, selectPassiveModifierRows('Skill', 'medicae', superiorChirurgeon));
        expect(split.own).toBe(35);
        expect(split.components).toEqual([
            {
                key: 'passive-0',
                label: 'Superior Chirurgeon',
                value: 20,
                source: 'talent',
                tooltipData: JSON.stringify({ title: 'Superior Chirurgeon', sources: [{ name: 'talent', value: 20 }] }),
            },
        ]);
    });

    it('keeps a penalty as its own row, raising the own value', () => {
        const split = splitPassiveBase(25, [{ label: 'Lost Hand', value: -10, valueLabel: '–', type: 'condition' }]);
        expect(split.own).toBe(35);
        expect(split.components.map((c) => c.value)).toEqual([-10]);
    });

    it('shows the base whole when there is nothing folded in, or the rows do not fit inside it', () => {
        expect(splitPassiveBase(40, [])).toEqual({ own: 40, components: [] });
        // An untrained test halves the base, so a +20 no longer fits inside a base of 15.
        expect(splitPassiveBase(15, selectPassiveModifierRows('Skill', 'medicae', superiorChirurgeon))).toEqual({ own: 15, components: [] });
    });
});

describe('Fatigue inside the base (#114)', () => {
    const sources: ModifierSourcesShape = {
        characteristics: {
            agility: [
                { name: 'Lightning Reflexes', type: 'talent', value: 10 },
                { name: 'Fatigued', type: 'fatigue', value: -25 },
            ],
        },
    };

    it('is listed on a characteristic test, with the rest of the base', () => {
        const split = splitPassiveBase(25, selectPassiveModifierRows('Characteristic', 'agility', sources));
        expect(split.own).toBe(40);
        expect(split.components.map(({ label, value }) => [label, value])).toEqual([
            ['Lightning Reflexes', 10],
            ['Fatigued', -25],
        ]);
    });

    it('is the one characteristic row a skill test adds, by full key or abbreviation', () => {
        expect(skillFatigueRows('agility', sources).map((row) => row.label)).toEqual(['Fatigued']);
        expect(skillFatigueRows('Ag', sources).map((row) => row.value)).toEqual([-25]);
        expect(skillFatigueRows('strength', sources)).toEqual([]);
        expect(skillFatigueRows('', sources)).toEqual([]);
        expect(skillFatigueRows('agility', undefined)).toEqual([]);
    });

    it('does not split a base of 0', () => {
        expect(splitPassiveBase(0, skillFatigueRows('agility', sources))).toEqual({ own: 0, components: [] });
    });
});
