/**
 * Stories for VoidcraftActorSheet — the Rogue Trader voidcraft (ship-scale)
 * actor sheet (renamed from StarshipSheet). Covers the header (hull type/class
 * + stat boxes), the tab strip, and the stats tab with
 * speed/manoeuvrability/armour fields. Tests rollInitiative action and the
 * Rogue Trader per-system variant.
 */

import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, within } from 'storybook/test';
import { mockActor } from '../../../../stories/mocks';
import { seedRandom, randomId, withSystem, type SystemId } from '../../../../stories/mocks/extended';
import { inForm, mockSchemaSections, playSchemaFields } from '../../../../stories/mocks/schema-sections';
import { mockStarshipSheetContext, type SheetContextLike } from '../../../../stories/mocks/sheet-contexts';
import { storyLocalize } from '../../../../stories/mocks/ship-assault';
import { initializeStoryHandlebars } from '../../../../stories/template-support';
import { captureActionClicks, clickAction, assertField, renderActorWindow, renderSheetParts } from '../../../../stories/test-helpers';
import tabsSrc from '../../../templates/actor/player/tabs.hbs?raw';
import headerSrc from '../../../templates/actor/voidcraft/header.hbs?raw';
import crewTabSrc from '../../../templates/actor/voidcraft/tab-crew.hbs?raw';
import extendedActionsTabSrc from '../../../templates/actor/voidcraft/tab-extended-actions.hbs?raw';
import manoeuvreActionsTabSrc from '../../../templates/actor/voidcraft/tab-manoeuvre-actions.hbs?raw';
import statsTabSrc from '../../../templates/actor/voidcraft/tab-stats.hbs?raw';
import { nameFitClass } from '../../handlebars/name-fit.ts';
import type { ShipEffectData } from '../../rules/ship-action-effects.ts';
import { shipActionRows, type ShipActionOrderView } from '../../rules/ship-actions.ts';
import { voidcraftHullTypeOptions } from '../../utils/ship-choices.ts';
import { shipActionModifierRows } from '../ship-action/ship-action-flow.ts';
import { VOIDCRAFT_EXTRA_LAYOUT } from './actor-schema-layouts.ts';

initializeStoryHandlebars();

const rng = seedRandom(0xca5cade5);

/** Actor types are `<systemId>-<role>`; the prefix is the active game-system id. */
function systemIdOf(ctx: SheetContextLike): string {
    const [systemId = 'rt'] = ctx.actor.type.split('-');
    return systemId;
}

function renderVoidcraftSheet(ctx: SheetContextLike): HTMLElement {
    return renderActorWindow({ header: headerSrc, tabs: tabsSrc, body: statsTabSrc }, ctx, {
        systemId: systemIdOf(ctx),
        classes: ['voidcraft'],
        width: 1000,
    });
}

// Seed the RNG to keep subsequent randomId calls deterministic
randomId('starship', rng);

const meta: Meta<SheetContextLike> = {
    title: 'Actor/VoidcraftActorSheet',
};
export default meta;
type Story = StoryObj<SheetContextLike>;

// ── Default (Rogue Trader) ────────────────────────────────────────────────────

const defaultStarshipCtx = mockStarshipSheetContext({ systemId: 'rt' });
// Provide source fields expected by the stats tab
const defaultCtxWithSource: SheetContextLike = {
    ...defaultStarshipCtx,
    // The sheet's context carries the hull type's label (voidcraft-sheet.ts); without
    // it the header reads "Not set" for a ship that has one.
    hullTypeLabel: 'Frigate',
    // The data model's derived resource sums (#799): the summary pills and the
    // read-only Space/Power fields read these, not the stored values.
    system: {
        ...defaultStarshipCtx.system,
        space: { total: 40, used: 22, available: 18 },
        power: { total: 60, used: 35, available: 25 },
    },
    source: {
        ...defaultStarshipCtx.source,
        hullType: 'frigate',
        hullClass: 'Frigate',
        speed: 8,
        manoeuvrability: 15,
        detection: 10,
        armour: 18,
        voidShields: 1,
        turretRating: 1,
        shipPoints: 40,
        space: { total: 40, used: 22 },
        power: { total: 60, used: 35 },
        weaponCapacity: { prow: 1, dorsal: 2, port: 1, starboard: 1, keel: 0 },
        dimensions: '1.8km',
        hullIntegrity: { value: 35, max: 35 },
        crew: { morale: { value: 100, max: 100 }, population: 80, crewRating: 40 },
    },
};

export const Default: Story = {
    name: 'Default — Rogue Trader Starship',
    args: defaultCtxWithSource,
    render: (args) => renderVoidcraftSheet(args),
    play: async ({ canvasElement }) => {
        const storyCanvas = within(canvasElement);
        // Ship name in header
        await expect(storyCanvas.getByDisplayValue('Sword of Terra')).toBeVisible();
        // Stats tab renders speed field
        assertField(canvasElement, 'system.speed', 8);
        // The header names the hull type the ship has.
        await expect(hullTypeBlock(canvasElement)?.textContent).toContain('Frigate');
    },
};

