/**
 * Advancement Dialog
 *
 * Interactive dialog for purchasing character advancements using XP.
 * Supports characteristic advances, skills, and talents based on career.
 */

import { careerAdvancementIndexReady } from '../../config/advancements/career-advancement-cache.ts';
import { getCareerAdvancements, getCareerKeyFromName, getNextCharacteristicCost, TIER_ORDER } from '../../config/advancements/index.ts';
import { AptitudeBasedSystemConfig } from '../../config/game-systems/aptitude-based-system-config.ts';
import type { BaseSystemConfig } from '../../config/game-systems/base-system-config.ts';
import { CareerBasedSystemConfig, type CareerBranchChoice } from '../../config/game-systems/career-based-system-config.ts';
import { SystemConfigRegistry } from '../../config/game-systems/index.ts';
import type { AdvanceOption, Prerequisite } from '../../config/game-systems/types.ts';
import type { WH40KBaseActor } from '../../documents/base-actor.ts';
import type { WH40KItem } from '../../documents/item.ts';
import { characteristicLabel } from '../../helpers/characteristic-labels.ts';
import { SkillKeyHelper } from '../../helpers/skill-key-helper.ts';
import { t as localizeKey } from '../../i18n/t.ts';
import { MISSED_RANK_SURCHARGE } from '../../rules/career-rank.ts';
import { eliteCharge, eliteEntries, grantedEliteSources, type LineOriginEntry, lineHasEliteAdvances, ownedEliteSources } from '../../rules/elite-advances.ts';
import {
    type PrerequisiteActorView,
    type PrerequisiteLabels,
    prerequisiteLabels,
    toStructuredPrerequisites,
    unmetPrerequisites,
} from '../../rules/prerequisites.ts';
import { grantsPsychicPowers, psykerUnlockHint } from '../../rules/psyker-unlock.ts';
import { getSpecializationsForSkill } from '../../rules/skill-pack-index.ts';
import { psychicPowerCharge, psychicPowerXpCost, psyRatingStepCost } from '../../rules/xp-costs.ts';
import { capitalize } from '../../utils/format.ts';
import { normalizeGameLineKey, systemForLine } from '../../utils/item-variant-utils.ts';
import { isLineBookPack, isLineOriginPack, packsLineFirst, uniqueByName } from '../../utils/line-packs.ts';
import { checkPrerequisites } from '../../utils/prerequisite-validator.ts';
import { composeSpecializationName } from '../../utils/specialization-name.ts';
import { uuidNameCache } from '../../utils/uuid-name-cache.ts';
import { assertWithinBudget, authorizeXPSpend, canAfford, getAvailableXP } from '../../utils/xp-transaction.ts';
import type { ApplicationV2Ctor, DialogV2Like } from '../api/application-types.ts';
import ConfirmationDialog from './confirmation-dialog.ts';

/** A document whose sheet the advancement dialog opens (a compendium talent, power or elite advance). */
interface SheetDocument {
    readonly sheet?: { readonly render: (options: { force: boolean }) => Promise<object> } | null;
}

/** Open a document's sheet. */
function openSheet(doc: object): void {
    void (doc as SheetDocument).sheet?.render({ force: true });
}

const { ApplicationV2, HandlebarsApplicationMixin } =
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry global `foundry.applications` has no shipped type for the v2 api namespace
    (foundry.applications as unknown as { api: { ApplicationV2: ApplicationV2Ctor; HandlebarsApplicationMixin: <T extends ApplicationV2Ctor>(base: T) => T } })
        .api;

// eslint-disable-next-line no-restricted-syntax -- boundary: foundry.applications is untyped V14 API; double-cast is the only way to extract DialogV2
const dialogV2 = (foundry.applications as unknown as { api: { DialogV2: DialogV2Like } }).api.DialogV2;

/** The langpack wording of unmet prerequisite chips (read when rendered, so the language is loaded). */
const PREREQUISITE_LABELS = (): PrerequisiteLabels => prerequisiteLabels(localizeKey, characteristicLabel);

interface AdvancementActorCharacteristic {
    advance?: number;
    advances?: number;
    total?: number;
    cost?: number;
}

interface AdvancementActorSkillEntry {
    name?: string;
    slug?: string;
    specialization?: string;
    rank?: number;
    advance?: number;
    cost?: number;
    trained?: boolean;
}

/** A skill's or specialisation's rank: its derived rank, its bought advances, or 1 when merely trained (an origin grant). */
function rankOf(skill: AdvancementActorSkillEntry | AdvancementActorSkill): number {
    return Math.max(skill.rank ?? 0, skill.advance ?? 0, skill.trained === true ? 1 : 0);
}

interface AdvancementActorSkill {
    label?: string;
    rank?: number;
    advance?: number;
    cost?: number;
    trained?: boolean;
    entries?: AdvancementActorSkillEntry[];
}

interface AdvancementActorSystem {
    gameSystem?: string;
    originPath?: { career?: string };
    careerBranches?: string[];
    alternativeCareers?: Array<{ identifier: string; rank: number }>;
    experience?: { total?: number; used?: number };
    psy?: { rating?: number };
    characteristics?: Record<string, AdvancementActorCharacteristic>;
    skills?: Record<string, AdvancementActorSkill>;
}

/**
 * An actor stat a prerequisite threshold reads (#675): the character DataModel stores
 * Corruption / Insanity / Infamy / rank as numbers, older actor shapes as `{ value }`.
 */
/** The index fields the dialog reads off the line's origin-path documents (#684). */
const LINE_ORIGIN_FIELDS = [
    'system.step',
    'system.gameSystem',
    'system.gameSystems',
    'system.grantsPsychicPowers',
    'system.xpCost',
    'system.prerequisites',
    'system.description.value',
] as const;

/** An owned talent's specialisation, '' when it has none. */
// eslint-disable-next-line no-restricted-syntax -- boundary: item.system is the Item system union; only talents carry `specialization`
function specializationOf(system: unknown): string {
    if (system === null || typeof system !== 'object' || !('specialization' in system)) return '';
    return typeof system.specialization === 'string' ? system.specialization : '';
}

// eslint-disable-next-line no-restricted-syntax -- boundary: the stat comes off the actor's system union, whose members type it differently; narrowed here
function numericStat(value: unknown): number {
    if (typeof value === 'number') return value;
    if (value !== null && typeof value === 'object' && 'value' in value && typeof value.value === 'number') return value.value;
    return 0;
}

interface AdvancementMatchInfo {
    matches: number;
    matched: string[];
    unmatched: string[];
    all: string[];
}

interface PreparedAdvance {
    id: string;
    index: number;
    name: string;
    displayName: string;
    type: 'skill' | 'talent';
    cost: number;
    specialization: string | null;
    /** The rank an Alternate Rank replaced, when this is bought from it as an Elite Advance; null otherwise. */
    missedRank: number | null;
    prerequisites: Prerequisite[];
    prereqDisplay: string[];
    owned: boolean;
    canPurchase: boolean;
    cantAfford: boolean;
    blocked: boolean;
    recentlyPurchased: boolean;
}

/**
 * Canonical slug for a skill specialisation (#498).
 *
 * ONE definition, used both to store a purchased specialisation's `slug` and to
 * dedup against existing ones — previously the store used
 * `toLowerCase().replace(/\s+/g,'-')` while the dedup compared raw lower-cased
 * names, so the two could disagree and let a near-miss through.
 *
 * Punctuation is folded, not just whitespace, so "High Gothic", "high-gothic" and
 * "High  Gothic" collapse to one identity — the roll engine matches on name OR
 * slug, so anything that differs only in shape is the same skill to it and must
 * not become a second paid track.
 */
