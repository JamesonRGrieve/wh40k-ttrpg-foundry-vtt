/**
 * Stories for WeaponSheet.
 */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, within } from 'storybook/test';
import { mockWeaponSheetContext } from '../../../../stories/mocks';
import type { SystemId } from '../../../../stories/mocks/extended';
import { initializeStoryHandlebars } from '../../../../stories/template-support';
import { captureActionClicks, lockSheetControls, renderSheet } from '../../../../stories/test-helpers';
import templateSrc from '../../../templates/item/item-weapon-sheet.hbs?raw';
import { collectViewOnlyActions, enableViewOnlyControls } from '../api/view-only-actions.ts';

initializeStoryHandlebars();

interface Args {
    overrides?: Parameters<typeof mockWeaponSheetContext>[0];
}

/**
 * Render the weapon sheet (body expanded so the per-system mod/effect count
 * badges render) and stamp the active game-system id. The weapon template gates
 * those badges per game line (`bc:tw-bg-crimson-light … im:tw-bg-failure`), and
 * those variants only fire under a `data-wh40k-system="<id>"` ancestor.
 */
function renderForSystem(systemId: SystemId): HTMLElement {
    const el = renderSheet(templateSrc, mockWeaponSheetContext({ bodyCollapsed: false }));
    el.dataset['wh40kSystem'] = systemId;
    return el;
}

const meta = {
    title: 'Item Sheets/WeaponSheet',
    render: (args: Args) => renderSheet(templateSrc, mockWeaponSheetContext(args.overrides)),
    args: {},
} satisfies Meta<Args>;
export default meta;

type Story = StoryObj<Args>;

export const Default: Story = {};

export const BodyExpanded: Story = {
    args: {
        overrides: { bodyCollapsed: false },
    },
};

export const EditMode: Story = {
    args: {
        overrides: { inEditMode: true, bodyCollapsed: false },
    },
};

// ── Quality editing (#745) ────────────────────────────────────────────────────

/** A weapon's own Toxic (4) and a craftsmanship-given Reliable, with the line's qualities in the picker. */
const QUALITY_EDIT_OVERRIDES = {
    inEditMode: true,
    bodyCollapsed: false,
    qualitiesArray: [
        {
            identifier: 'toxic-4',
            label: 'Toxic (4)',
            description: '',
            level: 4,
            img: 'https://cdn.jsdelivr.net/gh/game-icons/icons@master/lorc/poison-bottle.svg',
            removable: true,
        },
        {
            identifier: 'reliable',
            label: 'Reliable',
            description: '',
            level: null,
            img: 'https://cdn.jsdelivr.net/gh/game-icons/icons@master/delapouite/check-mark.svg',
            removable: false,
        },
    ],
    qualityOptions: [
        { identifier: 'balanced', name: 'Balanced', takesLevel: false },
        { identifier: 'felling-x', name: 'Felling (X)', takesLevel: true },
        { identifier: 'tearing', name: 'Tearing', takesLevel: false },
    ],
    prepareQualityTooltip: (): string => '{}',
};

/**
 * In edit mode the weapon's own quality has a remove control and a derived one
 * doesn't; the picker lists the line's qualities with a level box, and its Add and
 * a tile's remove send the actions the sheet handles (#745).
 */