// ── Resources summed from components ──────────────────────────────────────────

/** The labelled resource field's input, by its label text. */
function resourceInput(canvasElement: HTMLElement, label: string): HTMLInputElement | null {
    const row = [...canvasElement.querySelectorAll<HTMLLabelElement>('label')].find((l) => l.textContent.trim() === label)?.parentElement;
    return row?.querySelector<HTMLInputElement>('input') ?? null;
}

/**
 * Space used and power generated and used come from the ship's components
 * (playtester, 2026-11-24: "the power and space don't automatically add up"). The
 * fields show the derived sums, not the stored values, and are read-only with no
 * name, so the form never writes a stale number back. Space Total stays editable.
 */
export const ResourcesFromComponents: Story = {
    name: 'Resources — summed from components, read-only',
    args: {
        ...defaultCtxWithSource,
        inEditMode: true,
        editable: true,
        system: { ...defaultCtxWithSource.system, space: { total: 110, used: 70, available: 40 }, power: { total: 95, used: 37, available: 58 } },
        source: { ...defaultCtxWithSource.source, space: { total: 110, used: 0 }, power: { total: 0, used: 42 } },
    },
    render: (args) => renderVoidcraftSheet(args),
    play: async ({ canvasElement }) => {
        const derived = [
            ['Space (Used)', '70'],
            ['Power (Total)', '95'],
            ['Power (Used)', '37'],
        ] as const;
        const read = derived.map(([label]) => {
            const input = resourceInput(canvasElement, label);
            return [label, input?.value ?? null, input?.readOnly ?? null, input?.getAttribute('name') ?? ''] as const;
        });
        await expect(read).toEqual(derived.map(([label, value]) => [label, value, true, ''] as const));
        const total = resourceInput(canvasElement, 'Space (Total)');
        await expect(total?.name).toBe('system.space.total');
        await expect(total?.readOnly).toBe(false);
    },
};

// ── Edit-mode fields ──────────────────────────────────────────────────────────

export const EditMode: Story = {
    name: 'Edit Mode — hull fields editable',
    args: {
        ...defaultCtxWithSource,
        inEditMode: true,
        editable: true,
    },
    render: (args) => renderVoidcraftSheet(args),
    play: ({ canvasElement }) => {
        assertField(canvasElement, 'system.armour', 18);
        assertField(canvasElement, 'system.manoeuvrability', 15);
    },
};

// ── Interaction: rollInitiative ───────────────────────────────────────────────

export const RollInitiative: Story = {
    name: 'Interaction — rollInitiative fires',
    args: defaultCtxWithSource,
    render: (args) => renderVoidcraftSheet(args),
    play: ({ canvasElement }) => {
        // Button has data-action="rollInitiative" — presence confirms it rendered.
        clickAction(canvasElement, 'rollInitiative');
    },
};

// ── Per-system variant: Black Crusade (using vehicle role) ────────────────────

export const BlackCruisadeVariant: Story = {
    name: 'Per-system — Black Crusade',
    args: (() => {
        const base = mockActor({
            _id: randomId('bc-starship', rng),
            name: 'Despoiler-class Battleship',
            type: 'rt-voidcraft',
        });
        const bcActor = withSystem(base, 'bc', 'vehicle');
        return {
            ...defaultCtxWithSource,
            actor: bcActor as SheetContextLike['actor'],
            system: bcActor.system,
        };
    })(),
    render: (args) => renderVoidcraftSheet(args),
    play: async ({ canvasElement }) => {
        const storyCanvas = within(canvasElement);
        await expect(storyCanvas.getByDisplayValue('Despoiler-class Battleship')).toBeVisible();
    },
};

// ── Per-system homologation: all seven game lines ─────────────────────────────
//
// Voidcraft (ship-scale) is RT-canonical, but the sheet chrome is shared across
// every game line. Each variant flips the actor's system tag (via `withSystem`)
// so RT-only assumptions in the header / stats tab surface, and stamps
// `data-wh40k-system` (through `renderVoidcraftSheet`) so per-system theme
// variants cascade in visual review.

function makePerSystemVoidcraftStory(systemId: SystemId, shipName: string): Story {
    const base = mockActor({
        _id: randomId(`${systemId}-starship`, rng),
        name: shipName,
        type: 'rt-voidcraft',
    });
    const systemActor = withSystem(base, systemId, 'vehicle');
    return {
        name: `Per-system — ${systemId.toUpperCase()} (${shipName})`,
        args: {
            ...defaultCtxWithSource,
            actor: systemActor as SheetContextLike['actor'],
            system: systemActor.system,
        },
        render: (args) => renderVoidcraftSheet(args),
        play: async ({ canvasElement }) => {
            const storyCanvas = within(canvasElement);
            // Header keeps the ship name and the stats tab keeps its fields
            // regardless of which game line owns the actor.
            await expect(storyCanvas.getByDisplayValue(shipName)).toBeVisible();
            assertField(canvasElement, 'system.speed', 8);
        },
    };
}

