/**
 * @file Intermediate base for career-table-based systems with 3 skill ranks.
 * Used by RT, DH1e, and DW.
 *
 * Costs are looked up from per-career tables. Characters can only
 * purchase advances listed in their career's rank table.
 * Skill ranks: Trained / +10 / +20 (3 levels).
 * Characteristic tiers: Simple / Intermediate / Trained / Expert (4 tiers).
 */

import { isStoredRank, MISSED_RANK_SURCHARGE, rankForExperience } from '../../rules/career-rank.ts';
import type { UntrainedSkillRules } from '../../rules/untrained-skill.ts';
import { BaseSystemConfig } from './base-system-config.ts';
import type { SkillRankDef, CharacteristicTierDef, AdvanceCostResult, AdvanceOption, Prerequisite, SystemConfigActor } from './types.ts';

type CharacteristicCosts = { [charKey: string]: { [tier: string]: number | undefined } };
type CareerRankEntry = { rank: number; branch?: string; title?: string; minXp?: number | null; advances: AdvanceOption[] };

/**
 * An alternate rank or alternative career a career offers (DH1), as the career
 * registry holds it. `span: 'rank'` (an Alternate Rank) is swapped for the one rank
 * it is taken at; `span: 'career'` (an Alternative Career) replaces the career from
 * that rank on.
 */
interface CareerAlternative {
    key: string;
    name: string;
    fromRank: number;
    span: 'rank' | 'career';
    /** An Alternate Starting Rank: held only by a character created into it, never offered in play. */
    startingOnly?: boolean;
    /** How long its cost table applies: alongside the host's (the default), in its place for the whole career, or only at its rank. */
    costsScope?: 'alongside' | 'career' | 'rank';
    requirements: Prerequisite[];
    requirementsText: string;
    ranks: readonly CareerRankEntry[];
    costs: CharacteristicCosts;
}

interface CareerEntry {
    CHARACTERISTIC_COSTS?: CharacteristicCosts;
    RANK_1_ADVANCES?: AdvanceOption[];
    /** Every authored rank's advances (operator ruling 2026-11-14: every rank). */
    RANKS?: readonly CareerRankEntry[];
    /** The alternative careers it can switch to. */
    ALTERNATIVES?: readonly CareerAlternative[];
}

/** An alternative career the actor took, with the rank it took it at. */
interface TakenAlternative {
    alternative: CareerAlternative;
    rank: number;
}

/** A branch point the actor has reached but not chosen: the rank and the paths it offers. */
export interface CareerBranchChoice {
    rank: number;
    options: Array<{ branch: string; title: string }>;
}

/** The career paths the actor chose, by branch id. */
function actorBranches(actor: SystemConfigActor): readonly string[] {
    const branches = actor.system.careerBranches;
    return Array.isArray(branches) ? branches.filter((branch): branch is string => typeof branch === 'string') : [];
}

/** The alternative careers the actor took: each identifier with the rank it was taken at. */
function actorAlternatives(actor: SystemConfigActor): Array<{ identifier: string; rank: number }> {
    const taken = actor.system.alternativeCareers;
    if (!Array.isArray(taken)) return [];
    return taken.filter(
        (entry): entry is { identifier: string; rank: number } =>
            typeof entry === 'object' &&
            entry !== null &&
            'identifier' in entry &&
            typeof entry.identifier === 'string' &&
            'rank' in entry &&
            typeof entry.rank === 'number',
    );
}

/**
 * The alternatives of `career` the actor took, in rank order: those taken in play, and
 * the one its recorded career names (a character created straight into an alternative
 * holds it from the rank it opens at).
 */
function takenAlternatives(career: CareerEntry | undefined, actor: SystemConfigActor, recordedKey: string | null): TakenAlternative[] {
    const taken: TakenAlternative[] = [];
    for (const { identifier, rank } of actorAlternatives(actor)) {
        const alternative = career?.ALTERNATIVES?.find((entry) => entry.key === identifier);
        if (alternative !== undefined) taken.push({ alternative, rank });
    }
    const recorded = career?.ALTERNATIVES?.find((entry) => entry.key === recordedKey);
    if (recorded !== undefined && !taken.some((entry) => entry.alternative.key === recorded.key))
        taken.push({ alternative: recorded, rank: recorded.fromRank });
    return taken.sort((a, b) => a.rank - b.rank);
}

