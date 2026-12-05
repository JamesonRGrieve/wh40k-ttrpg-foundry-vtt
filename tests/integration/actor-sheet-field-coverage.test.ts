/**
 * Tier A (operator 2026-12-04: "All entities should be creatable in system with
 * that setting and all should fully function"): every actor type's sheet can edit
 * every field the type stores, so an actor made in play works like a compendium
 * one. The actor half of `item-sheet-field-coverage.test.ts`, on the same rules
 * (`lib/field-coverage.ts`).
 */
import { describe, expect, it } from 'vitest';
import { choiceValues, type SchemaNode, type SchemaSheetLayout } from '../../src/module/applications/item/schema-sheet-layout';
import type { SystemConfigActor } from '../../src/module/config/game-systems/types';
import { readRepoFile } from '../lib/repo-file';
import { bootFoundryOnce, type FoundryRuntime } from './lib/boot';
import { codeWrittenPaths, uneditableFields, writeReport } from './lib/field-coverage';
import { createActor } from './lib/fixtures';
import { requireOrSkip } from './lib/has-foundry';

const ok = requireOrSkip('A');
const bootResult = await bootFoundryOnce();
const skipAll = !ok || !bootResult.booted;
const runtime: FoundryRuntime = bootResult.runtime ?? ({} as FoundryRuntime);

interface ActorConfigSurface {
    /** Each type's data model: its schema, and the line a line-typed model belongs to. */
    Actor: { dataModels: Record<string, { schema: SchemaNode; gameSystem?: string }> };
}

interface SheetStatics {
    PARTS?: Record<string, { template?: string }>;
    SCHEMA_LAYOUT?: SchemaSheetLayout | null;
}

/**
 * Fields every actor sheet edits through shared panels, or the system writes itself, and
 * the catalog fields each characteristic and skill carries from its definition (its
 * label, abbreviation, governing characteristic and basic/advanced kind).
 */
const NOT_AUTHORED =
    /^(?:description\.|source\.|identifier$|variantOf$|homebrew\.|characteristics\.[^.]+\.(?:label|short)$|skills\.[^.]+\.(?:entries\[\]\.)?(?:label|characteristic|advanced|basic)$)/;

/**
 * Fields set in play by a flow that writes them inside a nested update object
 * (`{ system: { cohesionMax } }`), which the name scan cannot see, each with the
 * file that writes it. A test below checks every file still names its field.
 */
const WRITTEN_IN_PLAY: Readonly<Record<string, string>> = {
    // Characters: line subsystems run from their panels and dialogs.
    'activeMission': 'src/module/actions/dw-mission-actions.ts',
    'activeOrders': 'src/module/actions/ow-orders-actions.ts',
    'alternativeCareers': 'src/module/applications/dialogs/advancement-dialog.ts',
    'backgroundEffects': 'src/module/applications/actor/character/experience-actions.ts',
    'chaosAdvancements': 'src/module/applications/actor/character/biography-actions.ts',
    'characterGeneration': 'src/module/applications/dialogs/characteristic-setup-dialog.ts',
    'chaseState': 'src/module/actions/ow-vehicle-actions.ts',
    'cohesionMax': 'src/module/actions/dw-cohesion-actions.ts',
    'cohesionLostThisTurn': 'src/module/actions/dw-cohesion-actions.ts',
    'comrade': 'src/module/actions/ow-comrade-actions.ts',
    'daemonPrinceAscension': 'src/module/actions/bc-daemon-prince-actions.ts',
    'isLeader': 'src/module/actions/dw-oath-actions.ts',
    'mountedOn': 'src/module/actions/ow-mount-actions.ts',
    'multiComradeRoster': 'src/module/actions/ow-drawback-actions.ts',
    'pacts': 'src/module/applications/actor/character/dark-pact-actions.ts',
    'possession': 'src/module/applications/actor/character/possession-actions.ts',
    'rogueTrader.acquisitions': 'src/module/applications/actor/character/acquisition-actions.ts',
    'rogueTrader.colony': 'src/module/applications/prompts/colony-growth-dialog.ts',
    'shock': 'src/module/applications/api/stat-adjustment-actions.ts',
    'supportCooldown': 'src/module/actions/ow-battlefield-actions.ts',
    // Every creature: the modifier sources rebuilt on each prepare, for the roll cards' provenance;
    // a skill's trained flag, derived from its rank; and its bonus, set by an Active Effect change.
    'modifierSources': 'src/module/data/actor/templates/creature.ts',
    'skills[].trained': 'src/module/data/actor/templates/creature.ts',
    'skills[].bonus': 'src/module/applications/prompts/effect-creation-dialog.ts',
    // NPCs: abilities pinned from the sheet; the weapon mode switch; XP available, derived when NPC Advancement is on.
    'pinnedAbilities': 'src/module/applications/actor/npc-sheet.ts',
    'weapons.mode': 'src/module/data/actor/npc.ts',
    'experience.available': 'src/module/data/actor/npc.ts',
    // Animate craft: a profile characteristic's effective value and bonus, prepared from its value and modifiers.
    'characteristics[].effectiveValue': 'src/module/data/shared/stat-fields.ts',
    'characteristics[].bonusModifier': 'src/module/data/shared/stat-fields.ts',
    'characteristics[].effectiveBonus': 'src/module/data/shared/stat-fields.ts',
    // Voidcraft: last turn's damage and the statuses the damage flow applies.
    'priorTurnDamage': 'src/module/documents/voidcraft.ts',
    'shipStatuses': 'src/module/documents/voidcraft.ts',
    // Loot: when the pile was dropped.
    'droppedAt': 'src/module/managers/item-drop-manager.ts',
};