export const SystemDH2: Story = makePerSystemVoidcraftStory('dh2', 'Aquila Lander');
export const SystemDH1: Story = makePerSystemVoidcraftStory('dh1', 'Hellebore-class Frigate');
export const SystemRT: Story = makePerSystemVoidcraftStory('rt', 'Sword-class Frigate');
export const SystemBC: Story = makePerSystemVoidcraftStory('bc', 'Despoiler-class Battleship');
export const SystemOW: Story = makePerSystemVoidcraftStory('ow', 'Carrack-class Transport');
export const SystemDW: Story = makePerSystemVoidcraftStory('dw', 'Strike Cruiser');
export const SystemIM: Story = makePerSystemVoidcraftStory('im', 'Vagabond-class Merchantman');

/**
 * #630: a long ship name gets the whole sidebar-width field, fitted (an inline label
 * used to leave room for "Vagabond" alone). The pixel fit is measured on the live
 * sheet (Tier B, npc-sidebar-fit.spec.ts), since Storybook lacks Foundry's fonts.
 */
export const LongShipNameFitsSidebar: Story = {
    name: 'Long ship name fits the sidebar',
    args: (() => {
        const ship = withSystem(
            mockActor({ _id: randomId('rt-long-ship', rng), name: 'Vagabond-class Merchant Trader', type: 'rt-voidcraft' }),
            'rt',
            'vehicle',
        );
        return { ...defaultCtxWithSource, actor: ship as SheetContextLike['actor'], system: ship.system };
    })(),
    render: (args) => {
        const column = document.createElement('div');
        column.style.width = '190px';
        column.appendChild(renderSheetParts([{ template: headerSrc }], args, { systemId: 'rt' }));
        return column;
    },
    play: async ({ canvasElement }) => {
        const input = canvasElement.querySelector<HTMLInputElement>('input[name="name"]');
        await expect(input).not.toBeNull();
        if (input === null) return;
        await expect(input.dataset['tooltip']).toBe('Vagabond-class Merchant Trader');
        await expect(input.className).toContain(nameFitClass('Vagabond-class Merchant Trader'));
        // The field spans the sidebar: no inline label takes half of it.
        await expect(input.parentElement?.children.length).toBe(1);
        await expect(input.placeholder).toBe('Ship Name');
    },
};

// ── Issue #186 — Starship Extended Actions panel ─────────────────────────────
//
// Renders the Extended and Manoeuvre Action tabs from one mixed list of
// `order` views — the RT Extended and Manoeuvre Action names and tests — run
// through the sheet's own `shipActionRows`, so the story exercises the same
// actionType split the sheet uses on the real pack (no compendium access
// from inside a Storybook story).

/** No automated effect: the row is a rules card only. */
const NO_SHIP_EFFECT: ShipEffectData = { kind: '', targets: [], base: 0, step: 0, per: 1, rounds: 0, expiry: '' };

/** The seven actions with an authored effect (#186, #189), as the RT pack carries them. */
const RT_SHIP_EFFECTS: Readonly<Record<string, ShipEffectData>> = {
    'Hold Fast!': { kind: 'reducePriorTurnDamage', targets: ['morale'], base: 1, step: 1, per: 1, rounds: 0, expiry: '' },
    'Triage': { kind: 'reducePriorTurnDamage', targets: ['crewPopulation'], base: 1, step: 1, per: 1, rounds: 0, expiry: '' },
    'Aid the Machine Spirit': { kind: 'shipModifier', targets: ['manoeuvrability', 'detection'], base: 5, step: 5, per: 2, rounds: 0, expiry: 'turnEnd' },
    'Flank Speed': { kind: 'shipModifier', targets: ['speed'], base: 1, step: 1, per: 1, rounds: 0, expiry: 'turnEnd' },
    'Lock on Target': { kind: 'shipModifier', targets: ['weaponBallisticSkill'], base: 5, step: 5, per: 2, rounds: 0, expiry: 'turnEnd' },
    'Come to New Heading': { kind: 'shipModifier', targets: ['ballisticSkill'], base: -20, step: 0, per: 1, rounds: 0, expiry: 'turnEnd' },
    'Evasive Manoeuvres': { kind: 'shipModifier', targets: ['ballisticSkill'], base: -10, step: -10, per: 1, rounds: 1, expiry: 'turnStart' },
};

/** One RT ship order as the sheet sees it after load: name, action type and test. */
function rtOrder(name: string, actionType: string, skill: string, modifier: number, characteristic = ''): ShipActionOrderView {
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    return {
        uuid: `Compendium.wh40k-rpg.rt-ship-orders.Item.${id}`,
        id,
        name,
        img: '',
        system: {
            identifier: name.toLowerCase().replace(/\W+/gu, '-'),
            actionType,
            test: { skill, characteristic, modifier, shipStat: '' },
            duration: name === 'Emergency Repairs' ? '1d5 Turns' : '',
            requirements: '',
            typeAndAction: actionType === 'maneuver-action' ? 'Manoeuvre Action' : 'Extended Action',
            description: { value: '' },
            shipEffect: RT_SHIP_EFFECTS[name] ?? NO_SHIP_EFFECT,
        },
    };
}