/** What the actor's taken alternatives do to its career: the ranks each Alternate Rank stands in for, and any Alternative Career. */
interface CareerDetours {
    /** Host rank → the Alternate Rank swapped in for it. */
    swapped: Map<number, CareerAlternative>;
    /** The Alternative Career taken, replacing the career from its rank on; null when none. */
    career: TakenAlternative | null;
}

function careerDetours(taken: readonly TakenAlternative[]): CareerDetours {
    const swapped = new Map<number, CareerAlternative>();
    let career: TakenAlternative | null = null;
    for (const entry of taken) {
        if (career !== null) break;
        if (entry.alternative.span === 'career') career = entry;
        else if (!swapped.has(entry.rank)) swapped.set(entry.rank, entry.alternative);
    }
    return { swapped, career };
}

/** An Alternate Rank's whole advance scheme: it stands in for one rank, whatever ranks it was authored under. */
function schemeAdvances(alternative: CareerAlternative): AdvanceOption[] {
    return alternative.ranks.flatMap((entry) => entry.advances);
}

/** Whether a rank entry is on a path the character is on: unbranched, or a branch it chose. */
function onChosenPath(entry: CareerRankEntry, chosen: readonly string[]): boolean {
    return entry.branch === undefined || entry.branch === '' || chosen.includes(entry.branch);
}

export abstract class CareerBasedSystemConfig extends BaseSystemConfig {
    readonly usesAptitudes = false;
    readonly usesCareerTables = true;
    /** DH1, RT and DW: an Advanced skill can't be attempted untrained; a Basic one rolls at half the characteristic (#757). */
    readonly untrainedSkills: UntrainedSkillRules = { rule: 'advanced', listed: {} };

    // ── 3-Level Skill Ranks ──────────────────────────────────────

    getSkillRanks(): SkillRankDef[] {
        return [
            { level: 1, key: 'trained', label: 'WH40K.Skills.RankShort.T', tooltip: 'WH40K.Skills.Rank.Trained', bonus: 0 },
            { level: 2, key: 'plus10', label: 'WH40K.Skills.RankShort.Plus10', tooltip: 'WH40K.Skills.Rank.Plus10', bonus: 10 },
            { level: 3, key: 'plus20', label: 'WH40K.Skills.RankShort.Plus20', tooltip: 'WH40K.Skills.Rank.Plus20', bonus: 20 },
        ];
    }

    // ── 4-Tier Characteristic Advancement ────────────────────────

    getCharacteristicTiers(): CharacteristicTierDef[] {
        return [
            { key: 'simple', label: 'WH40K.Advancement.Tier.Simple' },
            { key: 'intermediate', label: 'WH40K.Advancement.Tier.Intermediate' },
            { key: 'trained', label: 'WH40K.Advancement.Tier.Trained' },
            { key: 'expert', label: 'WH40K.Advancement.Tier.Expert' },
        ];
    }

    // ── Career Lookup (abstract — subclasses provide data) ───────

    /** Get the career module registry for this system */
    // eslint-disable-next-line no-restricted-syntax -- boundary: career module namespaces are opaque; concrete types are structurally CareerEntry but typed as unknown at the registry boundary
    abstract getCareerRegistry(): Record<string, unknown>;

    /** Resolve the character's career key from actor data */
    abstract resolveCareerKey(actor: SystemConfigActor): string | null;

