/* -------------------------------------------- */
/*  Weapon modifications on an attack           */
/* -------------------------------------------- */
//
// A fitted modification's effects are data on the modification (Direction #7):
// its flat changes (damage, penetration, clip, range, weight, qualities) reach the
// weapon's own derived values, and its to-hit reaches the attack here as rows named
// for it, flat or only on the attacks its trigger names.

import type { WeaponRollData } from '../rolls/roll-data.ts';
import type { WH40KItemDocument } from '../types/global.d.ts';
import { TO_HIT_TRIGGERS, type ToHitTrigger, toHitTriggerApplies } from './weapon-modification.ts';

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

/**
 * The action item's nested weapon modifications. Other nested items (a psychic
 * power's attack specials, #697) carry no equip `state`, so the loop below, which
 * reads `state.equipped` first, only ever sees modifications.
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: actionItem.items is Foundry collection, narrowed by cast inside
function getModifierItems(actionItem: { items: Iterable<unknown> } | null | undefined): WeaponModifierItem[] {
    if (!actionItem) return [];
    return Array.from(actionItem.items as Iterable<WeaponModifierItem>).filter((item) => item.isWeaponModification);
}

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

/** A weapon's fitted modifications' flat to-hit by name (`_modificationToHits`); none on anything else. */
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

/** A weapon's fitted modifications' conditional to-hit by name (`_modificationConditionalToHits`); none on anything else. */
function fittedConditionalToHits(system: object): Array<{ name: string; trigger: ToHitTrigger; value: number }> {
    if (!('_modificationConditionalToHits' in system) || !Array.isArray(system._modificationConditionalToHits)) return [];
    return system._modificationConditionalToHits.filter(
        (entry): entry is { name: string; trigger: ToHitTrigger; value: number } =>
            typeof entry === 'object' &&
            entry !== null &&
            'name' in entry &&
            typeof entry.name === 'string' &&
            'trigger' in entry &&
            typeof entry.trigger === 'string' &&
            (TO_HIT_TRIGGERS as readonly string[]).includes(entry.trigger) &&
            'value' in entry &&
            typeof entry.value === 'number',
    );
}

/**
 * Each fitted modification's to-hit as a row of its own, named for the modification
 * (a DH1 Targeter's +10; a red-dot sight's +10 on a single shot; a modified stock's
 * +2 / +4 on a half / full Aim).
 */
export function calculateWeaponModifiersAttackBonuses(rollData: WeaponModifierBonusRollData): void {
    // Reset Data -- this prevents needing to ensure removal if modifiers change
    rollData.weaponModifiers = {};
    const actionItem = rollData.weapon ?? rollData.power;
    if (!actionItem) return;

    const attack = { action: rollData.action, aim: rollData.modifiers['aim'] ?? 0, ranged: actionItem.isRanged };
    const rows = new Map<string, number>();
    const add = (name: string, value: number): void => {
        rows.set(name, (rows.get(name) ?? 0) + value);
    };
    for (const { name, toHit } of fittedToHits(actionItem.system)) add(name, toHit);
    for (const { name, trigger, value } of fittedConditionalToHits(actionItem.system)) if (toHitTriggerApplies(trigger, attack)) add(name, value);
    for (const [name, value] of rows) rollData.weaponModifiers[name] = value;
}