export const QualityEditing: Story = {
    args: { overrides: QUALITY_EDIT_OVERRIDES },
    play: async ({ canvasElement }) => {
        const clicks = captureActionClicks(canvasElement);
        const remove = canvasElement.querySelectorAll<HTMLElement>('[data-action="removeQuality"]');
        await expect(Array.from(remove, (el) => el.dataset['identifier'])).toEqual(['toxic-4']);
        const reliable = canvasElement.querySelector('[data-action="openQuality"][data-identifier="reliable"]');
        await expect(reliable?.querySelector('[data-action="removeQuality"]')).toBeNull();
        // Qualities are badges in their own row, each with its compendium art, not stat tiles.
        const badges = canvasElement.querySelector('[data-weapon-qualities]');
        await expect(badges?.querySelectorAll('[data-action="openQuality"]').length).toBe(2);
        await expect(Array.from(badges?.querySelectorAll<HTMLImageElement>('[data-weapon-quality-icon]') ?? [], (img) => img.getAttribute('src'))).toEqual([
            'https://cdn.jsdelivr.net/gh/game-icons/icons@master/lorc/poison-bottle.svg',
            'https://cdn.jsdelivr.net/gh/game-icons/icons@master/delapouite/check-mark.svg',
        ]);

        const picker = canvasElement.querySelector<HTMLSelectElement>('[data-sheet-local="new-quality"]');
        await expect(Array.from(picker?.options ?? [], (o) => o.value)).toEqual(['', 'balanced', 'felling-x', 'tearing']);
        await expect(canvasElement.querySelector('[data-sheet-local="new-quality-level"]')).not.toBeNull();

        canvasElement.querySelector<HTMLElement>('[data-action="addQuality"]')?.click();
        canvasElement.querySelector('[data-action="removeQuality"] i')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        // The remove button sits inside the tile: the click resolves to removeQuality, not openQuality.
        await expect(clicks.map((c) => c.action)).toEqual(['addQuality', 'removeQuality']);
        await expect(clicks[1]?.dataset['identifier']).toBe('toxic-4');
    },
};

/** Outside edit mode there is no picker and no remove control (#745). */
export const QualitiesLockedOutsideEditMode: Story = {
    args: { overrides: { ...QUALITY_EDIT_OVERRIDES, inEditMode: false } },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-weapon-quality-picker]')).toBeNull();
        await expect(canvasElement.querySelector('[data-action="removeQuality"]')).toBeNull();
        await expect(canvasElement.querySelectorAll('[data-action="openQuality"]').length).toBe(2);
    },
};

export const NoAmmoLoaded: Story = {
    args: {
        overrides: {
            hasLoadedAmmo: false,
            loadedAmmoData: { modifiers: { damage: 0, penetration: 0 }, addedQualities: [] },
        },
    },
};

/** A weapon that deals no damage (#601) shows the book's dash in the damage tile, not a blank or a default 1d10. */
export const NoDamageDash: Story = {
    args: {
        overrides: { fullDamageFormula: '—' },
    },
    play: async ({ canvasElement }) => {
        const tile = canvasElement.querySelector('[data-weapon-damage]');
        await expect(tile?.textContent.trim()).toBe('—');
        await expect(canvasElement.textContent).not.toContain('1d10+5');
    },
};

/**
 * The stat tiles form an even block beside the lead tile (adc468c8f, operator feedback).
 * On an unowned weapon (this story) Damage comes first and spans 2x2, and the column count follows the number of
 * tiles (3, 4 or 5), so the tiles beside it fill whole rows with no empty cells.
 */
export const StatTilesFormABlock: Story = {
    play: async ({ canvasElement }) => {
        const grid = canvasElement.querySelector<HTMLElement>('[data-weapon-stat-grid]');
        await expect(grid).not.toBeNull();
        if (grid === null) return;
        const tiles = [...grid.children].filter((el): el is HTMLElement => el instanceof HTMLElement);
        // Damage leads, spanning two columns and two rows.
        const damage = tiles.at(0);
        // `grid-column: span 2` computes to a start of `span 2` (the end stays `auto`).
        await expect(getComputedStyle(damage ?? grid).gridColumnStart).toBe('span 2');
        await expect(getComputedStyle(damage ?? grid).gridRowStart).toBe('span 2');
        const expected = tiles.length >= 6 ? 5 : tiles.length >= 4 ? 4 : 3;
        const columns = getComputedStyle(grid)
            .gridTemplateColumns.split(' ')
            .filter((track) => track !== '').length;
        await expect(columns).toBe(expected);
        // The tiles beside Damage fill its two rows: none of them starts below them
        // while a cell beside Damage is still empty.
        const damageBox = damage?.getBoundingClientRect();
        const beside = tiles.slice(1).filter((tile) => tile.getBoundingClientRect().top < (damageBox?.bottom ?? 0));
        await expect(beside.length).toBe(Math.min(tiles.length - 1, 2 * (expected - 2)));
    },
};

/**
 * On a weapon a character owns, Attack is the sheet's main action: it leads the
 * stat mosaic as the big 2x2 tile, and Damage is an ordinary tile beside it.
 */
