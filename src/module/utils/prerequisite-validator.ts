/**
 * Prerequisite Validator
 *
 * Validates prerequisites for advancement purchases.
 * Returns validation results with human-readable failure reasons.
 */

import type { Prerequisite } from '../config/game-systems/types.ts';
import { normalizeCharacteristicKey } from '../data/shared/characteristics.ts';
import { originSource } from '../rules/elite-advances.ts';
import type { WH40KSkill, WH40KSkillEntry } from '../types/global.d.ts';
import { getCharacteristicDisplayInfo } from './origin-ui-labels.ts';
import { uuidNameCache } from './uuid-name-cache.ts';

/**
 * An owned item as the prerequisite checks read it: its type and name, and for an
 * origin-path item the compendium document it was created from — `_stats.compendiumSource`,
 * or the older `flags.core.sourceId` stamp.
 */
export interface PrereqItemView {
    type: string;
    name: string;
    _stats?: { compendiumSource?: string | null | undefined } | null | undefined;
    flags?: object | undefined;
}

/**
 * Minimal actor surface the prerequisite checks read — a structural view of the
 * actor Document, so validation is testable without a full Document.
 */
export interface PrereqActorView {
    system: {
        characteristics: Record<string, { total: number } | undefined>;
        skills: Record<string, WH40KSkill | undefined>;
        /** The character's Influence; absent on an actor that has none. */
        influence?: number | undefined;
        /** The character's psychic power; absent on an actor that has none. */
        psy?: { rating?: number | undefined } | undefined;
        /**
         * Insanity and Corruption Points: a number on the character DataModel, `{ value }`
         * on older actor shapes, absent on an actor that tracks none.
         */
        insanity?: number | { value: number } | undefined;
        corruption?: number | { value: number } | undefined;
    };
    items: { some: (predicate: (item: PrereqItemView) => boolean) => boolean };
}

type ValidationResult = {
    valid: boolean;
    unmet: string[];
};

type SinglePrerequisiteResult = {
    valid: boolean;
    reason?: string;
};

type SkillLike = WH40KSkill | WH40KSkillEntry;

/**
 * @typedef {Object} Prerequisite  (see `Prerequisite` in config/game-systems/types.ts)
 * @property {'characteristic'|'skill'|'talent'|'trait'|'influence'|'psyRating'|'origin'|'notOrigin'|'insanity'|'corruption'} type - Type of prerequisite
 * @property {string} key - Characteristic key, skill or talent name, or an origin's compendium UUID
 * @property {number} [value] - Required value (characteristic total, Influence, Psy Rating)
 * @property {number} [max] - Highest value allowed (Insanity, Corruption)
 */

/**
 * @typedef {Object} ValidationResult
 * @property {boolean} valid - Whether all prerequisites are met
 * @property {string[]} unmet - Array of human-readable unmet requirement descriptions
 */

/**
 * Check if actor meets all prerequisites for an advancement
 * @param {Actor} actor - The actor to check
 * @param {Prerequisite[]} prerequisites - Array of prerequisites to check
 * @returns {ValidationResult} Validation result
 */
export function checkPrerequisites(actor: PrereqActorView, prerequisites: Prerequisite[]): ValidationResult {
    if (prerequisites.length === 0) {
        return { valid: true, unmet: [] };
    }

    const unmet: string[] = [];

    for (const prereq of prerequisites) {
        const result = checkSinglePrerequisite(actor, prereq);
        if (!result.valid && result.reason !== undefined) {
            unmet.push(result.reason);
        }
    }

    return {
        valid: unmet.length === 0,
        unmet,
    };
}

/**
 * Check a single prerequisite
 * @param {Actor} actor - The actor to check
 * @param {Prerequisite} prereq - The prerequisite to check
 * @returns {{valid: boolean, reason?: string}}
 */
function checkSinglePrerequisite(actor: PrereqActorView, prereq: Prerequisite): SinglePrerequisiteResult {
    if (prereq.type === 'characteristic') return checkCharacteristicPrereq(actor, prereq);
    if (prereq.type === 'skill') return checkSkillPrereq(actor, prereq);
    if (prereq.type === 'influence') return checkInfluencePrereq(actor, prereq);
    if (prereq.type === 'psyRating') return checkPsyRatingPrereq(actor, prereq);
    if (prereq.type === 'insanity' || prereq.type === 'corruption') return checkCeilingPrereq(actor, prereq.type, prereq);
    if (prereq.type === 'origin' || prereq.type === 'notOrigin') return checkOriginPrereq(actor, prereq);
    if (prereq.type === 'trait') return checkTraitPrereq(actor, prereq);
    return checkTalentPrereq(actor, prereq);
}