    /**
     * The registry key of the career whose table the actor buys from. That is its
     * recorded career, unless the recorded career is an alternative career (a DH1
     * Factor of the Lathes, recorded at creation): then it is the one career that
     * offers that alternative, which the actor holds as taken. An alternative several
     * careers offer resolves to none, since its host can't be told.
     */
    protected hostCareerKey(actor: SystemConfigActor): string | null {
        const careerKey = this.resolveCareerKey(actor);
        if (careerKey === null || careerKey === '') return null;
        const registry = this.getCareerRegistry();
        if (careerKey in registry) return careerKey;
        const hosts = Object.entries(registry).filter(
            ([, entry]) => (entry as CareerEntry).ALTERNATIVES?.some((alternative) => alternative.key === careerKey) === true,
        );
        return hosts.length === 1 ? hosts[0]?.[0] ?? null : careerKey;
    }

    /** The career table the actor buys from, and the alternatives it took; null without a career. */
    protected careerContext(actor: SystemConfigActor): { career: CareerEntry | undefined; taken: TakenAlternative[]; detours: CareerDetours } | null {
        const key = this.hostCareerKey(actor);
        if (key === null) return null;
        const career = this.getCareerRegistry()[key] as CareerEntry | undefined;
        const taken = takenAlternatives(career, actor, this.resolveCareerKey(actor));
        return { career, taken, detours: careerDetours(taken) };
    }

    // ── Cost Implementations ─────────────────────────────────────

    getCharacteristicAdvanceCost(actor: SystemConfigActor, charKey: string, currentTier: number): AdvanceCostResult | null {
        const tiers = this.characteristicTierOrder;
        if (currentTier >= tiers.length) return null;

        const context = this.careerContext(actor);
        if (context === null) return null;
        const { career, detours } = context;
        const tierKey = tiers[currentTier];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess guard: tiers[currentTier] is string | undefined at runtime
        if (tierKey === undefined) return null;
        const rank = this.effectiveRank(actor);
        const swaps = [...detours.swapped.entries()];
        // An Alternate Rank whose table stands in for the career's, for the whole career or while at its rank.
        // A characteristic that table leaves out (printed N/A) cannot be advanced.
        const replacing = swaps.find(([at, alternative]) => alternative.costsScope === 'career' || (alternative.costsScope === 'rank' && at === rank))?.[1];
        // A taken Alternative Career's costs replace the career's for the characteristics it lists.
        const alternativeCosts = detours.career?.alternative.costs[charKey];
        const base = (replacing === undefined ? alternativeCosts ?? career?.CHARACTERISTIC_COSTS?.[charKey] : replacing.costs[charKey])?.[tierKey];
        if (replacing !== undefined && base === undefined) return null;
        // An Alternate Rank's scheme that stays open alongside the career's: the cheaper price is the one to pay.
        const alongside = swaps.filter(([, alternative]) => (alternative.costsScope ?? 'alongside') === 'alongside');
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess parser mismatch: tsc (flag on) types costs[charKey] as possibly undefined, the ESLint project (flag off) does not
        const prices = [base, ...alongside.map(([, alternative]) => alternative.costs[charKey]?.[tierKey])].filter(
            (price): price is number => price !== undefined,
        );
        if (prices.length === 0) return null;

        return { cost: Math.min(...prices), tier: tierKey };
    }

    getSkillAdvanceCost(_actor: SystemConfigActor, _skillKey: string, _currentRank: number): number | null {
        // Career-based: cost is embedded in the AdvanceOption from the career table.
        // The advancement dialog reads cost from the advance entry directly.
        return null;
    }

    // eslint-disable-next-line no-restricted-syntax -- boundary: talent type is system-specific; unknown matches base class abstract signature
    getTalentAdvanceCost(_actor: SystemConfigActor, _talent: unknown): number | null {
        // Same: cost is in the career advance entry.
        return null;
    }

    /**
     * The career rank: the GM's override if set; else the highest rank whose printed
     * starting XP the character's total XP has reached (operator ruling 2026-11-16);
     * else, for a career whose tables print no starting XP, the stored rank.
     */
    override effectiveRank(actor: SystemConfigActor): number {
        const { rankOverride } = actor.system;
        if (isStoredRank(rankOverride)) return rankOverride;
        const fromExperience = rankForExperience(this.careerContext(actor)?.career?.RANKS ?? [], actor.system.experience?.total ?? 0);
        return fromExperience ?? super.effectiveRank(actor);
    }

