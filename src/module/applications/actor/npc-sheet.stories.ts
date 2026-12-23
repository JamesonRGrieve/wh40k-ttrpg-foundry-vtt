/**
 * Stories for NPCSheet — the NPC actor sheet used for antagonists, creatures,
 * and other non-player actors. Covers the NPC tab content, horde display,
 * GM-tools actions (scaleToThreat, addTag), and an Imperium Maledictum variant.
 */

import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, within } from 'storybook/test';
import { seedRandom, randomId, type SystemId } from '../../../../stories/mocks/extended';
import { inForm, mockSchemaSections, playSchemaFields } from '../../../../stories/mocks/schema-sections';
import { mockNpcSheetContext, type SheetContextLike } from '../../../../stories/mocks/sheet-contexts';
import { initializeStoryHandlebars } from '../../../../stories/template-support';
import { clickAction, renderActorWindow, renderSheetParts } from '../../../../stories/test-helpers';
import npcTabSrc from '../../../templates/actor/npc/tab-npc.hbs?raw';
import headerSrc from '../../../templates/actor/player/header-dh.hbs?raw';
import equipmentTabSrc from '../../../templates/actor/player/tab-equipment.hbs?raw';
import tabsSrc from '../../../templates/actor/player/tabs.hbs?raw';
import { type FactionFieldContext, factionFieldView } from '../../rules/faction-ref.ts';
import { callerRequirementView } from '../dialogs/reinforcement-call-view.ts';
import { NPC_EXTRA_LAYOUT } from './actor-schema-layouts.ts';
import { encumbranceDisplay } from './encumbrance-display.ts';

initializeStoryHandlebars();

const rng = seedRandom(0xdeadbeef);
void randomId('npc', rng); // seed advance only — id not used at module level

/** Actor types are `<systemId>-<role>`; the prefix is the active game-system id. */
function systemIdOf(ctx: SheetContextLike): string {
    const [systemId = 'dh2'] = ctx.actor.type.split('-');
    return systemId;
}

function renderNPCSheet(ctx: SheetContextLike): HTMLElement {
    return renderActorWindow({ header: headerSrc, tabs: tabsSrc, body: npcTabSrc }, ctx, { systemId: systemIdOf(ctx), classes: ['npc'] });
}

const meta: Meta<SheetContextLike> = {
    title: 'Actor/NPCSheet',
};
export default meta;
type Story = StoryObj<SheetContextLike>;

// ── Default NPC (IM) ──────────────────────────────────────────────────────────

export const Default: Story = {
    name: 'Default — Imperium Maledictum NPC',
    args: mockNpcSheetContext({ systemId: 'im' }),
    render: (args) => renderNPCSheet(args),
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        await expect(view.getByText('GM Tools')).toBeVisible();
        await expect(view.getByText('Scale to Threat')).toBeVisible();
        await expect(canvasElement.querySelector<HTMLInputElement>('input[name="system.source.book"]')?.value).toBe('IM: Sample Book');
        await expect(canvasElement.querySelector<HTMLInputElement>('input[name="system.source.page"]')?.value).toBe('142');
        await expect(canvasElement.querySelector('[data-wh40k-hook="npc-description"]')?.textContent).toContain('A preacher who fills the undercity');
        await expect(canvasElement.innerHTML).not.toContain('[object Object]');
    },
};

// ── Horde display ─────────────────────────────────────────────────────────────

export const HordeEnabled: Story = {
    name: 'Horde Mode enabled',
    args: mockNpcSheetContext({
        systemId: 'im',
        contextOverrides: {
            horde: {
                enabled: true,
                magnitude: 12,
                magnitudeMax: 20,
                magnitudePercent: 60,
                damageMultiplier: 2,
                sizeModifier: 10,
                barClass: 'reduced',
                destroyed: false,
            },
        },
    }),
    render: (args) => renderNPCSheet(args),
    play: ({ canvasElement }) => {
        // Horde toggle button is present
        clickAction(canvasElement, 'toggleHordeMode');
    },
};

// ── Interaction: scaleToThreat ────────────────────────────────────────────────

export const ScaleToThreatClick: Story = {
    name: 'Interaction — scaleToThreat fires',
    args: mockNpcSheetContext({ systemId: 'im' }),
    render: (args) => renderNPCSheet(args),
    play: ({ canvasElement }) => {
        clickAction(canvasElement, 'scaleToThreat');
    },
};

// ── Per-system: Dark Heresy 2e NPC ────────────────────────────────────────────

export const DarkHeresy2NPC: Story = {
    name: 'Per-system — Dark Heresy 2e NPC',
    args: mockNpcSheetContext({
        systemId: 'dh2',
        actorOverrides: { name: 'Chaos Cultist' },
    }),
    render: (args) => renderNPCSheet(args),
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        // GM Tools section always present regardless of system
        await expect(view.getByText('GM Tools')).toBeVisible();
    },
};