export const OwnedWeaponAttackLeads: Story = {
    args: {
        overrides: { isOwnedByActor: true },
    },
    play: async ({ canvasElement }) => {
        const grid = canvasElement.querySelector<HTMLElement>('[data-weapon-stat-grid]');
        await expect(grid).not.toBeNull();
        if (grid === null) return;
        const lead = grid.firstElementChild;
        await expect(lead?.getAttribute('data-action')).toBe('rollAttack');
        await expect(getComputedStyle(lead ?? grid).gridColumnStart).toBe('span 2');
        await expect(getComputedStyle(lead ?? grid).gridRowStart).toBe('span 2');
        const damage = grid.querySelector<HTMLElement>('[data-action="rollDamage"]');
        await expect(damage).not.toBeNull();
        await expect(getComputedStyle(damage ?? grid).gridColumnStart).not.toBe('span 2');
    },
};

/** The penetration tile and its label, read from the rendered sheet. */
function penetrationTile(canvasElement: HTMLElement): { value: HTMLElement | null; label: HTMLElement | null; tile: HTMLElement | null } {
    const value = canvasElement.querySelector<HTMLElement>('[data-weapon-penetration]');
    const tile = value?.closest<HTMLElement>('[data-tooltip]') ?? null;
    return { value, label: value?.nextElementSibling instanceof HTMLElement ? value.nextElementSibling : null, tile };
}

/** The penetration tile's label fits inside its one-column tile, unclipped (#614). */
export const PenetrationLabelFits: Story = {
    play: async ({ canvasElement }) => {
        const { value, label, tile } = penetrationTile(canvasElement);
        await expect(value?.textContent.trim()).toBe('4');
        await expect(label?.textContent.trim()).toBe('Pen');
        await expect(tile?.getAttribute('data-tooltip')).toBe('Penetration');
        // The label's box lies within the tile's (the clip read "ENETRATION").
        const tileBox = tile?.getBoundingClientRect();
        const labelBox = label?.getBoundingClientRect();
        await expect(labelBox !== undefined && tileBox !== undefined && labelBox.left >= tileBox.left && labelBox.right <= tileBox.right).toBe(true);
    },
};

/** A weapon whose damage comes in range bands (#608) shows each band's penetration, not 0 (#614). */
export const RangeBandPenetration: Story = {
    args: {
        overrides: { fullDamageFormula: '1d10+9 E / 3d10+9 E / 6d10+12 E', damageHasBands: true, penetrationLabel: '2/8/14' },
    },
    play: async ({ canvasElement }) => {
        const { value, tile } = penetrationTile(canvasElement);
        await expect(value?.textContent.trim()).toBe('2/8/14');
        const tileBox = tile?.getBoundingClientRect();
        const valueBox = value?.getBoundingClientRect();
        await expect(valueBox !== undefined && tileBox !== undefined && valueBox.left >= tileBox.left && valueBox.right <= tileBox.right).toBe(true);
    },
};

/** A firearm shows its Clip and Reload tiles; a thrown weapon (the Bolas, #701) shows neither. */
export const ThrownHasNoClipOrReload: Story = {
    args: {
        overrides: { isOwnedByActor: true, system: { classLabel: 'Thrown', rangeLabel: '10m', showsAmmoTiles: false } },
    },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-field="weapon-range-tile"]')?.textContent).toContain('10m');
        await expect(canvasElement.querySelector('[data-field="weapon-clip-tile"]')).toBeNull();
        await expect(canvasElement.querySelector('[data-field="weapon-reload-tile"]')).toBeNull();
    },
};

/** A long weapon name steps its title font down and keeps the whole name in the tooltip, like the other item titles (#701). */
export const LongNameTitle: Story = {
    args: {
        overrides: { item: { name: 'Mars Pattern Mk IV Long Hand Flamer' } },
    },
    play: async ({ canvasElement }) => {
        const input = canvasElement.querySelector<HTMLInputElement>('input[name="name"]');
        await expect(input?.value).toBe('Mars Pattern Mk IV Long Hand Flamer');
        await expect(input?.dataset['tooltip']).toBe('Mars Pattern Mk IV Long Hand Flamer');
        // 35 characters: the item-title fit's 33-36 step (0.72rem, #741), not the short-name text-xl.
        await expect(input?.classList.contains('tw-text-[0.72rem]')).toBe(true);
        await expect(input?.readOnly).toBe(true);
    },
};