    /**
     * The identifiers of the actor's owned origin items on `step` (a DH1 character's
     * elite advances), read off each item: content identifiers can carry a book prefix
     * (`salvation-demagogue`), so a name would not find them.
     */
    protected ownedOriginIdentifiers(actor: SystemConfigActor, step: string): string[] {
        const identifiers: string[] = [];
        // The actor's item collection is typed structurally with `some` only: walk it with that.
        actor.items.some((item) => {
            if (!item.isOriginPath) return false;
            const fields = item.system;
            if ('step' in fields && 'identifier' in fields && fields.step === step && typeof fields.identifier === 'string' && fields.identifier !== '') {
                identifiers.push(fields.identifier);
            }
            return false;
        });
        return identifiers;
    }

    /**
     * The registry keys whose tables the actor buys advances from: its career. A line
     * whose character also buys from another origin overrides this (DW: speciality
     * and Chapter).
     */
    resolveAdvanceSourceKeys(actor: SystemConfigActor): string[] {
        const careerKey = this.hostCareerKey(actor);
        return careerKey === null ? [] : [careerKey];
    }

    getAvailableAdvances(actor: SystemConfigActor): AdvanceOption[] {
        const rank = this.effectiveRank(actor);
        const chosen = actorBranches(actor);
        return this.resolveAdvanceSourceKeys(actor).flatMap((key) => {
            const career = this.getCareerRegistry()[key] as CareerEntry | undefined;
            const ranks = career?.RANKS ?? [];
            // A table with authored ranks offers every advance up to the actor's rank;
            // one with only a rank-1 list offers that.
            if (ranks.length === 0) return career?.RANK_1_ADVANCES ?? [];
            // A branched rank offers its advances only on the path the character chose.
            const own = ranks.filter((entry) => entry.rank <= rank && onChosenPath(entry, chosen));
            const { swapped, career: alternativeCareer } = careerDetours(takenAlternatives(career, actor, this.resolveCareerKey(actor)));
            // From the rank it was taken at, a taken Alternative Career's ranks replace the career's.
            const replacedFrom = alternativeCareer?.rank ?? Infinity;
            const advances: AdvanceOption[] = [];
            const ranksHeld = [...new Set(own.map((entry) => entry.rank))].filter((held) => held < replacedFrom);
            for (const held of [...new Set([...ranksHeld, ...[...swapped.keys()].filter((at) => at <= rank && at < replacedFrom)])].sort((a, b) => a - b)) {
                // An Alternate Rank's scheme stands in for the one rank it was taken at.
                const alternate = swapped.get(held);
                advances.push(
                    ...(alternate === undefined ? own.filter((entry) => entry.rank === held).flatMap((entry) => entry.advances) : schemeAdvances(alternate)),
                );
            }
            if (alternativeCareer !== null) {
                const after = alternativeCareer.alternative.ranks.filter(
                    (entry) => entry.rank >= replacedFrom && entry.rank <= rank && onChosenPath(entry, chosen),
                );
                advances.push(...after.flatMap((entry) => entry.advances));
            }
            // From the next rank on, a rank an Alternate Rank replaced can still be bought
            // from, as Elite Advances at its listed cost plus the surcharge (GM's approval).
            for (const missed of [...swapped.keys()].filter((at) => at < rank && at < replacedFrom).sort((a, b) => a - b)) {
                const missedAdvances = ranks.filter((entry) => entry.rank === missed && onChosenPath(entry, chosen)).flatMap((entry) => entry.advances);
                advances.push(...missedAdvances.map((advance) => ({ ...advance, cost: advance.cost + MISSED_RANK_SURCHARGE, missedRank: missed })));
            }
            return advances;
        });
    }