// ── Per-system homologation variants ─────────────────────────────────────────
// Each variant pins a different game-system context so the NPC tab's GM-tools
// section, characteristic display, and horde controls are exercised across all
// seven lines. GM Tools are system-agnostic, so the assertion is intentionally
// the same — the value is catching per-system template divergence in visual review.

export const BlackCrusadeNPC: Story = {
    name: 'Per-system — Black Crusade NPC',
    args: mockNpcSheetContext({ systemId: 'bc', actorOverrides: { name: 'Chaos Space Marine' } }),
    render: (args) => renderNPCSheet(args),
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        await expect(view.getByText('GM Tools')).toBeVisible();
    },
};

export const DarkHeresy1eNPC: Story = {
    name: 'Per-system — Dark Heresy 1e NPC',
    args: mockNpcSheetContext({ systemId: 'dh1', actorOverrides: { name: 'Heretek' } }),
    render: (args) => renderNPCSheet(args),
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        await expect(view.getByText('GM Tools')).toBeVisible();
    },
};

export const DeathwatchNPC: Story = {
    name: 'Per-system — Deathwatch NPC',
    args: mockNpcSheetContext({ systemId: 'dw', actorOverrides: { name: 'Tyranid Warrior' } }),
    render: (args) => renderNPCSheet(args),
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        await expect(view.getByText('GM Tools')).toBeVisible();
    },
};

export const OnlyWarNPC: Story = {
    name: 'Per-system — Only War NPC',
    args: mockNpcSheetContext({ systemId: 'ow', actorOverrides: { name: 'Chaos Renegade' } }),
    render: (args) => renderNPCSheet(args),
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        await expect(view.getByText('GM Tools')).toBeVisible();
    },
};

export const RogueTraderNPC: Story = {
    name: 'Per-system — Rogue Trader NPC',
    args: mockNpcSheetContext({ systemId: 'rt', actorOverrides: { name: 'Eldar Corsair' } }),
    render: (args) => renderNPCSheet(args),
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        await expect(view.getByText('GM Tools')).toBeVisible();
    },
};

// ── Fatigue panel (#420) ────────────────────────────────────────────────────
// The NPC body never surfaced fatigue; the shared fatigue vital panel now
// renders here so fatigue is editable on NPCs (aberrants etc.) alongside wounds.

/** NPC context with a partial fatigue load so the panel shows the meter + controls. */
function fatiguedNpcContext(): SheetContextLike {
    const ctx = mockNpcSheetContext({ systemId: 'dh2', actorOverrides: { name: 'Broodkin Aberrant' } });
    ctx.system.fatigue = { value: 3, max: 6 };
    return ctx;
}

// ── Reinforcement Character panel (#77) ─────────────────────────────────────
// `NPCSheet._prepareContext` builds `reinforcementPanel` only for the GM, on a
// DH2 NPC flagged `isReinforcement`. These stories render the whole NPC tab so
// the panel is reviewed in place among the GM tools.

/** A DH2 RC NPC context: the Thrice-Bound Daemonhost's printed terms. */
function daemonhostRcContext(): SheetContextLike {
    return mockNpcSheetContext({
        systemId: 'dh2',
        actorOverrides: { name: 'Thrice-Bound Daemonhost' },
        contextOverrides: {
            reinforcementPanel: {
                hasTerms: true,
                influenceMinimum: 50,
                influenceCost: 5,
                peer: '',
                peerAmount: '',
                callerRequirement: callerRequirementView(
                    { skill: 'forbiddenLore', specialization: 'Daemonology', rank: 2, corruption: '1d5' },
                    'Forbidden Lore',
                ),
            },
        },
    });
}

/** Record every `callReinforcement` click that reaches the NPC tab root, as the sheet's action dispatch would see it. */
function recordCallClicks(canvasElement: HTMLElement): { count: () => number } {
    let clicks = 0;
    canvasElement.addEventListener('click', (event) => {
        if (event.target instanceof Element && event.target.closest('[data-action="callReinforcement"]') !== null) clicks += 1;
    });
    return { count: () => clicks };
}

export const ReinforcementCharacterPanel: Story = {
    name: 'Reinforcement Character — Daemonhost call terms (#77)',
    args: daemonhostRcContext(),
    render: (args) => renderNPCSheet(args),
    play: async ({ canvasElement }) => {
        const panel = canvasElement.querySelector<HTMLElement>('[data-wh40k-hook="rc-panel"]');
        await expect(panel).not.toBeNull();
        await expect(panel?.textContent).toContain('50');
        await expect(panel?.querySelector('[data-wh40k-hook="rc-caller-skill"]')?.textContent).toContain('Forbidden Lore (Daemonology)');
        await expect(panel?.querySelector('[data-wh40k-hook="rc-caller-corruption"]')?.textContent).toContain('1d5');
        const clicks = recordCallClicks(canvasElement);
        const call = panel?.querySelector<HTMLButtonElement>('[data-action="callReinforcement"]');
        await expect(call?.disabled).toBe(false);
        clickAction(canvasElement, 'callReinforcement');
        await expect(clicks.count()).toBe(1);
    },
};