function specializationSlug(value: string): string {
    return value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

interface PreparedSkillAdvance {
    id: string;
    index?: number;
    name: string;
    displayName: string;
    type: 'skill';
    skillKey: string;
    /**
     * The skill's plain display label, carried as DATA (#498).
     *
     * The purchase path used to recover it by string-replacing a decoration off
     * `name`, so localising or rewording that label silently corrupted the skill
     * name in notifications and purchase records. Carry it instead of re-deriving
     * it. (The decoration itself is gone too — the skill now has one plain row.)
     */
    skillLabel?: string;
    cost: number | null;
    specialization?: string;
    currentRank: number;
    currentLabel: string;
    nextLabel: string | null;
    owned: boolean;
    canPurchase: boolean;
    cantAfford: boolean;
    blocked: boolean;
    aptitudeMatch: AdvancementMatchInfo | null;
}

interface PreparedTalentAdvance {
    id: string;
    index?: number;
    uuid: string;
    name: string;
    displayName: string;
    type: 'talent';
    kind: 'specialist' | 'stackable' | 'single';
    tier: number;
    cost: number | null;
    owned: boolean;
    ownedSpecs?: string[];
    currentRank?: number;
    canPurchase: boolean;
    cantAfford: boolean;
    blocked: boolean;
    /** True when blocked specifically because no lower-tier talent is owned. */
    tierLocked: boolean;
    prereqDisplay: string[];
    aptitudeMatch: AdvancementMatchInfo | null;
}

interface PreparedPsychicPower {
    id: string;
    index?: number;
    uuid: string;
    name: string;
    displayName: string;
    discipline: string;
    disciplineLabel: string;
    prCost: number;
    cost: number;
    owned: boolean;
    canPurchase: boolean;
    cantAfford: boolean;
    blocked: boolean;
    /** True when one or more tree-path prerequisite powers are not owned. */
    prereqMissing: boolean;
    /** Display names of unmet prerequisites (PR gate + missing tree powers). */
    prereqDisplay: string[];
}

interface PreparedPsychicPanel {
    psyAdvance: {
        currentRating: number;
        nextRating: number;
        cost: number | null;
        canPurchase: boolean;
        cantAfford: boolean;
        maxed: boolean;
        /** Whether to offer the PR advance — only once the actor is a psyker (PR ≥ 1).
         *  A non-psyker's PR 1 comes free with the Psyker elite advance, not as a buy. */
        offered: boolean;
    };
    disciplines: Array<{
        label: string;
        items: PreparedPsychicPower[];
        tiers: Array<{ prCost: number; label: string; accessible: boolean; items: PreparedPsychicPower[] }>;
    }>;
    chips: Array<{ key: string; label: string; count: number; accessible: number; active: boolean }>;
    availableOnly: boolean;
    hasBlocked: boolean;
}

interface PreparedEliteAdvance {
    id: string;
    index?: number;
    uuid: string;
    name: string;
    summary: string;
    cost: number;
    owned: boolean;
    canPurchase: boolean;
    cantAfford: boolean;
    /** Human-readable reasons the character does not qualify; empty when they do. */
    unmet: string[];
}

interface PreparedTraitPanel {
    owned: Array<{ id: string; name: string; description: string; source: string }>;
    elites: PreparedEliteAdvance[];
}

/** One alternate rank or alternative career as the dialog lists it. */
interface AlternativeCareerView {
    key: string;
    name: string;
    fromRank: number;
    /** It replaces the career from the rank it is taken at (an Alternative Career), not one rank. */
    wholeCareer: boolean;
    requirementsText: string;
    /** Why it can't be taken yet: the rank not reached, and each unmet requirement. */
    unmet: string[];
    canTake: boolean;
}

// eslint-disable-next-line no-restricted-syntax -- boundary: Foundry render context returned by _prepareContext is typed loosely
interface AdvancementContext extends Record<string, unknown> {
    systemConfig: BaseSystemConfig | null;
    /** A branch point the character reached without choosing its path (career lines). */
    branchChoice?: CareerBranchChoice | null;
    /** The alternate ranks and alternative careers the character's career offers, with why each is closed. */
    alternatives?: AlternativeCareerView[];
    /** The ones the character took, in rank order, each with the rank it took it at. */
    takenAlternatives?: Array<{ name: string; rank: number; wholeCareer: boolean }>;
    /** The XP an advance from a replaced rank costs over its listed price (shown on its badge). */
    missedRankSurcharge?: number;
    _gameSystemId: string;
    usesAptitudes: boolean;
    usesCareerTables: boolean;
    hasCareer: boolean;
    originCareerName: string | null;
    xp: { total: number; used: number; available: number; usedPercent: number };
    activeTab: string;
    tabs: Array<{ id: string; label: string; icon: string; active: boolean }>;
    // eslint-disable-next-line no-restricted-syntax -- boundary: heterogeneous prepared rows passed straight to Handlebars
    characteristics: unknown[];
    // eslint-disable-next-line no-restricted-syntax -- boundary: heterogeneous prepared rows passed straight to Handlebars
    skills: unknown[];
    // eslint-disable-next-line no-restricted-syntax -- boundary: heterogeneous prepared rows passed straight to Handlebars
    talents: unknown[];
    recentPurchases: string[];
}

/**
 * A psychic power's discipline as the dialog groups it: the printed name (content#35),
 * tidied. The index entry is already resolved to the actor's line (`systemForLine`), so
 * a per-line map has collapsed to its string; an empty or missing discipline groups
 * under the langpack's "No discipline" rather than a raw "unknown" (#326).
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: a CompendiumCollection.getIndex `system.discipline` value, narrowed here
function normalizeDiscipline(raw: unknown): string {
    const printed = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
    return printed === '' ? game.i18n.localize('WH40K.Advancement.NoDiscipline') : printed;
}

/** What DialogV2 hands its `render` and button callbacks: the dialog application (V14), or its element. */
type PromptDialog = { readonly element?: HTMLElement } | HTMLElement;

/** The element a prompt's callbacks read their inputs from. */
function promptRoot(dialog: PromptDialog): HTMLElement | null {
    return dialog instanceof HTMLElement ? dialog : dialog.element ?? null;
}

export default class AdvancementDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    /* -------------------------------------------- */
    /*  Configuration                               */
    /* -------------------------------------------- */

    /** @override */
    static DEFAULT_OPTIONS = {
        id: 'advancement-dialog-{id}',
        classes: ['wh40k-rpg', 'advancement-dialog'],
        tag: 'div',
        window: {
            title: 'WH40K.Advancement.Title' as const,
            icon: 'fa-solid fa-chart-line',
            minimizable: true,
            resizable: true,
        },
        position: {
            width: 700,
            height: 650,
        },
        actions: {
            purchaseCharacteristic: AdvancementDialog.#purchaseCharacteristic,
            purchaseAdvance: AdvancementDialog.#purchaseAdvance,
            purchasePsyRating: AdvancementDialog.#purchasePsyRating,
            switchTab: AdvancementDialog.#switchTab,
            switchDiscipline: AdvancementDialog.#switchDiscipline,
            toggleAvailableOnly: AdvancementDialog.#toggleAvailableOnly,
            openCompendiumItem: AdvancementDialog.#openCompendiumItem,
            chooseCareerBranch: AdvancementDialog.#chooseCareerBranch,
            takeAlternativeCareer: AdvancementDialog.#takeAlternativeCareer,
        },
    };

    /* -------------------------------------------- */

    /** @override */
    static PARTS = {
        dialog: {
            template: 'systems/wh40k-rpg/templates/dialogs/advancement-dialog.hbs',
            scrollable: ['[data-wh40k-hook="adv__content"]', '[data-wh40k-hook="adv__alternatives-list"]'],
        },
    };

    /* -------------------------------------------- */
    /*  Properties                                  */
    /* -------------------------------------------- */

    actor: WH40KBaseActor;
    careerKey: string;
    #activeTab = 'characteristics';
    /** This render's origin-path documents of the actor's line (#684); empty off the aptitude lines. */
    #lineOrigins: LineOriginEntry[] = [];
    #activeDiscipline = 'all';
    #psyAvailableOnly = false;
    readonly #recentPurchases = new Set<string>();

    /**
     * True while a purchase is between its authorization and its debit (#509).
     *
     * XP is derived from the costs stamped on purchased advancements, so an
     * authorization reserves nothing; without this, a double-click passes the
     * same check twice and buys twice against one balance.
     */
    #purchaseInFlight = false;

    /* -------------------------------------------- */
    /*  Construction                                */
    /* -------------------------------------------- */

    constructor(actor: WH40KBaseActor, options: { careerKey?: string } & ApplicationV2Config.DefaultOptions = {}) {
        super(options);
        this.actor = actor;
        this.careerKey = options.careerKey ?? 'rogueTrader';
    }

    #getActorSystem(): AdvancementActorSystem {
        return this.actor.system;
    }

    #getSystemConfig(): BaseSystemConfig | null {
        return SystemConfigRegistry.getOrNull(this.#getActorSystem().gameSystem ?? '');
    }

    #getAptitudeConfig(systemConfig: BaseSystemConfig | null): AptitudeBasedSystemConfig | null {
        return systemConfig instanceof AptitudeBasedSystemConfig ? systemConfig : null;
    }

    /** The actor's line config when that line advances through career tables (RT, DH1, DW). */
    #getCareerConfig(systemConfig: BaseSystemConfig | null): CareerBasedSystemConfig | null {
        return systemConfig instanceof CareerBasedSystemConfig ? systemConfig : null;
    }

    /**
     * The actor's career key, by its own line's rule: a DH1 career and a DW speciality
     * key by identifier in their line's registry, an RT career by RT's names. Reading
     * every line through RT's names left a DH1 Guardsman with "No Career Selected".
     */
    #resolveCareerKey(systemConfig: BaseSystemConfig | null): string | null {
        const careerConfig = this.#getCareerConfig(systemConfig);
        if (careerConfig !== null) return careerConfig.resolveCareerKey(this.actor);
        return getCareerKeyFromName(this.#getActorSystem().originPath?.career ?? '');
    }

    /** The alternatives open to the actor's career, each with what still stands in its way. */
    #alternativeCareerViews(careerConfig: CareerBasedSystemConfig): AlternativeCareerView[] {
        return careerConfig.alternativeCareers(this.actor).map(({ alternative, rankReached, rankSwapped }) => {
            const unmet = rankReached ? [] : [game.i18n.format('WH40K.Advancement.Alternative.OpensAtRank', { rank: String(alternative.fromRank) })];
            if (rankSwapped) unmet.push(game.i18n.localize('WH40K.Advancement.Alternative.RankSwapped'));
            unmet.push(...checkPrerequisites(this.actor, alternative.requirements).unmet);
            return {
                key: alternative.key,
                name: alternative.name,
                fromRank: alternative.fromRank,
                wholeCareer: alternative.span === 'career',
                requirementsText: alternative.requirementsText,
                unmet,
                canTake: unmet.length === 0,
            };
        });
    }

    /** The career advances the actor can buy: every authored rank up to its own, from its line's registry. */
    #careerAdvances(systemConfig: BaseSystemConfig | null): AdvanceOption[] {
        const careerConfig = this.#getCareerConfig(systemConfig);
        if (careerConfig !== null) return careerConfig.getAvailableAdvances(this.actor);
        return (getCareerAdvancements(this.careerKey)?.RANK_1_ADVANCES ?? []) as AdvanceOption[];
    }

    #getGameSystemId(): string {
        const id = this.#getActorSystem().gameSystem;
        return id !== undefined && id.length > 0 ? id : 'dh2';
    }

    /**
     * The name of the origin that unlocks psychic powers in this line (#681): every
     * origin-path compendium document of the line flagged `grantsPsychicPowers`,
     * each named through `uuidNameCache`, listed as alternatives in the user's
     * language ("Psyker or Sorcerer"). Null when no such document is in the packs.
     */
    #psykerUnlockName(): string | null {
        const names = new Set(this.#lineOrigins.filter((entry) => grantsPsychicPowers(entry.system)).map((entry) => uuidNameCache.getName(entry.uuid)));
        if (names.size === 0) return null;
        return new Intl.ListFormat(game.i18n.lang, { type: 'disjunction' }).format([...names]);
    }

    /**
     * Every origin-path document in the line's origin packs, from every book, with the
     * fields the dialog reads off them: the step (Elite Advances), the psychic unlock,
     * and an elite's cost, prerequisites and description. The packs' indexes load in
     * parallel.
     */
    async #loadLineOrigins(): Promise<LineOriginEntry[]> {
        const gameSystem = this.#getGameSystemId();
        const packs = game.packs.filter((p) => p.documentName === 'Item' && isLineOriginPack(p.metadata, gameSystem));
        const indexes = await Promise.all(packs.map(async (pack) => ({ pack, index: await pack.getIndex({ fields: [...LINE_ORIGIN_FIELDS] }) })));
        return indexes.flatMap(({ pack, index }) =>
            Array.from(index, (rawEntry) => {
                const entry = rawEntry as CompendiumIndexEntry;
                const system = entry['system'];
                return {
                    uuid: entry.uuid ?? `Compendium.${pack.metadata.id}.Item.${entry._id}`,
                    name: entry.name,
                    system: typeof system === 'object' && system !== null ? system : {},
                };
            }),
        );
    }

    /* -------------------------------------------- */

    /** @override */
    override get title(): string {
        const systemConfig = this.#getSystemConfig();
        if (systemConfig !== null && !systemConfig.usesCareerTables) {
            const localized = game.i18n.localize('WH40K.Advancement.Title');
            return localized.length > 0 ? localized : 'Advancement';
        }
        const career = CONFIG.wh40k.careers[this.careerKey];
        // RT's careers carry a localized label; any other line's career is named by its origin item.
        const originCareer = this.#getActorSystem().originPath?.career ?? '';
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: career may be undefined despite indexed access type
        const careerLabel = career !== undefined ? game.i18n.localize(career.label) : originCareer !== '' ? originCareer : this.careerKey;
        return game.i18n.format('WH40K.Advancement.TitleWithCareer', { career: careerLabel });
    }

    /* -------------------------------------------- */
    /*  Static Factory                              */
    /* -------------------------------------------- */

    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry ApplicationV2 constructor options bag
    static open(actor: WH40KBaseActor, options: Record<string, unknown> = {}): AdvancementDialog {
        const dialog = new this(actor, options);
        void dialog.render({ force: true });
        return dialog;
    }

    /* -------------------------------------------- */
    /*  Rendering                                   */
    /* -------------------------------------------- */

    /** @override */
    // eslint-disable-next-line complexity -- method is a context-assembly pass building the full advancement dialog context; cannot be easily split without losing cohesion
    override async _prepareContext(options: ApplicationV2Config.RenderOptions): Promise<AdvancementContext> {
        // eslint-disable-next-line no-restricted-syntax -- boundary: super._prepareContext has a loose Foundry signature
        const context = (await super._prepareContext(options as unknown as never)) as AdvancementContext;
        const system = this.#getActorSystem();

        const systemConfig = this.#getSystemConfig();
        context.systemConfig = systemConfig;
        context._gameSystemId = this.#getActorSystem().gameSystem ?? 'rt';
        context.usesAptitudes = systemConfig?.usesAptitudes ?? false;
        context.usesCareerTables = systemConfig?.usesCareerTables ?? true;

        if (systemConfig === null || systemConfig.usesCareerTables) {
            // The career tables load late in `ready`; opened before then, the dialog listed nothing.
            await careerAdvancementIndexReady();
            const originCareer = system.originPath?.career;
            const careerKey = this.#resolveCareerKey(systemConfig);
            context.hasCareer = careerKey !== null;
            context.originCareerName = originCareer !== undefined && originCareer.length > 0 ? originCareer : null;

            if (careerKey === null) {
                context.xp = {
                    total: system.experience?.total ?? 0,
                    used: system.experience?.used ?? 0,
                    available: getAvailableXP(this.actor),
                    usedPercent: 0,
                };
                return context;
            }

            this.careerKey = careerKey;
            const careerConfig = this.#getCareerConfig(systemConfig);
            context.branchChoice = careerConfig?.pendingCareerBranch(this.actor) ?? null;
            context.alternatives = careerConfig === null ? [] : this.#alternativeCareerViews(careerConfig);
            context.takenAlternatives = careerConfig?.takenAlternativeCareers(this.actor) ?? [];
            context.missedRankSurcharge = MISSED_RANK_SURCHARGE;
        } else {
            context.hasCareer = true;
            context.originCareerName = null;
        }

        const total = system.experience?.total ?? 0;
        const used = system.experience?.used ?? 0;
        context.xp = {
            total,
            used,
            available: getAvailableXP(this.actor),
            usedPercent: total > 0 ? Math.round((used / total) * 100) : 0,
        };

        context.activeTab = this.#activeTab;

        // The line's origin-path documents, read once: the Elite Advances tab, its list and
        // the psyker banner all come from them (#684).
        this.#lineOrigins = systemConfig?.usesAptitudes === true ? await this.#loadLineOrigins() : [];

        const tabs = [
            { id: 'characteristics', label: 'WH40K.Advancement.Tab.Characteristics', icon: 'fa-chart-bar', active: this.#activeTab === 'characteristics' },
            { id: 'skills', label: 'WH40K.Advancement.Tab.Skills', icon: 'fa-book', active: this.#activeTab === 'skills' },
            { id: 'talents', label: 'WH40K.Advancement.Tab.Talents', icon: 'fa-star', active: this.#activeTab === 'talents' },
        ];
        if (systemConfig?.usesAptitudes === true) {
            // Psychic Powers tab is always visible on aptitude systems so
            // non-psykers can browse the catalogue. Its content gates on
            // the per-system psyker unlock (DH2: 'Psyker' elite advance;
            // BC: 'Psyker' archetype; OW: 'Sanctioned Psyker' speciality) —
            // non-psykers see a locked-state message naming that unlock.
            tabs.push({ id: 'psychic', label: 'WH40K.Advancement.Tab.Psychic', icon: 'fa-brain', active: this.#activeTab === 'psychic' });
            // Elite Advances only for a line whose books print some (#684): DH2 does; OW and BC do not.
            if (lineHasEliteAdvances(this.#lineOrigins, this.#getGameSystemId())) {
                tabs.push({ id: 'traits', label: 'WH40K.Advancement.Tab.Traits', icon: 'fa-medal', active: this.#activeTab === 'traits' });
            }
        }
        context.tabs = tabs;

        context.characteristics = this.#prepareCharacteristics(systemConfig);

        if (systemConfig === null || systemConfig.usesCareerTables) {
            const advances = this.#careerAdvances(systemConfig);
            context.skills = this.#prepareAdvances(advances.filter((a) => a.type === 'skill'));
            context.talents = this.#prepareAdvances(advances.filter((a) => a.type === 'talent'));
        } else {
            const aptitudeConfig = this.#getAptitudeConfig(systemConfig);
            if (aptitudeConfig === null) return context;
            context.skills = this.#prepareAptitudeSkills(aptitudeConfig);
            const talents = await this.#prepareAptitudeTalents(aptitudeConfig);
            context.talents = talents;

            // Group talents by tier for the template's progressive-disclosure
            // layout. A group is `unlocked` when its items are not tier-locked
            // (i.e. the actor owns ≥1 talent in the previous tier, or this is
            // tier 1 which is always unlocked).
            const tierMap = new Map<number, PreparedTalentAdvance[]>();
            for (const t of talents) {
                if (!tierMap.has(t.tier)) tierMap.set(t.tier, []);
                tierMap.get(t.tier)?.push(t);
            }
            context['talentsByTier'] = [...tierMap.entries()]
                .sort(([a], [b]) => a - b)
                .map(([tier, items]) => ({
                    tier,
                    prevTier: tier - 1,
                    unlocked: tier === 1 || items.every((i) => !i.tierLocked),
                    items,
                }));
        }

        // Psychic Powers tab — catalogue is always built on aptitude systems
        // so non-psykers can browse the available powers. Purchase actions
        // are blocked until the per-system psyker unlock is owned (DH2:
        // 'Psyker' elite advance; BC: 'Psyker' archetype; OW: 'Sanctioned
        // Psyker' speciality). The template branches on isPsyker to show a
        // banner that names the line's unlock and where to get it: the tab that
        // sells it, by its own label, or the origin-path step (#680).
        if (systemConfig?.usesAptitudes === true) {
            const aptitudeConfig = this.#getAptitudeConfig(systemConfig);
            const isPsyker = systemConfig.isPsyker(this.actor);
            context['isPsyker'] = isPsyker;
            context['psykerUnlockHint'] = psykerUnlockHint(
                systemConfig.psykerUnlock,
                this.#psykerUnlockName(),
                tabs,
                (key) => game.i18n.localize(key),
                (key, data) => game.i18n.format(key, data),
            );
            if (aptitudeConfig !== null) {
                const psychic = await this.#preparePsychic(aptitudeConfig);
                // Non-psykers see the catalogue read-only: everything blocked,
                // PR advance disabled. Lower tier rows still render so the
                // player can see what they'd unlock by becoming a psyker.
                if (!isPsyker) {
                    AdvancementDialog.#disablePsychicCatalogueForNonPsyker(psychic);
                }
                context['psychic'] = psychic;
            }
            context['traits'] = this.#prepareTraitPanel();
        }

        context.recentPurchases = [...this.#recentPurchases];

        return context;
    }

    #prepareCharacteristics(
        systemConfig: BaseSystemConfig | null,
        // eslint-disable-next-line no-restricted-syntax -- boundary: prepared characteristics rows are heterogeneous and passed straight to Handlebars
    ): Record<string, unknown>[] {
        const characteristics = this.#getActorSystem().characteristics ?? {};
        const available = getAvailableXP(this.actor);
        const tierOrder = systemConfig ? systemConfig.characteristicTierOrder : TIER_ORDER;
        const aptitudeConfig = this.#getAptitudeConfig(systemConfig);

        return Object.entries(CONFIG.wh40k.characteristics)
            .filter(([key]) => key !== 'influence')
            .map(([key, config]: [string, { label: string; abbreviation?: string }]) => {
                const char = characteristics[key] ?? {};
                const currentAdvances = char.advance ?? 0;

                const nextCost =
                    systemConfig !== null
                        ? systemConfig.getCharacteristicAdvanceCost(this.actor, key, currentAdvances)
                        : getNextCharacteristicCost(this.careerKey, key, currentAdvances);

                const isMaxed = currentAdvances >= tierOrder.length;
                const canPurchase = !isMaxed && nextCost !== null && available >= nextCost.cost;

                const tiers = tierOrder.map((tier, index) => {
                    const tierConfig = CONFIG.wh40k.advancementTiers[tier];
                    return {
                        tier,
                        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: tierConfig may be undefined despite indexed access type
                        label: game.i18n.localize(tierConfig !== undefined ? tierConfig.label : tier),
                        purchased: index < currentAdvances,
                        current: index === currentAdvances,
                    };
                });

                // Aptitude match info (aptitude-based systems only; others get nulls)
                const match = aptitudeConfig !== null ? aptitudeConfig.getAdvanceMatchInfo(this.actor, aptitudeConfig.getCharacteristicAptitudes(key)) : null;

                return {
                    key,
                    label: game.i18n.localize(config.label),
                    abbreviation: config.abbreviation,
                    currentValue: char.total ?? 0,
                    currentAdvances,
                    tiers,
                    nextCost: nextCost?.cost ?? null,
                    nextTier: nextCost?.tier ?? null,
                    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: advancementTiers[tier] may be undefined; optional chain + ?? is defensive
                    nextTierLabel: nextCost !== null ? game.i18n.localize(CONFIG.wh40k.advancementTiers[nextCost.tier]?.label ?? nextCost.tier) : null,
                    isMaxed,
                    canPurchase,
                    cantAfford: !isMaxed && nextCost !== null && available < nextCost.cost,
                    recentlyPurchased: this.#recentPurchases.has(`char:${key}`),
                    aptitudeMatch: match,
                };
            });
    }

    #prepareAdvances(advances: AdvanceOption[]): PreparedAdvance[] {
        const available = getAvailableXP(this.actor);

        return advances.map((advance, index) => {
            // A missed rank's copy is its own row: the same advance at its normal cost may be listed too.
            const id = `${advance.type}:${advance.name}:${advance.specialization ?? ''}${
                advance.missedRank === undefined ? '' : `:missed${advance.missedRank}`
            }`;
            const owned = this.#checkOwnership(advance);
            const prereqResult = checkPrerequisites(this.actor, advance.prerequisites ?? []);
            const canPurchase = !owned && prereqResult.valid && available >= advance.cost;
            const cantAfford = !owned && prereqResult.valid && available < advance.cost;
            const blocked = !owned && !prereqResult.valid;
            const baseName =
                advance.specialization !== undefined && advance.specialization.length > 0 ? `${advance.name} (${advance.specialization})` : advance.name;
            // A +10/+20/+30 skill advance shows its rank: level 2 is +10 (pure arithmetic, no content).
            const displayName = (advance.level ?? 1) > 1 ? `${baseName} +${((advance.level ?? 1) - 1) * 10}` : baseName;

            return {
                id,
                index,
                name: advance.name,
                specialization: advance.specialization ?? null,
                displayName,
                cost: advance.cost,
                type: advance.type,
                missedRank: advance.missedRank ?? null,
                prerequisites: advance.prerequisites ?? [],
                prereqDisplay: prereqResult.unmet,
                owned,
                canPurchase,
                cantAfford,
                blocked,
                recentlyPurchased: this.#recentPurchases.has(id),
            };
        });
    }

    // eslint-disable-next-line complexity -- method prepares full skill advancement list; complexity comes from per-skill aptitude matching and cost calculation
    #prepareAptitudeSkills(systemConfig: AptitudeBasedSystemConfig): PreparedSkillAdvance[] {
        const available = getAvailableXP(this.actor);
        const actorSkills = this.#getActorSystem().skills ?? {};
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- getVisibleSkills is optional in some systemConfig variants; ?. + ?? is the safe call pattern
        const visibleSkills = systemConfig.getVisibleSkills?.() ?? new Set<string>();
        const ranks = systemConfig.getLocalizedSkillRanks();
        const untrainedLabel = game.i18n.localize('WH40K.Skills.Untrained');

        const result: PreparedSkillAdvance[] = [];

        for (const skillKey of visibleSkills) {
            const skillData = actorSkills[skillKey];
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: skillData may be undefined despite indexed access type
            if (skillData === undefined) continue;

            const label = skillData.label !== undefined && skillData.label.length > 0 ? skillData.label : skillKey;
            const skillAptitudes = typeof systemConfig.getSkillAptitudes === 'function' ? systemConfig.getSkillAptitudes(skillKey) : [];
            const match = typeof systemConfig.getAdvanceMatchInfo === 'function' ? systemConfig.getAdvanceMatchInfo(this.actor, skillAptitudes) : null;

            const hasEntries = Array.isArray(skillData.entries);

            if (hasEntries) {
                // Specialist skill: each entry (e.g. Common Lore: Imperium) is its own progression track.
                for (const entry of skillData.entries ?? []) {
                    const entryRank = entry.rank ?? entry.advance ?? 0;
                    const entryName =
                        entry.name !== undefined && entry.name.length > 0
                            ? entry.name
                            : entry.specialization !== undefined && entry.specialization.length > 0
                            ? entry.specialization
                            : 'Unknown';
                    const entryLabel = `${label} (${entryName})`;
                    const entryIsMaxed = entryRank >= ranks.length;
                    const entryCost = entryIsMaxed ? null : systemConfig.getSkillAdvanceCost(this.actor, skillKey, entryRank);
                    const entryCanPurchase = !entryIsMaxed && entryCost !== null && available >= entryCost;
                    const entryCurrentLabel = entryRank > 0 ? ranks[entryRank - 1]?.tooltip ?? untrainedLabel : untrainedLabel;
                    const entryNextRank = ranks[entryRank];
                    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: entryNextRank may be undefined despite indexed access type
                    const entryNextLabel = !entryIsMaxed && entryNextRank !== undefined ? entryNextRank.tooltip : null;
                    const entryNextDisplay = entryNextLabel !== null && entryNextLabel.length > 0 ? `${entryLabel} — ${entryNextLabel}` : entryLabel;

                    result.push({
                        id: `skill:${skillKey}:${entryName}`,
                        name: entryLabel,
                        displayName: entryNextDisplay,
                        type: 'skill',
                        skillKey,
                        specialization: entryName,
                        cost: entryCost,
                        currentRank: entryRank,
                        currentLabel: entryCurrentLabel,
                        nextLabel: entryNextLabel,
                        owned: entryIsMaxed,
                        canPurchase: entryCanPurchase,
                        cantAfford: !entryIsMaxed && entryCost !== null && available < entryCost,
                        blocked: false,
                        aptitudeMatch: match,
                    });
                }

                // The skill's OWN row — buying it opens the specialisation picker.
                //
                // This used to be an extra "<Skill> — add specialization" pseudo-row
                // ALONGSIDE the per-specialisation rows, so every specialist skill
                // padded the list with a permanent decorated entry (#498). It is now
                // just the skill's row, reading like any other unowned skill; the
                // per-specialisation rows above are for bumping what is already owned.
                const addCost = systemConfig.getSkillAdvanceCost(this.actor, skillKey, 0);
                if (addCost !== null) {
                    const addNextLabel = ranks[0]?.tooltip ?? '';
                    result.push({
                        id: `skill:${skillKey}:__new`,
                        name: label,
                        displayName: addNextLabel.length > 0 ? `${label} (${addNextLabel})` : label,
                        type: 'skill',
                        skillKey,
                        skillLabel: label,
                        specialization: '__new',
                        cost: addCost,
                        currentRank: 0,
                        currentLabel: untrainedLabel,
                        nextLabel: addNextLabel,
                        owned: false,
                        canPurchase: available >= addCost,
                        cantAfford: available < addCost,
                        blocked: false,
                        aptitudeMatch: match,
                    });
                }
                continue;
            }

            // Basic skill: single track
            const effectiveRank = skillData.rank ?? skillData.advance ?? 0;
            const isMaxed = effectiveRank >= ranks.length;
            const cost = isMaxed ? null : systemConfig.getSkillAdvanceCost(this.actor, skillKey, effectiveRank);
            const canPurchase = !isMaxed && cost !== null && available >= cost;

            const currentLabel = effectiveRank > 0 ? ranks[effectiveRank - 1]?.tooltip ?? untrainedLabel : untrainedLabel;
            const nextRank = ranks[effectiveRank];
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: nextRank may be undefined despite indexed access type
            const nextLabel = !isMaxed && nextRank !== undefined ? nextRank.tooltip : null;
            const nextDisplay = nextLabel !== null && nextLabel.length > 0 ? `${label} — ${nextLabel}` : label;

            result.push({
                id: `skill:${skillKey}`,
                name: label,
                displayName: nextDisplay,
                type: 'skill',
                skillKey,
                cost,
                currentRank: effectiveRank,
                currentLabel,
                nextLabel,
                owned: isMaxed,
                canPurchase,
                cantAfford: !isMaxed && cost !== null && available < cost,
                blocked: false,
                aptitudeMatch: match,
            });
        }

        result.sort((a, b) => a.name.localeCompare(b.name));
        result.forEach((r, i) => {
            r.index = i;
        });
        return result;
    }

    // eslint-disable-next-line complexity -- method prepares full talent advancement list with aptitude matching and prereq checking; cannot be easily split
    async #prepareAptitudeTalents(systemConfig: AptitudeBasedSystemConfig): Promise<PreparedTalentAdvance[]> {
        const available = getAvailableXP(this.actor);
        const gameSystem = this.#getGameSystemId();
        const result: PreparedTalentAdvance[] = [];

        // Every book's talent pack of the line, not a hand-kept list (#674).
        const packs = game.packs.filter((p) => p.documentName === 'Item' && isLineBookPack(p.metadata, gameSystem, 'talents'));

        // Cache owned talents by (base name, specialization)
        const ownedByKey = new Map<string, Item>();
        for (const item of this.actor.items) {
            if (item.type !== 'talent') continue;
            const sys = item.system as { specialization?: string; rank?: number };
            const spec = (sys.specialization ?? '').toLowerCase().trim();
            const base = item.name
                .replace(/\s*\([^)]+\)\s*$/, '')
                .trim()
                .toLowerCase();
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Item vs document type mismatch in Item collection iteration
            ownedByKey.set(`${base}|${spec}`, item as unknown as Item);
        }

        // Count owned talents per tier so the post-loop tier-lock pass can
        // hide higher tiers until at least one lower-tier talent is owned.
        // Built from the compendium index in the loop below — the actor's
        // own items don't directly expose tier.
        const ownedTierCount: Record<number, number> = {};

        for (const pack of packs) {
            // eslint-disable-next-line no-await-in-loop -- Foundry compendium pack indexes must be loaded sequentially; cannot be parallelised safely
            const index = await pack.getIndex({
                fields: [
                    'name',
                    'type',
                    'system.tier',
                    'system.aptitudes',
                    'system.stackable',
                    'system.hasSpecialization',
                    'system.specialization',
                    'system.prerequisites',
                    'system.benefit',
                    'system.description',
                ],
            });
            for (const rawEntry of index) {
                const entry = rawEntry as CompendiumIndexEntry;
                if (entry.type !== 'talent') continue;
                const system = (entry['system'] ?? {}) as {
                    tier?: number;
                    aptitudes?: string[];
                    stackable?: boolean;
                    hasSpecialization?: boolean;
                    // eslint-disable-next-line no-restricted-syntax -- boundary: prerequisites payload from compendium has loose skills/talents shape, narrowed by toStructuredPrerequisites
                    prerequisites?: unknown;
                };
                const tier = system.tier ?? 1;
                const aptitudes = Array.isArray(system.aptitudes) ? system.aptitudes : [];
                const stackable = system.stackable === true;
                const hasSpec = system.hasSpecialization === true;
                const baseName = entry.name;
                const baseKey = baseName.toLowerCase();

                // The validated tier and aptitudes, not the raw index entry: an index row whose
                // aptitudes are not an array crashed the dialog for an OW character (#680).
                const cost = systemConfig.getTalentAdvanceCost(this.actor, { system: { tier, aptitudes } });
                if (cost === null) continue;

                const prereqResult = this.#checkPrerequisites(system.prerequisites);
                const blocked = !prereqResult.valid;
                // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition, @typescript-eslint/strict-boolean-expressions -- getAdvanceMatchInfo may be absent on some system configs despite its type
                const match = systemConfig.getAdvanceMatchInfo ? systemConfig.getAdvanceMatchInfo(this.actor, aptitudes) : null;

                if (hasSpec) {
                    // Specialist talent: allow multiple instances with different specs
                    const ownedSpecs = [...ownedByKey.keys()]
                        .filter((k) => k.startsWith(`${baseKey}|`))
                        .map((k) => k.split('|')[1])
                        .filter(Boolean);
                    if (ownedSpecs.length > 0) ownedTierCount[tier] = (ownedTierCount[tier] ?? 0) + 1;
                    result.push({
                        id: `talent-spec:${baseName}`,
                        uuid: entry.uuid ?? '',
                        name: baseName,
                        displayName: ownedSpecs.length ? `${baseName} (+ specialization)` : baseName,
                        type: 'talent',
                        kind: 'specialist',
                        tier,
                        cost,
                        owned: false,
                        ownedSpecs,
                        canPurchase: !blocked && available >= cost,
                        cantAfford: !blocked && available < cost,
                        blocked,
                        tierLocked: false,
                        prereqDisplay: prereqResult.unmet,
                        aptitudeMatch: match,
                    });
                    continue;
                }

                if (stackable) {
                    // Stackable talent: one item on actor, rank increments
                    const owned = ownedByKey.get(`${baseKey}|`);
                    const currentRank = (owned?.system as { rank?: number } | undefined)?.rank ?? 0;
                    if (currentRank > 0) ownedTierCount[tier] = (ownedTierCount[tier] ?? 0) + 1;
                    result.push({
                        id: `talent-rank:${baseName}`,
                        uuid: entry.uuid ?? '',
                        name: baseName,
                        displayName: owned ? `${baseName} (Rank ${currentRank + 1})` : baseName,
                        type: 'talent',
                        kind: 'stackable',
                        tier,
                        cost,
                        owned: false,
                        currentRank,
                        canPurchase: !blocked && available >= cost,
                        cantAfford: !blocked && available < cost,
                        blocked,
                        tierLocked: false,
                        prereqDisplay: prereqResult.unmet,
                        aptitudeMatch: match,
                    });
                    continue;
                }

                // Single-instance talent: hide once owned but still count toward tier ownership
                if (ownedByKey.has(`${baseKey}|`)) {
                    ownedTierCount[tier] = (ownedTierCount[tier] ?? 0) + 1;
                    continue;
                }
                result.push({
                    id: `talent:${baseName}`,
                    uuid: entry.uuid ?? '',
                    name: baseName,
                    displayName: baseName,
                    type: 'talent',
                    kind: 'single',
                    tier,
                    cost,
                    owned: false,
                    canPurchase: !blocked && available >= cost,
                    cantAfford: !blocked && available < cost,
                    blocked,
                    tierLocked: false,
                    prereqDisplay: prereqResult.unmet,
                    aptitudeMatch: match,
                });
            }
        }

        // Tier-lock pass: a talent in tier N (N > 1) is hidden behind tier N-1
        // until the actor owns at least one tier N-1 talent. This is a UI
        // progressive-disclosure rule layered on top of per-talent RAW prereqs;
        // both must clear for the talent to be purchasable.
        for (const r of result) {
            if (r.tier > 1 && (ownedTierCount[r.tier - 1] ?? 0) === 0) {
                r.tierLocked = true;
                r.blocked = true;
                r.canPurchase = false;
                r.cantAfford = false;
                r.prereqDisplay = [...r.prereqDisplay, `Own a Tier ${r.tier - 1} talent`];
            }
        }

        result.sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name));
        result.forEach((r, i) => {
            r.index = i;
        });
        return result;
    }

    /** The actor's characteristics, skill ranks and talents, as the prerequisite check reads them. */
    #prerequisiteView(): PrerequisiteActorView {
        const sys = this.#getActorSystem();
        /* eslint-disable @typescript-eslint/no-unnecessary-condition -- characteristics/skills may be absent on a partial actor system at runtime */
        const characteristics = Object.fromEntries(Object.entries(sys.characteristics ?? {}).map(([key, char]) => [key, char?.total ?? 0]));
        // A specialist skill's entries read as "Label (Specialisation)" (#675).
        const skillRanks = Object.fromEntries(
            Object.values(sys.skills ?? {}).flatMap((skill) => [
                [skill?.label ?? '', skill?.rank ?? 0] as const,
                ...(skill?.entries ?? []).map((entry) => [`${skill?.label ?? ''} (${entry.specialization ?? ''})`, entry.rank ?? 0] as const),
            ]),
        );
        /* eslint-enable @typescript-eslint/no-unnecessary-condition */
        // A specialised talent reads as "Name (Specialisation)", so "any" gates can match its base name.
        const talents = this.actor.items.filter((i) => i.type === 'talent').map((i) => composeSpecializationName(i.name, specializationOf(i.system)));
        // eslint-disable-next-line no-restricted-syntax -- boundary: the actor system union types these stats differently per actor type; each is narrowed by numericStat
        const stats = this.actor.system as Partial<Record<'corruption' | 'infamy' | 'insanity' | 'rank' | 'chaosAlignment', unknown>>;
        const thresholds = {
            corruption: numericStat(stats.corruption),
            infamy: numericStat(stats.infamy),
            insanity: numericStat(stats.insanity),
            // The career rank by the line's own rule (from experience on a career line, or the GM's override).
            rank: this.#getSystemConfig()?.effectiveRank(this.actor) ?? numericStat(stats.rank),
        };
        return { characteristics, skillRanks, talents, alignment: typeof stats.chaosAlignment === 'string' ? stats.chaosAlignment : '', thresholds };
    }

    /**
     * Check stored prerequisites (characteristics / skills / talents) against this actor:
     * a talent's or psychic power's, in any stored shape (#673).
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: prerequisites come raw from a compendium index, narrowed by toStructuredPrerequisites
    #checkPrerequisites(raw: unknown): { valid: boolean; unmet: string[] } {
        const unmet = unmetPrerequisites(toStructuredPrerequisites(raw), this.#prerequisiteView(), PREREQUISITE_LABELS());
        return { valid: unmet.length === 0, unmet };
    }

    /**
     * Mark the psychic catalogue read-only for non-psykers: PR advance is
     * blocked, every discipline tier is inaccessible, and any unowned power
     * (tiered or discipline-level) is flagged blocked / not purchasable.
     * Owned powers remain visible without their purchase state being changed.
     */
    static #disablePsychicCatalogueForNonPsyker(psychic: PreparedPsychicPanel): void {
        psychic.psyAdvance.canPurchase = false;
        psychic.psyAdvance.cantAfford = false;
        for (const d of psychic.disciplines) {
            for (const t of d.tiers) {
                t.accessible = false;
                AdvancementDialog.#blockUnownedPowers(t.items);
            }
            AdvancementDialog.#blockUnownedPowers(d.items);
        }
    }

    static #blockUnownedPowers(items: PreparedPsychicPower[]): void {
        for (const p of items) {
            if (!p.owned) {
                p.blocked = true;
                p.canPurchase = false;
                p.cantAfford = false;
            }
        }
    }

    // eslint-disable-next-line complexity -- existing complex aggregation across psychic-power tree branching; refactor tracked separately
    async #preparePsychic(_systemConfig: AptitudeBasedSystemConfig): Promise<PreparedPsychicPanel> {
        const available = getAvailableXP(this.actor);
        const gameSystem = this.#getGameSystemId();
        const sys = this.#getActorSystem();
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- sys.psy may be absent on non-psychic actors; optional chain + ?? is defensive
        const currentRating = sys?.psy?.rating ?? 0;

        // DH2 RAW: cost to advance PR N→N+1 is (N+1) × 200, cap 10 (shared with the
        // character DataModel's derived-spend calc — see rules/xp-costs.ts, #240).
        const nextRating = currentRating + 1;
        const ratingCost = nextRating <= 10 ? psyRatingStepCost(nextRating) : null;

        const psyAdvance = {
            currentRating,
            nextRating,
            cost: ratingCost,
            canPurchase: ratingCost !== null && available >= ratingCost,
            cantAfford: ratingCost !== null && available < ratingCost,
            maxed: nextRating > 10,
            // PR 0 → 1 is granted by the Psyker elite advance, not purchased — only
            // offer the PR advance once the actor is already a psyker (PR ≥ 1) (#327).
            offered: currentRating >= 1,
        };

        // Every book's psychic power pack of the line, not a hand-kept list (#674).
        const packs = game.packs.filter((p) => p.documentName === 'Item' && isLineBookPack(p.metadata, gameSystem, 'psychic-powers'));

        const ownedPowers = new Set(this.actor.items.filter((i) => i.type === 'psychicPower').map((i) => i.name.toLowerCase()));

        // Two-pass build so tree-path prerequisites (UUIDs) can be resolved
        // to display names. First pass: index every entry across all packs
        // into a uuid→name map. Second pass: build the prepared power list.
        // The index is raw and unmigrated: `cost` may be an XP number, a per-line map or a
        // stray currency record, and `prerequisites` a legacy string or per-line map. Each
        // entry is resolved to the actor's line below (content#30, #673), then narrowed by
        // `psychicPowerXpCost` (#642) and `toStructuredPrerequisites`.
        type RawEntry = CompendiumIndexEntry & {
            // eslint-disable-next-line no-restricted-syntax -- boundary: CompendiumCollection.getIndex returns the raw source values of `system.cost`, `system.source` and `system.prerequisites`, resolved by systemForLine and narrowed by the guards below
            system?: { prCost?: number; cost?: unknown; source?: unknown; prerequisites?: unknown; discipline?: string; requires?: string[] };
            uuid?: string;
        };
        const rawEntries: RawEntry[] = [];
        for (const pack of packs) {
            // eslint-disable-next-line no-await-in-loop -- Foundry compendium pack indexes must be loaded sequentially; cannot be parallelised safely
            const index = await pack.getIndex({
                fields: ['name', 'type', 'system.discipline', 'system.prCost', 'system.cost', 'system.source', 'system.prerequisites', 'system.requires'],
            });
            for (const rawEntry of index) {
                const entry = rawEntry as RawEntry;
                if (entry.type !== 'psychicPower') continue;
                rawEntries.push(entry);
            }
        }

        const uuidToName = new Map<string, string>();
        for (const e of rawEntries) {
            if (typeof e.uuid === 'string' && e.uuid.length > 0) uuidToName.set(e.uuid, e.name);
        }

        const line = normalizeGameLineKey(gameSystem);
        // Each entry's system resolved to the actor's line, as its DataModel would see it.
        const resolvedEntries = rawEntries.map((entry) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: a CompendiumCollection.getIndex entry omits `system` when the document has none of the requested fields
            const indexed = entry.system ?? {};
            return { ...entry, system: line === null ? indexed : systemForLine(indexed, line) };
        });
        const printedXp = (entry: RawEntry): number | null => psychicPowerXpCost(entry.system?.cost);
        const prerequisiteView = this.#prerequisiteView();
        const powers: PreparedPsychicPower[] = [];
        // A power two of the line's books print is listed once, as its printed copy (#674).
        for (const entry of uniqueByName(resolvedEntries, (e) => printedXp(e) !== null)) {
            const entrySys = entry.system;
            const prCost = entrySys.prCost ?? 1;
            // The printed XP cost when the power carries one, else the PR heuristic —
            // the same charge the DataModel's derived-spend calc counts (rules/xp-costs.ts,
            // #240, #642).
            const cost = psychicPowerCharge(printedXp(entry), prCost);
            const owned = ownedPowers.has(entry.name.toLowerCase());
            const prGate = prCost > currentRating;
            const discipline = normalizeDiscipline(entrySys.discipline);

            // Tree-path prerequisites: every UUID in `requires` resolves to a
            // power name; if that power is not owned, the prereq is missing.
            const requires = Array.isArray(entrySys.requires) ? entrySys.requires : [];
            const missingPrereqNames: string[] = [];
            for (const reqUuid of requires) {
                const reqName = uuidToName.get(reqUuid);
                // Unresolvable UUIDs (e.g. a Beyond-book power that's not packed
                // yet) are silently skipped — a future migration can fill them in.
                if (reqName === undefined) continue;
                if (!ownedPowers.has(reqName.toLowerCase())) missingPrereqNames.push(reqName);
            }
            // The printed characteristic / skill / talent gates (#673).
            const unmetPrinted = unmetPrerequisites(toStructuredPrerequisites(entrySys.prerequisites), prerequisiteView, PREREQUISITE_LABELS());
            const prereqMissing = missingPrereqNames.length > 0 || unmetPrinted.length > 0;
            const blocked = prGate || prereqMissing;

            const prereqDisplay: string[] = [];
            if (prGate) prereqDisplay.push(localizeKey('WH40K.Advancement.Prereq.Chip.PsyRating', { rating: prCost }));
            for (const n of missingPrereqNames) prereqDisplay.push(n);
            prereqDisplay.push(...unmetPrinted);

            powers.push({
                id: `psy:${entry.name}`,
                uuid: entry.uuid ?? '',
                name: entry.name,
                displayName: entry.name,
                discipline,
                disciplineLabel: capitalize(discipline),
                prCost,
                cost,
                owned,
                canPurchase: !owned && !blocked && available >= cost,
                cantAfford: !owned && !blocked && available < cost,
                blocked,
                prereqMissing,
                prereqDisplay,
            });
        }

        // Group by discipline for the template
        const grouped: Record<string, PreparedPsychicPower[]> = {};
        powers.sort((a, b) => a.prCost - b.prCost || a.name.localeCompare(b.name));
        powers.forEach((p, i) => {
            p.index = i;
        });
        for (const p of powers) {
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition, @typescript-eslint/strict-boolean-expressions -- noUncheckedIndexedAccess: grouped[key] may be undefined; guard is required
            if (!grouped[p.disciplineLabel]) grouped[p.disciplineLabel] = [];
            (grouped[p.disciplineLabel] ?? []).push(p);
        }

        const availableOnly = this.#psyAvailableOnly;
        const activeDiscipline = this.#activeDiscipline;

        // Chips: "All" plus one per discipline, with count + accessible (not-blocked) count
        const disciplineKeys = Object.keys(grouped).sort();
        const chips: Array<{ key: string; label: string; count: number; accessible: number; active: boolean }> = [
            {
                key: 'all',
                label: game.i18n.localize('WH40K.All'),
                count: powers.length,
                accessible: powers.filter((p) => !p.blocked).length,
                active: activeDiscipline === 'all',
            },
            ...disciplineKeys.map((label) => ({
                key: label,
                label,
                count: (grouped[label] ?? []).length,
                accessible: (grouped[label] ?? []).filter((p) => !p.blocked).length,
                active: activeDiscipline === label,
            })),
        ];

        // Build the filtered discipline sections the template iterates over.
        // PROTOTYPE: also bucket items by `prCost` so the template can render a
        // tier-grouped "tree" view rather than a flat list. Lower PR tiers represent
        // foundational powers; higher tiers gate behind PR advancement.
        const visibleLabels = activeDiscipline === 'all' ? disciplineKeys : disciplineKeys.filter((l) => l === activeDiscipline);
        const disciplines = visibleLabels
            .map((label) => {
                const items = (grouped[label] ?? []).filter((p) => !availableOnly || !p.blocked);
                const byTierMap = new Map<number, PreparedPsychicPower[]>();
                for (const power of items) {
                    const tier = power.prCost;
                    if (!byTierMap.has(tier)) byTierMap.set(tier, []);
                    byTierMap.get(tier)?.push(power);
                }
                const tiers = [...byTierMap.entries()]
                    .sort(([a], [b]) => a - b)
                    .map(([prCost, tierItems]) => ({
                        prCost,
                        label: game.i18n.format('WH40K.PsychicPower.PrCost', { cost: String(prCost) }),
                        accessible: prCost <= currentRating,
                        items: tierItems,
                    }));
                return { label, items, tiers };
            })
            .filter((d) => d.items.length > 0);

        return {
            psyAdvance,
            disciplines,
            chips,
            availableOnly,
            hasBlocked: powers.some((p) => p.blocked),
        };
    }

    #prepareTraitPanel(): PreparedTraitPanel {
        const actor = this.actor;
        const ownedTraits = actor.items.filter((i) => i.type === 'trait');

        // Collapse duplicates by name + specialization (pre-fix grant runs may have left some behind)
        const traitMap = new Map<string, Item>();
        for (const t of ownedTraits) {
            // eslint-disable-next-line no-restricted-syntax -- legacy trait items may lack `specialization`; default to '' for grouping only
            const spec = ((t.system as { specialization?: string }).specialization ?? '').toLowerCase().trim();
            const key = `${t.name.toLowerCase()}|${spec}`;
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Item document vs collection-item type mismatch
            if (!traitMap.has(key)) traitMap.set(key, t as unknown as Item);
        }

        const list = [...traitMap.values()].map((t) => {
            const origin = actor.items.find(
                (i) =>
                    i.isOriginPath &&
                    ((i.system as { grants?: { traits?: Array<{ name?: string }> } }).grants?.traits ?? []).some(
                        (g) => (g.name ?? '').toLowerCase() === t.name.toLowerCase(),
                    ),
            );
            const source = origin ? origin.name : game.i18n.localize('WH40K.Advancement.InnateGranted');
            return {
                id: t.id ?? '',
                name: t.name,
                description:
                    (t.system as { description?: { value?: string }; effect?: string }).description?.value ?? (t.system as { effect?: string }).effect ?? '',
                source,
            };
        });
        list.sort((a, b) => a.name.localeCompare(b.name));

        // Elite Advance tiles
        // Every Elite Advance the line's books print (#684), each owned one matched by the
        // compendium document it came from, so a renamed owned elite stays owned. One tile per
        // name where a book reprints one, keeping the copy the character owns.
        const available = getAvailableXP(this.actor);
        const ownedSources = ownedEliteSources(actor.items);
        // Elites another owned origin grants (the Mystic role's Psyker) cost nothing.
        const granted = grantedEliteSources(actor.items.filter((item) => item.isOriginPath));
        const elites = uniqueByName(eliteEntries(this.#lineOrigins, this.#getGameSystemId()), (candidate) => ownedSources.has(candidate.uuid)).map(
            (entry): PreparedEliteAdvance => {
                // Index fields not every elite carries yet, so each is optional.
                const eliteSys = entry.system as { xpCost?: number; prerequisites?: Prerequisite[]; description?: { value?: string } };
                const owned = ownedSources.has(entry.uuid);
                const descHtml = eliteSys.description?.value ?? '';
                // The authored `system.xpCost` (the book's Experience Cost) is authoritative,
                // and it is the same figure the XP derivation charges for an owned elite. An
                // elite another owned origin grants costs nothing. The description scrape is
                // only a fallback for content whose cost is not authored yet.
                const authored = eliteCharge(entry.system, entry.uuid, granted);
                const xpMatch = descHtml.match(/Experience Cost<\/h3>\s*<p>\s*([\d,]+)\s*xp/i) ?? descHtml.match(/([\d,]+)\s*xp/i);
                // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess parser mismatch: tsc types the capture group `string | undefined`
                const scraped = xpMatch ? parseInt((xpMatch[1] ?? '0').replace(/,/g, ''), 10) : 1000;
                const cost = granted.has(entry.uuid) || (typeof eliteSys.xpCost === 'number' && eliteSys.xpCost > 0) ? authored : scraped;
                // Short blurb: first <p> after <h2>
                const summaryMatch = descHtml.match(/<h2>[^<]*<\/h2>\s*<p>([^<]+)<\/p>/);
                /* eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: regex capture groups may be undefined */
                const summary = summaryMatch ? (summaryMatch[1] ?? '').trim() : '';

                // RAW gates each Elite Advance behind characteristic / skill / talent
                // minimums. They were defined in a table in `src/` that nothing
                // imported, so every elite was offered to every character on
                // affordability alone — a 35-Willpower acolyte could buy Astropath.
                // The gates are now authored on the item and checked by the live
                // validator (#514).
                const prereqs = eliteSys.prerequisites ?? [];
                const unmet = prereqs.length > 0 ? checkPrerequisites(this.actor, prereqs).unmet : [];
                return {
                    id: `elite:${entry.name}`,
                    uuid: entry.uuid,
                    name: entry.name,
                    summary,
                    cost,
                    owned,
                    canPurchase: !owned && available >= cost && unmet.length === 0,
                    cantAfford: !owned && available < cost,
                    unmet,
                };
            },
        );
        elites.sort((a, b) => a.name.localeCompare(b.name));
        elites.forEach((e, i) => {
            e.index = i;
        });

        return { owned: list, elites };
    }

    #checkOwnership(advance: AdvanceOption): boolean {
        // A "choose one" advance stays open: each purchase picks a specialisation not yet held.
        if (advance.chooseSpecialization === true) return false;
        if (advance.type === 'skill') {
            return this.#skillRank(advance.name, advance.specialization ?? '') >= (advance.level ?? 1);
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- AdvanceOption.type union may grow; exhaustive guard is defensive
        } else if (advance.type === 'talent') {
            // "May be taken up to N times": owned once every take is held.
            return this.#talentCount(advance.name, advance.specialization ?? '') >= (advance.multiplier ?? 1);
        }
        return false;
    }

    /**
     * The actor's rank in a skill (0 untrained, 1 trained, 2 +10, …): the skill's own,
     * or its specialisation entry's for a specialist skill.
     */
    #skillRank(skillName: string, specialization: string): number {
        const skill = this.#getActorSystem().skills?.[SkillKeyHelper.nameToKey(skillName)];
        if (skill === undefined) return 0;
        if (specialization === '') return rankOf(skill);
        const wanted = specialization.toLowerCase();
        const entry = skill.entries?.find((candidate) => candidate.name?.toLowerCase() === wanted || candidate.slug?.toLowerCase() === wanted);
        return entry === undefined ? 0 : rankOf(entry);
    }

    #hasTalent(talentName: string, specialization: string): boolean {
        return this.#talentCount(talentName, specialization) > 0;
    }

    /** How many copies of a talent (with that specialisation) the actor holds. */
    #talentCount(talentName: string, specialization: string): number {
        const searchName = specialization ? `${talentName} (${specialization})`.toLowerCase() : talentName.toLowerCase();
        return this.actor.items.filter((item) => item.type === 'talent' && item.name.toLowerCase() === searchName).length;
    }

    /**
     * A "choose one" career advance ("Trade (Any One)") with the specialisation the
     * player picks, or null when they cancel or the pick cannot be bought: a skill must
     * be held at the rank below the advance's, a talent's specialisation not held yet.
     */
    async #chooseAdvanceSpecialization(advance: AdvanceOption): Promise<AdvanceOption | null> {
        const level = advance.level ?? 1;
        let specialization: string | null;
        if (advance.type === 'skill') {
            const skillKey = SkillKeyHelper.nameToKey(advance.name);
            // A specialisation already past the rank below cannot be taken again.
            const unavailable = this.#liveSkillEntries(skillKey)
                .filter((entry) => rankOf(entry) !== level - 1)
                .map((entry) => entry.name ?? '')
                .filter((name) => name !== '');
            specialization = await this.#promptForSpecialization(skillKey, advance.name, unavailable);
            if (specialization === null || specialization === '') return null;
            if (this.#skillRank(advance.name, specialization) !== level - 1) {
                const key = level > 1 ? 'WH40K.Advancement.Specialization.NeedsRank' : 'WH40K.Advancement.Specialization.Duplicate';
                ui.notifications.warn(game.i18n.format(key, { skill: advance.name, name: specialization }));
                return null;
            }
        } else {
            const owned = this.actor.items
                .filter((item) => item.type === 'talent' && item.name.toLowerCase().startsWith(`${advance.name.toLowerCase()} (`))
                .map((item) => specializationOf(item.system));
            specialization = await this.#promptForTalentSpecialization(advance.name, owned);
            if (specialization === null || specialization === '') return null;
            if (this.#hasTalent(advance.name, specialization)) {
                ui.notifications.warn(game.i18n.format('WH40K.Advancement.Specialization.Duplicate', { skill: advance.name, name: specialization }));
                return null;
            }
        }
        return { ...advance, specialization, chooseSpecialization: false };
    }

    static #switchTab(this: AdvancementDialog, _event: Event, target: HTMLElement): void {
        const tab = target.dataset['tab'];
        if (tab !== undefined) {
            this.#activeTab = tab;
            void this.render();
        }
    }

    static #switchDiscipline(this: AdvancementDialog, _event: Event, target: HTMLElement): void {
        const discipline = target.dataset['discipline'];
        if (discipline !== undefined) {
            this.#activeDiscipline = discipline;
            void this.render();
        }
    }

    static #toggleAvailableOnly(this: AdvancementDialog, _event: Event, _target: HTMLElement): void {
        this.#psyAvailableOnly = !this.#psyAvailableOnly;
        void this.render();
    }

    /**
     * Shared purchase tail for the seven `#purchase*` handlers: confirm → spend
     * → `apply` (actor update/create + success toast) → mark-recent → render →
     * clear-recent (after 2s). The afford check and entry preparation stay in
     * each caller — their guard order varies. `content` overrides the default
     * `ConfirmPurchase` body (elite GM-approval warning); `spendLabel` overrides
     * the XP-ledger label when it differs from the confirm name (`Elite: …`);
     * omit `recentKey` to skip recent-purchase highlighting (psy rating, elite).
     */
    async #confirmAndSpend(opts: {
        cost: number;
        displayName: string;
        spendLabel?: string;
        content?: string;
        recentKey?: string;
        apply: () => Promise<void>;
    }): Promise<void> {
        const confirmed = await ConfirmationDialog.confirm({
            title: game.i18n.localize('WH40K.Advancement.Title'),
            content: opts.content ?? game.i18n.format('WH40K.Advancement.ConfirmPurchase', { cost: String(opts.cost), name: opts.displayName }),
        });
        if (!confirmed) return;

        // Serialize purchases on this client. The authorization below is a
        // CHECK, not a reservation — `experience.used` is derived, so nothing is
        // debited until `apply()` stamps the cost — and a double-click could
        // otherwise pass the same check twice before the first purchase landed
        // (#509).
        if (this.#purchaseInFlight) return;
        this.#purchaseInFlight = true;
        try {
            const result = await authorizeXPSpend(this.actor, opts.cost, opts.spendLabel ?? opts.displayName);
            if (!result.success) {
                ui.notifications.error(result.error ?? '');
                return;
            }

            await opts.apply();

            // The debit has landed and the derive has run: if the ledger went
            // into deficit anyway — a second client bought at the same moment —
            // say so here rather than letting it render as a bare negative.
            const overspent = assertWithinBudget(this.actor);
            if (overspent > 0) {
                ui.notifications.error(game.i18n.format('WH40K.Advancement.Error.Overspent', { amount: String(overspent) }));
            }
        } finally {
            this.#purchaseInFlight = false;
        }

        if (opts.recentKey !== undefined) this.#recentPurchases.add(opts.recentKey);
        void this.render();
        if (opts.recentKey !== undefined) {
            const key = opts.recentKey;
            setTimeout(() => this.#recentPurchases.delete(key), 2000);
        }
    }

    /** Take the career path the player picked at a branch point (operator ruling 2026-11-15). */
    static async #chooseCareerBranch(this: AdvancementDialog, _event: Event, target: HTMLElement): Promise<void> {
        const branch = target.dataset['branch'];
        if (branch === undefined || branch === '') return;
        const chosen = this.#getActorSystem().careerBranches ?? [];
        if (chosen.includes(branch)) return;
        await this.actor.update({ 'system.careerBranches': [...chosen, branch] });
        await this.render();
    }

    /**
     * Take an alternate rank or alternative career at the character's current rank.
     * An Alternate Rank's scheme stands in for that one rank; an Alternative Career's
     * advances replace the career's from that rank on. Asks first, since either
     * changes the advances the rank offers.
     */
    static async #takeAlternativeCareer(this: AdvancementDialog, _event: Event, target: HTMLElement): Promise<void> {
        const key = target.dataset['alternative'];
        const careerConfig = this.#getCareerConfig(this.#getSystemConfig());
        if (key === undefined || key === '' || careerConfig === null) return;
        const view = this.#alternativeCareerViews(careerConfig).find((entry) => entry.key === key);
        if (view?.canTake !== true) return;
        const rank = careerConfig.effectiveRank(this.actor);
        const confirmed = await ConfirmationDialog.confirm({
            title: game.i18n.localize('WH40K.Advancement.Title'),
            content: game.i18n.format(view.wholeCareer ? 'WH40K.Advancement.Alternative.ConfirmCareer' : 'WH40K.Advancement.Alternative.ConfirmRank', {
                name: view.name,
                rank: String(rank),
            }),
        });
        if (!confirmed) return;
        const taken = this.#getActorSystem().alternativeCareers ?? [];
        await this.actor.update({ 'system.alternativeCareers': [...taken, { identifier: key, rank }] });
        await this.render();
    }

    static async #purchaseCharacteristic(this: AdvancementDialog, _event: Event, target: HTMLElement): Promise<void> {
        const charKey = target.dataset['characteristic'];
        if (charKey === undefined) return;

        const char = this.#getActorSystem().characteristics?.[charKey];
        if (!char) return;

        const currentAdvances = char.advance ?? 0;
        const systemConfig = this.#getSystemConfig();
        const nextCost = systemConfig
            ? systemConfig.getCharacteristicAdvanceCost(this.actor, charKey, currentAdvances)
            : getNextCharacteristicCost(this.careerKey, charKey, currentAdvances);

        if (!nextCost) {
            ui.notifications.warn(game.i18n.localize('WH40K.Advancement.Error.MaxedOut'));
            return;
        }

        if (!canAfford(this.actor, nextCost.cost)) {
            ui.notifications.warn(game.i18n.localize('WH40K.Advancement.Error.CannotAfford'));
            return;
        }

        const charConfig = CONFIG.wh40k.characteristics[charKey];
        /* eslint-disable @typescript-eslint/no-unnecessary-condition, @typescript-eslint/strict-boolean-expressions -- noUncheckedIndexedAccess: characteristics and advancementTiers are CONFIG Records; index access may be absent */
        const charLabel = charConfig ? game.i18n.localize(charConfig.label) : charKey;
        const tierLabel = game.i18n.localize(CONFIG.wh40k.advancementTiers[nextCost.tier]?.label ?? nextCost.tier);
        /* eslint-enable @typescript-eslint/no-unnecessary-condition, @typescript-eslint/strict-boolean-expressions */

        await this.#confirmAndSpend({
            cost: nextCost.cost,
            displayName: `${charLabel} (${tierLabel})`,
            recentKey: `char:${charKey}`,
            apply: async () => {
                await this.actor.update({
                    [`system.characteristics.${charKey}.advance`]: currentAdvances + 1,
                    [`system.characteristics.${charKey}.cost`]: (char.cost ?? 0) + nextCost.cost,
                });
                ui.notifications.info(
                    game.i18n.format('WH40K.Advancement.PurchasedCharacteristic', {
                        char: charLabel,
                        tier: tierLabel,
                        cost: String(nextCost.cost),
                    }),
                );
            },
        });
    }

    static async #purchaseAdvance(this: AdvancementDialog, _event: Event, target: HTMLElement): Promise<void> {
        const advanceIndex = parseInt(target.dataset['index'] ?? '0', 10);
        const advanceType = target.dataset['type'];

        const systemConfig = this.#getSystemConfig();
        if (systemConfig?.usesAptitudes === true && advanceType === 'skill') {
            const aptitudeConfig = this.#getAptitudeConfig(systemConfig);
            if (!aptitudeConfig) return;
            await this.#purchaseAptitudeSkillAt(advanceIndex, aptitudeConfig);
            return;
        }
        if (systemConfig?.usesAptitudes === true && advanceType === 'talent') {
            const aptitudeConfig = this.#getAptitudeConfig(systemConfig);
            if (!aptitudeConfig) return;
            await this.#purchaseAptitudeTalentAt(advanceIndex, aptitudeConfig);
            return;
        }
        if (systemConfig?.usesAptitudes === true && advanceType === 'psychic-power') {
            await this.#purchasePsychicPowerAt(advanceIndex);
            return;
        }
        if (systemConfig?.usesAptitudes === true && advanceType === 'elite') {
            await this.#purchaseEliteAt(advanceIndex);
            return;
        }

        const typeAdvances = this.#careerAdvances(systemConfig).filter((a) => a.type === advanceType);
        const listed = typeAdvances[advanceIndex];

        /* eslint-disable-next-line @typescript-eslint/no-unnecessary-condition, @typescript-eslint/strict-boolean-expressions -- noUncheckedIndexedAccess: typeAdvances is an array; index may be out of bounds */
        if (!listed) return;

        if (!canAfford(this.actor, listed.cost)) {
            ui.notifications.warn(game.i18n.localize('WH40K.Advancement.Error.CannotAfford'));
            return;
        }

        const prereqResult = checkPrerequisites(this.actor, listed.prerequisites ?? []);
        if (!prereqResult.valid) {
            ui.notifications.warn(
                game.i18n.format('WH40K.Advancement.Error.PrerequisitesNotMet', {
                    reasons: prereqResult.unmet.join(', '),
                }),
            );
            return;
        }

        // A "choose one" advance is bought for the specialisation the player picks.
        const advance = listed.chooseSpecialization === true ? await this.#chooseAdvanceSpecialization(listed) : listed;
        if (advance === null) return;

        const displayName =
            advance.specialization !== undefined && advance.specialization.length > 0 ? `${advance.name} (${advance.specialization})` : advance.name;

        const id = `${listed.type}:${listed.name}:${listed.specialization ?? ''}`;
        await this.#confirmAndSpend({
            cost: advance.cost,
            displayName,
            recentKey: id,
            apply: async () => {
                if (advance.type === 'skill') {
                    await this.#applySkillAdvance(advance);
                    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- AdvanceOption.type union may grow; exhaustive guard is defensive
                } else if (advance.type === 'talent') {
                    await this.#applyTalentAdvance(advance);
                }
                ui.notifications.info(
                    game.i18n.format('WH40K.Advancement.Purchased', {
                        name: displayName,
                        cost: String(advance.cost),
                    }),
                );
            },
        });
    }

    // eslint-disable-next-line complexity -- purchase flow is inherently branchy: new-spec / bump-entry / simple cases; extracting sub-methods would scatter the guard-and-update sequence
    async #purchaseAptitudeSkillAt(advanceIndex: number, systemConfig: AptitudeBasedSystemConfig): Promise<void> {
        const prepared = this.#prepareAptitudeSkills(systemConfig);
        const entry = prepared[advanceIndex];
        /* eslint-disable-next-line @typescript-eslint/no-unnecessary-condition, @typescript-eslint/strict-boolean-expressions -- noUncheckedIndexedAccess: prepared is an array; index may be out of bounds */
        if (!entry || entry.owned || entry.cost === null) return;

        const actorSkill = this.#getActorSystem().skills?.[entry.skillKey];
        if (!actorSkill) return;

        if (!canAfford(this.actor, entry.cost)) {
            ui.notifications.warn(game.i18n.localize('WH40K.Advancement.Error.CannotAfford'));
            return;
        }

        // `entry.cost` is narrowed to a number by the guard above; capture it so the
        // narrowing survives into the #confirmAndSpend apply closures.
        const cost = entry.cost;

        // Specialist skill: adding a new specialization (prompt for name)
        if (entry.specialization === '__new') {
            const skillLabel = entry.skillLabel ?? entry.name;
            const specName = await this.#promptForSpecialization(
                entry.skillKey,
                skillLabel,
                (actorSkill.entries ?? []).map((e) => e.name ?? '').filter((n) => n !== ''),
            );
            if (specName === null || specName.length === 0) return;

            // Dedup on the SLUG, not the raw lower-cased name (#498). The roll engine
            // matches a specialisation by name OR slug (`#skillRank`), so
            // "High Gothic", "high gothic" and "High-Gothic" are the same skill to it
            // — but a raw name compare treats them as three, letting a player pay
            // three times for one skill and splitting the ranks across tracks.
            const newSlug = specializationSlug(specName);
            const existing = (actorSkill.entries ?? []).some(
                (e) => specializationSlug(e.slug ?? '') === newSlug || specializationSlug(e.name ?? '') === newSlug,
            );
            if (existing) {
                ui.notifications.warn(game.i18n.format('WH40K.Advancement.Specialization.Duplicate', { skill: skillLabel, name: specName }));
                return;
            }

            const addDisplayName = `${skillLabel} (${specName}) — ${entry.nextLabel}`;
            await this.#confirmAndSpend({
                cost,
                displayName: addDisplayName,
                recentKey: entry.id,
                apply: async () => {
                    const newEntry = {
                        name: specName,
                        slug: specializationSlug(specName),
                        advance: 1,
                        bonus: 0,
                        cost,
                    };
                    // Re-read inside apply() rather than reusing the snapshot taken
                    // when the list was built: a grant or a concurrent advancement may
                    // have rewritten `entries` while the prompt was open, and replacing
                    // the whole array from a stale copy would silently drop it (#498).
                    const liveEntries = this.#liveSkillEntries(entry.skillKey);
                    if (liveEntries.some((e) => specializationSlug(e.slug ?? e.name ?? '') === newSlug)) {
                        ui.notifications.warn(game.i18n.format('WH40K.Advancement.Specialization.Duplicate', { skill: skillLabel, name: specName }));
                        return;
                    }
                    await this.actor.update({
                        [`system.skills.${entry.skillKey}.entries`]: [...liveEntries, newEntry],
                    });
                    ui.notifications.info(game.i18n.format('WH40K.Advancement.Purchased', { name: addDisplayName, cost: String(cost) }));
                },
            });
            return;
        }

        // Specialist skill: bumping an existing entry
        if (entry.specialization !== undefined && entry.specialization.length > 0) {
            const entryIndex = (actorSkill.entries ?? []).findIndex((e) => (e.name ?? '').toLowerCase() === entry.specialization?.toLowerCase());
            if (entryIndex < 0) return;

            const bumpDisplayName = entry.nextLabel !== null && entry.nextLabel.length > 0 ? `${entry.name} — ${entry.nextLabel}` : entry.name;
            await this.#confirmAndSpend({
                cost,
                displayName: bumpDisplayName,
                recentKey: entry.id,
                apply: async () => {
                    // Re-resolve the index by SPECIALISATION at write time. The index
                    // captured when the list was built is invalidated by any reorder
                    // or concurrent insert, and writing to a stale one bumps somebody
                    // else's skill (#498).
                    const liveEntries = this.#liveSkillEntries(entry.skillKey);
                    const target = specializationSlug(entry.specialization ?? '');
                    const liveIndex = liveEntries.findIndex((e) => specializationSlug(e.slug ?? e.name ?? '') === target);
                    if (liveIndex < 0) {
                        ui.notifications.warn(game.i18n.format('WH40K.Advancement.Specialization.Missing', { name: bumpDisplayName }));
                        return;
                    }
                    const bumpCurrentAdvance = liveEntries[liveIndex]?.advance ?? 0;
                    const bumpCurrentCost = liveEntries[liveIndex]?.cost ?? 0;
                    await this.actor.update({
                        [`system.skills.${entry.skillKey}.entries.${liveIndex}.advance`]: bumpCurrentAdvance + 1,
                        [`system.skills.${entry.skillKey}.entries.${liveIndex}.cost`]: bumpCurrentCost + cost,
                    });
                    ui.notifications.info(game.i18n.format('WH40K.Advancement.Purchased', { name: bumpDisplayName, cost: String(cost) }));
                },
            });
            return;
        }

        // Basic skill: single track
        const displayName = entry.nextLabel !== null && entry.nextLabel.length > 0 ? `${entry.name} (${entry.nextLabel})` : entry.name;
        await this.#confirmAndSpend({
            cost,
            displayName,
            recentKey: entry.id,
            apply: async () => {
                const currentAdvance = actorSkill.advance ?? 0;
                const currentCost = actorSkill.cost ?? 0;
                await this.actor.update({
                    [`system.skills.${entry.skillKey}.advance`]: currentAdvance + 1,
                    [`system.skills.${entry.skillKey}.cost`]: currentCost + cost,
                });
                ui.notifications.info(game.i18n.format('WH40K.Advancement.Purchased', { name: displayName, cost: String(cost) }));
            },
        });
    }

    /**
     * Choose a specialisation for a specialist skill (#498).
     *
     * Offers the RULEBOOK'S list for this skill — indexed from the skill
     * compendium documents by `skill-pack-index.ts` — instead of the
     * bare text box this used to be. Nothing validated the typed string, so a
     * near-miss spelling ("Imperial" for "Imperium") created a new paid track the
     * roll engine could not match: XP spent on a skill that rolls untrained
     * (#225). Picking from the list makes that unreachable for canonical entries.
     *
     * A GM can still author a non-canonical specialisation, but it is now a
     * deliberate choice ("Other…") rather than the only path. Specialisations the
     * character already owns are omitted — buying one twice is not a thing.
     * @param {string} skillKey  The actor's skill key.
     * @param {string} skillLabel  Display label, for the dialog title.
     * @param {string[]} owned  Specialisations already on the character.
     * @returns {Promise<string | null>}  The chosen name, or null when cancelled.
     */
    /**
     * The skill's CURRENT specialisation entries, read at write time.
     *
     * Every write path re-reads through this rather than reusing the snapshot
     * taken when the purchase list was built: a grant or a concurrent
     * advancement may have rewritten `entries` while the prompt was open, and
     * both replacing the array and indexing into it from a stale copy silently
     * corrupt somebody's skill (#498).
     * @param {string} skillKey  The actor's skill key.
     * @returns {Array<{name?: string, slug?: string, advance?: number, cost?: number}>}  Live entries.
     */
    #liveSkillEntries(skillKey: string): Array<{ name?: string; slug?: string; advance?: number; cost?: number }> {
        const skills = this.actor.system.skills as
            | Record<string, { entries?: Array<{ name?: string; slug?: string; advance?: number; cost?: number }> }>
            | undefined;
        return skills?.[skillKey]?.entries ?? [];
    }

    async #promptForSpecialization(skillKey: string, skillLabel: string, owned: string[] = []): Promise<string | null> {
        const ownedSlugs = new Set(owned.map((name) => specializationSlug(name)));
        const canonical = getSpecializationsForSkill(skillKey, this.actor.system.gameSystem).filter((name) => !ownedSlugs.has(specializationSlug(name)));

        const options = canonical.map((name) => `<option value="${foundry.utils.escapeHTML(name)}">${foundry.utils.escapeHTML(name)}</option>`).join('');
        // With no authored list there is nothing to pick from, so the free-text
        // field IS the interface rather than an escape hatch from one.
        const chooser =
            canonical.length > 0
                ? `<div class="form-group">
                <label>${game.i18n.localize('WH40K.Advancement.Specialization.Choose')}</label>
                <select name="canonical" style="width:100%">${options}<option value="__other">${game.i18n.localize(
                      'WH40K.Advancement.Specialization.Other',
                  )}</option></select>
            </div>
            <div class="form-group" data-other-row style="display:none">
                <label>${game.i18n.localize('WH40K.Advancement.Specialization.Custom')}</label>
                <input type="text" name="custom" style="width:100%" />
            </div>`
                : `<div class="form-group">
                <label>${game.i18n.localize('WH40K.Advancement.Specialization.Custom')}</label>
                <input type="text" name="custom" style="width:100%" autofocus />
            </div>`;

        const content = `${chooser}<p class="notes">${game.i18n.format('WH40K.Advancement.Specialization.Note', { skill: skillLabel })}</p>`;

        const result = await dialogV2.prompt({
            window: { title: game.i18n.format('WH40K.Advancement.Specialization.Title', { skill: skillLabel }) },
            content,
            ok: {
                label: game.i18n.localize('WH40K.Advancement.Specialization.Purchase'),
                callback: (_event: Event, _button: HTMLButtonElement, dialog: PromptDialog): string => {
                    const root = promptRoot(dialog);
                    if (root === null) return '';
                    const select = root.querySelector<HTMLSelectElement>('select[name="canonical"]');
                    const custom = root.querySelector<HTMLInputElement>('input[name="custom"]');
                    if (select !== null && select.value !== '__other') return select.value;
                    return custom?.value.trim() ?? '';
                },
            },
            rejectClose: false,
            render: (_event: Event, dialog: PromptDialog): void => {
                // Reveal the free-text row only when "Other…" is chosen, so the
                // custom path stays visible-on-purpose rather than always present.
                const root = promptRoot(dialog);
                const select = root?.querySelector<HTMLSelectElement>('select[name="canonical"]') ?? null;
                const row = root?.querySelector<HTMLElement>('[data-other-row]') ?? null;
                if (select === null || row === null) return;
                select.addEventListener('change', () => {
                    row.style.display = select.value === '__other' ? '' : 'none';
                });
            },
        });

        const chosen = typeof result === 'string' ? result.trim() : '';
        return chosen.length > 0 ? chosen : null;
    }

    async #purchaseAptitudeTalentAt(advanceIndex: number, systemConfig: AptitudeBasedSystemConfig): Promise<void> {
        const prepared = await this.#prepareAptitudeTalents(systemConfig);
        const entry = prepared[advanceIndex];
        /* eslint-disable-next-line @typescript-eslint/no-unnecessary-condition, @typescript-eslint/strict-boolean-expressions -- noUncheckedIndexedAccess: prepared is an array; index may be out of bounds */
        if (!entry || entry.blocked || entry.cost === null) return;

        if (!canAfford(this.actor, entry.cost)) {
            ui.notifications.warn(game.i18n.localize('WH40K.Advancement.Error.CannotAfford'));
            return;
        }

        // Resolve compendium doc to get full data
        const sourceDoc = await fromUuid(entry.uuid);
        if (!sourceDoc) {
            ui.notifications.error(game.i18n.format('WH40K.Advancement.TalentLoadFailed', { name: entry.name }));
            return;
        }

        let specialization = '';
        let displayName = entry.name;
        if (entry.kind === 'specialist') {
            const spec = await this.#promptForTalentSpecialization(entry.name, entry.ownedSpecs ?? []);
            if (spec === null || spec.length === 0) return;
            specialization = spec;
            displayName = `${entry.name} (${spec})`;
        } else if (entry.kind === 'stackable') {
            displayName = `${entry.name} (Rank ${(entry.currentRank ?? 0) + 1})`;
        }

        await this.#confirmAndSpend({
            cost: entry.cost,
            displayName,
            recentKey: entry.id,
            apply: async () => {
                if (entry.kind === 'stackable') {
                    // Find existing talent item on actor, bump rank; create if missing
                    const base = entry.name.toLowerCase();
                    const existing = this.actor.items.find((i) => i.type === 'talent' && i.name.toLowerCase() === base);
                    if (existing) {
                        // eslint-disable-next-line no-restricted-syntax -- stackable talents default to rank 1 when not previously incremented
                        const currentRank = (existing.system as { rank?: number }).rank ?? 1;
                        await existing.update({ 'system.rank': currentRank + 1 });
                    } else {
                        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Document#toObject() returns a plain data payload typed as object
                        const data = sourceDoc.toObject() as Record<string, unknown> & { system: Record<string, unknown> };
                        data['_id'] = foundry.utils.randomID();
                        data.system['rank'] = 1;
                        await this.actor.createEmbeddedDocuments('Item', [data] as never[]);
                    }
                } else {
                    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Document#toObject() returns a plain data payload typed as object
                    const data = sourceDoc.toObject() as Record<string, unknown> & { system: Record<string, unknown> };
                    data['_id'] = foundry.utils.randomID();
                    if (specialization) {
                        data['name'] = `${entry.name} (${specialization})`;
                        data.system['specialization'] = specialization;
                        data.system['hasSpecialization'] = true;
                    }
                    await this.actor.createEmbeddedDocuments('Item', [data] as never[]);
                }
                ui.notifications.info(game.i18n.format('WH40K.Advancement.Purchased', { name: displayName, cost: String(entry.cost) }));
            },
        });
    }

    async #promptForTalentSpecialization(talentName: string, ownedSpecs: string[]): Promise<string | null> {
        const ownedNote = ownedSpecs.length
            ? `<p class="notes">${game.i18n.format('WH40K.Advancement.TalentSpecialisationOwned', { owned: ownedSpecs.join(', ') })}</p>`
            : '';
        const content = `<div class="form-group">
            <label>${game.i18n.localize('WH40K.Advancement.Specialization.Choose')}</label>
            <input type="text" name="specialization" placeholder="${game.i18n.localize('WH40K.Advancement.TalentSpecialisationPlaceholder')}"
                autofocus style="width:100%; margin-top:0.25em"/>
            ${ownedNote}
        </div>`;
        return new Promise((resolve) => {
            new foundry.appv1.api.Dialog({
                title: game.i18n.format('WH40K.Advancement.TalentSpecialisationTitle', { talent: talentName }),
                content,
                buttons: {
                    ok: {
                        icon: '<i class="fas fa-check"></i>',
                        label: game.i18n.localize('WH40K.Advancement.Specialization.Purchase'),
                        callback: (html: JQuery) => {
                            const value = (html.find('input[name="specialization"]').val() as string | undefined)?.trim() ?? '';
                            if (value.length > 0 && ownedSpecs.some((s) => s.toLowerCase() === value.toLowerCase())) {
                                ui.notifications.warn(game.i18n.localize('WH40K.Advancement.SpecializationAlreadyOwned'));
                                resolve(null);
                                return;
                            }
                            resolve(value.length > 0 ? value : null);
                        },
                    },
                    cancel: {
                        icon: '<i class="fas fa-times"></i>',
                        label: game.i18n.localize('WH40K.Cancel'),
                        callback: () => resolve(null),
                    },
                },
                default: 'ok',
            }).render();
        });
    }

    static async #purchasePsyRating(this: AdvancementDialog, _event: Event, _target: HTMLElement): Promise<void> {
        const sys = this.#getActorSystem();
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: psy may be absent on non-psychic actors at runtime
        const currentRating = sys?.psy?.rating ?? 0;
        const nextRating = currentRating + 1;
        if (nextRating > 10) {
            ui.notifications.warn(game.i18n.localize('WH40K.Advancement.PsyRatingMaximum'));
            return;
        }
        const cost = nextRating * 200;
        if (!canAfford(this.actor, cost)) {
            ui.notifications.warn(game.i18n.localize('WH40K.Advancement.Error.CannotAfford'));
            return;
        }

        const displayName = localizeKey('WH40K.Advancement.Prereq.Chip.PsyRating', { rating: nextRating });
        await this.#confirmAndSpend({
            cost,
            displayName,
            apply: async () => {
                await this.actor.update({ 'system.psy.rating': nextRating });
                ui.notifications.info(game.i18n.format('WH40K.Advancement.Purchased', { name: displayName, cost: String(cost) }));
            },
        });
    }

    async #purchasePsychicPowerAt(advanceIndex: number): Promise<void> {
        const systemConfig = this.#getSystemConfig();
        const aptitudeConfig = this.#getAptitudeConfig(systemConfig);
        if (!aptitudeConfig) return;
        const psy = await this.#preparePsychic(aptitudeConfig);
        // Flat index across disciplines, assigned in preparePsychic
        const flat = psy.disciplines.flatMap((d) => d.items);
        const entry = flat.find((p) => p.index === advanceIndex);
        if (!entry || entry.owned || entry.blocked) return;

        if (!canAfford(this.actor, entry.cost)) {
            ui.notifications.warn(game.i18n.localize('WH40K.Advancement.Error.CannotAfford'));
            return;
        }

        const sourceDoc = await fromUuid(entry.uuid);
        if (!sourceDoc) {
            ui.notifications.error(game.i18n.format('WH40K.Advancement.PowerLoadFailed', { name: entry.name }));
            return;
        }

        await this.#confirmAndSpend({
            cost: entry.cost,
            displayName: entry.name,
            recentKey: entry.id,
            apply: async () => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Document#toObject() returns a plain data payload typed as object
                const data = sourceDoc.toObject() as Record<string, unknown> & { system: Record<string, unknown> };
                data['_id'] = foundry.utils.randomID();
                await this.actor.createEmbeddedDocuments('Item', [data] as never[]);
                ui.notifications.info(game.i18n.format('WH40K.Advancement.Purchased', { name: entry.name, cost: String(entry.cost) }));
            },
        });
    }

    async #purchaseEliteAt(advanceIndex: number): Promise<void> {
        const panel = this.#prepareTraitPanel();
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: elites may be absent when actor has no trait panel data
        const entry = panel.elites?.find((e) => e.index === advanceIndex);
        if (!entry || entry.owned) return;

        if (!canAfford(this.actor, entry.cost)) {
            ui.notifications.warn(game.i18n.localize('WH40K.Advancement.Error.CannotAfford'));
            return;
        }

        const sourceDoc = await fromUuid(entry.uuid);
        if (!sourceDoc) {
            ui.notifications.error(game.i18n.format('WH40K.Advancement.EliteAdvanceLoadFailed', { name: entry.name }));
            return;
        }

        await this.#confirmAndSpend({
            cost: entry.cost,
            displayName: entry.name,
            spendLabel: game.i18n.format('WH40K.Advancement.EliteSpendLabel', { name: entry.name }),
            content: `<p>${game.i18n.format('WH40K.Advancement.ConfirmPurchase', { cost: String(entry.cost), name: entry.name })}</p>
                <p class="notes"><i class="fas fa-exclamation-triangle"></i> ${game.i18n.localize('WH40K.Advancement.EliteApprovalNote')}</p>`,
            apply: async () => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Document#toObject() returns a plain data payload typed as object
                const itemData = sourceDoc.toObject() as Record<string, unknown> & { system: Record<string, unknown> };
                itemData['_id'] = foundry.utils.randomID();
                itemData['type'] = 'originPath';
                // Linked to its compendium document, which is how the dialog knows it is owned (#684).
                itemData['_stats'] = { ...(itemData['_stats'] as object | undefined), compendiumSource: entry.uuid };
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry createEmbeddedDocuments returns plain Document refs
                const [created] = (await this.actor.createEmbeddedDocuments('Item', [itemData] as never[])) as unknown as Item[];

                try {
                    const { GrantsManager } = await import('../../managers/grants-manager.ts');
                    // eslint-disable-next-line no-restricted-syntax -- boundary: cross-cast between Foundry Item and project WH40KItem
                    await GrantsManager.applyItemGrants(created as unknown as WH40KItem, this.actor, { showNotification: false });
                } catch (err) {
                    console.warn('Elite grant application failed (item was still added):', err);
                }

                ui.notifications.info(game.i18n.format('WH40K.Advancement.Purchased', { name: entry.name, cost: String(entry.cost) }));
            },
        });
    }

    async #applySkillAdvance(advance: AdvanceOption): Promise<void> {
        const skillKey = SkillKeyHelper.nameToKey(advance.name);
        if (!skillKey) {
            console.warn(`AdvancementDialog: Unknown skill name "${advance.name}"`);
            return;
        }

        if (advance.specialization !== undefined && advance.specialization.length > 0) {
            const currentEntries = this.#getActorSystem().skills?.[skillKey]?.entries ?? [];
            const entryIndex = currentEntries.findIndex((e) => (e.name ?? '').toLowerCase() === advance.specialization?.toLowerCase());

            if (entryIndex >= 0) {
                const currentAdvance = currentEntries[entryIndex]?.advance ?? 0;
                const currentCost = currentEntries[entryIndex]?.cost ?? 0;
                await this.actor.update({
                    [`system.skills.${skillKey}.entries.${entryIndex}.advance`]: Math.max(currentAdvance + 1, advance.level ?? 0),
                    [`system.skills.${skillKey}.entries.${entryIndex}.cost`]: currentCost + advance.cost,
                });
            } else {
                const newEntry = {
                    name: advance.specialization,
                    slug: advance.specialization.toLowerCase().replace(/\s+/g, '-'),
                    advance: advance.level ?? 1,
                    bonus: 0,
                    cost: advance.cost,
                };
                await this.actor.update({
                    [`system.skills.${skillKey}.entries`]: [...currentEntries, newEntry],
                });
            }
        } else {
            const currentAdvance = this.#getActorSystem().skills?.[skillKey]?.advance ?? 0;
            const currentCost = this.#getActorSystem().skills?.[skillKey]?.cost ?? 0;
            await this.actor.update({
                // A levelled advance ("+10") lands at its rank even on a skill an origin trained without an advance.
                [`system.skills.${skillKey}.advance`]: Math.max(currentAdvance + 1, advance.level ?? 0),
                [`system.skills.${skillKey}.cost`]: currentCost + advance.cost,
            });
        }
    }

    async #applyTalentAdvance(advance: AdvanceOption): Promise<void> {
        const talentName =
            advance.specialization !== undefined && advance.specialization.length > 0 ? `${advance.name} (${advance.specialization})` : advance.name;
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Document#toObject() returns a plain data payload
        let talentData: (Record<string, unknown> & { system: Record<string, unknown> }) | null = null;

        // The actor's own line's talent packs only: Hatred exists in six lines with six bodies.
        const packs = game.packs.filter((p) => p.documentName === 'Item' && isLineBookPack(p.metadata, this.#getGameSystemId(), 'talents'));
        // A specialised talent is one document taken per specialisation: find it by its full
        // name first (a book that prints one per specialisation), then by its base name.
        const wanted = talentName === advance.name ? [talentName] : [talentName, advance.name];
        for (const name of wanted) {
            for (const pack of packs) {
                // eslint-disable-next-line no-await-in-loop -- sequential compendium pack scan: the first pack holding the talent wins
                const index = await pack.getIndex({ fields: ['name', 'type'] });
                const match = index.find((rawI) => {
                    const i = rawI as CompendiumIndexEntry;
                    return i.type === 'talent' && i.name.toLowerCase() === name.toLowerCase();
                });
                if (!match) continue;
                // eslint-disable-next-line no-await-in-loop -- sequential compendium pack scan: the first pack holding the talent wins
                const doc = await pack.getDocument(match._id);
                if (doc) {
                    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Document#toObject() returns a plain data payload
                    talentData = doc.toObject() as Record<string, unknown> & { system: Record<string, unknown> };
                    if (name !== talentName) {
                        talentData['name'] = talentName;
                        talentData.system['specialization'] = advance.specialization ?? '';
                    }
                }
                break;
            }
            if (talentData !== null) break;
        }

        /* eslint-disable-next-line no-restricted-syntax -- dialog state: talentData is null when no compendium match found; ??= initializes inline default */
        talentData ??= {
            name: talentName,
            type: 'talent',
            system: {
                cost: advance.cost,
                description: '',
            },
        };

        talentData.system['cost'] = advance.cost;
        await this.actor.createEmbeddedDocuments('Item', [talentData] as never[]);
    }

    /**
     * Open an entry's compendium sheet. An entry that carries its compendium UUID opens
     * it at once; a skill (a value on the actor, so its advance names no document) is
     * found by name and type in the actor's own line's packs first. The old lookup read
     * every installed pack's index in turn, so a click sat silent for many seconds.
     */
    static async #openCompendiumItem(this: AdvancementDialog, event: Event, target: HTMLElement): Promise<void> {
        event.preventDefault();
        event.stopPropagation();

        const uuid = target.dataset['uuid'];
        const itemName = target.dataset['name'];
        const itemType = target.dataset['type'];

        if (uuid !== undefined && uuid !== '') {
            const doc = await fromUuid(uuid);
            if (doc !== null) {
                openSheet(doc);
                return;
            }
        }
        if (itemName === undefined) return;

        const wanted = itemName.toLowerCase();
        const packs = packsLineFirst(
            game.packs.filter((p) => p.documentName === 'Item'),
            this.#getGameSystemId(),
        );
        /* eslint-disable no-await-in-loop -- sequential compendium pack scan: each pack must be awaited before deciding whether to continue or break */
        for (const pack of packs) {
            const index = await pack.getIndex({ fields: ['name', 'type'] });
            const match = index.find((rawI) => {
                const i = rawI as CompendiumIndexEntry;
                return (itemType === undefined || i.type === itemType) && i.name.toLowerCase() === wanted;
            });

            if (match) {
                const doc = await pack.getDocument(match._id);
                if (doc != null) openSheet(doc);
                return;
            }
        }
        /* eslint-enable no-await-in-loop */

        ui.notifications.warn(game.i18n.format('WH40K.Advancement.ItemNotFound', { name: itemName }));
    }
}
