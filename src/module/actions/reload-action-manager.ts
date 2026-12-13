/**
 * @file ReloadActionManager - Handles weapon reload actions with action economy validation
 * Integrates with WH40KVTT-7jh Combat Actions System
 */

// Direct imports: the dialogs barrel re-exports every dialog, so reaching
// through it for two of them pulls the rest into this module's graph.
import AmmoPickerDialog from '../applications/dialogs/ammo-picker-dialog.ts';
import ConfirmationDialog from '../applications/dialogs/confirmation-dialog.ts';
import type AmmunitionData from '../data/item/ammunition.ts';
import type WeaponData from '../data/item/weapon.ts';
import type { WH40KBaseActor } from '../documents/base-actor.ts';
import type { WH40KItem } from '../documents/item.ts';
import { emitChatFromTemplate } from '../rolls/roll-helpers.ts';
import { isActorInActiveCombat } from '../rules/combat-state.ts';
import { type MagazineSegment, reloadFill, reloadShortfall } from '../rules/magazine.ts';
import { WH40KSettings } from '../wh40k-rpg-settings.ts';

interface AmmunitionDataWithQuantity extends AmmunitionData {
    quantity?: number;
}

type ReloadWeaponSystem = WeaponData;

/**
 * Action cost object with half/full counts
 */
export interface ReloadActionCost {
    half: number;
    full: number;
    label: string;
}

/**
 * Reload result object
 */
export interface ReloadResult {
    success: boolean;
    message: string;
    actionsSpent: ReloadActionCost;
}

/**
 * Manager for weapon reload actions.
 * Handles reload time calculation, action economy validation, and special qualities.
 */
// biome-ignore lint/complexity/noStaticOnlyClass: stable API surface for weapon reload actions
export class ReloadActionManager {
    private static getWeaponSystem(weapon: WH40KItem): ReloadWeaponSystem {
        // eslint-disable-next-line no-restricted-syntax -- boundary: per-system weapon schemas read uniformly via local ReloadWeaponSystem shape
        return weapon.system as unknown as ReloadWeaponSystem;
    }

    private static getAmmoSystem(item: WH40KItem): AmmunitionDataWithQuantity {
        // eslint-disable-next-line no-restricted-syntax -- boundary: per-system ammo schemas read uniformly via local AmmunitionDataWithQuantity shape
        return item.system as unknown as AmmunitionDataWithQuantity;
    }

    /**
     * Reload action time costs mapped to action economy.
     */
    static RELOAD_ACTION_COSTS: Record<string, ReloadActionCost> = {
        '-': {
            half: 0,
            full: 0,
            get label() {
                return game.i18n.localize('WH40K.Reload.NoReload');
            },
        },
        'free': {
            half: 0,
            full: 0,
            get label() {
                return game.i18n.localize('WH40K.Reload.Free');
            },
        },
        'half': {
            half: 1,
            full: 0,
            get label() {
                return game.i18n.localize('WH40K.Reload.Half');
            },
        },
        'full': {
            half: 0,
            full: 1,
            get label() {
                return game.i18n.localize('WH40K.Reload.Full');
            },
        },
        '2-full': {
            half: 0,
            full: 2,
            get label() {
                return game.i18n.localize('WH40K.Reload.2Full');
            },
        },
        '3-full': {
            half: 0,
            full: 3,
            get label() {
                return game.i18n.localize('WH40K.Reload.3Full');
            },
        },
    };