/** The sheet an actor type opens with, as registered (`actor-sheet-registry.ts`). */
async function sheetFor(type: string): Promise<SheetStatics | undefined> {
    const { ACTOR_SHEETS } = await import('../../src/module/applications/actor/actor-sheet-registry');
    const entry = ACTOR_SHEETS.find((registration) => registration.types.includes(type));
    return entry === undefined ? undefined : (entry.sheet as SheetStatics);
}

/** A JSON-like value read off a document's data. */
type Plain = string | number | boolean | null | undefined | Plain[] | { [key: string]: Plain };

const isRecord = (value: Plain): value is { [key: string]: Plain } => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The value at a dotted path, numeric segments indexing arrays. */
function readPath(root: Plain, path: string): Plain {
    let node = root;
    for (const segment of path.split('.')) {
        if (Array.isArray(node)) node = node[Number(segment)];
        else node = isRecord(node) ? node[segment] : undefined;
    }
    return node;
}

type Scalar = string | number | boolean;

/** One scalar leaf: its dotted path, its layout path (indexes as `[]`), and its value. */
interface Leaf {
    readonly path: string;
    readonly layoutPath: string;
    readonly value: Scalar;
}

/** Every string, number and boolean leaf of `source`, array entries included. */
function scalarLeaves(source: Plain, prefix = '', layoutPrefix = '', out: Leaf[] = []): Leaf[] {
    const children: Array<[string, string, Plain]> = Array.isArray(source)
        ? source.map((value, index) => [String(index), '[]', value])
        : isRecord(source)
        ? Object.entries(source).map(([key, value]) => [key, key, value])
        : [];
    for (const [key, layoutKey, value] of children) {
        const path = prefix === '' ? key : `${prefix}.${key}`;
        const layoutPath = layoutKey === '[]' ? `${layoutPrefix}[]` : layoutPrefix === '' ? layoutKey : `${layoutPrefix}.${layoutKey}`;
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') out.push({ path, layoutPath, value });
        else scalarLeaves(value, path, layoutPath, out);
    }
    return out;
}

/** A field's starting value; a required string with none gets a placeholder, so a seeded entry validates. */
function defaultsOf(node: SchemaNode): Plain {
    if (node.fields !== undefined) return Object.fromEntries(Object.entries(node.fields).map(([key, child]) => [key, defaultsOf(child)]));
    const initial = node.getInitialValue?.({});
    if (initial !== undefined && initial !== null) return initial;
    if (node.constructor.name === 'ArrayField') return [];
    if (node.constructor.name === 'StringField') return choiceValues(node)[0] ?? 'x';
    return null;
}

/**
 * Give every empty list of records one entry, and every unset optional record (an
 * animate craft's characteristics) its defaults, so the fields inside them are
 * prepared too.
 */
function seedEmpty(node: SchemaNode, value: Plain): Plain {
    if (node.fields !== undefined) {
        if (value === null || value === undefined) return defaultsOf(node);
        if (!isRecord(value) || node.constructor.name === 'TypeDataField') return value;
        for (const [key, child] of Object.entries(node.fields)) value[key] = seedEmpty(child, value[key]);
        return value;
    }
    if (node.constructor.name === 'ArrayField' && node.element?.fields !== undefined && Array.isArray(value) && value.length === 0)
        return [defaultsOf(node.element)];
    return value;
}

/** Move every number by one and flip every flag. */
function nudge(source: Plain): Plain {
    const nudged = structuredClone(source);
    for (const { path, value } of scalarLeaves(nudged)) {
        if (typeof value === 'string') continue;
        const segments = path.split('.');
        const key = segments.pop() ?? '';
        const parent = readPath(nudged, segments.join('.'));
        const next = typeof value === 'boolean' ? !value : value + 1;
        if (Array.isArray(parent)) parent[Number(key)] = next;
        else if (isRecord(parent)) parent[key] = next;
    }
    return nudged;
}

interface PreparedActor {
    _source: { system: Plain };
    system: Plain;
}

/**
 * The fields of an actor type the system computes as it prepares the actor (totals,
 * bonuses, skill flags, modifier sources, the line a typed actor belongs to…), so no
 * sheet edits them. Found by building the actor three ways: at its defaults; with
 * every number moved by one and every flag flipped; and that again with every empty
 * list given one entry and every unset record its defaults. A field whose prepared
 * value differs from what is stored, in any build, is overwritten on every load.
 */