/** The firearm counterpart: an owned Boltgun shows both tiles. */
export const FirearmHasClipAndReload: Story = {
    args: {
        overrides: { isOwnedByActor: true },
    },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-field="weapon-clip-tile"]')?.textContent).toContain('18/24');
        await expect(canvasElement.querySelector('[data-field="weapon-reload-tile"]')).not.toBeNull();
    },
};

/** The weapon sheet's minimum width (tailwind/weapon.js `min-width`). */
const MIN_SHEET_WIDTH_PX = 440;

/**
 * #614: at the sheet's minimum width a range-band DAMAGE value ran past its tile
 * ("1D10+9 E /"). It wraps one band per line inside the tile instead.
 */
export const RangeBandDamageAtMinWidth: Story = {
    args: {
        overrides: { fullDamageFormula: '1d10+9 E / 3d10+9 E / 6d10+12 E', damageHasBands: true, penetrationLabel: '2/8/14' },
    },
    render: (args: Args) => {
        const el = renderSheet(templateSrc, mockWeaponSheetContext(args.overrides));
        el.style.width = `${MIN_SHEET_WIDTH_PX}px`;
        return el;
    },
    play: async ({ canvasElement }) => {
        const value = canvasElement.querySelector<HTMLElement>('[data-weapon-damage]');
        const tile = value?.closest<HTMLElement>('[data-tooltip]');
        await expect(value?.textContent.trim()).toBe('1d10+9 E / 3d10+9 E / 6d10+12 E');
        const v = value?.getBoundingClientRect();
        const t = tile?.getBoundingClientRect();
        const inside = v !== undefined && t !== undefined && v.left >= t.left - 1 && v.right <= t.right + 1 && v.top >= t.top - 1 && v.bottom <= t.bottom + 1;
        await expect(inside).toBe(true);
    },
};

/** Every stat tile sits inside the sheet at its minimum width: the last column used to run off the right edge. */
export const StatTilesFitAtMinWidth: Story = {
    render: (args: Args) => {
        const el = renderSheet(templateSrc, mockWeaponSheetContext(args.overrides));
        el.style.width = `${MIN_SHEET_WIDTH_PX}px`;
        return el;
    },
    play: async ({ canvasElement }) => {
        const grid = canvasElement.querySelector<HTMLElement>('[data-weapon-stat-grid]');
        await expect(grid).not.toBeNull();
        if (grid === null) return;
        const right = grid.getBoundingClientRect().right;
        const outside = [...grid.children].filter((child) => child.getBoundingClientRect().right > right + 1).map((child) => child.textContent.trim());
        await expect(outside).toEqual([]);
        // The DAMAGE label shows whole inside its one-column tile.
        const label = grid.querySelector('[data-weapon-damage] + span');
        const tile = label?.closest('[data-tooltip]')?.getBoundingClientRect();
        const box = label?.getBoundingClientRect();
        await expect(box !== undefined && tile !== undefined && box.left >= tile.left && box.right <= tile.right).toBe(true);
    },
};

/** "1d10+2+SB" has no space to break at: it breaks before a "+" and stays inside its one-column tile. */
export const LongDamageFormulaFits: Story = {
    args: {
        overrides: { isOwnedByActor: true, fullDamageFormula: '1d10+2+SB' },
    },
    render: (args: Args) => {
        const el = renderSheet(templateSrc, mockWeaponSheetContext(args.overrides));
        el.style.width = `${MIN_SHEET_WIDTH_PX}px`;
        return el;
    },
    play: async ({ canvasElement }) => {
        const value = canvasElement.querySelector<HTMLElement>('[data-weapon-damage]');
        await expect(value?.textContent.trim()).toBe('1d10+2+SB');
        const v = value?.getBoundingClientRect();
        const t = value?.closest<HTMLElement>('[data-tooltip]')?.getBoundingClientRect();
        const inside = v !== undefined && t !== undefined && v.left >= t.left && v.right <= t.right && v.top >= t.top && v.bottom <= t.bottom;
        await expect(inside).toBe(true);
    },
};