export const ReinforcementPanelAbsentOffDh2: Story = {
    name: 'Reinforcement Character — no panel outside DH2 (#77)',
    // The sheet never builds `reinforcementPanel` for another line, so the include renders nothing.
    args: mockNpcSheetContext({ systemId: 'dh1', actorOverrides: { name: 'Heretek' } }),
    render: (args) => renderNPCSheet(args),
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        await expect(view.getByText('GM Tools')).toBeVisible();
        await expect(canvasElement.querySelector('[data-wh40k-hook="rc-panel"]')).toBeNull();
        await expect(canvasElement.querySelector('[data-action="callReinforcement"]')).toBeNull();
    },
};

/** A cult's journal: the Subfaction holds its UUID, so the field links it (#796). */
const CULT_JOURNAL = 'JournalEntry.raggedChoir00001';

/** An NPC whose Subfaction links a journal and whose Allegiance is free text, for a user who may (or may not) edit it. */
function factionLinkContext(systemId: 'dh2' | 'rt', editable: boolean): SheetContextLike {
    const context: FactionFieldContext = {
        lookup: { journalName: (uuid) => (uuid === CULT_JOURNAL ? 'The Ragged Choir' : null), journalByName: () => null },
        brokenLabel: 'Missing journal',
        editable,
    };
    return mockNpcSheetContext({
        systemId,
        contextOverrides: {
            editable,
            factionFields: {
                subfaction: factionFieldView('subfaction', CULT_JOURNAL, context),
                allegiance: factionFieldView('allegiance', 'Chaos', context),
            },
        },
    });
}

/** #796: a linked Subfaction opens its journal and can be unlinked; the free-text Allegiance stays a text input. */
export const FactionLinks: Story = {
    name: 'Faction & Allegiance — a linked journal and free text (#796)',
    args: factionLinkContext('dh2', true),
    render: (args) => renderNPCSheet(args),
    play: async ({ canvasElement }) => {
        const subfaction = canvasElement.querySelector<HTMLElement>('[data-faction-field="subfaction"]');
        const link = subfaction?.querySelector<HTMLElement>('[data-action="openFactionJournal"]');
        await expect(link?.textContent.trim()).toBe('The Ragged Choir');
        await expect(link?.dataset['uuid']).toBe(CULT_JOURNAL);
        // Linked: no text input to overwrite the UUID with its own name.
        await expect(subfaction?.querySelector('input')).toBeNull();
        await expect(subfaction?.querySelector<HTMLElement>('[data-action="clearFactionLink"]')?.dataset['field']).toBe('subfaction');
        const allegiance = canvasElement.querySelector<HTMLInputElement>('[data-faction-field="allegiance"] input[name="system.allegiance"]');
        await expect(allegiance?.value).toBe('Chaos');
        await expect(allegiance?.disabled).toBe(false);
    },
};

/** #796: a player who cannot edit the NPC still opens the journal, but gets no unlink button and a locked text field. */
export const FactionLinksReadOnlyRT: Story = {
    name: 'Faction & Allegiance — read only, Rogue Trader (#796)',
    args: factionLinkContext('rt', false),
    render: (args) => renderNPCSheet(args),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-faction-field="subfaction"] [data-action="openFactionJournal"]')).not.toBeNull();
        await expect(canvasElement.querySelector('[data-action="clearFactionLink"]')).toBeNull();
        await expect(canvasElement.querySelector<HTMLInputElement>('[data-faction-field="allegiance"] input')?.disabled).toBe(true);
    },
};

/** An NPC from a template whose equipment matched no compendium item, in the order the template listed it. */
const CARRIED_EQUIPMENT = [
    { name: 'Ration Pack', quantity: 3 },
    { name: 'Cult Icon', quantity: 1 },
];

function npcWithCarriedEquipment(equipment: Array<{ name: string; quantity: number }>): SheetContextLike {
    const ctx = mockNpcSheetContext({ systemId: 'dh2', activeTab: 'equipment' });
    const system = { ...ctx.system, equipment };
    return { ...ctx, system, actor: { ...ctx.actor, system } };
}

function renderNpcEquipmentTab(ctx: SheetContextLike): HTMLElement {
    // The live NPC sheet's tab body is `.wh40k-body` under an `actor` root (npc-sheet.ts PARTS).
    return renderSheetParts([{ template: equipmentTabSrc, partClass: 'wh40k-body tw-p-2' }], ctx, { systemId: systemIdOf(ctx), document: 'actor' });
}

