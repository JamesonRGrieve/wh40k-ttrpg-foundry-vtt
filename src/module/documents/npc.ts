import { isAuthoredOnCreate, type NpcArmourPatch, resolveArmourEdit } from '../data/actor/npc-armour-edit.ts';
import type NPCData from '../data/actor/npc.ts';
import { characteristicFromAbbrev, characteristicLabel } from '../helpers/characteristic-labels.ts';
import { t } from '../i18n/t.ts';
import type { SkillRollOptions } from '../rolls/action-data.ts';
import { EvasionActionData } from '../rolls/evasion-action-data.ts';
import type { EvasionPromptContext } from '../rolls/evasion-flow.ts';
import { isPlainSkillTest } from '../rolls/opposed-test-flow.ts';
import { openRollPrompt } from '../rolls/roll-prompt.ts';
import { DISPOSITION_ROLL_KEY, type DispositionState } from '../rules/disposition.ts';
import type { EvasionSkill } from '../rules/evasion.ts';
import { printedSpecialisationTest } from '../rules/specialist-skill-test.ts';
import { testedSkillBaseLabel, testedSkillLabel } from '../rules/tested-skill-label.ts';
import { newTokenDisposition } from '../utils/token-disposition.ts';
import { hasAuthoredFootprint, prototypeTokenFootprintUpdate } from '../utils/token-footprint.ts';
import { type SpecialistSkillOption, WH40KBaseActor } from './base-actor.ts';

/** The armour slice of an NPC create payload or update delta. */
interface NpcArmourChange {
    system?: { armour?: NpcArmourPatch };
}

/**
 * Document class for the per-line NPC actor types (`dh2-npc`, `rt-npc`, …).
 * Simplified NPC implementation without the full PC overhead.
 *
 * @extends {WH40KBaseActor}
 */
export class WH40KNPC extends WH40KBaseActor {
    declare system: WH40KBaseActor['system'] & NPCData;

    /* -------------------------------------------- */
    /*  Properties                                  */
    /* -------------------------------------------- */

    /**
     * Get the NPC's faction.
     * @type {string}
     */
    get faction(): string {
        return this.system.faction;
    }

    /** The characteristic the NPC's trained skill row rolls against (#725), else the catalog's. */
    override skillCharacteristicKey(skillKey: string): string {
        return this.system.skillRowCharacteristic(skillKey);
    }

    /** An NPC stores only the skills it has, so the line's catalog says which are specialist (#815). */
    override get specialistSkillOptions(): SpecialistSkillOption[] {
        return this.system.specialistSkills
            .map(({ key, label, char }) => ({ key, label, characteristic: char }))
            .sort((a, b) => a.label.localeCompare(b.label));
    }

    /** Write the specialisation onto the stat block (#815): an NPC's skills live under `trainedSkills`. */
    override async addSpecialitySkill(skill: string, speciality: string): Promise<void> {
        if (!(await this.system.addSpecialisation(skill, speciality))) ui.notifications.warn(t('WH40K.Notify.Actor.SpecialityExists'));
    }

    /**
     * Get the NPC's subfaction.
     * @type {string}
     */
    get subfaction(): string {
        return this.system.subfaction;
    }

    /**
     * Get the NPC's type (troop, elite, etc.).
     * @type {string}
     */
    get npcType(): string {
        return this.system.type;
    }

    /**
     * Get the NPC's role (bruiser, sniper, etc.).
     * @type {string}
     */
    get role(): string {
        return this.system.role;
    }

    /**
     * Get the NPC's threat level.
     * @type {number}
     */
    get threatLevel(): number {
        return this.system.threatLevel;
    }

    /**
     * Check if this NPC is in horde mode.
     * @type {boolean}
     */
    get isHordeMode(): boolean {
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- horde may be undefined per noUncheckedIndexedAccess; ?? false guard is intentional
        return this.system.horde?.enabled ?? false;
    }

    /**
     * Check if this NPC type supports horde mode.
     * @type {boolean}
     */
    get isHordeType(): boolean {
        return this.system.isHorde;
    }

    /* -------------------------------------------- */
    /*  Lifecycle                                   */
    /* -------------------------------------------- */