    /**
     * Perform a weapon reload action.
     * @param weapon - The weapon item to reload
     * @param options - Reload options
     * @returns Reload result
     */
    // eslint-disable-next-line complexity -- linear sequence: validate, return rounds, pick ammo, calculate, deduct, update, message
    static async reloadWeapon(weapon: WH40KItem, { skipValidation = false, force = false } = {}): Promise<ReloadResult> {
        // Validate weapon
        if (weapon.type !== 'weapon') {
            return {
                success: false,
                message: game.i18n.localize('WH40K.Reload.InvalidWeapon'),
                actionsSpent: { half: 0, full: 0, label: '' },
            };
        }

        const system = this.getWeaponSystem(weapon);
        const actor = weapon.actor;

        // Check if weapon uses ammo
        if (!system.usesAmmo) {
            return {
                success: false,
                message: game.i18n.format('WH40K.Reload.NamedNotUsesAmmo', { name: weapon.name }),
                actionsSpent: { half: 0, full: 0, label: '' },
            };
        }

        // Check if already fully loaded (unless forced)
        const effectiveMax = system.effectiveClipMax;
        if (!force && system.clip.value >= effectiveMax) {
            return {
                success: false,
                message: game.i18n.format('WH40K.Reload.NamedAlreadyFull', { name: weapon.name, current: String(effectiveMax), max: String(effectiveMax) }),
                actionsSpent: { half: 0, full: 0, label: '' },
            };
        }

        // Check that actor has spare ammunition. With standard ammunition untracked
        // (the homebrew setting off), a weapon holding no special rounds tops up from
        // uncounted standard ammo instead, so no ammunition item is needed.
        const hasSpare = actor === null || this.hasSpareAmmunition(actor, weapon);
        const untrackedReload = !hasSpare && !system.hasLoadedAmmo && !WH40KSettings.isStandardAmmoTrackingEnabled();
        if (!hasSpare && !untrackedReload) {
            return {
                success: false,
                message: this.shortfallMessage(actor, weapon),
                actionsSpent: { half: 0, full: 0, label: '' },
            };
        }

        // Calculate effective reload time (accounting for Customised quality)
        const effectiveReloadTime = this.getEffectiveReloadTime(weapon);
        const reloadCost: ReloadActionCost | undefined = this.RELOAD_ACTION_COSTS[effectiveReloadTime];

        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- defensive: effectiveReloadTime may be a value not in the dispatch table
        if (reloadCost === undefined) {
            return {
                success: false,
                message: game.i18n.format('WH40K.Reload.InvalidReloadTime', { time: effectiveReloadTime }),
                actionsSpent: { half: 0, full: 0, label: '' },
            };
        }

        // No reload needed
        if (effectiveReloadTime === '-') {
            return {
                success: false,
                message: game.i18n.format('WH40K.Reload.CannotReload', { name: weapon.name }),
                actionsSpent: { half: 0, full: 0, label: '' },
            };
        }

        // Check action economy (only in combat if not skipped)
        if (!skipValidation && actor !== null) {
            const canAfford = await this.validateActionEconomy(actor, reloadCost);
            if (!canAfford.success) {
                return {
                    success: false,
                    message: canAfford.message,
                    actionsSpent: { half: 0, full: 0, label: '' },
                };
            }
        }

        // --- Inventory-aware reload ---
        const previousValue = system.clip.value;
        const currentLoadedAmmo = system.loadedAmmo;
        // Rounds in the clip with no ammunition recorded (loaded before magazines were tracked):
        // they cannot go back to an item of their own, so they join the chosen ammunition below.
        const unrecordedRounds = system.hasLoadedAmmo ? 0 : previousValue;

        if (actor !== null && !untrackedReload) {
            // Step 1: Return remaining rounds to inventory
            if (previousValue > 0 && system.hasLoadedAmmo) {
                await system._returnRoundsToInventory(actor as Parameters<WeaponData['_returnRoundsToInventory']>[0], previousValue);
            }

            // Step 2: Select ammo type
            const spareAmmo = this.findSpareAmmunition(actor, weapon);
            if (spareAmmo.length === 0) {
                // Edge case: ammo was returned but nothing available (shouldn't happen, but guard)
                return {
                    success: false,
                    message: game.i18n.format('WH40K.Reload.NoCompatibleAmmo', { name: weapon.name }),
                    actionsSpent: { half: 0, full: 0, label: '' },
                };
            }

            const selectedAmmo = await AmmoPickerDialog.pick({
                ammoItems: spareAmmo,
                currentAmmoUuid: currentLoadedAmmo?.uuid ?? '',
                weaponName: weapon.name,
                clipMax: effectiveMax,
            });

            if (selectedAmmo === null) {
                // User cancelled — restore the rounds we returned
                if (previousValue > 0 && currentLoadedAmmo !== undefined) {
                    // Re-deduct the rounds we just returned (reverse the return)
                    const prevAmmoItem =
                        actor.items.find((i: WH40KItem) => i.uuid === currentLoadedAmmo.uuid) ??
                        actor.items.find((i: WH40KItem) => i.type === 'ammunition' && i.name === currentLoadedAmmo.name);
                    if (prevAmmoItem !== undefined) {
                        const prevAmmoSystem = this.getAmmoSystem(prevAmmoItem);
                        await prevAmmoItem.update({ 'system.quantity': (prevAmmoSystem.quantity ?? 0) - previousValue });
                    }
                }
                return {
                    success: false,
                    message: game.i18n.localize('WH40K.Reload.Cancelled'),
                    actionsSpent: { half: 0, full: 0, label: '' },
                };
            }

            // Step 3: Calculate and load rounds
            const ammoSystem = this.getAmmoSystem(selectedAmmo);
            const clipMod = ammoSystem.clipModifier;
            const newEffectiveMax = Math.max(1, system.clip.max + clipMod);
            const { load: roundsToLoad, remaining } = reloadFill({ clipMax: newEffectiveMax, ammoQuantity: ammoSystem.quantity ?? 0, unrecordedRounds });

            // Deduct rounds from inventory
            await selectedAmmo.update({ 'system.quantity': remaining });

            // Update the weapon's magazine (#ammo-system): a standard reload loads a
            // single segment of the chosen ammo type (the whole clip is that type).
            const segment: MagazineSegment = {
                ammoUuid: selectedAmmo.uuid ?? '',
                ammoName: selectedAmmo.name,
                count: roundsToLoad,
                modifiers: { damage: ammoSystem.modifiers.damage, penetration: ammoSystem.modifiers.penetration, range: ammoSystem.modifiers.range },
                clipModifier: clipMod,
                addedQualities: Array.from(ammoSystem.addedQualities),
                removedQualities: Array.from(ammoSystem.removedQualities),
            };
            await weapon.update({ 'system.clip.value': roundsToLoad, 'system.clip.magazine': [segment], 'system.secondaryUsed': false });

            // Build success message
            let message = game.i18n.format('WH40K.Reload.ReloadedWith', {
                weapon: weapon.name,
                ammo: selectedAmmo.name,
                from: String(previousValue),
                to: String(roundsToLoad),
            });
            if (roundsToLoad < newEffectiveMax) {
                message += ` ${game.i18n.format('WH40K.Reload.PartialSuffix', { count: String(roundsToLoad) })}`;
            }
            message += ` — ${reloadCost.label}`;

            if (this.hasCustomisedQuality(weapon) && effectiveReloadTime !== system.activeReload) {
                message += ` ${game.i18n.format('WH40K.Reload.CustomisedSuffix', { from: system.activeReload, to: effectiveReloadTime })}`;
            }

            return {
                success: true,
                message,
                actionsSpent: reloadCost,
            };
        }

        // Unowned weapons (no actor), and untracked standard ammunition: reload to
        // full with a generic (ammo-item-less) magazine (#ammo-system).
        await weapon.update({ 'system.clip.value': effectiveMax, 'system.clip.magazine': [], 'system.secondaryUsed': false });

        return {
            success: true,
            message: `${game.i18n.format('WH40K.Reload.Reloaded', { weapon: weapon.name, from: String(previousValue), to: String(effectiveMax) })} — ${
                reloadCost.label
            }`,
            actionsSpent: reloadCost,
        };
    }