const rtShipOrders: ShipActionOrderView[] = [
    rtOrder('Active Augury', 'extended-action', 'Scrutiny', 0),
    rtOrder('Aid the Machine Spirit', 'extended-action', 'Tech-Use', 0),
    rtOrder('Disinformation', 'extended-action', 'Deceive or Blather', -10),
    rtOrder('Emergency Repairs', 'extended-action', 'Tech-Use', -10),
    rtOrder('Flank Speed', 'extended-action', 'Tech-Use', 0),
    rtOrder('Focused Augury', 'extended-action', 'Scrutiny', 0),
    rtOrder('Hail the Enemy', 'extended-action', 'Interaction Skill', 0),
    rtOrder('Hit and Run', 'extended-action', 'Pilot (Spacecraft)', 0),
    rtOrder('Hold Fast!', 'extended-action', '', 0, 'Willpower'),
    rtOrder('Jam Communications', 'extended-action', 'Tech-Use', -10),
    rtOrder('Lock on Target', 'extended-action', 'Scrutiny', 0),
    rtOrder('Prepare to Repel Boarders!', 'extended-action', 'Command', 0),
    rtOrder('Put Your Backs Into It!', 'extended-action', 'Intimidate or Charm', 0),
    rtOrder('Triage', 'extended-action', 'Medicae', -10),
    rtOrder('Standard Move', 'maneuver-action', 'Pilot (Spacecraft)', 0),
    rtOrder('Adjust Bearing', 'maneuver-action', 'Pilot (Spacecraft)', 0),
    rtOrder('Adjust Speed', 'maneuver-action', 'Pilot (Spacecraft)', 0),
    rtOrder('Adjust Speed & Bearing', 'maneuver-action', 'Pilot (Spacecraft)', -20),
    rtOrder('Come to New Heading', 'maneuver-action', 'Pilot (Spacecraft)', -10),
    rtOrder('Disengage', 'maneuver-action', 'Pilot (Spacecraft)', 0),
    rtOrder('Evasive Manoeuvres', 'maneuver-action', 'Pilot (Spacecraft)', -10),
    rtOrder('Ramming Speed', 'maneuver-action', 'Pilot (Spacecraft)', -20),
];

function renderActionsPanel(tabSrc: string, ctx: SheetContextLike): HTMLElement {
    const panel = renderSheetParts([{ template: headerSrc }, { template: tabsSrc }, { template: tabSrc, partClass: 'wh40k-body tw-p-2' }], ctx, {
        systemId: systemIdOf(ctx),
        document: 'actor',
    });
    panel.classList.add('voidcraft', 'tw-flex', 'tw-flex-col');
    return panel;
}

// ── Issues #184 / #187 — Damage Control panel on the Stats tab ──────────────
//
// The raised void shields (with their raise / lower / restore controls) and the
// Critical Hits the hull carries, each with its critical-hit table name, roll and text
// and a Clear control. One story per state: criticals recorded, and a sound hull.

const RECORDED_CRITICALS = [
    {
        index: 0,
        label: 'Fire!',
        rolled: 5,
        rollLabel: storyLocalize('WH40K.Voidcraft.Critical.RollLabel', { rolled: 5 }),
        text: '<p><b>Fire!</b>: A fire breaks out aboard; it burns until the crew put it out.</p>',
    },
    {
        index: 1,
        label: 'Sensors Damaged',
        rolled: 3,
        rollLabel: storyLocalize('WH40K.Voidcraft.Critical.RollLabel', { rolled: 3 }),
        text: '<p><b>Sensors Damaged</b>: Sample text: the ship cannot see past its own hull.</p>',
    },
    {
        // #187: a Crippled ship's critical, read at its damage past Armour rather than rolled on 1d5.
        index: 2,
        label: 'Holed',
        rolled: 1,
        rollLabel: storyLocalize('WH40K.Voidcraft.Critical.CrippledRollLabel', { rolled: 1 }),
        text: '<p><b>Holed</b>: Sample text: a breach opens a compartment to the void.</p>',
    },
];