    /** @inheritDoc */
    protected override async _preCreate(data: never, options: never, user: User.Internal.Implementation): Promise<boolean | undefined> {
        await super._preCreate(data, options, user);
        // eslint-disable-next-line no-restricted-syntax -- boundary: _preCreate data param is typed as never; cast to Record is necessary to access fields
        const createData = data as Record<string, unknown>;

        // eslint-disable-next-line no-restricted-syntax -- boundary: createData['system'] is untyped from _preCreate; cast is necessary
        const systemData = createData['system'] as Record<string, unknown> | undefined;

        // Configure token defaults for NPC V2
        // eslint-disable-next-line no-restricted-syntax -- boundary: token init data passed to updateSource; Record<string, unknown> is the correct boundary type
        const initData: Record<string, unknown> = {
            'prototypeToken.bar1': { attribute: 'wounds' },
            'prototypeToken.displayName': CONST.TOKEN_DISPLAY_MODES.OWNER_HOVER,
            'prototypeToken.displayBars': CONST.TOKEN_DISPLAY_MODES.OWNER_HOVER,
            'prototypeToken.disposition': newTokenDisposition(data, CONST.TOKEN_DISPOSITIONS.HOSTILE),
            'prototypeToken.name': createData['name'],
            // Footprint from the shared size ladder, so a compendium-imported
            // Hulking NPC arrives 2x2 without its sheet ever being opened (#501).
            // An explicitly authored footprint wins — the ladder is the default,
            // not an override.
            ...(hasAuthoredFootprint(createData) ? {} : prototypeTokenFootprintUpdate(systemData?.['size'])),
        };

        // If horde type, show magnitude instead of wounds
        if (systemData !== undefined && (systemData['type'] === 'horde' || systemData['type'] === 'swarm')) {
            initData['prototypeToken.bar1'] = { attribute: 'horde.magnitude' };
        }

        // Explicit non-zero armour at creation is authored: keep it rather than
        // letting the Toughness + worn-item derivation overwrite it on prepare.
        const armourCreate: NpcArmourChange = data;
        if (isAuthoredOnCreate(armourCreate.system?.armour)) initData['system.armour.authored'] = true;

        this.updateSource(initData);
        return undefined;
    }

    /**
     * Mark a GM armour edit as authored, and drop a sheet save's echo of the
     * derived armour it displays, so neither is lost to — nor freezes — the
     * Toughness + worn-item derivation (see npc-armour-edit.ts).
     * @param {never} changed  The candidate update (typed `never` by the framework).
     * @param {never} options  Update options.
     * @param {never} user  The requesting user.
     * @returns {Promise<boolean | undefined>}  `false` aborts the update.
     */
    protected override async _preUpdate(changed: never, options: never, user: never): Promise<boolean | undefined> {
        const allowed = await super._preUpdate(changed, options, user);
        if (allowed === false) return false;

        const delta: NpcArmourChange = changed;
        const patch = delta.system?.armour;
        if (patch === undefined || delta.system === undefined) return undefined;
        const resolved = resolveArmourEdit(patch, this.system.armour);
        if (resolved === null) delete delta.system.armour;
        else delta.system.armour = resolved;
        return undefined;
    }

    /* -------------------------------------------- */
    /*  Talent Helpers                              */
    /* -------------------------------------------- */

    hasTalent(talent: string): boolean {
        return this.items.filter((i) => i.type === 'talent').find((item) => item.name === talent) !== undefined;
    }

    hasTalentFuzzyWords(words: string[]): boolean {
        return (
            this.items
                .filter((i) => i.type === 'talent')
                .find((item) => {
                    for (const word of words) {
                        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- item.name may be null per noUncheckedIndexedAccess; ?? guard is intentional
                        if (!(item.name ?? '').includes(word)) return false;
                    }
                    return true;
                }) !== undefined
        );
    }

    /** This NPC's Disposition on its line's scale, its rule set and (DH2) its Personality — #73. */
    override get dispositionState(): DispositionState {
        const model = this.system.dispositionModel;
        return { value: this.system.disposition.value, model, personality: model.model === 'characteristic' ? this.system.disposition.personality : null };
    }

    /* -------------------------------------------- */
    /*  Roll Methods                                */
    /* -------------------------------------------- */

