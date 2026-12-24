/**
 * Storybook stories for the Combat tab (`combat-station-panel.hbs`).
 *
 * This surface had no story, which is why #494 went two rounds: the layout was
 * reworked twice with nothing to look at. Its acceptance is explicitly visual —
 * "exactly ONE Vitals heading", "exactly ONE Active Effects list", "verified at
 * compact and full widths" — so the story exists to make that checkable, and the
 * visual-regression baseline is what makes a future regression visible.
 *
 * The layout under test (#494 as revised):
 *   Row 1 left  — the Vitals panel, whose BODY is the shared Overview Vitals +
 *                 Active Effects partials (`showHeader=false`, so the panel's
 *                 own header is the only heading), with Armour beneath it.
 *   Row 1 right — Combat Actions, with Movement directly under it.
 *   Row 2       — Weapons, full width.
 */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, within } from 'storybook/test';
import { BODY_LOCATIONS, type BodyLocationId } from '../../src/module/data/shared/body-locations.ts';
import { type BodyPlan, bodyPlanLabel, bodyPlanLacks } from '../../src/module/rules/body-plan.ts';
import combatStationSrc from '../../src/templates/actor/panel/combat-station-panel.hbs?raw';
import { localizeKey } from '../mocks/lang-localize';
import { mockNpcSheetContext, mockPlayerSheetContext } from '../mocks/sheet-contexts';
import { captureActionClicks, renderSheet } from '../test-helpers';

/** Width of the "compact" viewport the acceptance asks about. */
const COMPACT_WIDTH_PX = 720;

/** The Combat tab reads a handful of sheet-context fields beyond the actor. */
function combatContext(base: object, extra: object = {}): object {
    return {
        ...base,
        tab: { id: 'combat', group: 'primary', cssClass: 'tab-combat', active: true },
        armourDisplay: {
            head: { total: 4 },
            rightArm: { total: 4 },
            leftArm: { total: 4 },
            body: { total: 5 },
            rightLeg: { total: 4 },
            leftLeg: { total: 4 },
        },
        equippedGear: [],
        hasForceField: false,
        weapons: [],
        ...extra,
    };
}

const meta: Meta = {
    id: 'actor-panels-combatstationpanel',
    title: 'Actor/Panels/CombatStationPanel',
    render: (args: object) => renderSheet(combatStationSrc, args),
};
export default meta;
type Story = StoryObj;

/** A DH2 player character — the canonical case. */
export const PlayerDH2: Story = {
    args: combatContext(mockPlayerSheetContext({ systemId: 'dh2', activeTab: 'combat' })),
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        // #494's load-bearing assertion: the shared Vitals partial carries its
        // own heading, so nesting it under the panel header rendered "Vitals"
        // twice. `showHeader=false` is what makes this exactly one.
        await expect(view.getAllByText(/^Vitals$/i)).toHaveLength(1);
    },
};

/**
 * A Corruption gain has queued Malignancy Tests: the Vitals body surfaces the
 * owed count as a button wired to `rollMalignancyTest`. With none owed the
 * button is absent (the PlayerDH2 story above).
 */
export const PlayerDH2MalignancyDue: Story = {
    args: combatContext(mockPlayerSheetContext({ systemId: 'dh2', activeTab: 'combat' }), { malignancyTestsDue: 2 }),
    play: async ({ canvasElement }) => {
        const button = canvasElement.querySelector<HTMLButtonElement>('[data-action="rollMalignancyTest"]');
        await expect(button).not.toBeNull();
        await expect(button?.textContent).toContain('2');
    },
};

/** No test owed — the Malignancy button must not render. */
export const PlayerDH2NoMalignancyDue: Story = {
    args: combatContext(mockPlayerSheetContext({ systemId: 'dh2', activeTab: 'combat' }), { malignancyTestsDue: 0 }),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-action="rollMalignancyTest"]')).toBeNull();
    },
};

/**
 * The same tab at the compact width the acceptance names. The Row-1 grid is
 * `minmax(0,2fr) minmax(320px,1fr)`, so this is where the right column would
 * crowd the left if the change had broken the layout.
 */