export const DamageControlCriticals: Story = {
    name: 'Issues #184 / #187 — Damage Control with Critical Hits',
    args: { ...defaultCtxWithSource, voidShieldsUp: 0, voidShieldsMax: 1, shipCriticals: RECORDED_CRITICALS },
    render: (args) => renderVoidcraftSheet(args),
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        await expect(view.getByText('Damage Control')).toBeVisible();
        const shields = canvasElement.querySelector<HTMLElement>('[data-wh40k-hook="ship-void-shields"] [data-shields-up]');
        await expect(shields?.textContent.trim()).toBe('0 / 1');
        const criticals = [...canvasElement.querySelectorAll<HTMLElement>('[data-wh40k-hook="ship-criticals"] li')];
        await expect(criticals.map((row) => row.querySelector('span')?.firstChild?.textContent?.trim())).toEqual(['Fire!', 'Sensors Damaged', 'Holed']);
        await expect(view.getByText(/Rolled 5 on 1d5/)).toBeVisible();
        // A Crippled ship's critical names the damage it was read at, not a 1d5 (#187).
        await expect(view.getByText('Crippled: 1 damage past Armour')).toBeVisible();
        // The table's HTML renders as text, not escaped markup.
        await expect(canvasElement.querySelector('[data-wh40k-hook="ship-criticals"] b')?.textContent).toBe('Fire!');
        const clicks = captureActionClicks(canvasElement);
        const clear = [...canvasElement.querySelectorAll<HTMLElement>('[data-action="removeShipStatus"]')].at(1);
        clear?.click();
        clickAction(canvasElement, 'restoreVoidShields');
        await expect(clicks.map((click) => [click.action, click.dataset['statusIndex'] ?? ''])).toEqual([
            ['removeShipStatus', '1'],
            ['restoreVoidShields', ''],
        ]);
    },
};

const atZeroHull: SheetContextLike = {
    ...defaultCtxWithSource,
    source: { ...defaultCtxWithSource.source, hullIntegrity: { value: 0, max: 35 } },
};

export const CrippledAtZeroHull: Story = {
    name: 'Issue #187 — an RT ship at 0 Hull is Crippled, not destroyed',
    args: { ...atZeroHull, shipCondition: { crippled: true, destroyed: false } },
    render: (args) => renderVoidcraftSheet(args),
    play: async ({ canvasElement }) => {
        const badge = canvasElement.querySelector<HTMLElement>('[data-wh40k-hook="ship-condition-crippled"]');
        await expect(badge?.textContent).toContain('Crippled');
        await expect(badge?.textContent).toContain('half Speed, weapons at half Strength');
        await expect(canvasElement.querySelector('[data-wh40k-hook="ship-condition-destroyed"]')).toBeNull();
    },
};

export const DestroyedByCritical: Story = {
    name: 'Issue #187 — destroyed only by a Critical Hit result',
    args: { ...atZeroHull, shipCondition: { crippled: true, destroyed: true } },
    render: (args) => renderVoidcraftSheet(args),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-wh40k-hook="ship-condition-destroyed"]')?.textContent).toContain(
            'A Critical Hit result destroyed this ship.',
        );
        // The destroyed state replaces the Crippled one rather than stacking beside it.
        await expect(canvasElement.querySelector('[data-wh40k-hook="ship-condition-crippled"]')).toBeNull();
    },
};

export const OtherLineAtZeroHull: Story = {
    name: 'Issue #187 — another line’s ship at 0 Hull shows no RT condition',
    args: {
        ...atZeroHull,
        actor: withSystem(mockActor({ _id: 'dh2-zero-hull', name: 'Aquila Lander', type: 'rt-voidcraft' }), 'dh2', 'vehicle') as SheetContextLike['actor'],
        // The sheet gates the condition on the Rogue Trader line, so a DH2 hull at 0 gets neither.
        shipCondition: { crippled: false, destroyed: false },
    },
    render: (args) => renderVoidcraftSheet(args),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-wh40k-hook="ship-condition-crippled"]')).toBeNull();
        await expect(canvasElement.querySelector('[data-wh40k-hook="ship-condition-destroyed"]')).toBeNull();
    },
};

export const DamageControlSound: Story = {
    name: 'Issues #184 / #187 — Damage Control, hull sound',
    args: { ...defaultCtxWithSource, voidShieldsUp: 1, voidShieldsMax: 1, shipCriticals: [] },
    render: (args) => renderVoidcraftSheet(args),
    play: async ({ canvasElement }) => {
        await expect(within(canvasElement).getByText(/The hull is sound/)).toBeVisible();
        await expect(canvasElement.querySelectorAll('[data-action="removeShipStatus"]').length).toBe(0);
        await expect(canvasElement.querySelector('[data-wh40k-hook="ship-void-shields"] [data-shields-up]')?.textContent.trim()).toBe('1 / 1');
    },
};

// ── Issue #189 — Crew Population & Morale combat economy ────────────────────
//
// Renders the Crew tab twice: once at full strength, once after a 5-Hull hit
// has propagated through the RT Crew/Morale economy (population, morale, and
// hull all decremented by 5). The pair lets visual review confirm the panel
// reflects the document's state change.

function renderCrewPanel(ctx: SheetContextLike): HTMLElement {
    const panel = renderSheetParts([{ template: headerSrc }, { template: tabsSrc }, { template: crewTabSrc, partClass: 'wh40k-body tw-p-2' }], ctx, {
        systemId: systemIdOf(ctx),
    });
    panel.classList.add('voidcraft', 'tw-flex', 'tw-flex-col');
    return panel;
}