    /**
     * Test this NPC's Disposition (DH2): a d100 against the value,
     * "just as with other characteristics", through the standard roll dialog.
     * Success means the NPC decides in the Acolytes' favour. Only a line whose
     * Disposition is a characteristic tests it.
     */
    rollDisposition(): void {
        const { value, model } = this.dispositionState;
        if (!model.testable) return;
        const label = game.i18n.localize('WH40K.Disposition.Label');
        const simpleSkillData = this._buildSimpleSkillRoll({
            key: DISPOSITION_ROLL_KEY,
            type: 'characteristic',
            label: game.i18n.format('WH40K.Roll.TestLabel', { name: label }),
            target: value,
        });
        simpleSkillData.rollData.baseLabel = label;
        openRollPrompt(simpleSkillData);
    }

    /**
     * Roll a characteristic test for this NPC.
     * @param {string} characteristicKey - The characteristic key (e.g., "weaponSkill").
     * @param {string} [flavor] - Optional flavor text.
     * @returns {Promise<Roll>}
     */
    override rollCharacteristic(characteristicKey: string, flavor?: string): void {
        const char = this.system.characteristics[characteristicKey];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- guard for noUncheckedIndexedAccess; char may be undefined at runtime
        if (char === undefined) {
            ui.notifications.warn(game.i18n.format('WH40K.Notify.Npc.UnknownCharacteristic', { characteristic: characteristicKey }));
            return;
        }

        const simpleSkillData = this._buildSimpleSkillRoll({
            key: characteristicKey,
            type: 'characteristic',
            label: game.i18n.format('WH40K.Roll.TestLabel', { name: char.label }),
            target: char.total,
            nameOverride: flavor !== undefined && flavor !== '' ? flavor : undefined,
            opposable: true,
        });
        openRollPrompt(simpleSkillData);
    }

    /**
     * Roll a simple weapon attack for this NPC.
     * @param {number} weaponIndex - Index of the weapon in the simple weapons array.
     * @returns {Promise<Roll>}
     */
    rollSimpleWeapon(weaponIndex: number): void {
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- weapons.simple may be undefined per noUncheckedIndexedAccess
        const weapons = this.system.weapons?.simple ?? [];
        const weapon = weapons[weaponIndex];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- guard for noUncheckedIndexedAccess; weapon may be undefined at runtime
        if (weapon === undefined) {
            ui.notifications.warn(game.i18n.format('WH40K.Notify.Npc.NoWeaponAtIndex', { index: String(weaponIndex) }));
            return;
        }

        // Determine attack characteristic
        const attackCharKey = weapon.class === 'melee' ? 'weaponSkill' : 'ballisticSkill';
        const char = this.system.characteristics[attackCharKey];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- guard for noUncheckedIndexedAccess; char may be undefined at runtime
        if (char === undefined) return;

        const simpleSkillData = this._buildSimpleSkillRoll({
            key: attackCharKey,
            type: 'simpleWeapon',
            label: game.i18n.format('WH40K.Roll.AttackLabel', { name: weapon.name }),
            target: char.total,
        });
        openRollPrompt(simpleSkillData);
    }

    /**
     * Roll an embedded item (weapon, psychic power, etc.).
     * NPCs skip equipped checks since they're GM-controlled.
     * @param {string} itemId - The embedded item ID.
     * @returns {Promise}
     */
    override async rollItem(itemId: string): Promise<void> {
        const item = this.items.get(itemId);
        if (item === undefined) return;
        // NPCs share the PC weapon/psychic/default-vocalize dispatch but skip the equipped check (GM-controlled).
        await this._dispatchItemRoll(item, { enforceEquipped: false });
    }