/** Trait prerequisite: the character owns a trait of that name (Mechanicus Implants). */
function checkTraitPrereq(actor: PrereqActorView, prereq: Prerequisite): SinglePrerequisiteResult {
    const traitName = prereq.key.toLowerCase();
    if (actor.items.some((item) => item.type === 'trait' && item.name.toLowerCase() === traitName)) return { valid: true };
    return { valid: false, reason: game.i18n.format('WH40K.Advancement.Prereq.TraitMissing', { trait: prereq.key }) };
}

/** Influence prerequisite: the character's Influence is at least `value`. */
function checkInfluencePrereq(actor: PrereqActorView, prereq: Prerequisite): SinglePrerequisiteResult {
    const required = prereq.value ?? 0;
    // An actor type with no Influence field (an NPC) has none.
    const current = typeof actor.system.influence === 'number' && Number.isFinite(actor.system.influence) ? actor.system.influence : 0;
    if (current >= required) return { valid: true };
    return {
        valid: false,
        reason: game.i18n.format('WH40K.Advancement.Prereq.Influence', { required: String(required), current: String(current) }),
    };
}

/** Psy Rating prerequisite: the character's psy rating is at least `value` (a DW Librarian's rank advances). */
function checkPsyRatingPrereq(actor: PrereqActorView, prereq: Prerequisite): SinglePrerequisiteResult {
    const required = prereq.value ?? 0;
    const rating = actor.system.psy?.rating;
    const current = typeof rating === 'number' && Number.isFinite(rating) ? rating : 0;
    if (current >= required) return { valid: true };
    return {
        valid: false,
        reason: game.i18n.format('WH40K.Advancement.Prereq.PsyRating', { required: String(required), current: String(current) }),
    };
}

/** A ceiling prerequisite: the character's Insanity or Corruption Points are at most `max`. */
function checkCeilingPrereq(actor: PrereqActorView, type: 'insanity' | 'corruption', prereq: Prerequisite): SinglePrerequisiteResult {
    const max = prereq.max ?? 0;
    const points = actor.system[type];
    const raw = typeof points === 'number' ? points : points?.value;
    const current = raw !== undefined && Number.isFinite(raw) ? raw : 0;
    if (current <= max) return { valid: true };
    const key = type === 'insanity' ? 'WH40K.Advancement.Prereq.Insanity' : 'WH40K.Advancement.Prereq.Corruption';
    return { valid: false, reason: game.i18n.format(key, { max: String(max), current: String(current) }) };
}

/**
 * Origin prerequisite: the character owns (`origin`) or does not own (`notOrigin`) an
 * origin-path item created from the compendium document `key` names.
 */
function checkOriginPrereq(actor: PrereqActorView, prereq: Prerequisite): SinglePrerequisiteResult {
    const owned = actor.items.some((item) => item.type === 'originPath' && originSource(item) === prereq.key);
    const wanted = prereq.type === 'origin';
    if (owned === wanted) return { valid: true };
    const origin = uuidNameCache.getName(prereq.key);
    return {
        valid: false,
        reason: game.i18n.format(wanted ? 'WH40K.Advancement.Prereq.OriginMissing' : 'WH40K.Advancement.Prereq.OriginExcluded', { origin }),
    };
}

/**
 * Check characteristic prerequisite (e.g., Fellowship 30)
 * @param {Actor} actor
 * @param {Prerequisite} prereq
 * @returns {{valid: boolean, reason?: string}}
 */
function checkCharacteristicPrereq(actor: PrereqActorView, prereq: Prerequisite): SinglePrerequisiteResult {
    const charKey = normalizeCharacteristicKey(prereq.key);
    const characteristic = charKey === null ? undefined : actor.system.characteristics[charKey];

    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- runtime safety: key may be absent despite schema
    if (charKey === null || characteristic === undefined) {
        return {
            valid: false,
            reason: game.i18n.format('WH40K.Notify.Npc.UnknownCharacteristic', { characteristic: prereq.key }),
        };
    }

    const currentValue = characteristic.total;
    const requiredValue = prereq.value ?? 0;

    if (currentValue >= requiredValue) {
        return { valid: true };
    }

    return {
        valid: false,
        reason: game.i18n.format('WH40K.Advancement.Prereq.Characteristic', {
            char: getCharacteristicDisplayInfo(charKey).short,
            required: String(requiredValue),
            current: String(currentValue),
        }),
    };
}

/**
 * Check skill prerequisite (actor must have skill trained)
 * @param {Actor} actor
 * @param {Prerequisite} prereq
 * @returns {{valid: boolean, reason?: string}}
 */
function checkSkillPrereq(actor: PrereqActorView, prereq: Prerequisite): SinglePrerequisiteResult {
    const skillName = prereq.key;
    const requiredLevel = prereq.value === 20 ? 'plus20' : prereq.value === 10 ? 'plus10' : 'trained';

    // Find the skill on the actor
    const skill = findSkill(actor, skillName);

    if (!skill) {
        return {
            valid: false,
            reason: game.i18n.format('WH40K.Advancement.Prereq.SkillMissing', { skill: skillName }),
        };
    }

    // Check training level
    const hasRequired = checkSkillLevel(skill, requiredLevel);

    if (hasRequired) {
        return { valid: true };
    }

    return {
        valid: false,
        reason: game.i18n.format('WH40K.Advancement.Prereq.SkillLevel', {
            skill: skillName,
            level: requiredLevel,
        }),
    };
}