const crewTabCtxBase: SheetContextLike = {
    ...defaultCtxWithSource,
    tab: { id: 'crew', group: 'primary', active: true, cssClass: 'tab-crew' },
    // The crew partial pulls inputs from `source.crew.*`.
    source: {
        ...defaultCtxWithSource.source,
        crew: { morale: { value: 100, max: 100 }, population: 100, crewRating: 40 },
    },
    // eslint-disable-next-line no-restricted-syntax -- boundary: SheetContextLike is an open record for story context
    shipRoles: [] as unknown,
};

export const CrewPanelFullStrength: Story = {
    name: 'Issue #189 — Crew Panel (full strength, RT)',
    args: crewTabCtxBase,
    render: (args) => renderCrewPanel(args),
    play: async ({ canvasElement }) => {
        const storyCanvas = within(canvasElement);
        // The crew panel's own Population box (another panel's hidden label also reads "Population").
        await expect(storyCanvas.getByText(/Population/i, { selector: '.wh40k-pop-box span' })).toBeVisible();
        // Population, Morale current, Morale max all = 100
        const populationInputs = canvasElement.querySelectorAll<HTMLInputElement>('input[name="system.crew.population"]');
        await expect(populationInputs.length).toBeGreaterThanOrEqual(1);
        await expect(populationInputs[0].value).toBe('100');
        const moraleInputs = canvasElement.querySelectorAll<HTMLInputElement>('input[name="system.crew.morale.value"]');
        await expect(moraleInputs[0].value).toBe('100');
    },
};

export const CrewPanelAfter5HullHit: Story = {
    name: 'Issue #189 — Crew Panel after a 5-Hull hit (population/morale -5)',
    args: {
        ...crewTabCtxBase,
        source: {
            ...crewTabCtxBase.source,
            hullIntegrity: { value: 30, max: 35 },
            crew: { morale: { value: 95, max: 100 }, population: 95, crewRating: 40 },
        },
    },
    render: (args) => renderCrewPanel(args),
    play: async ({ canvasElement }) => {
        const populationInputs = canvasElement.querySelectorAll<HTMLInputElement>('input[name="system.crew.population"]');
        await expect(populationInputs[0].value).toBe('95');
        const moraleInputs = canvasElement.querySelectorAll<HTMLInputElement>('input[name="system.crew.morale.value"]');
        await expect(moraleInputs[0].value).toBe('95');
    },
};

export const ExtendedActions: Story = {
    name: 'Issue #186 — Extended Actions panel',
    args: {
        ...defaultCtxWithSource,
        tab: { id: 'extendedActions', group: 'primary', active: true, cssClass: 'tab-extended-actions' },
        // eslint-disable-next-line no-restricted-syntax -- boundary: SheetContextLike is an open record for story context
        extendedActions: shipActionRows(rtShipOrders, 'extended'),
    },
    render: (args) => renderActionsPanel(extendedActionsTabSrc, args),
    play: async ({ canvasElement }) => {
        const storyCanvas = within(canvasElement);
        // List heading must localize-render
        await expect(storyCanvas.getByText(/Extended Actions/i)).toBeVisible();
        // #186: the intro paragraph reads in the sheet's primary text colour, not dim brown on the dark body.
        const intro = canvasElement.querySelector<HTMLElement>('[data-wh40k-hook="ship-action-tab-description"]');
        await expect(intro?.className).toContain('tw-text-[color:var(--color-text-primary)]');
        await expect(intro?.className).not.toContain('tw-opacity-80');
        // Every one of the 14 RAW extended actions appears, and no manoeuvre leaks in
        await expect(storyCanvas.getByText('Active Augury')).toBeVisible();
        await expect(storyCanvas.getByText('Lock on Target')).toBeVisible();
        await expect(storyCanvas.getByText('Triage')).toBeVisible();
        await expect(storyCanvas.queryByText('Standard Move')).toBeNull();
        // Hold Fast! tests a characteristic, shown in place of a skill
        await expect(storyCanvas.getByText(/Willpower/)).toBeVisible();
        const dispatchButtons = canvasElement.querySelectorAll('[data-action="dispatchExtendedAction"]');
        await expect(dispatchButtons.length).toBe(14);
        // #186/#189: only the five Extended Actions with an authored effect roll.
        const rollButtons = [...canvasElement.querySelectorAll<HTMLElement>('[data-action="rollShipAction"]')];
        await expect(rollButtons.map((button) => button.closest('li')?.querySelector('span')?.textContent.trim())).toEqual([
            'Aid the Machine Spirit',
            'Flank Speed',
            'Hold Fast!',
            'Lock on Target',
            'Triage',
        ]);
        await expect(rollButtons[0]?.dataset['actionUuid']).toContain('aid-the-machine-spirit');
    },
};

/**
 * #699: a ship whose line ships no orders (a DH2 voidcraft) shows a real empty
 * state on both action tabs, not a message that reads like a loading failure.
 */