async function derivedFields(type: string, schema: SchemaNode): Promise<Set<string>> {
    const derived = new Set<string>();
    const build = async (system?: Plain): Promise<PreparedActor> =>
        (await createActor(runtime, { type, ...(isRecord(system) ? { system } : {}) })) as PreparedActor;
    const compare = (actor: PreparedActor): void => {
        for (const { path, layoutPath, value } of scalarLeaves(actor._source.system)) if (readPath(actor.system, path) !== value) derived.add(layoutPath);
    };
    const base = await build();
    compare(base);
    const variants: Array<[string, () => Plain]> = [
        ['nudged', () => nudge(base._source.system)],
        ['seeded', () => nudge(seedEmpty(schema, structuredClone(base._source.system)))],
    ];
    for (const [name, make] of variants) {
        try {
            // eslint-disable-next-line no-await-in-loop -- each build reads the one before it; two in all
            compare(await build(make()));
        } catch (error) {
            process.stderr.write(`[actor-sheet-field-coverage] ${type}: the ${name} build failed (${String(error)})\n`);
        }
    }
    return derived;
}

/** A sidebar header row built in code; `name` is its `system.` input. */
interface HeaderField {
    readonly name?: string;
}

/** The NPC sheet's own header rows (threat, tier, nature, faction, a horde's magnitude), read off a stand-in sheet. */
type NpcHeaderBuilder = (this: { npcActor: object }, line: null) => HeaderField[];

/**
 * The fields a sheet's sidebar header edits that its templates name only at render:
 * a character's line rows (rank, infamy, renown…, from the line's system config) and
 * an NPC's header rows. As layout paths (`system.` dropped).
 */
const HEADER_BUILDERS: ReadonlyArray<readonly [RegExp, (actor: SystemConfigActor, line: string | undefined) => Promise<HeaderField[]>]> = [
    [
        /(?:^|-)character$/,
        async (actor, line) => {
            const { SystemConfigRegistry } = await import('../../src/module/config/game-systems/index');
            return SystemConfigRegistry.getOrNull(line ?? 'dh2')?.getHeaderFields(actor) ?? [];
        },
    ],
    [
        /(?:^|-)npc$/,
        async (actor) => {
            const { default: NPCSheet } = await import('../../src/module/applications/actor/npc-sheet');
            // eslint-disable-next-line no-restricted-syntax -- boundary: NPCSheet#_getSidebarHeaderFields is protected; the audit calls it off the prototype on a stand-in sheet
            const build = (NPCSheet.prototype as unknown as { _getSidebarHeaderFields: NpcHeaderBuilder })._getSidebarHeaderFields;
            return build.call({ npcActor: actor }, null);
        },
    ],
];

async function headerFields(type: string, line: string | undefined): Promise<string[]> {
    const actor = (await createActor(runtime, { type })) as SystemConfigActor;
    const builders = HEADER_BUILDERS.filter(([pattern]) => pattern.test(type));
    const fields = (await Promise.all(builders.map(async ([, build]) => build(actor, line)))).flat();
    return fields.flatMap((field) => (field.name?.startsWith('system.') === true ? [field.name.slice('system.'.length)] : []));
}

/** Each actor type's stored fields its sheet cannot edit, less those the system computes. */
async function fieldGaps(dataModels: ActorConfigSurface['Actor']['dataModels']): Promise<Record<string, string[]>> {
    const written = codeWrittenPaths();
    const perType = await Promise.all(
        Object.entries(dataModels).map(async ([type, model]): Promise<[string, string[]]> => {
            const [sheet, derived, header] = await Promise.all([sheetFor(type), derivedFields(type, model.schema), headerFields(type, model.gameSystem)]);
            const templates = Object.values(sheet?.PARTS ?? {}).flatMap((part) => (part.template === undefined ? [] : [part.template]));
            const missing = uneditableFields(
                model.schema,
                {
                    templates,
                    layoutPaths: (sheet?.SCHEMA_LAYOUT?.sections ?? []).flatMap((section) => section.paths),
                    actionEdited: [...header, ...written, ...Object.keys(WRITTEN_IN_PLAY)],
                },
                NOT_AUTHORED,
            ).filter((path) => !derived.has(path));
            return [type, missing];
        }),
    );
    return Object.fromEntries(perType.filter(([, missing]) => missing.length > 0));
}

describe.skipIf(skipAll)('every actor type can edit every field it stores (Tier A)', () => {
    const config = runtime.CONFIG as ActorConfigSurface;

    it('names a writer that still writes each field set in play', () => {
        const stale = Object.entries(WRITTEN_IN_PLAY).filter(
            ([path, file]) =>
                !readRepoFile(file).includes(
                    path
                        .split(/[.[\]]+/)
                        .filter(Boolean)
                        .at(-1) ?? path,
                ),
        );
        expect(stale).toEqual([]);
    });

    it('leaves no stored field uneditable on its sheet', async () => {
        const gaps = await fieldGaps(config.Actor.dataModels);
        writeReport('ACTOR_FIELD_COVERAGE_REPORT', gaps);
        process.stderr.write(
            `[actor-sheet-field-coverage] ${Object.entries(gaps)
                .map(([type, paths]) => `${type}:${paths.length}`)
                .join(' ')}\n`,
        );
        expect(gaps).toEqual({});
    });
});