    /**
     * Get effective reload time accounting for Customised quality.
     * @param weapon - The weapon item
     * @returns Effective reload time
     */
    static getEffectiveReloadTime(weapon: WH40KItem): string {
        // The weapon model owns the active mode's reload and the Customised halving.
        return this.getWeaponSystem(weapon).effectiveReloadTime;
    }

    /**
     * Check if weapon has Customised quality.
     * @param weapon - The weapon item
     * @returns
     */
    static hasCustomisedQuality(weapon: WH40KItem): boolean {
        const system = this.getWeaponSystem(weapon);
        const qualities = system.effectiveSpecial;
        return qualities.has('customised');
    }

    /**
     * Validate that the actor has sufficient actions available.
     * @param actor - The actor attempting to reload
     * @param actionCost - Action cost object with half/full counts
     * @returns Success status and message
     */
    static async validateActionEconomy(actor: WH40KBaseActor, actionCost: ReloadActionCost): Promise<{ success: boolean; message: string }> {
        // If no actions required, always succeed (free action)
        if (actionCost.half === 0 && actionCost.full === 0) {
            return { success: true, message: game.i18n.localize('WH40K.Reload.Free') };
        }

        // Check if in combat (shared with the attack gate, #251).
        const combat = game.combat;
        const isInCombat = isActorInActiveCombat(actor.id, combat);

        if (!isInCombat || combat == null) {
            // Out of combat - allow reload with notification. (combat == null is
            // implied by !isInCombat at runtime, but narrows combat for the turn
            // check below.)
            return { success: true, message: game.i18n.localize('WH40K.Reload.OutOfCombat') };
        }

        // Check if it's the actor's turn
        const currentCombatant = combat.combatant;
        const isActorsTurn = currentCombatant != null && currentCombatant.actor?.id === actor.id;

        if (!isActorsTurn) {
            // Not actor's turn - ask for confirmation
            const confirmed = await ConfirmationDialog.confirm({
                title: game.i18n.localize('WH40K.Reload.OutOfTurn'),
                content: game.i18n.format('WH40K.Reload.OutOfTurnContent', { actor: actor.name }),
                confirmLabel: game.i18n.localize('WH40K.Weapon.Reload'),
                cancelLabel: game.i18n.localize('WH40K.Cancel'),
            });

            if (!confirmed) {
                return { success: false, message: game.i18n.localize('WH40K.Reload.Cancelled') };
            }

            return { success: true, message: game.i18n.localize('WH40K.Reload.OutOfTurnPerformed') };
        }

        const actionDescription = this._getActionCostDescription(actionCost);
        return {
            success: true,
            message: game.i18n.format('WH40K.Reload.RequiresAction', { cost: actionDescription }),
        };
    }