export const ActionsEmpty: Story = {
    name: 'Issue #699 — Extended and Manoeuvre Actions with none to list',
    args: {
        ...defaultCtxWithSource,
        tab: { id: 'extendedActions', group: 'primary', active: true, cssClass: 'tab-extended-actions' },
        extendedActions: [],
        manoeuvreActions: [],
    },
    render: (args) => renderActionsPanel(extendedActionsTabSrc, args),
    play: async ({ canvasElement }) => {
        const empty = canvasElement.querySelector('.wh40k-panel__empty');
        await expect(empty?.textContent.trim()).toBe("This ship has no Extended Actions. Its line's compendiums list none, and none are on the ship.");
        await expect(empty?.querySelector('i.fa-satellite-dish')).not.toBeNull();
        await expect(canvasElement.textContent).not.toMatch(/may not yet be loaded/u);
        canvasElement.replaceChildren(
            renderActionsPanel(manoeuvreActionsTabSrc, {
                ...defaultCtxWithSource,
                tab: { id: 'manoeuvreActions', group: 'primary', active: true, cssClass: 'tab-manoeuvre-actions' },
                manoeuvreActions: [],
            }),
        );
        await expect(canvasElement.querySelector('.wh40k-panel__empty')?.textContent.trim()).toBe(
            "This ship has no Manoeuvre Actions. Its line's compendiums list none, and none are on the ship.",
        );
    },
};

export const ManoeuvreActions: Story = {
    name: 'Issue #186 — Manoeuvre Actions panel',
    args: {
        ...defaultCtxWithSource,
        tab: { id: 'manoeuvreActions', group: 'primary', active: true, cssClass: 'tab-manoeuvre-actions' },
        // eslint-disable-next-line no-restricted-syntax -- boundary: SheetContextLike is an open record for story context
        manoeuvreActions: shipActionRows(rtShipOrders, 'manoeuvre'),
    },
    render: (args) => renderActionsPanel(manoeuvreActionsTabSrc, args),
    play: async ({ canvasElement }) => {
        const storyCanvas = within(canvasElement);
        await expect(storyCanvas.getByText('Standard Move')).toBeVisible();
        await expect(storyCanvas.getByText('Disengage')).toBeVisible();
        const intro = canvasElement.querySelector<HTMLElement>('[data-wh40k-hook="ship-action-tab-description"]');
        await expect(intro?.className).toContain('tw-text-[color:var(--color-text-primary)]');
        await expect(storyCanvas.queryByText('Triage')).toBeNull();
        const dispatchButtons = canvasElement.querySelectorAll('[data-action="dispatchManoeuvreAction"]');
        await expect(dispatchButtons.length).toBe(8);
        // #186: Come to New Heading and Evasive Manoeuvres roll; movement-only manoeuvres stay rules cards.
        await expect(canvasElement.querySelectorAll('[data-action="rollShipAction"]').length).toBe(2);
    },
};

// ── Issue #186 — Ship Actions in Effect, composed into the Extended tab ──────
//
// After Lock on Target and Come to New Heading are rolled, the tab lists both
// live modifiers above the actions, built by the same row builder the sheet
// uses. The composed render shows the panel, the assault panel and the action
// list stacking inside the sheet body.