    /**
     * Roll a skill test for this NPC.
     * @param {string} skillName - The skill key (e.g., "awareness", "dodge").
     * @param {string | number} [speciality] - A specialisation: its stored position (what a
     *   specialist row's roll button sends) or its name. One the NPC has rolls that entry's
     *   target and rank (#725); a name it lacks rolls the skill and titles the test.
     * @param {SkillRollOptions} [options] - Route the test through an action subclass (an evasion, #414).
     * @returns {Promise<Roll>}
     */
    rollSkill(skillName: string, speciality?: string | number, options: SkillRollOptions = {}): void {
        const skill = this.system.trainedSkills[skillName];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- skill may be undefined per noUncheckedIndexedAccess; optional chain is intentional
        const skillLabel = skill?.name !== undefined && skill.name !== '' ? skill.name : skillName;
        const skillTarget = this.system.getSkillTarget(skillName);

        const entry = this.system.skillEntryTest(skillName, options.specialisation ?? speciality);
        const test = entry === undefined ? undefined : printedSpecialisationTest(skillLabel, skillTarget, entry, entry.name);
        const title = typeof speciality === 'string' && speciality !== '' ? speciality : undefined;

        const simpleSkillData = this._buildSimpleSkillRoll({
            key: skillName,
            type: 'skill',
            label: options.label ?? game.i18n.format('WH40K.Roll.TestLabel', { name: test?.label ?? skillLabel }),
            target: test?.target ?? skillTarget,
            // The entry's own rank, so the dialog does not read the skill's and halve a trained row (#225).
            ...(test === undefined ? { nameOverride: title } : { skillRank: test.skillRank }),
            skillSpecialisation: options.specialisation ?? title,
            instance: options.instance,
            // A test made for a purpose (an evasion, an opponent's answer) is not made opposed (#787).
            opposable: isPlainSkillTest(options),
            sourcedModifiers: options.sourcedModifiers,
            // A test titled after something else (a vehicle's trait test) names the skill it rolled (#677).
            tested: options.label === undefined ? undefined : this.#testedSkill(skillName, skillLabel, options.specialisation ?? null, entry),
        });
        openRollPrompt(simpleSkillData);
    }