    /**
     * Get a human-readable description of action cost.
     * @param actionCost - Action cost object
     * @returns
     * @private
     */
    private static _getActionCostDescription(actionCost: ReloadActionCost): string {
        const parts: string[] = [];
        if (actionCost.full > 0) {
            parts.push(
                game.i18n.format(actionCost.full > 1 ? 'WH40K.Reload.FullActionsMany' : 'WH40K.Reload.FullActionsOne', { count: String(actionCost.full) }),
            );
        }
        if (actionCost.half > 0) {
            parts.push(
                game.i18n.format(actionCost.half > 1 ? 'WH40K.Reload.HalfActionsMany' : 'WH40K.Reload.HalfActionsOne', { count: String(actionCost.half) }),
            );
        }
        const joined = parts.join(' + ');
        return joined === '' ? game.i18n.localize('WH40K.Reload.Free') : joined;
    }

    /**
     * Send reload action to chat.
     * @param actor - The actor performing the reload
     * @param weapon - The weapon being reloaded
     * @param result - Reload result object
     * @returns
     */
    static async sendReloadToChat(actor: WH40KBaseActor, weapon: WH40KItem, result: ReloadResult): Promise<void> {
        const system = this.getWeaponSystem(weapon);
        const templateData = {
            actor: actor,
            weapon: weapon,
            result: result,
            effectiveReloadTime: this.getEffectiveReloadTime(weapon),
            baseReloadTime: system.activeReload,
            hasCustomised: this.hasCustomisedQuality(weapon),
            clipCurrent: system.clip.value,
            clipMax: system.effectiveClipMax,
        };

        // eslint-disable-next-line @typescript-eslint/no-deprecated -- Foundry V14 transition: CHAT_MESSAGE_TYPES still works while CHAT_MESSAGE_STYLES rolls out
        const messageType = CONST.CHAT_MESSAGE_TYPES.OTHER;
        // `_gameSystemId` is derived by the helper from `templateData.actor` (#422).
        await emitChatFromTemplate('systems/wh40k-rpg/templates/chat/reload-action-chat.hbs', templateData, {
            speaker: ChatMessage.getSpeaker({ actor }),
            type: messageType,
            flavor: game.i18n.format('WH40K.Reload.ChatFlavor', { weapon: weapon.name }),
            applyWhispers: true,
        });
    }