/**
 * Check talent prerequisite (actor must have the talent)
 * @param {Actor} actor
 * @param {Prerequisite} prereq
 * @returns {{valid: boolean, reason?: string}}
 */
function checkTalentPrereq(actor: PrereqActorView, prereq: Prerequisite): SinglePrerequisiteResult {
    const talentName = prereq.key.toLowerCase();

    // Check if actor has the talent as an item
    const hasTalent = actor.items.some((item) => item.type === 'talent' && item.name.toLowerCase() === talentName);

    if (hasTalent) {
        return { valid: true };
    }

    return {
        valid: false,
        reason: game.i18n.format('WH40K.Advancement.Prereq.TalentMissing', { talent: prereq.key }),
    };
}

/**
 * Find a skill on an actor by name
 * Handles both standard skills and specialist skills with entries
 * @param {Actor} actor
 * @param {string} skillName - Skill name, optionally with specialization in parentheses
 * @returns {Object|null} The skill object or null
 */
function findSkill(actor: PrereqActorView, skillName: string): SkillLike | null {
    const skills = actor.system.skills;

    // Parse skill name and optional specialization
    const match = skillName.match(/^(.+?)\s*(?:\((.+)\))?$/);
    if (!match) return null;

    const baseName = ((match[1] as string | undefined) ?? '').trim().toLowerCase();
    const match2 = match[2] as string | undefined;
    const specialization: string | undefined = match2 !== undefined ? match2.trim().toLowerCase() : undefined;

    // Map common skill names to system keys
    const skillKey = getSkillKey(baseName);
    const skill = skills[skillKey];

    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- runtime safety: key may be absent despite schema
    if (skill === undefined) return null;

    // If no specialization needed, return the base skill
    if (specialization === undefined) {
        return skill;
    }

    // For specialist skills, find the entry
    if (skill.entries !== undefined) {
        return (
            skill.entries.find((entry: WH40KSkillEntry) => entry.name.toLowerCase() === specialization || entry.slug.toLowerCase() === specialization) ?? null
        );
    }

    return null;
}

/**
 * Convert skill name to system key
 * @param {string} name - Skill display name
 * @returns {string} System skill key
 */
function getSkillKey(name: string): string {
    // Common mappings
    const mappings: Record<string, string> = {
        'common lore': 'commonLore',
        'scholastic lore': 'scholasticLore',
        'forbidden lore': 'forbiddenLore',
        'speak language': 'speakLanguage',
        'secret tongue': 'secretTongue',
        'trade': 'trade',
        'pilot': 'pilot',
        'drive': 'drive',
        'navigate': 'navigate',
        'awareness': 'awareness',
        'command': 'command',
        'commerce': 'commerce',
        'charm': 'charm',
        'ciphers': 'ciphers',
        'dodge': 'dodge',
        'evaluate': 'evaluate',
        'literacy': 'literacy',
    };

    return mappings[name] ?? name.replace(/\s+/g, '');
}

/**
 * Check if a skill meets the required training level
 * @param {Object} skill - Skill data object
 * @param {string} requiredLevel - 'trained', 'plus10', or 'plus20'
 * @returns {boolean}
 */
function checkSkillLevel(skill: SkillLike, requiredLevel: 'trained' | 'plus10' | 'plus20'): boolean {
    if (requiredLevel === 'plus20') return skill.plus20;
    if (requiredLevel === 'plus10') return skill.plus10 || skill.plus20;
    // 'trained'
    return skill.trained || skill.plus10 || skill.plus20;
}

/**
 * Parse a prerequisite string from CSV format
 * Examples: "Fel 30", "WS 40", "Command"
 * @param {string} prereqString - Raw prerequisite string
 * @returns {Prerequisite|null}
 */
export function parsePrerequisiteString(prereqString: string): Prerequisite | null {
    if (prereqString.trim() === '') {
        return null;
    }

    const trimmed = prereqString.trim();

    // Check for characteristic prerequisite pattern: "Fel 30", "WS 40"
    const charMatch = trimmed.match(/^([A-Za-z]+)\s+(\d+)$/);
    const charMatchG1 = charMatch?.[1];
    const charMatchG2 = charMatch?.[2];
    if (charMatchG1 !== undefined && charMatchG2 !== undefined) {
        return {
            type: 'characteristic',
            key: charMatchG1,
            value: parseInt(charMatchG2, 10),
        };
    }

    // Otherwise assume it's a skill or talent name
    // Could be refined with more context
    return {
        type: 'skill',
        key: trimmed,
    };
}