export const RendersWeaponName: Story = {
    play: async ({ canvasElement }) => {
        const withinCanvas = within(canvasElement);
        await expect(withinCanvas.getByDisplayValue('Godwyn-Deaz Boltgun')).toBeTruthy();
    },
};

export const ActivatablePowered: Story = {
    args: {
        overrides: { system: { activation: { activatable: true }, state: { activated: true } } },
    },
    play: async ({ canvasElement }) => {
        const btn = canvasElement.querySelector('[data-action="toggleActivation"]');
        await expect(btn).toBeTruthy();
        await expect(btn?.textContent).toContain('Powered');
    },
};

export const ActivatableDeactivated: Story = {
    args: {
        overrides: { system: { activation: { activatable: true }, state: { activated: false } } },
    },
    play: async ({ canvasElement }) => {
        const btn = canvasElement.querySelector('[data-action="toggleActivation"]');
        await expect(btn).toBeTruthy();
        await expect(btn?.textContent).toContain('Deactivated');
    },
};

export const NotActivatableHasNoToggle: Story = {
    play: async ({ canvasElement }) => {
        // The default mock weapon is not activatable → no powered/deactivated toggle.
        await expect(canvasElement.querySelector('[data-action="toggleActivation"]')).toBeNull();
    },
};

export const WithFiringModes: Story = {
    args: {
        overrides: {
            system: {
                modes: [
                    { label: 'Focused', damage: '', damageBonus: null, penetration: null, range: null, addedQualities: [], removedQualities: [] },
                    {
                        label: 'Broad',
                        damage: '2d10',
                        damageBonus: 4,
                        penetration: 11,
                        range: 10,
                        addedQualities: ['scatter'],
                        removedQualities: ['overheats'],
                    },
                ],
                activeMode: 1,
            },
        },
    },
    play: async ({ canvasElement }) => {
        const select = canvasElement.querySelector<HTMLSelectElement>('select[name="system.activeMode"]');
        await expect(select).toBeTruthy();
        const options = select?.querySelectorAll('option') ?? [];
        await expect(options.length).toBe(2);
        await expect(options[0]?.textContent).toContain('Focused');
        await expect(options[1]?.textContent).toContain('Broad');
        // activeMode = 1 → the Broad option is pre-selected.
        await expect((options[1] as HTMLOptionElement | undefined)?.selected).toBe(true);
    },
};

export const NoFiringModeSelectorWhenSingleProfile: Story = {
    play: async ({ canvasElement }) => {
        // A weapon with no authored modes shows no firing-mode selector (single profile).
        await expect(canvasElement.querySelector('select[name="system.activeMode"]')).toBeNull();
    },
};

export const RendersToggleBodyAction: Story = {
    play: async ({ canvasElement }) => {
        const btn = canvasElement.querySelector('[data-action="toggleBody"]');
        await expect(btn).toBeTruthy();
        // Dispatch click — verifies event wires without Foundry runtime
        btn?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    },
};

// ── Locked compendium weapon (#629) ───────────────────────────────────────────
//
// A compendium weapon is locked: Foundry disables every control of its sheet.
// The system re-enables the controls whose action is view-only — the weapon
// sheet declares toggleBody, toggleSection, openQuality and viewModification in
// WeaponSheet.VIEW_ONLY_ACTIONS (the sheet class needs Foundry to load, so the
// story names the same list) — so a viewer can still open "Show Details".

const WEAPON_VIEW_ONLY_ACTIONS: ReadonlySet<string> = collectViewOnlyActions(
    class {
        static VIEW_ONLY_ACTIONS: readonly string[] = ['toggleBody', 'toggleSection', 'openQuality', 'viewModification', 'toggleCollapsed'];
    },
);