export const PlayerDH2Compact: Story = {
    args: combatContext(mockPlayerSheetContext({ systemId: 'dh2', activeTab: 'combat' })),
    parameters: { viewport: { defaultViewport: 'combatCompact' } },
    globals: { viewport: { value: 'combatCompact' } },
    render: (args: object) => {
        const el = renderSheet(combatStationSrc, args);
        el.style.width = `${COMPACT_WIDTH_PX}px`;
        return el;
    },
};

/**
 * An NPC. The shared Vitals partial gates Fatigue/Fate/mental rows behind
 * `{{#unless isNPC}}`, and the NPC Fate control (#258) is the separate
 * `npcFateHidden`-gated block — so this is the story that would catch the Fate
 * control going missing again, which is exactly what the first #494 pass did.
 */
export const NpcWithFate: Story = {
    args: combatContext(mockNpcSheetContext({ systemId: 'dh2' }), { isNPC: true, npcFateHidden: false }),
    play: async ({ canvasElement }) => {
        const view = within(canvasElement);
        await expect(view.getAllByText(/^Vitals$/i)).toHaveLength(1);
        // The Fate control must be present for an elite/master NPC.
        await expect(canvasElement.querySelector('[data-field="system.fate.value"]')).not.toBeNull();
    },
};

/** An NPC below elite tier: `npcFateHidden` suppresses the Fate control. */
export const NpcFateHidden: Story = {
    args: combatContext(mockNpcSheetContext({ systemId: 'dh2' }), { isNPC: true, npcFateHidden: true }),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-field="system.fate.value"]')).toBeNull();
    },
};

/** A weapon row as the arsenal reads it. */
function weaponRow(id: string, name: string, equipped: boolean): object {
    return {
        id,
        name,
        isWeapon: true,
        system: { state: { equipped, identified: true }, damageLabel: '1d10+3 I', rangeLabel: '100m' },
    };
}

/** A player holding an autogun, with a laspistol holstered (#778). */
function armedContext(systemId: 'dh2' | 'rt' = 'dh2'): object {
    const base = mockPlayerSheetContext({ systemId, activeTab: 'combat' }) as { actor: object };
    const autogun = weaponRow('w-autogun', 'Autogun', true);
    const laspistol = weaponRow('w-laspistol', 'Laspistol', false);
    return combatContext(base, {
        actor: { ...base.actor, items: [autogun, laspistol] },
        equippedWeapons: [autogun],
        handBudget: { available: 2, used: 2, remaining: 0, overCommitted: false },
    });
}

/**
 * Drop held and Ready (#778). The arsenal header offers "Drop held" while a weapon is in
 * hand, and each held row its own drop; the Draw/Holster toggle says it costs a Half
 * Action. Each control sends the action (and the row's weapon) its handler reads.
 */
export const WeaponsDropHeld: Story = {
    args: armedContext(),
    play: async ({ canvasElement }) => {
        const clicks = captureActionClicks(canvasElement);
        const header = canvasElement.querySelector<HTMLButtonElement>('[data-action="dropHeld"]:not([data-item-id])');
        await expect(header).not.toBeNull();
        await expect(header?.textContent).toContain(localizeKey('WH40K.HeldDrop.DropHeld'));
        // Only the held autogun gets a row drop; the holstered laspistol has none.
        const rowDrops = [...canvasElement.querySelectorAll<HTMLButtonElement>('[data-action="dropHeld"][data-item-id]')];
        await expect(rowDrops.map((b) => b.dataset['itemId'])).toEqual(['w-autogun']);
        // The toggle states the Half Action: Stow on the held weapon, Draw on the holstered one.
        const toggles = [...canvasElement.querySelectorAll<HTMLButtonElement>('[data-action="toggleEquip"]')];
        await expect(toggles.map((b) => b.dataset['tooltip'])).toEqual([localizeKey('WH40K.Ready.StowTip'), localizeKey('WH40K.Ready.DrawTip')]);
        header?.click();
        rowDrops[0]?.click();
        toggles[1]?.click();
        await expect(clicks.map((c) => [c.action, c.dataset['itemId']])).toEqual([
            ['dropHeld', undefined],
            ['dropHeld', 'w-autogun'],
            ['toggleEquip', 'w-laspistol'],
        ]);
    },
};

/** The Weapons panel's width on an NPC sheet at its narrowest. */
const NARROW_PANEL_WIDTH_PX = 300;

