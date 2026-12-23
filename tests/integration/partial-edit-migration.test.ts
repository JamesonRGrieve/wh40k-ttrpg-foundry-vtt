/**
 * Tier A: saving one field never rewrites another.
 *
 * Foundry runs a data model's migration on every saved edit, over the changed fields
 * alone. A migration that fills in the fields it does not find writes blanks over the
 * stored values: changing an item's page number blanked its book name, and changing one
 * price blanked the rest. Every item and actor type is checked, one field at a time.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isFormObject, type FormObject, type FormValue } from '../../src/module/applications/item/reference-list-edits';
import { bootFoundryOnce, type FoundryRuntime } from './lib/boot';
import { requireOrSkip } from './lib/has-foundry';

const ok = requireOrSkip('A');
const bootResult = await bootFoundryOnce();
const skipAll = !ok || !bootResult.booted;
const runtime: FoundryRuntime = bootResult.runtime ?? ({} as FoundryRuntime);

interface SchemaField {
    readonly fields?: Record<string, SchemaField>;
    getInitialValue: (source: FormObject) => FormValue | undefined;
}

interface SystemModel {
    readonly schema: SchemaField;
    migrateData: (source: FormObject, options: { partial: true }) => FormObject;
}

interface ProbeDocument {
    readonly _source: { system: FormObject };
    updateSource: (changes: FormObject, options: { clean: true; dryRun: true; fallback: false } | { clean: FormObject }) => FormObject;
}

interface DocumentClass {
    new (data: FormObject): ProbeDocument;
    cleanData: (
        source: FormObject,
        options: { migrate: boolean; sanitize: boolean; partial: true; copy?: false; model?: false },
        state: { creation: false; model: ProbeDocument; source: ProbeDocument['_source'] } | { creation: true },
    ) => FormObject;
    _preUpdateOperation: (documents: ProbeDocument[], operation: { pack: string; updates: FormObject[] }, user: null) => Promise<boolean | void>;
}

interface DocumentConfig {
    dataModels: Record<string, SystemModel>;
    documentClass: DocumentClass;
}

/** A document's types, each with its data model. */
function typesOf(config: DocumentConfig): Array<{ type: string; model: SystemModel }> {
    return Object.entries(config.dataModels).map(([type, model]) => ({ type, model }));
}

/** Every leaf field of a schema, as the path of keys that leads to it. */
function leafPaths(schema: SchemaField, trail: readonly string[] = []): Array<{ path: readonly string[]; field: SchemaField }> {
    return Object.entries(schema.fields ?? {}).flatMap(([key, field]) =>
        field.fields === undefined ? [{ path: [...trail, key], field }] : leafPaths(field, [...trail, key]),
    );
}

/** The nested object an edit of one field sends. */
function editOf(path: readonly string[], value: FormValue): FormObject {
    const [key = '', ...rest] = path;
    return { [key]: rest.length === 0 ? value : editOf(rest, value) };
}

/** The keys a migration left beside the edited path. */
function strayPaths(source: FormObject, path: readonly string[], trail: readonly string[] = []): string[] {
    const [key = '', ...rest] = path;
    const beside = Object.keys(source)
        .filter((name) => name !== key)
        .map((name) => [...trail, name].join('.'));
    const child = source[key];
    return rest.length > 0 && isFormObject(child) ? [...beside, ...strayPaths(child, rest, [...trail, key])] : beside;
}

/** Each field of a type whose edit gains another field in migration. */
function edgeFaults(model: SystemModel): string[] {
    return leafPaths(model.schema).flatMap(({ path, field }) => {
        const migrated = model.migrateData(editOf(path, field.getInitialValue({}) ?? null), { partial: true });
        return strayPaths(migrated, path).map((stray) => `${path.join('.')} also writes ${stray}`);
    });
}

type DocumentTypes = Record<'Item' | 'Actor', Record<string, { htmlFields?: string[] } | undefined>>;