    /**
     * The alternatives the actor's career offers that it has not taken: each with
     * whether the actor has reached the rank it opens at, and whether its current rank
     * is already an Alternate Rank (one rank can be swapped only once). Its entry
     * requirements are the caller's to check. Empty for a career with none, and once
     * an Alternative Career has replaced the career.
     */
    alternativeCareers(actor: SystemConfigActor): Array<{ alternative: CareerAlternative; rankReached: boolean; rankSwapped: boolean }> {
        const context = this.careerContext(actor);
        if (context?.detours.career !== null) return [];
        const rank = this.effectiveRank(actor);
        const takenKeys = new Set(context.taken.map((entry) => entry.alternative.key));
        const rankSwapped = context.detours.swapped.has(rank);
        // An Alternate Starting Rank is chosen at creation only, never taken in play.
        const offered = (context.career?.ALTERNATIVES ?? []).filter((alternative) => !takenKeys.has(alternative.key) && alternative.startingOnly !== true);
        return offered.map((alternative) => ({ alternative, rankReached: rank >= alternative.fromRank, rankSwapped }));
    }

    /** The alternatives the actor took, in rank order, each with the rank it took it at and whether it replaced the career from there. */
    takenAlternativeCareers(actor: SystemConfigActor): Array<{ name: string; rank: number; wholeCareer: boolean }> {
        return (this.careerContext(actor)?.taken ?? []).map((entry) => ({
            name: entry.alternative.name,
            rank: entry.rank,
            wholeCareer: entry.alternative.span === 'career',
        }));
    }

    /**
     * The first branch point the actor has reached without choosing a path: the
     * lowest rank up to its own whose entries are branches, none of them chosen.
     * Null when there is none (or the career doesn't branch).
     */
    pendingCareerBranch(actor: SystemConfigActor): CareerBranchChoice | null {
        const context = this.careerContext(actor);
        if (context === null) return null;
        const { career, detours } = context;
        const rank = this.effectiveRank(actor);
        const chosen = actorBranches(actor);
        // A taken Alternative Career replaces the career from its rank, branch points included;
        // an Alternate Rank stands in for the choice at the rank it was taken at.
        const replacedFrom = detours.career?.rank ?? Infinity;
        const branched = (career?.RANKS ?? []).filter(
            (entry) => entry.rank <= rank && entry.rank < replacedFrom && !detours.swapped.has(entry.rank) && entry.branch !== undefined && entry.branch !== '',
        );
        const ranksWithChoice = [...new Set(branched.map((entry) => entry.rank))].sort((a, b) => a - b);
        for (const atRank of ranksWithChoice) {
            const options = branched.filter((entry) => entry.rank === atRank);
            if (options.some((entry) => chosen.includes(entry.branch ?? ''))) continue;
            return { rank: atRank, options: options.map((entry) => ({ branch: entry.branch ?? '', title: entry.title ?? entry.branch ?? '' })) };
        }
        return null;
    }

    // ── RT/DH1e/DW Skill Visibility ─────────────────────────────

    /** Skills available in 3-rank career-based systems (RT, DH1e, DW) */
    getVisibleSkills(): Set<string> {
        return new Set([
            // Standard skills
            'acrobatics',
            'awareness',
            'barter',
            'blather',
            'carouse',
            'charm',
            'chemUse',
            'climb',
            'command',
            'commerce',
            'concealment',
            'contortionist',
            'deceive',
            'demolition',
            'disguise',
            'dodge',
            'evaluate',
            'gamble',
            'inquiry',
            'interrogation',
            'intimidate',
            'invocation',
            'literacy',
            'logic',
            'medicae',
            'psyniscience',
            'scrutiny',
            'search',
            'security',
            'shadowing',
            'silentMove',
            'sleightOfHand',
            'survival',
            'swim',
            'tracking',
            'wrangling',
            // Specialist groups
            'ciphers',
            'commonLore',
            'drive',
            'forbiddenLore',
            'navigation',
            'performer',
            'pilot',
            'scholasticLore',
            'secretTongue',
            'speakLanguage',
            'techUse',
            'trade',
        ]);
    }
}