export const LockedCompendiumShowDetails: Story = {
    name: 'Locked compendium — Show Details stays usable',
    args: { overrides: { editable: false, inEditMode: false, bodyCollapsed: true } },
    render: (args: Args) => {
        const el = renderSheet(templateSrc, mockWeaponSheetContext(args.overrides));
        lockSheetControls(el);
        enableViewOnlyControls(el, WEAPON_VIEW_ONLY_ACTIONS);
        return el;
    },
    play: async ({ canvasElement }) => {
        const clicks = captureActionClicks(canvasElement);
        const showDetails = canvasElement.querySelector<HTMLButtonElement>('button[data-action="toggleBody"]');
        await expect(showDetails).not.toBeNull();
        await expect(showDetails?.disabled).toBe(false);
        await expect(within(canvasElement).getByText('Show Details')).toBeVisible();

        // Every control bound to an editing action stays locked.
        const locked = [...canvasElement.querySelectorAll<HTMLButtonElement>('button[data-action]')].filter(
            (button) => !WEAPON_VIEW_ONLY_ACTIONS.has(button.dataset['action'] ?? ''),
        );
        await expect(locked.length).toBeGreaterThan(0);
        await expect(locked.filter((button) => !button.disabled).map((button) => button.dataset['action'])).toEqual([]);

        // A real click reaches the action dispatcher; a disabled control's would not.
        showDetails?.click();
        await expect(clicks.map((c) => c.action)).toEqual(['toggleBody']);
    },
};

// ── Personal modification (#136) ──────────────────────────────────────────────
//
// A character's own weapon on a line that prints the fitting test shows the
// "Fit a modification" action; DH2 also prints the Tech-Use removal, so each
// fitted modification gets a remove-and-keep-the-parts button. The sheet sets
// `personalModification` to null on DW / BC / IM, unowned weapons and NPCs.

const FITTED_MODIFICATIONS = [
    {
        index: 0,
        uuid: 'Compendium.wh40k-rpg.dh2-weapon-mods.Item.grip',
        name: 'Custom Grip',
        active: true,
        category: 'stock',
        categoryIcon: 'fa-wrench',
        effects: ['+5 To Hit'],
        hasEffects: true,
    },
];

export const PersonalModificationDH2: Story = {
    args: {
        overrides: { modificationsData: FITTED_MODIFICATIONS, personalModification: { canRemove: true } },
    },
    play: async ({ canvasElement }) => {
        const fit = canvasElement.querySelector<HTMLButtonElement>('[data-action="fitModification"]');
        await expect(fit).toBeTruthy();
        await expect(fit?.textContent).toContain('Fit a modification');
        const remove = canvasElement.querySelector<HTMLButtonElement>('[data-action="unfitModification"]');
        await expect(remove?.dataset['modUuid']).toBe('Compendium.wh40k-rpg.dh2-weapon-mods.Item.grip');
        await expect(remove?.getAttribute('aria-label')).toBeTruthy();
    },
};

export const PersonalModificationFitOnly: Story = {
    args: {
        overrides: { modificationsData: FITTED_MODIFICATIONS, personalModification: { canRemove: false } },
    },
    play: async ({ canvasElement }) => {
        // DH1 / RT / OW print the fitting test but no removal test.
        await expect(canvasElement.querySelector('[data-action="fitModification"]')).toBeTruthy();
        await expect(canvasElement.querySelector('[data-action="unfitModification"]')).toBeNull();
    },
};

export const NoPersonalModification: Story = {
    args: {
        overrides: { modificationsData: FITTED_MODIFICATIONS, personalModification: null },
    },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-action="fitModification"]')).toBeNull();
        await expect(canvasElement.querySelector('[data-action="unfitModification"]')).toBeNull();
    },
};

// ── A fitted modification's values edited on the weapon ───────────────────────
//
// In edit mode each fitted modification offers "edit on this weapon". Once used,
// the entry carries the weapon's own values (marked Custom) as named inputs that
// save into the entry, and a revert button returns it to the modification's own.

const CAPACITOR_FIELDS = [
    { path: 'damage', label: 'WH40K.WeaponSheet.ModificationField.Damage', value: 0, step: 1 },
    { path: 'clip', label: 'WH40K.WeaponSheet.ModificationField.Clip', value: 180, step: 1 },
    { path: 'rateOfFire.full', label: 'WH40K.WeaponSheet.ModificationField.Full', value: 0, step: 1 },
];

const OWN_VALUE_MODIFICATIONS = [
    { ...FITTED_MODIFICATIONS[0], own: false, fields: [] },
    {
        index: 1,
        uuid: 'Compendium.wh40k-rpg.dh1-weapon-mods.Item.capacitor',
        name: 'Hellgun Capacitor',
        active: true,
        own: true,
        category: 'magazine',
        categoryIcon: 'fa-database',
        effects: ['Clip +180'],
        hasEffects: true,
        fields: CAPACITOR_FIELDS,
    },
];

