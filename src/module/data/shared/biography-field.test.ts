/**
 * The biography sub-schema characters and NPCs share (playtest report: an NPC's
 * Biography tab showed appearance inputs its model had no field for, so every edit
 * was dropped). Every `system.bio.*` input the tab renders must name a field here,
 * and both actor models must carry it.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { installFoundryDataStub, SchemaRecord } from '../../testing/foundry-data-stub.ts';
import { readRepoFile } from '../../testing/repo-file.ts';

const restore = installFoundryDataStub();
afterAll(restore);
const { biographyField } = await import('./biography-field.ts');

/** The `system.bio.<key>` names the Biography tab binds. */
function tabBioKeys(): string[] {
    const template = readRepoFile('src/templates/actor/player/tab-biography.hbs');
    return [...new Set([...template.matchAll(/name="system\.bio\.(\w+)"/g)].flatMap((match) => match.at(1) ?? []))];
}

/** The biography's sub-fields, by key. */
function bioFields(): Record<string, object> {
    // Under the stub the factory builds a recording SchemaRecord, not Foundry's field.
    const field: object = biographyField();
    if (!(field instanceof SchemaRecord)) throw new Error('the biography is a SchemaField');
    return field.fields;
}

describe('biographyField', () => {
    const fields = bioFields();

    it('is a schema with a field for every biography input the tab renders', () => {
        const keys = tabBioKeys();
        expect(keys.length).toBeGreaterThan(5);
        expect(keys.filter((key) => !(key in fields))).toEqual([]);
    });

    it('keeps age typed by default', () => {
        expect(fields).toMatchObject({ ageMode: { options: { initial: 'age', choices: ['age', 'birthdate'] } } });
    });

    it('bleeds red unless set (#790)', () => {
        expect(fields).toMatchObject({ bloodColour: { kind: 'ColorField', options: { required: true, nullable: false, initial: '#7a0a0a' } } });
    });

    it.each(['character.ts', 'npc.ts'])('is the schema the %s model stores', (model) => {
        expect(readRepoFile(`src/module/data/actor/${model}`)).toContain('bio: biographyField(),');
    });
});
