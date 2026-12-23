/**
 * Playtest report (2026-11-24): on the NPC tab, the Faction & Allegiance fields
 * cleared when the GM clicked away, and the Custom Stat Overrides took no input.
 *
 * - The faction inputs read `source.*`, but the sheet's `source` context is the
 *   NPC's source reference string, so they always rendered empty after a save.
 * - Schema rows are live only in edit mode or when their section is in play, and
 *   actor sheets never set `inEditMode`, so every actor schema row was read-only.
 */
import { describe, expect, it } from 'vitest';
import { readRepoFile } from '../src/module/testing/repo-file.ts';

const tab = readRepoFile('src/templates/actor/npc/tab-npc.hbs');
const factionField = readRepoFile('src/templates/actor/partial/faction-link-field.hbs');
const baseSheet = readRepoFile('src/module/applications/actor/base-actor-sheet.ts');
const vitals = readRepoFile('src/templates/actor/panel/overview-vitals-panel.hbs');

describe('NPC tab inputs hold their values', () => {
    // Since #796 each renders through the faction field partial, whose view carries the stored value
    // (`factionFieldView` reads `system.<field>`, unit-tested in rules/faction-ref.test.ts).
    it.each(['subfaction', 'allegiance'])('the %s field renders its own faction field view', (field) => {
        expect(tab).toContain(`faction-link-field.hbs field=factionFields.${field} `);
    });

    it('the faction field input writes back to the path it shows', () => {
        expect(factionField).toContain('name="{{field.name}}" value="{{field.value}}"');
    });

    it('no faction input reads the source reference as if it were the system data', () => {
        expect(tab).not.toMatch(/value="\{\{source\.(subfaction|allegiance)\}\}"/);
    });

    it('the Source field formats the structured source for display (#229, #252)', () => {
        expect(tab).toContain('source-reference-field.hbs source=system.source editable=editable');
        expect(tab).not.toContain('name="system.source"');
    });
});

describe('actor schema rows are editable on an editable sheet', () => {
    it('every schema section an actor sheet prepares is in play', () => {
        expect(baseSheet).toMatch(/context\['schemaSections'\] = sections\.map\(\(section\) => \(\{ \.\.\.section, inPlay: true \}\)\)/);
    });
});

describe('the Combat tab carries Fatigue for NPCs too (#795)', () => {
    it('the Fatigue pip row is outside the PC-only gate', () => {
        const fatigue = vitals.indexOf('action="setFatigueBolt"');
        const gateBefore = vitals.lastIndexOf('{{#unless isNPC}}', fatigue);
        const closeBefore = vitals.lastIndexOf('{{/unless}}', fatigue);
        expect(fatigue).toBeGreaterThan(-1);
        // Any PC-only gate opened before the Fatigue row is already closed.
        expect(closeBefore).toBeGreaterThan(gateBefore);
    });
});