export const ModificationOwnValues: Story = {
    args: {
        overrides: { inEditMode: true, bodyCollapsed: false, modificationsData: OWN_VALUE_MODIFICATIONS, personalModification: null },
    },
    play: async ({ canvasElement }) => {
        const clicks = captureActionClicks(canvasElement);
        // The edited one is marked and shows its numbers as inputs that save into its entry.
        const own = canvasElement.querySelector<HTMLElement>('[data-mod-row="1"]');
        await expect(own?.querySelector('[data-mod-own]')).not.toBeNull();
        const inputs = Array.from(own?.querySelectorAll<HTMLInputElement>('[data-mod-fields] input') ?? []);
        await expect(inputs.map((i) => i.name)).toEqual([
            'system.modifications.1.cachedModifiers.damage',
            'system.modifications.1.cachedModifiers.clip',
            'system.modifications.1.cachedModifiers.rateOfFire.full',
        ]);
        await expect(inputs.at(1)?.value).toBe('180');
        // The other is not edited: no inputs, its effects as chips, and the button to edit it here.
        const plain = canvasElement.querySelector<HTMLElement>('[data-mod-row="0"]');
        await expect(plain?.querySelector('[data-mod-fields]')).toBeNull();
        await expect(plain?.querySelector('[data-mod-own]')).toBeNull();
        plain?.querySelector<HTMLElement>('[data-action="customiseModification"]')?.click();
        own?.querySelector<HTMLElement>('[data-action="revertModification"]')?.click();
        await expect(clicks.map((c) => [c.action, c.dataset['modIndex']])).toEqual([
            ['customiseModification', '0'],
            ['revertModification', '1'],
        ]);
    },
};

export const ModificationOwnValuesPlayMode: Story = {
    args: {
        overrides: { inEditMode: false, bodyCollapsed: false, modificationsData: OWN_VALUE_MODIFICATIONS, personalModification: null },
    },
    play: async ({ canvasElement }) => {
        // Out of edit mode nothing edits a modification's values.
        await expect(canvasElement.querySelector('[data-mod-fields]')).toBeNull();
        await expect(canvasElement.querySelector('[data-action="customiseModification"]')).toBeNull();
        await expect(canvasElement.querySelector('[data-action="revertModification"]')).toBeNull();
        // The chip slides in from transparent, so its presence is the check, not its visibility.
        await expect(within(canvasElement).getByText('Hellgun Capacitor')).toBeTruthy();
    },
};

// ── Per-system homologation (dh2 / dh1 / rt / bc / ow / dw / im) ──────────────
//
// One story per game line — the weapon sheet is rendered under each system's
// `data-wh40k-system` id so the template's per-system count-badge variants
// activate and visual review catches a DH2-only assumption.

export const HomologationDH2: Story = {
    render: () => renderForSystem('dh2'),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-wh40k-system="dh2"]')).toBeTruthy();
    },
};

export const HomologationDH1: Story = {
    render: () => renderForSystem('dh1'),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-wh40k-system="dh1"]')).toBeTruthy();
    },
};

export const HomologationRT: Story = {
    render: () => renderForSystem('rt'),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-wh40k-system="rt"]')).toBeTruthy();
    },
};

export const HomologationBC: Story = {
    render: () => renderForSystem('bc'),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-wh40k-system="bc"]')).toBeTruthy();
    },
};

export const HomologationOW: Story = {
    render: () => renderForSystem('ow'),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-wh40k-system="ow"]')).toBeTruthy();
    },
};

export const HomologationDW: Story = {
    render: () => renderForSystem('dw'),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-wh40k-system="dw"]')).toBeTruthy();
    },
};

export const HomologationIM: Story = {
    render: () => renderForSystem('im'),
    play: async ({ canvasElement }) => {
        // Weapon name still renders under the IM identity, and the id is stamped.
        const withinCanvas = within(canvasElement);
        await expect(withinCanvas.getByDisplayValue('Godwyn-Deaz Boltgun')).toBeTruthy();
        await expect(canvasElement.querySelector('[data-wh40k-system="im"]')).toBeTruthy();
    },
};