/** At the sheet's narrowest the header's badges wrap to a second row: the title used to be cut to "W". */
export const WeaponsHeaderNarrow: Story = {
    args: armedContext(),
    play: async ({ canvasElement }) => {
        const header = canvasElement.querySelector<HTMLElement>('[data-wh40k-hook="weapons-panel-header"]');
        await expect(header).not.toBeNull();
        if (header === null) return;
        header.style.width = `${NARROW_PANEL_WIDTH_PX}px`;
        const title = header.querySelector<HTMLElement>('.wh40k-panel-title');
        await expect(title?.textContent.trim()).toBe(localizeKey('WH40K.Combat.Weapons'));
        await expect(title !== null && title.scrollWidth <= title.clientWidth + 1).toBe(true);
        // The hands badge is small text on a dark header: the header's own title shadow would blur it.
        const hands = header.querySelector<HTMLElement>('[data-hand-budget]');
        await expect(hands !== null && getComputedStyle(hands).textShadow).toBe('none');
        const right = header.getBoundingClientRect().right;
        await expect([...header.children].every((child) => child.getBoundingClientRect().right <= right + 1)).toBe(true);
    },
};

/** With nothing in hand there is nothing to drop: no header or row drop control (#778). */
export const WeaponsNothingHeld: Story = {
    args: (() => {
        const base = mockPlayerSheetContext({ systemId: 'dh2', activeTab: 'combat' }) as { actor: object };
        return combatContext(base, { actor: { ...base.actor, items: [weaponRow('w-laspistol', 'Laspistol', false)] }, equippedWeapons: [] });
    })(),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-action="dropHeld"]')).toBeNull();
        await expect(canvasElement.querySelector('[data-action="toggleEquip"]')).not.toBeNull();
    },
};

/** The same controls on another line (RT): the arsenal is shared, so the drop and Ready controls are too. */
export const WeaponsDropHeldRT: Story = {
    args: armedContext('rt'),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelectorAll('[data-action="dropHeld"]')).toHaveLength(2);
    },
};

/** Widths of the Combat tab body across the sheet's range: its minimum up to a widened sheet. */
const LAYOUT_WIDTHS_PX = [560, 720, 960] as const;

/** The armour locations and the selected move-mode check that drew outside their box. */
function clippedPieces(root: HTMLElement): string[] {
    const clipped: string[] = [];
    const outside = (inner: Element, outer: Element | null): boolean => {
        if (outer === null) return true;
        const a = inner.getBoundingClientRect();
        const b = outer.getBoundingClientRect();
        return a.left < b.left - 1 || a.right > b.right + 1;
    };
    for (const location of root.querySelectorAll('[data-location]')) {
        if (outside(location, location.closest('.wh40k-panel'))) clipped.push(location.getAttribute('data-location') ?? '?');
    }
    for (const check of root.querySelectorAll('[data-move-mode-selected]')) {
        if (outside(check, check.closest('[aria-pressed]'))) clipped.push('move-mode check');
    }
    return clipped;
}

/** The Combat tab at each width, with Run selected, for one sheet context. */
function atEveryWidth(context: object): HTMLElement {
    const root = document.createElement('div');
    for (const width of LAYOUT_WIDTHS_PX) {
        const el = renderSheet(combatStationSrc, { ...context, combatMovement: { inCombat: true, disabled: false, selectedMode: 'run', remaining: 18 } });
        el.style.width = `${width}px`;
        el.dataset['layoutWidth'] = String(width);
        root.append(el);
    }
    return root;
}

/**
 * Every armour location (L.ARM / L.LEG were cut off, #620) and the selected move
 * mode's check (#617) lie inside their panel at every width: Armour and Movement sit
 * side by side only when both fit, else they stack.
 */
export const PlayerArmourAndMovementFitEveryWidth: Story = {
    render: () => atEveryWidth(combatContext(mockPlayerSheetContext({ systemId: 'dh2', activeTab: 'combat' }))),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelectorAll('[data-location]').length).toBe(6 * LAYOUT_WIDTHS_PX.length);
        await expect(canvasElement.querySelectorAll('[data-move-mode-selected]').length).toBe(LAYOUT_WIDTHS_PX.length);
        await expect(clippedPieces(canvasElement)).toEqual([]);
    },
};