/** Rich-text paths the manifest declares that are no rich-text field of the type's model. */
function misdeclaredHtmlPaths(config: DocumentConfig, documentTypes: DocumentTypes[keyof DocumentTypes]): string[] {
    return typesOf(config).flatMap(({ type, model }) => {
        const html = new Set(
            leafPaths(model.schema)
                .filter(({ field }) => field.constructor.name === 'HTMLField')
                .map(({ path }) => path.join('.')),
        );
        return (documentTypes[type]?.htmlFields ?? []).filter((path) => !html.has(path)).map((path) => `${type}: ${path}`);
    });
}

/** What the client sends for an edit: a migrating clean, then a dry run. */
function clientUpdateDiff(documentClass: DocumentClass, doc: ProbeDocument, system: FormObject): FormObject {
    const changes = documentClass.cleanData({ system }, { migrate: true, sanitize: true, partial: true }, { creation: false, model: doc, source: doc._source });
    return doc.updateSource(changes, { clean: true, dryRun: true, fallback: false });
}

describe.skipIf(skipAll)('an edit changes only the fields it names (Tier A)', () => {
    const { Item: items, Actor: actors } = runtime.CONFIG as { Item: DocumentConfig; Actor: DocumentConfig };

    it.each(typesOf(items))('item type $type', ({ model }) => {
        expect(edgeFaults(model)).toEqual([]);
    });

    it.each(typesOf(actors))('actor type $type', ({ model }) => {
        expect(edgeFaults(model)).toEqual([]);
    });

    it('keeps the rest of an item: its book, prices, homebrew tags and modifiers', () => {
        const item = new items.documentClass({
            name: 'Probe',
            type: 'gear',
            system: {
                source: { provenance: 'homebrew', book: 'Book A', page: '5', url: 'https://example.test', derivedFrom: 'B', errata: true },
                cost: { dh2: { influence: 3 }, rt: { profitFactor: 7 } },
                homebrew: { inventory: { profiles: ['shop'], weight: 4 } },
            },
        });
        expect(clientUpdateDiff(items.documentClass, item, { source: { page: '99' } })).toEqual({ system: { source: { page: '99' } } });
        expect(clientUpdateDiff(items.documentClass, item, { cost: { dh2: { influence: '6' } } })).toEqual({ system: { cost: { dh2: { influence: 6 } } } });
        expect(clientUpdateDiff(items.documentClass, item, { homebrew: { inventory: { weight: 2 } } })).toEqual({
            system: { homebrew: { inventory: { weight: 2 } } },
        });
    });

    it("keeps a talent's other modifiers when one is edited", () => {
        const other = [{ key: 'initiative', label: 'Quick', value: 2, mode: 'add' }];
        const talent = new items.documentClass({ name: 'Probe', type: 'talent', system: { modifiers: { characteristics: { agility: 5 }, other } } });
        expect(talent._source.system['modifiers']).toMatchObject({ other: [{ key: 'initiative', value: 2 }] });
        expect(clientUpdateDiff(items.documentClass, talent, { modifiers: { characteristics: { agility: 10 } } })).toEqual({
            system: { modifiers: { characteristics: { agility: 10 } } },
        });
    });

    it("keeps a skill's bought ranks, an NPC skill's name and a Disposition on its scale", () => {
        const character = new actors.documentClass({ name: 'Probe', type: 'dh2-character', system: { skills: { dodge: { advance: 2 } } } });
        expect(clientUpdateDiff(actors.documentClass, character, { skills: { dodge: { bonus: 5 } } })).toEqual({ system: { skills: { dodge: { bonus: 5 } } } });

        const row = { name: 'Dodge', characteristic: 'agility', advance: 1 };
        const npc = new actors.documentClass({
            name: 'Probe',
            type: 'dh2-npc',
            system: { trainedSkills: { dodge: row }, disposition: { value: 40, scale: 'characteristic' } },
        });
        expect(clientUpdateDiff(actors.documentClass, npc, { trainedSkills: { dodge: { advance: 2 } } })).toEqual({
            system: { trainedSkills: { dodge: { advance: 2 } } },
        });
        expect(clientUpdateDiff(actors.documentClass, npc, { disposition: { value: 2 } })).toEqual({ system: { disposition: { value: 2 } } });
    });

    it("repairs an old NPC's data when it is created, not at the next world load", () => {
        const system = { trainedSkills: { dodge: { characteristic: 'agility', advance: 1 } }, disposition: { value: 2 } };
        const created = actors.documentClass.cleanData(
            { name: 'Probe', type: 'dh2-npc', system },
            { copy: false, migrate: true, sanitize: true, partial: true },
            { creation: true },
        );
        expect(created['system']).toMatchObject({ trainedSkills: { dodge: { name: '' } }, disposition: { value: 70, scale: 'characteristic' } });
    });

    it.each([
        { kind: 'item', config: items, type: 'talent' },
        { kind: 'actor', config: actors, type: 'dh2-npc' },
    ])("saves a compendium $kind's edit to its line's copy, and shows it whole", async ({ config, type }) => {
        const { documentClass } = config;
        const copy = (page: string): FormObject => ({ provenance: 'raw', book: `Book ${page}`, page });
        const doc = new documentClass({ name: 'Probe', type, system: { source: { dh2: copy('5'), rt: copy('7') } } });
        expect(doc._source.system['source']).toMatchObject({ book: 'Book 5', page: '5' });

        const operation = { pack: 'probe.pack', updates: [clientUpdateDiff(documentClass, doc, { source: { page: '99' } })] };
        await documentClass._preUpdateOperation([doc], operation, null);
        expect(operation.updates).toEqual([{ system: { source: { dh2: { page: '99' } } } }]);

        // The server's echo of the change, through the client's two cleaning passes.
        const echo = documentClass.cleanData(
            structuredClone(operation.updates[0] ?? {}),
            { copy: false, migrate: false, model: false, partial: true, sanitize: false },
            { creation: false, model: doc, source: doc._source },
        );
        doc.updateSource(echo, { clean: { copy: false, migrate: false, sanitize: false } });
        expect(doc._source.system['source']).toMatchObject({ book: 'Book 5', page: '99' });
    });

    it("keeps a compendium NPC's description and book reference", () => {
        const probe = (system: FormObject): FormObject => new actors.documentClass({ name: 'Probe', type: 'dh2-npc', system })._source.system;
        const packed = probe({ description: { dh2: { value: '<p>Text</p>' } }, source: { dh2: { provenance: 'raw', book: 'Book 5', page: '5' } } });
        expect(packed).toMatchObject({ description: { value: '<p>Text</p>' }, source: { book: 'Book 5', page: '5' } });

        // Older worlds hold plain text, or what the plain text field made of a structured value.
        expect(probe({ description: '<p>Old</p>', source: 'Book 5' })).toMatchObject({ description: { value: '<p>Old</p>' }, source: { book: 'Book 5' } });
        expect(probe({ description: '[object Object]', source: '[object Object]' })).toMatchObject({ description: { value: '' }, source: { book: '' } });
    });

    // The server rewrites each declared path as text, so one naming a structured field blanks it.
    it('declares only real rich-text fields for the server to clean', () => {
        const manifest = JSON.parse(readFileSync(resolve(__dirname, '../../src/system.json'), 'utf8')) as { documentTypes: DocumentTypes };
        expect(misdeclaredHtmlPaths(items, manifest.documentTypes.Item)).toEqual([]);
        expect(misdeclaredHtmlPaths(actors, manifest.documentTypes.Actor)).toEqual([]);
    });

    it('still completes a whole record that lacks the fields', () => {
        const item = new items.documentClass({ name: 'Probe', type: 'gear', system: { source: { book: 'Book A' } } });
        expect(item._source.system['source']).toMatchObject({ provenance: 'raw', book: 'Book A', page: '', errata: false });
        expect(item._source.system['cost']).toMatchObject({ dh2: { influence: null }, rt: { profitFactor: null } });
    });
});