    /**
     * What a test titled after something else rolled (#677): the skill, the
     * specialisation the rule names, whether the NPC lacks it, and the base row's provenance.
     * @param key  The skill key.
     * @param skillLabel  Its display name.
     * @param specialisation  The specialisation the rule names, or null.
     * @param entry  The NPC's entry for that specialisation, when it has one and rolled it.
     */
    #testedSkill(
        key: string,
        skillLabel: string,
        specialisation: string | null,
        entry: { rank: number; characteristic: string } | undefined,
    ): { skill: string; baseLabel: string } {
        const format = (k: string, data: Record<string, string>): string => game.i18n.format(k, data);
        // An NPC lists only the skills it has, so a rule's skill may be missing (rank 0, untrained).
        const untrained = (entry?.rank ?? this.system.skillDisplay(key).rank) === 0;
        const tested = testedSkillLabel({ skill: skillLabel, specialisation, untrained }, format);
        // The characteristic the target was computed on, never a blank stored one (#725).
        const characteristicKey = entry?.characteristic ?? this.system.skillRowCharacteristic(key);
        const characteristic = characteristicLabel(characteristicFromAbbrev(characteristicKey) ?? characteristicKey);
        return { skill: tested, baseLabel: testedSkillBaseLabel(characteristic, tested, format) };
    }

    /**
     * Roll this NPC's Dodge or Parry against the attack a prompt names (#414).
     * @param {EvasionPromptContext} prompt  The attack being evaded.
     * @param {EvasionSkill} skill  The evasion skill.
     */
    async rollEvasionTest(prompt: EvasionPromptContext, skill: EvasionSkill): Promise<void> {
        this.rollSkill(skill, undefined, { instance: await EvasionActionData.forActor(this, prompt, skill) });
    }

    /* -------------------------------------------- */
    /*  Damage Methods                              */
    /* -------------------------------------------- */

    /**
     * Apply damage to this NPC.
     * For horde-type NPCs, this reduces magnitude instead of wounds.
     * @param {number} amount - Amount of damage to apply.
     * @param {string} [location] - Hit location (for location-based armour).
     * @param {Object} [options] - Additional options.
     * @param {boolean} [options.ignoreArmour=false] - Whether to ignore armour.
     * @param {boolean} [options.ignoreToughness=false] - Whether to ignore toughness bonus.
     * @returns {Promise<Actor>}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: options is an untyped caller-supplied map; Record<string, unknown> is the correct boundary type
    async applyDamage(amount: number, location: string | number = 'body', options: Record<string, unknown> = {}): Promise<unknown> {
        // Modules written for any system pass a multiplier second, and a negative amount to heal.
        if (typeof location === 'number') return this.#changeWounds(Math.trunc(amount * location));
        const { ignoreArmour = false, ignoreToughness = false } = options;

        // Mark actor as hit this round (for Good armour bonus tracking)
        await this.setFlag('wh40k-rpg' as never, 'hitThisRound' as never, true as never);

        // Calculate damage reduction
        let reduction = 0;

        // eslint-disable-next-line @typescript-eslint/strict-boolean-expressions -- ignoreArmour is typed as unknown from options destructuring; boolean coercion is intentional
        if (!ignoreArmour) {
            reduction += this.system.getArmourForLocation(location);
        }

        // eslint-disable-next-line @typescript-eslint/strict-boolean-expressions -- ignoreToughness is typed as unknown from options destructuring; boolean coercion is intentional
        if (!ignoreToughness) {
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- toughness.bonus may be undefined per noUncheckedIndexedAccess; ?? 0 guard is intentional
            reduction += this.system.characteristics.toughness?.bonus ?? 0;
        }

        const finalDamage = Math.max(0, amount - reduction);

        // For horde-type NPCs, apply to magnitude
        if (this.isHordeMode) {
            return this.applyMagnitudeDamage(finalDamage, location);
        }

        // For regular NPCs, apply to wounds
        const newWounds = Math.max(0, this.system.wounds.value - finalDamage);
        const critical = newWounds === 0 ? this.system.wounds.critical + (this.system.wounds.value - newWounds) : this.system.wounds.critical;

        return this.update({
            'system.wounds.value': newWounds,
            'system.wounds.critical': critical,
        });
    }

    /**
     * Take wounds with no armour or Toughness, or heal them when negative.
     * @param amount  The wounds lost.
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: Document#update resolves to an opaque value; unknown matches this class's other wound methods
    async #changeWounds(amount: number): Promise<unknown> {
        if (this.isHordeMode) return amount < 0 ? this.restoreMagnitude(-amount) : this.applyMagnitudeDamage(amount);
        if (amount < 0) return this.healWounds(-amount);
        const { value, critical } = this.system.wounds;
        const excess = Math.max(0, amount - value);
        return this.update({ 'system.wounds.value': Math.max(0, value - amount), 'system.wounds.critical': critical + excess });
    }

    /**
     * Heal wounds on this NPC.
     * @param {number} amount - Amount of wounds to heal.
     * @returns {Promise<Actor>}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: update() return type is opaque; unknown is the correct boundary type for this utility method
    healWounds(amount: number): unknown {
        const newWounds = Math.min(this.system.wounds.max, this.system.wounds.value + amount);
        return this.update({ 'system.wounds.value': newWounds });
    }

    /* -------------------------------------------- */
    /*  Threat Scaling Methods                      */
    /* -------------------------------------------- */

    /**
     * Scale this NPC's stats to a new threat level.
     * @param {number} newThreatLevel - The new threat level (1-30).
     * @returns {Promise<Actor>}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: delegates to adjustStatsByPercent which returns Promise<void>; unknown is the utility method boundary type
    scaleToThreat(newThreatLevel: number): unknown {
        const currentThreat = this.threatLevel;
        const diff = newThreatLevel - currentThreat;

        // Calculate scaling factor
        const scaleFactor = 1 + diff * 0.05; // 5% per threat level

        return this.adjustStatsByPercent(scaleFactor);
    }

    /**
     * Adjust all stats by a percentage.
     * @param {number} factor - The scaling factor (e.g., 1.2 for +20%, 0.8 for -20%).
     * @returns {Promise<Actor>}
     */
    async adjustStatsByPercent(factor: number): Promise<void> {
        // eslint-disable-next-line no-restricted-syntax -- boundary: updates passed to actor.update(); Record<string, unknown> is the correct boundary type
        const updates: Record<string, unknown> = {};

        // Scale characteristics
        for (const [key, char] of Object.entries(this.system.characteristics)) {
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- char.base may be undefined per noUncheckedIndexedAccess; ?? 0 guard is intentional
            const newBase = Math.round((char.base ?? 0) * factor);
            updates[`system.characteristics.${key}.base`] = Math.max(1, Math.min(99, newBase));
        }

        // Scale wounds
        const newWoundsMax = Math.round(this.system.wounds.max * factor);
        updates['system.wounds.max'] = Math.max(1, newWoundsMax);
        updates['system.wounds.value'] = Math.max(1, newWoundsMax);

        // Update threat level based on factor
        const newThreat = Math.round(this.threatLevel * factor);
        updates['system.threatLevel'] = Math.max(1, Math.min(30, newThreat));

        // Scale armour
        if (this.system.armour.mode === 'simple') {
            const newArmour = Math.round(this.system.armour.total * factor);
            updates['system.armour.total'] = Math.max(0, newArmour);
        } else {
            for (const [loc, value] of Object.entries(this.system.armour.locations)) {
                const newArmour = Math.round(value * factor);
                updates[`system.armour.locations.${loc}`] = Math.max(0, newArmour);
            }
        }

        // Scale horde magnitude if enabled
        if (this.isHordeMode) {
            const newMag = Math.round(this.system.horde.magnitude.max * factor);
            updates['system.horde.magnitude.max'] = Math.max(1, newMag);
            updates['system.horde.magnitude.current'] = Math.max(1, newMag);
        }

        await this.update(updates);
    }

    /**
     * Convert a horde to a single enemy when magnitude drops too low.
     * Disables horde mode and adjusts stats.
     * @returns {Promise<Actor>}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: update() return type is opaque; unknown is the correct boundary type for this utility method
    convertToSingleEnemy(): unknown {
        if (!this.isHordeMode) return this;

        return this.update({
            'system.horde.enabled': false,
            'system.type': this.system.type === 'swarm' ? 'creature' : 'elite',
        });
    }

    /* -------------------------------------------- */
    /*  Utility Methods                             */
    /* -------------------------------------------- */

    /**
     * Duplicate this NPC with optional modifications.
     * @param {Object} [options] - Duplication options.
     * @param {string} [options.name] - New name for the duplicate.
     * @param {boolean} [options.randomize] - Whether to randomize stats slightly.
     * @returns {Promise<Actor>} The created duplicate.
     */
    /* eslint-disable no-restricted-syntax -- boundary: options and data are untyped caller-supplied maps; Actor.create accepts Actor.CreateData cast from unknown */
    duplicate(options: Record<string, unknown> = {}): unknown {
        const data = this.toObject() as Record<string, unknown>;

        // Modify name
        if (typeof options['name'] === 'string' && options['name'] !== '') {
            data['name'] = options['name'];
        } else {
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- this.name is a Foundry document property that may be null; ?? guard is necessary
            data['name'] = `${this.name ?? ''} (Copy)`;
        }

        // Randomize stats slightly if requested
        if (options['randomize'] === true) {
            const systemData = data['system'] as Record<string, unknown> | undefined;
            const characteristics = systemData?.['characteristics'] as Record<string, Record<string, number>> | undefined;
            if (characteristics !== undefined) {
                for (const key of Object.keys(characteristics)) {
                    const variance = Math.floor(Math.random() * 11) - 5; // -5 to +5
                    const entry = characteristics[key];
                    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- guard for noUncheckedIndexedAccess; entry may be undefined at runtime
                    if (entry !== undefined) {
                        entry['base'] = Math.max(1, Math.min(99, (entry['base'] ?? 0) + variance));
                    }
                }
            }
        }

        // Clear the ID to create a new actor
        delete data['_id'];

        return Actor.create(data as unknown as Actor.CreateData);
    }
    /* eslint-enable no-restricted-syntax */

    /**
     * Export this NPC as a stat block string.
     * @returns {string} Formatted stat block.
     */
    exportStatBlock(): string {
        const s = this.system;
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition, no-restricted-syntax -- this.name is a Foundry document property that may be null; boundary: ?? guard is necessary
        let block = `=== ${this.name ?? ''} ===\n`;
        block += `${s.typeLabel} | Threat ${s.threatLevel} | ${s.roleLabel}\n`;
        if (s.faction !== '') block += `Faction: ${s.faction}\n`;
        block += `\n`;

        // Characteristics
        block += `--- Characteristics ---\n`;
        for (const [, char] of Object.entries(s.characteristics)) {
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- char.unnatural may be undefined per noUncheckedIndexedAccess; ?? 0 guard is intentional
            const unnat = (char.unnatural ?? 0) >= 2 ? ` (×${char.unnatural})` : '';
            block += `${char.short}: ${char.total}${unnat}\n`;
        }
        block += `\n`;

        // Combat
        block += `--- Combat ---\n`;
        block += `Wounds: ${s.wounds.value}/${s.wounds.max}\n`;
        block += `Armour: ${s.armour.mode === 'simple' ? s.armour.total : 'By Location'}\n`;
        block += `Movement: ${s.movement.half}/${s.movement.full}/${s.movement.charge}/${s.movement.run}\n`;
        block += `\n`;

        // Skills
        if (Object.keys(s.trainedSkills).length > 0) {
            block += `--- Skills ---\n`;
            for (const [key, skill] of Object.entries(s.trainedSkills)) {
                const level = skill.plus20 ? '+20' : skill.plus10 ? '+10' : '';
                // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- skill.name may be undefined per noUncheckedIndexedAccess; check is intentional
                block += `${skill.name !== undefined && skill.name !== '' ? skill.name : key}${level}: ${s.getSkillTarget(key)}\n`;
            }
            block += `\n`;
        }

        // Weapons
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- weapons.simple may be undefined per noUncheckedIndexedAccess; ?? 0 guard is intentional
        if ((s.weapons.simple?.length ?? 0) > 0) {
            block += `--- Weapons ---\n`;
            for (const w of s.weapons.simple) {
                block += `${w.name}: ${w.damage}, Pen ${w.pen}`;
                if (w.range !== 'Melee') block += `, ${w.range}, RoF ${w.rof}`;
                // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- w.special may be undefined per noUncheckedIndexedAccess; check is intentional
                if (w.special !== '' && w.special !== undefined) block += ` [${w.special}]`;
                block += `\n`;
            }
            block += `\n`;
        }

        // Talents & Traits
        const talents = this.items.filter((i) => i.type === 'talent');
        const traits = this.items.filter((i) => i.type === 'trait');

        if (talents.length > 0) {
            block += `--- Talents ---\n`;
            block += `${talents.map((item) => item.name).join(', ')}\n\n`;
        }

        if (traits.length > 0) {
            block += `--- Traits ---\n`;
            block += `${traits.map((item) => item.name).join(', ')}\n\n`;
        }

        // Special Abilities
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- specialAbilities may be undefined per noUncheckedIndexedAccess; check is intentional
        if (s.specialAbilities !== '' && s.specialAbilities !== undefined) {
            block += `--- Special Abilities ---\n`;
            // Strip HTML tags for plain text export
            block += `${s.specialAbilities.replace(/<[^>]*>/g, '')}\n`;
        }

        return block;
    }

    /* -------------------------------------------- */
    /*  Horde Methods                               */
    /* -------------------------------------------- */

    /**
     * Apply magnitude damage to this NPC (if in horde mode).
     * Delegates to the data model.
     * @param {number} amount - Amount of magnitude to reduce.
     * @param {string} [source] - Source of the damage.
     * @returns {Promise<Actor>}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: applyMagnitudeDamage return type is opaque system extension; unknown is the correct boundary type
    applyMagnitudeDamage(amount: number, source = ''): unknown {
        if (typeof this.system.applyMagnitudeDamage === 'function') {
            return this.system.applyMagnitudeDamage(amount, source);
        }
        return this;
    }

    /**
     * Restore magnitude to this NPC (if in horde mode).
     * Delegates to the data model.
     * @param {number} amount - Amount of magnitude to restore.
     * @param {string} [source] - Source of the restoration.
     * @returns {Promise<Actor>}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: restoreMagnitude return type is opaque system extension; unknown is the correct boundary type
    restoreMagnitude(amount: number, source = ''): unknown {
        if (typeof this.system.restoreMagnitude === 'function') {
            return this.system.restoreMagnitude(amount, source);
        }
        return this;
    }

    /**
     * Toggle horde mode on/off.
     * Delegates to the data model.
     * @returns {Promise<Actor>}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: toggleHordeMode return type is opaque system extension; unknown is the correct boundary type
    toggleHordeMode(): unknown {
        if (typeof this.system.toggleHordeMode === 'function') {
            return this.system.toggleHordeMode();
        }
        return this;
    }
}