export const ExtendedActionsInEffect: Story = {
    name: 'Issue #186 — Extended Actions with Ship Actions in Effect',
    args: {
        ...defaultCtxWithSource,
        tab: { id: 'extendedActions', group: 'primary', active: true, cssClass: 'tab-extended-actions' },
        // eslint-disable-next-line no-restricted-syntax -- boundary: SheetContextLike is an open record for story context
        extendedActions: shipActionRows(rtShipOrders, 'extended'),
        shipActionModifiers: shipActionModifierRows(
            {
                shipWeaponChoices: [{ id: 'macro', name: 'Sunsear Laser Battery' }],
                shipActionEffects: [
                    { name: 'Lock on Target', active: true, modifier: { target: 'weaponBallisticSkill', value: 15, weaponId: 'macro' } },
                    { name: 'Come to New Heading', active: true, modifier: { target: 'ballisticSkill', value: -20, weaponId: '' } },
                ],
            },
            storyLocalize,
        ),
    },
    render: (args) => renderActionsPanel(extendedActionsTabSrc, args),
    play: async ({ canvasElement }) => {
        const panel = canvasElement.querySelector<HTMLElement>('[data-wh40k-hook="ship-action-modifiers"]');
        await expect(panel).toBeTruthy();
        const rows = [...(panel?.querySelectorAll('li') ?? [])].map((row) => row.textContent.replace(/\s+/gu, ' ').trim());
        await expect(rows).toEqual([
            'Lock on Target Ballistic Skill Tests to fire Sunsear Laser Battery +15',
            "Come to New Heading every Ballistic Skill Test to fire the ship's weapons -20",
        ]);
        // The live effects sit above the action list, which still offers every Roll.
        const firstRoll = canvasElement.querySelector('[data-action="rollShipAction"]');
        await expect(firstRoll).toBeTruthy();
        const followsPanel = panel !== null && firstRoll !== null && (panel.compareDocumentPosition(firstRoll) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
        await expect(followsPanel).toBe(true);
        await expect(canvasElement.querySelectorAll('[data-action="rollShipAction"]').length).toBe(5);
    },
};

// ── Hull type: a select in edit mode, its label otherwise (#647) ─────────────

/** The hull-type context the sheet builds (`_prepareShipData`) for a stored hull type and its label. */
function hullTypeCtx(hullType: string, hullTypeLabel: string, inEditMode: boolean): SheetContextLike {
    return {
        ...defaultCtxWithSource,
        editable: true,
        inEditMode,
        source: { ...defaultCtxWithSource.source, hullType },
        hullTypeLabel,
        hullTypeOptions: voidcraftHullTypeOptions(hullType),
    };
}

function hullTypeBlock(canvasElement: HTMLElement): HTMLElement | null {
    return canvasElement.querySelector<HTMLElement>('[data-wh40k-hook="voidcraft-hull-type"]');
}

/** Read mode: the hull type's label, no free-text input, and the pencil that enters edit mode. */
export const HullTypeReadMode: Story = {
    args: hullTypeCtx('light-cruiser', 'Light Cruiser', false),
    render: (args) => renderVoidcraftSheet(args),
    play: async ({ canvasElement }) => {
        const block = hullTypeBlock(canvasElement);
        await expect(block?.querySelector('[data-wh40k-hook="voidcraft-hull-type-label"]')?.textContent.trim()).toBe('Light Cruiser');
        await expect(block?.querySelector('[name="system.hullType"]')).toBeNull();
        await expect(block?.querySelector('[data-action="toggleEditMode"]')).not.toBeNull();
    },
};

/** Edit mode: a select over every WH40K.hullTypes id, the stored one selected. */
export const HullTypeEditMode: Story = {
    args: hullTypeCtx('light-cruiser', 'Light Cruiser', true),
    render: (args) => renderVoidcraftSheet(args),
    play: async ({ canvasElement }) => {
        const select = hullTypeBlock(canvasElement)?.querySelector<HTMLSelectElement>('select[name="system.hullType"]') ?? null;
        await expect(select).not.toBeNull();
        if (select === null) return;
        await expect(select.value).toBe('light-cruiser');
        await expect([...select.options].map((option) => option.value)).toEqual([
            '',
            'transport',
            'raider',
            'frigate',
            'light-cruiser',
            'cruiser',
            'battlecruiser',
            'grand-cruiser',
            'battleship',
            'space-station',
            'repurposed-asteroid',
        ]);
        await expect(select.selectedOptions.item(0)?.textContent.trim()).toBe('Light Cruiser');
        // Its label is associated, for assistive tech.
        await expect(canvasElement.querySelector(`label[for="${select.id}"]`)).not.toBeNull();
    },
};

/**
 * A stored value outside the hull types (an old "escort") reads as stored,
 * and in edit mode keeps its own selected option, so a save never rewrites it.
 */
export const HullTypeOutsideTheEnum: Story = {
    args: hullTypeCtx('escort', 'escort', true),
    render: (args) => {
        const column = document.createElement('div');
        column.append(renderVoidcraftSheet(args), renderVoidcraftSheet(hullTypeCtx('escort', 'escort', false)));
        return column;
    },
    play: async ({ canvasElement }) => {
        const select = canvasElement.querySelector<HTMLSelectElement>('select[name="system.hullType"]');
        await expect(select?.value).toBe('escort');
        await expect(select?.selectedOptions.item(0)?.textContent.trim()).toBe('escort');
        await expect(canvasElement.querySelector('[data-wh40k-hook="voidcraft-hull-type-label"]')?.textContent.trim()).toBe('escort');
    },
};

/** The voidcraft stats tab with the fields its markup lacks, rendered through the shared schema rows (#736). */
function renderVoidcraftWithSchemaFields(): HTMLFormElement {
    const ctx = {
        ...mockStarshipSheetContext({ systemId: 'rt' }),
        inEditMode: true,
        editable: true,
        schemaSections: mockSchemaSections(VOIDCRAFT_EXTRA_LAYOUT, { components: [{ slot: 'bridge' }] }),
    };
    return inForm(renderVoidcraftSheet(ctx), 'rt');
}

/** Edit mode (Rogue Trader fields voidcraft): vehicle type, mass, acceleration, complement, printed traits and each component slot submit (#736). */
export const SchemaFields: Story = {
    render: () => renderVoidcraftWithSchemaFields(),
    play: ({ canvasElement }) => {
        playSchemaFields(
            canvasElement,
            [
                'system.type',
                'system.mass',
                'system.acceleration',
                'system.complement',
                'system.traitsText',
                'system.components.0.slot',
                'system.components.0.itemUuid',
                'system.components.0.sp',
            ],
            () => renderVoidcraftWithSchemaFields(),
            ['rt'],
        );
    },
};