/** The NPC Combat tab shares the layout (#620 was seen on NPC sheets first). */
export const NpcArmourAndMovementFitEveryWidth: Story = {
    render: () => atEveryWidth(combatContext(mockNpcSheetContext({ systemId: 'dh2' }), { isNPC: true, npcFateHidden: true })),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelectorAll('[data-location]').length).toBe(6 * LAYOUT_WIDTHS_PX.length);
        await expect(clippedPieces(canvasElement)).toEqual([]);
    },
};

/** A homebrew body plan (#791): a serpent whose legs are one tail and who has no arms. */
const SERPENT_PLAN: BodyPlan = {
    enabled: true,
    locations: {
        head: { label: '', absent: false },
        body: { label: 'Coils', absent: false },
        leftArm: { label: '', absent: true },
        rightArm: { label: '', absent: true },
        leftLeg: { label: 'Tail', absent: false },
        rightLeg: { label: '', absent: true },
    },
};

/** The silhouette's locations for a body plan, as the sheet prepares them. */
function bodyPlanDisplay(plan: BodyPlan): Partial<Record<BodyLocationId, object>> {
    const standard: Record<BodyLocationId, string> = {
        head: 'Head',
        body: 'Body',
        leftArm: 'L.Arm',
        rightArm: 'R.Arm',
        leftLeg: 'L.Leg',
        rightLeg: 'R.Leg',
    };
    const display: Partial<Record<BodyLocationId, object>> = {};
    for (const id of BODY_LOCATIONS) {
        const label = bodyPlanLabel(plan, id) ?? standard[id];
        display[id] = { total: id === 'body' ? 5 : 3, label, shortLabel: label, absent: bodyPlanLacks(plan, id) };
    }
    return display;
}

/** The NPC's silhouette under the plan: the tail and coils named, the missing limbs dimmed and marked. */
export const NpcBodyPlan: Story = {
    args: combatContext(mockNpcSheetContext({ systemId: 'ow' }), { isNPC: true, npcFateHidden: true, armourDisplay: bodyPlanDisplay(SERPENT_PLAN) }),
    play: async ({ canvasElement }) => {
        const absent = Array.from(canvasElement.querySelectorAll('[data-location][data-absent]'), (el) => el.getAttribute('data-location'));
        await expect(absent).toEqual(['rightArm', 'leftArm', 'rightLeg']);
        await expect(canvasElement.querySelectorAll('[data-body-plan-absent]').length).toBe(3);
        await expect(canvasElement.querySelector('[data-location="leftLeg"]')?.textContent).toContain('Tail');
        await expect(canvasElement.querySelector('[data-location="body"]')?.getAttribute('aria-label')).toContain('Coils');
        // Not in edit mode: no editor.
        await expect(canvasElement.querySelector('[data-body-plan-editor]')).toBeNull();
    },
};

/** In edit mode the NPC's armour panel carries the plan's editor, open while the plan is on. */
export const NpcBodyPlanEditor: Story = {
    args: (() => {
        const base = mockNpcSheetContext({ systemId: 'dh2' });
        return combatContext(
            { ...base, system: { ...base.system, bodyPlan: SERPENT_PLAN } },
            { isNPC: true, npcFateHidden: true, inEditMode: true, armourDisplay: bodyPlanDisplay(SERPENT_PLAN) },
        );
    })(),
    play: async ({ canvasElement }) => {
        const editor = canvasElement.querySelector<HTMLDetailsElement>('[data-body-plan-editor]');
        await expect(editor?.open).toBe(true);
        await expect(editor?.querySelector<HTMLInputElement>('[name="system.bodyPlan.enabled"]')?.checked).toBe(true);
        await expect(editor?.querySelector<HTMLInputElement>('[name="system.bodyPlan.locations.leftLeg.label"]')?.value).toBe('Tail');
        await expect(editor?.querySelector<HTMLInputElement>('[name="system.bodyPlan.locations.rightArm.absent"]')?.checked).toBe(true);
        // Every location can be renamed; the Body cannot be lacking.
        await expect(editor?.querySelectorAll('input[type="text"]').length).toBe(6);
        await expect(editor?.querySelector('[name="system.bodyPlan.locations.body.absent"]')).toBeNull();
    },
};