export const CarriedEquipment: Story = {
    name: 'Carried equipment from its template (#670)',
    args: npcWithCarriedEquipment(CARRIED_EQUIPMENT),
    render: (args) => renderNpcEquipmentTab(args),
    play: async ({ canvasElement }) => {
        const panel = canvasElement.querySelector<HTMLElement>('[data-npc-carried-equipment]');
        await expect(panel).not.toBeNull();
        if (panel === null) return;
        await expect(panel).toBeVisible();
        await expect(within(panel).getByText('Carried Equipment')).toBeVisible();
        const rows = Array.from(panel.querySelectorAll('li'), (li) => li.textContent.replace(/\s+/g, ' ').trim());
        await expect(rows).toEqual(['Ration Pack ×3', 'Cult Icon ×1']);
    },
};

/** An NPC tracks no encumbrance, so its Inventory header has no Carry bar and no empty "/ KG" (#545). */
export const InventoryNoCarryBar: Story = {
    name: 'Inventory — no Carry bar for an NPC (#545)',
    args: { ...npcWithCarriedEquipment([]), ...encumbranceDisplay(npcWithCarriedEquipment([]).actor) },
    render: (args) => renderNpcEquipmentTab(args),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('.wh40k-panel-header')).not.toBeNull();
        await expect(canvasElement.querySelector('[data-carry-bar]')).toBeNull();
        await expect(canvasElement.textContent).not.toMatch(/\/\s*kg/i);
    },
};

export const NoCarriedEquipment: Story = {
    name: 'No carried-equipment panel when the list is empty (#670)',
    args: npcWithCarriedEquipment([]),
    render: (args) => renderNpcEquipmentTab(args),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-npc-carried-equipment]')).toBeNull();
    },
};

export const FatiguePanel: Story = {
    name: 'Fatigue panel — editable on NPC body (#420)',
    args: fatiguedNpcContext(),
    render: (args) => renderNPCSheet(args),
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        // The fatigue vital panel is surfaced on the NPC tab with working controls.
        await expect(view.getByText('Fatigue')).toBeVisible();
        await expect(view.getByText('Rest (-1)')).toBeVisible();
        // Clear-All appears only while fatigue > 0 (value 3 here).
        await expect(view.getByText('Clear All')).toBeVisible();
    },
};

/** The stored NPC fields the NPC tab's own markup lacks: one key each in the override maps, one IM attack (#735). */
const NPC_SCHEMA_SOURCE = {
    characteristics: { weaponSkill: {}, willpower: {} },
    trainedSkills: { dodge: {} },
    customStats: { characteristics: { willpower: 45 }, skills: {} },
    attacks: [{ name: 'Claws' }],
};

/** The NPC tab with the fields its markup lacks, rendered through the shared schema rows (#735). */
function renderNpcWithSchemaFields(systemId: SystemId = 'dh2'): HTMLFormElement {
    const ctx = {
        ...mockNpcSheetContext({ systemId }),
        inEditMode: true,
        editable: true,
        schemaSections: mockSchemaSections(NPC_EXTRA_LAYOUT, NPC_SCHEMA_SOURCE),
    };
    return inForm(renderNPCSheet(ctx), systemId);
}

/** Edit mode, every line: personality, the custom stat overrides (per characteristic and per skill) and the NPC flags submit (#735). */
export const SchemaFields: Story = {
    render: () => renderNpcWithSchemaFields(),
    play: ({ canvasElement }) => {
        playSchemaFields(
            canvasElement,
            [
                'system.personality.demeanor',
                'system.personality.goals',
                'system.personality.fears',
                'system.personality.quirks',
                'system.customStats.enabled',
                'system.customStats.characteristics.weaponSkill',
                'system.customStats.characteristics.willpower',
                'system.customStats.skills.dodge',
                'system.customStats.combat.initiative',
                'system.customStats.combat.dodge',
                'system.customStats.combat.parry',
                'system.customStats.wounds',
                'system.customStats.movement',
                'system.isReinforcement',
                'system.primaryUse',
                'system.movementManual',
                'system.template',
            ],
            renderNpcWithSchemaFields,
        );
    },
};

/** Edit mode, Imperium Maledictum NPC: species, encounter, Resolve, Critical Wounds, possessions and each attack submit (#735). */
export const ImSchemaFields: Story = {
    render: () => renderNpcWithSchemaFields('im'),
    play: ({ canvasElement }) => {
        playSchemaFields(
            canvasElement,
            [
                'system.species',
                'system.encounter',
                'system.resolve.value',
                'system.resolve.max',
                'system.criticalWounds.value',
                'system.criticalWounds.max',
                'system.possessions',
                'system.attacks.0.name',
                'system.attacks.0.damage',
            ],
            () => renderNpcWithSchemaFields('im'),
            ['im'],
        );
    },
};