    /**
     * Find compatible ammunition in actor inventory.
     * @param actor - The actor
     * @param weapon - The weapon
     * @returns Array of compatible ammunition items
     */
    static findSpareAmmunition(actor: WH40KBaseActor, weapon: WH40KItem): WH40KItem[] {
        const system = this.getWeaponSystem(weapon);
        const weaponType = system.type;
        const currentAmmoUuid = system.loadedAmmo?.uuid ?? '';

        // Find ammunition items compatible with this weapon type that have rounds available
        const compatible = actor.items.filter((item: WH40KItem) => {
            if (item.type !== 'ammunition') return false;
            const ammoSystem = this.getAmmoSystem(item);
            if ((ammoSystem.quantity ?? 0) <= 0) return false;
            const ammoWeaponTypes = ammoSystem.weaponTypes;
            // Universal ammo (empty weaponTypes set) is compatible with all weapons
            if (ammoWeaponTypes.size === 0) return true;
            return ammoWeaponTypes.has(weaponType);
        }) as WH40KItem[];

        // Sort: currently loaded type first, then alphabetical
        compatible.sort((a, b) => {
            if (a.uuid === currentAmmoUuid) return -1;
            if (b.uuid === currentAmmoUuid) return 1;
            return a.name.localeCompare(b.name);
        });

        return compatible;
    }

    /**
     * Why a reload found nothing to draw from (#786): with standard ammunition
     * tracked, a bearer who carries no ammunition at all is told so, rather than
     * that none of it fits.
     */
    static shortfallMessage(actor: WH40KBaseActor | null, weapon: WH40KItem): string {
        const carriesAmmunition = actor?.items.some((item: WH40KItem) => item.type === 'ammunition' && (this.getAmmoSystem(item).quantity ?? 0) > 0) ?? false;
        const shortfall = reloadShortfall({ carriesAmmunition, standardAmmoTracked: WH40KSettings.isStandardAmmoTrackingEnabled() });
        if (shortfall === 'none-carried' && actor !== null) {
            return game.i18n.format('WH40K.Reload.NoAmmunitionCarried', { actor: actor.name, name: weapon.name });
        }
        return game.i18n.format('WH40K.Reload.NoCompatibleAmmo', { name: weapon.name });
    }

    /**
     * Check if actor has spare ammunition available for a weapon.
     * @param actor - The actor
     * @param weapon - The weapon
     * @returns
     */
    static hasSpareAmmunition(actor: WH40KBaseActor, weapon: WH40KItem): boolean {
        return this.findSpareAmmunition(actor, weapon).length > 0;
    }
}
