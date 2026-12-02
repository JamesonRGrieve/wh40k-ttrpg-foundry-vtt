/* -------------------------------------------- */
/*  Weapon Modifier Effects Table               */
/* -------------------------------------------- */

import type { ActionData } from '../rolls/action-data.ts';
import type { WeaponRollData } from '../rolls/roll-data.ts';
import type { WH40KItemDocument } from '../types/global.d.ts';

type AttackSpecialEffect = {
    remove?: string;
};

type WeaponModifierEffects = {
    /** Applied in calculateWeaponModifiersDamageBonuses → hit.penetrationModifiers */
    damagePhasePenetrationMods?: Record<string, number>;
    /** Applied in calculateWeaponModifiersPenetrationBonuses → hit.penetrationModifiers */
    penetrationModifiers?: Record<string, number>;
    attackSpecials?: AttackSpecialEffect[];
    /** Context-dependent attack bonuses → rollData.weaponModifiers */
    attackBonus?: (rollData: WeaponModifierBonusRollData, item: WeaponModifierItem) => Record<string, number>;
};

type WeaponModifierItem = WH40KItemDocument & {
    isWeaponModification: boolean;
    // eslint-disable-next-line no-restricted-syntax -- boundary: weapon mod level surfaces from per-system data
    level?: unknown;
    system: WH40KItemDocument['system'] & {
        enabled?: boolean;
    };
};

type WeaponModifierBaseRollData = Omit<WeaponRollData, 'weapon'> & {
    weapon?: WeaponRollData['weapon'];
    attackSpecials: Array<{ name: string }>;
    modifiers: Record<string, number>;
    action: string;
};

type WeaponModifierListRollData = WeaponModifierBaseRollData & {
    // eslint-disable-next-line no-restricted-syntax -- boundary: mod level varies per game system
    weaponModifications: Array<{ name: string; level?: unknown }>;
};

type WeaponModifierBonusRollData = WeaponModifierBaseRollData & {
    weaponModifiers: Record<string, number>;
};

type WeaponModifierActionData = ActionData & {
    rollData: WeaponModifierBaseRollData;
};

type PenetrationHit = {
    penetrationModifiers: Record<string, number>;
};

/**
 * The action item's nested weapon modifications. Other nested items (a psychic
 * power's attack specials, #697) carry no equip `state`, so the loops below, which
 * read `state.equipped` first, only ever see modifications.
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: actionItem.items is Foundry collection, narrowed by cast inside
function getModifierItems(actionItem: { items: Iterable<unknown> } | null | undefined): WeaponModifierItem[] {
    if (!actionItem) return [];
    return Array.from(actionItem.items as Iterable<WeaponModifierItem>).filter((item) => item.isWeaponModification);
}

/**
 * All weapon modification effects in one place.
 * To add a new mod, add a single entry here — no function changes needed.
 * Use `attackBonus` for context-dependent bonuses (action type, aim level, etc.).
 */
const MOD_EFFECTS: Record<string, WeaponModifierEffects> = {
    'Compact': {
        // Original behavior: reduces penetration, applied in damage phase
        damagePhasePenetrationMods: { compact: -1 },
    },
    'Custom Grip': {
        attackBonus: () => ({ 'Custom-Grip': 5 }),
    },
    'Modified Stock': {
        attackBonus: (rollData): Record<string, number> => {
            const modifiers = rollData.modifiers;
            if (modifiers['aim'] === 10) return { 'Modified-Stock': 2 };
            if (modifiers['aim'] === 20) return { 'Modified-Stock': 4 };
            return {};
        },
    },
    'Mono': {
        penetrationModifiers: { mono: 2 },
        attackSpecials: [{ remove: 'Primitive' }],
    },
    'Motion Predictor': {
        attackBonus: (rollData): Record<string, number> => {
            if (rollData.action === 'Full Auto Burst' || rollData.action === 'Semi-Auto Burst') {
                return { 'Motion-Predictor': 10 };
            }
            return {};
        },
    },
    'Red-Dot Laser Sight': {
        attackBonus: (rollData, item): Record<string, number> => {
            if (rollData.action === 'Standard Attack' && item.isRanged) {
                return { 'Red-Dot': 10 };
            }
            return {};
        },
    },
};

/* -------------------------------------------- */
/*  Weapon Modifier Functions                   */
/* -------------------------------------------- */

export function updateWeaponModifiers(rollData: WeaponModifierListRollData): void {
    rollData.weaponModifications = [];

    const actionItem = rollData.weapon ?? rollData.power;
    if (!actionItem) return;

    for (const i of getModifierItems(actionItem)) {
        if (i.system.state.equipped === true || i.system.enabled === true) {
            rollData.weaponModifications.push({
                name: i.name,
                level: i.level,
            });
        }
    }
}

export function calculateWeaponModifiersDamageBonuses(actionData: WeaponModifierActionData, hit: PenetrationHit): void {
    const actionItem = actionData.rollData.weapon ?? actionData.rollData.power;
    if (!actionItem) return;

    for (const item of getModifierItems(actionItem)) {
        game.wh40k.log('calculateWeaponModifiersDamageBonuses', item);
        if (item.system.state.equipped !== true) continue;
        const effects = MOD_EFFECTS[item.name];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess guard: MOD_EFFECTS[item.name] may be undefined at runtime
        if (effects?.damagePhasePenetrationMods === undefined) continue;
        for (const [key, value] of Object.entries(effects.damagePhasePenetrationMods)) {
            hit.penetrationModifiers[key] = value;
        }
    }
}

export function calculateWeaponModifiersPenetrationBonuses(actionData: WeaponModifierActionData, hit: PenetrationHit): void {
    const actionItem = actionData.rollData.weapon ?? actionData.rollData.power;
    if (!actionItem) return;

    for (const item of getModifierItems(actionItem)) {
        game.wh40k.log('calculateWeaponModifiersPenetrationBonuses', item);
        if (item.system.state.equipped !== true) continue;
        const effects = MOD_EFFECTS[item.name];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess guard: MOD_EFFECTS[item.name] may be undefined at runtime
        if (effects?.penetrationModifiers === undefined) continue;
        for (const [key, value] of Object.entries(effects.penetrationModifiers)) {
            hit.penetrationModifiers[key] = value;
        }
    }
}

export function calculateWeaponModifiersAttackSpecials(rollData: WeaponModifierBaseRollData): void {
    const actionItem = rollData.weapon ?? rollData.power;
    if (!actionItem) return;

    for (const item of getModifierItems(actionItem)) {
        game.wh40k.log('calculateWeaponModifiersAttackSpecials', item);
        if (item.system.state.equipped !== true) continue;
        const effects = MOD_EFFECTS[item.name];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess guard: MOD_EFFECTS[item.name] may be undefined at runtime
        if (effects?.attackSpecials === undefined) continue;
        for (const spec of effects.attackSpecials) {
            if (spec.remove !== undefined && spec.remove !== '') rollData.attackSpecials.findSplice((i: { name: string }) => i.name === spec.remove);
        }
    }
}

/** A weapon's fitted modifications' to-hit by name (`_modificationToHits`, prepared on the weapon); none on anything else. */
function fittedToHits(system: object): Array<{ name: string; toHit: number }> {
    if (!('_modificationToHits' in system) || !Array.isArray(system._modificationToHits)) return [];
    return system._modificationToHits.filter(
        (entry): entry is { name: string; toHit: number } =>
            typeof entry === 'object' &&
            entry !== null &&
            'name' in entry &&
            typeof entry.name === 'string' &&
            'toHit' in entry &&
            typeof entry.toHit === 'number',
    );
}

/**
 * @param rollData {WeaponRollData}
 */
export function calculateWeaponModifiersAttackBonuses(rollData: WeaponModifierBonusRollData): void {
    // Reset Data -- this prevents needing to ensure removal if modifiers change
    rollData.weaponModifiers = {};
    const actionItem = rollData.weapon ?? rollData.power;
    if (!actionItem) return;

    // A fitted modification's own to-hit (a DH1 Targeter's +10) is a row of its own,
    // named for the modification (#740 sums it for the sheet; the attack needs each).
    const fitted = new Map<string, number>();
    for (const { name, toHit } of fittedToHits(actionItem.system)) fitted.set(name, (fitted.get(name) ?? 0) + toHit);
    for (const [name, toHit] of fitted) rollData.weaponModifiers[name] = toHit;

    for (const item of getModifierItems(actionItem)) {
        game.wh40k.log('calculateWeaponModifiers', item);
        if (item.system.state.equipped !== true) continue;
        const effects = MOD_EFFECTS[item.name];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess guard: MOD_EFFECTS[item.name] may be undefined at runtime
        if (effects?.attackBonus === undefined) continue;
        const bonuses = effects.attackBonus(rollData, item);
        for (const [key, value] of Object.entries(bonuses)) {
            rollData.weaponModifiers[key] = value;
        }
    }
}
