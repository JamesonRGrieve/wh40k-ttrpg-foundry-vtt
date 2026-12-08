/**
 * Career-based lines offer every rank's advances up to the actor's rank
 * (operator ruling 2026-11-14), read from the line's own career registry.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { MISSED_RANK_SURCHARGE } from '../../rules/career-rank.ts';
import { resetCareerAdvancementIndexForTesting, setCareerAdvancementsForTesting, type CareerTable } from '../advancements/career-advancement-cache.ts';
import { CareerBasedSystemConfig } from './career-based-system-config.ts';
import { SystemConfigRegistry } from './index.ts';
import type { SystemConfigActor } from './types.ts';

const advance = (name: string): CareerTable['RANK_1_ADVANCES'][number] => ({ name, cost: 100, type: 'skill', prerequisites: [] });

const ADEPT: CareerTable = {
    CAREER_INFO: { key: 'adept', name: 'Adept', description: '', ranks: ['Initiate', 'Archivist'] },
    CHARACTERISTIC_COSTS: {},
    RANK_1_ADVANCES: [advance('Literacy')],
    RANKS: [
        { rank: 1, branch: '', title: 'Initiate', minXp: 0, advances: [advance('Literacy')] },
        { rank: 2, branch: '', title: 'Archivist', minXp: 500, advances: [advance('Inquiry')] },
        { rank: 3, branch: '', title: 'Lexographer', minXp: 1000, advances: [advance('Scrutiny')] },
    ],
    ALTERNATIVES: [],
    TIER_ORDER: ['simple', 'intermediate', 'trained', 'expert'],
};

/** A DH1 character of `career` at `rank`. */
/** A DH1 character of `career` the GM has set to `rank` (the override), or on no override. */
function acolyte(career: string, rank: number | undefined, careerBranches: string[] = []): SystemConfigActor {
    return { system: { originPath: { career }, careerBranches, ...(rank === undefined ? {} : { rankOverride: rank }) }, items: { some: () => false } };
}

/** A DH1 character of `career` with `total` XP earned, its rank left to the line. */
function veteran(career: string, total: number, stored?: number): SystemConfigActor {
    return { system: { originPath: { career }, experience: { total }, ...(stored === undefined ? {} : { rank: stored }) }, items: { some: () => false } };
}

/** A Guardsman whose rank 6-7 branch into three paths, as DH1 prints them. */
const GUARDSMAN: CareerTable = {
    ...ADEPT,
    CAREER_INFO: { key: 'guardsman', name: 'Guardsman', description: '', ranks: [] },
    RANKS: [
        { rank: 5, branch: '', title: 'Veteran', minXp: 3000, advances: [advance('Command')] },
        { rank: 6, branch: 'assault-veteran', title: 'Assault Veteran', minXp: 6000, advances: [advance('Climb')] },
        { rank: 6, branch: 'lieutenant', title: 'Lieutenant', minXp: 6000, advances: [advance('Charm')] },
        { rank: 6, branch: 'scout', title: 'Scout', minXp: 6000, advances: [advance('Tracking')] },
        { rank: 7, branch: 'scout', title: 'Marksman', minXp: 8000, advances: [advance('Concealment')] },
        { rank: 7, branch: 'lieutenant', title: 'Captain', minXp: 8000, advances: [advance('Interrogation')] },
    ],
};

afterEach(() => {
    resetCareerAdvancementIndexForTesting();
});

describe('career advances by rank (operator ruling 2026-11-14)', () => {
    const dh1 = SystemConfigRegistry.get('dh1');

    it('offers every rank up to the character’s, found by the career’s name', () => {
        setCareerAdvancementsForTesting({ adept: ADEPT }, 'dh1');
        expect(dh1.getAvailableAdvances(acolyte('Adept', 2)).map((a) => a.name)).toEqual(['Literacy', 'Inquiry']);
        expect(dh1.getAvailableAdvances(acolyte('Adept', 3)).map((a) => a.name)).toEqual(['Literacy', 'Inquiry', 'Scrutiny']);
    });

    it('treats a character with no rank as rank 1', () => {
        setCareerAdvancementsForTesting({ adept: ADEPT }, 'dh1');
        expect(dh1.getAvailableAdvances(acolyte('Adept', undefined)).map((a) => a.name)).toEqual(['Literacy']);
    });

    it('falls back to the rank-1 list for a career with no rank tables', () => {
        setCareerAdvancementsForTesting({ adept: { ...ADEPT, RANKS: [] } }, 'dh1');
        expect(dh1.getAvailableAdvances(acolyte('Adept', 3)).map((a) => a.name)).toEqual(['Literacy']);
    });
});

/** A career-based line's config, narrowed (its branch and alternative-career methods are its own). */
function careerConfig(line: Parameters<typeof SystemConfigRegistry.get>[0]): CareerBasedSystemConfig {
    const config = SystemConfigRegistry.get(line);
    if (!(config instanceof CareerBasedSystemConfig)) throw new Error(`${line} is not a career-based line`);
    return config;
}

describe('career branches (operator ruling 2026-11-15: the player picks the path in Advancement)', () => {
    const dh1 = careerConfig('dh1');

    it('offers a branched rank only on the chosen path', () => {
        setCareerAdvancementsForTesting({ guardsman: GUARDSMAN }, 'dh1');
        expect(dh1.getAvailableAdvances(acolyte('Guardsman', 7, ['scout'])).map((a) => a.name)).toEqual(['Command', 'Tracking', 'Concealment']);
    });

    it('offers no branched advances before a path is chosen, and asks for the first unchosen branch point', () => {
        setCareerAdvancementsForTesting({ guardsman: GUARDSMAN }, 'dh1');
        expect(dh1.getAvailableAdvances(acolyte('Guardsman', 7)).map((a) => a.name)).toEqual(['Command']);
        expect(dh1.pendingCareerBranch(acolyte('Guardsman', 7))).toEqual({
            rank: 6,
            options: [
                { branch: 'assault-veteran', title: 'Assault Veteran' },
                { branch: 'lieutenant', title: 'Lieutenant' },
                { branch: 'scout', title: 'Scout' },
            ],
        });
    });

    it('asks nothing below the branch point or once the path is chosen', () => {
        setCareerAdvancementsForTesting({ guardsman: GUARDSMAN }, 'dh1');
        expect(dh1.pendingCareerBranch(acolyte('Guardsman', 5))).toBeNull();
        expect(dh1.pendingCareerBranch(acolyte('Guardsman', 7, ['lieutenant']))).toBeNull();
    });
});

describe("a Battle-Brother's advances: his speciality's and his Chapter's", () => {
    const dw = SystemConfigRegistry.get('dw');
    const brother = (speciality: string, chapter: string): SystemConfigActor => ({
        system: { originPath: { speciality, chapter }, rank: 1 },
        items: { some: () => false },
    });

    it("offers the speciality's ranks and the Chapter's advances together", () => {
        setCareerAdvancementsForTesting(
            {
                'tactical-marine': { ...ADEPT, RANKS: [{ rank: 1, branch: '', title: '', minXp: 0, advances: [advance('Awareness')] }] },
                'ultramarines': { ...ADEPT, RANKS: [{ rank: 1, branch: '', title: '', minXp: 0, advances: [advance('Command')] }] },
            },
            'dw',
        );
        expect(dw.getAvailableAdvances(brother('Tactical Marine', 'Ultramarines')).map((a) => a.name)).toEqual(['Awareness', 'Command']);
        // Without a Chapter, the speciality alone.
        expect(dw.getAvailableAdvances(brother('Tactical Marine', '')).map((a) => a.name)).toEqual(['Awareness']);
    });
});

describe("a DH1 character's elite advances add their tables", () => {
    const dh1 = SystemConfigRegistry.get('dh1');
    const eliteItem = (identifier: string, step = 'elite'): { name: string; isOriginPath: boolean; system: object } => ({
        name: identifier,
        isOriginPath: true,
        system: { step, identifier },
    });
    const withItems = (items: Array<{ name: string; isOriginPath: boolean; system: object }>): SystemConfigActor => ({
        system: { originPath: { career: 'Adept' }, rank: 1 },
        items: { some: (predicate) => items.some(predicate) },
    });

    it("offers an owned elite advance's table beside the career's, found by the item's identifier", () => {
        setCareerAdvancementsForTesting(
            {
                'adept': ADEPT,
                'salvation-demagogue': { ...ADEPT, RANKS: [{ rank: 1, branch: '', title: '', minXp: 0, advances: [advance('Command')] }] },
            },
            'dh1',
        );
        expect(dh1.getAvailableAdvances(withItems([eliteItem('salvation-demagogue')])).map((a) => a.name)).toEqual(['Literacy', 'Command']);
        // An origin on another step, or no elite at all: the career alone.
        expect(dh1.getAvailableAdvances(withItems([eliteItem('salvation-demagogue', 'background')])).map((a) => a.name)).toEqual(['Literacy']);
        expect(dh1.getAvailableAdvances(withItems([])).map((a) => a.name)).toEqual(['Literacy']);
    });
});

describe('career rank from experience (operator ruling 2026-11-16)', () => {
    const dh1 = SystemConfigRegistry.get('dh1');

    it('is the highest rank whose printed starting XP the total XP has reached', () => {
        setCareerAdvancementsForTesting({ adept: ADEPT }, 'dh1');
        expect([0, 499, 500, 999, 1000, 9000].map((total) => dh1.effectiveRank(veteran('Adept', total)))).toEqual([1, 1, 2, 2, 3, 3]);
        expect(dh1.getAvailableAdvances(veteran('Adept', 500)).map((a) => a.name)).toEqual(['Literacy', 'Inquiry']);
    });

    it("gives way to the GM's override", () => {
        setCareerAdvancementsForTesting({ adept: ADEPT }, 'dh1');
        const overridden: SystemConfigActor = {
            system: { originPath: { career: 'Adept' }, experience: { total: 9000 }, rankOverride: 1 },
            items: { some: () => false },
        };
        expect(dh1.effectiveRank(overridden)).toBe(1);
    });

    it('keeps the stored rank when the career prints no starting XP', () => {
        const unpriced: CareerTable = { ...ADEPT, RANKS: ADEPT.RANKS.map((entry) => ({ ...entry, minXp: null })) };
        setCareerAdvancementsForTesting({ adept: unpriced }, 'dh1');
        expect(dh1.effectiveRank(veteran('Adept', 9000, 2))).toBe(2);
        expect(dh1.effectiveRank(veteran('Adept', 9000))).toBe(1);
    });
});

describe('alternative careers (DH1): taken from a rank, they replace the career from there', () => {
    const dh1 = careerConfig('dh1');
    const CALIX = {
        key: 'templar-calix',
        name: 'Templar Calix',
        fromRank: 2,
        span: 'career' as const,
        startingOnly: false,
        costsScope: 'alongside' as const,
        requirements: [],
        requirementsText: '',
        ranks: [
            { rank: 2, branch: '', title: 'Templar', minXp: 500, advances: [advance('Dodge')] },
            { rank: 3, branch: '', title: 'Templar Adept', minXp: 1000, advances: [advance('Parry')] },
        ],
        costs: { weaponSkill: { simple: 100, intermediate: 250, trained: 500, expert: 750 } },
    };
    const PSYKER_HOST: CareerTable = {
        ...ADEPT,
        CHARACTERISTIC_COSTS: {
            weaponSkill: { simple: 500, intermediate: 750, trained: 1000, expert: 2500 },
            intelligence: { simple: 100, intermediate: 250, trained: 500, expert: 750 },
        },
        ALTERNATIVES: [CALIX],
    };
    /** A DH1 Adept at `rank` who took the listed alternatives. */
    const adept = (rank: number, alternativeCareers: Array<{ identifier: string; rank: number }> = []): SystemConfigActor => ({
        system: { originPath: { career: 'Adept' }, rankOverride: rank, alternativeCareers },
        items: { some: () => false },
    });

    it('offers the alternative, opening at its rank, while none is taken', () => {
        setCareerAdvancementsForTesting({ adept: PSYKER_HOST }, 'dh1');
        expect(dh1.alternativeCareers(adept(1)).map((a) => [a.alternative.key, a.rankReached])).toEqual([['templar-calix', false]]);
        expect(dh1.alternativeCareers(adept(2)).map((a) => a.rankReached)).toEqual([true]);
        expect(dh1.takenAlternativeCareers(adept(2))).toEqual([]);
    });

    it("replaces the career's advances from the rank it was taken at, and offers no other", () => {
        setCareerAdvancementsForTesting({ adept: PSYKER_HOST }, 'dh1');
        const taken = adept(3, [{ identifier: 'templar-calix', rank: 2 }]);
        expect(dh1.getAvailableAdvances(taken).map((a) => a.name)).toEqual(['Literacy', 'Dodge', 'Parry']);
        expect(dh1.alternativeCareers(taken)).toEqual([]);
        expect(dh1.takenAlternativeCareers(taken)).toEqual([{ name: 'Templar Calix', rank: 2, wholeCareer: true }]);
    });

    it('keeps the career before the rank it was taken at, when taken late', () => {
        setCareerAdvancementsForTesting({ adept: PSYKER_HOST }, 'dh1');
        expect(dh1.getAvailableAdvances(adept(3, [{ identifier: 'templar-calix', rank: 3 }])).map((a) => a.name)).toEqual(['Literacy', 'Inquiry', 'Parry']);
    });

    it("asks for none of the career's branch points from the rank it was taken at", () => {
        const branching: CareerTable = {
            ...PSYKER_HOST,
            RANKS: [...PSYKER_HOST.RANKS, { rank: 3, branch: 'scholar', title: 'Scholar', minXp: 1000, advances: [advance('Logic')] }],
        };
        setCareerAdvancementsForTesting({ adept: branching }, 'dh1');
        expect(dh1.pendingCareerBranch(adept(3))).not.toBeNull();
        expect(dh1.pendingCareerBranch(adept(3, [{ identifier: 'templar-calix', rank: 2 }]))).toBeNull();
    });

    it("prices the characteristics it lists at its costs, and the rest at the career's", () => {
        setCareerAdvancementsForTesting({ adept: PSYKER_HOST }, 'dh1');
        const taken = adept(2, [{ identifier: 'templar-calix', rank: 2 }]);
        expect(dh1.getCharacteristicAdvanceCost(taken, 'weaponSkill', 0)).toEqual({ cost: 100, tier: 'simple' });
        expect(dh1.getCharacteristicAdvanceCost(taken, 'intelligence', 1)).toEqual({ cost: 250, tier: 'intermediate' });
        expect(dh1.getCharacteristicAdvanceCost(adept(2), 'weaponSkill', 0)).toEqual({ cost: 500, tier: 'simple' });
    });
    /**
     * Playtest 2026-12-04: a Factor of the Lathes made at creation, before the builder
     * left alternative careers out, recorded the alternative itself as its career. No
     * table carries that key, so every characteristic advance read as blocked.
     */
    const recordedAs = (career: string, rank: number): SystemConfigActor => ({
        system: { originPath: { career }, rankOverride: rank },
        items: { some: () => false },
    });

    it('reads a career recorded as an alternative as its host career with the alternative taken', () => {
        setCareerAdvancementsForTesting({ adept: PSYKER_HOST }, 'dh1');
        const calix = recordedAs('Templar Calix', 3);
        expect(dh1.getCharacteristicAdvanceCost(calix, 'weaponSkill', 0)).toEqual({ cost: 100, tier: 'simple' });
        expect(dh1.getCharacteristicAdvanceCost(calix, 'intelligence', 0)).toEqual({ cost: 100, tier: 'simple' });
        expect(dh1.getAvailableAdvances(calix).map((a) => a.name)).toEqual(['Literacy', 'Dodge', 'Parry']);
        expect(dh1.takenAlternativeCareers(calix)).toEqual([{ name: 'Templar Calix', rank: 2, wholeCareer: true }]);
        expect(dh1.alternativeCareers(calix)).toEqual([]);
    });

    /**
     * An Alternate Rank Structure (the Lathe Worlds' Crimson Guard Soldier): it holds
     * the whole career from rank 1, so a character created into it buys from its
     * table and never from its host's.
     */
    it("gives a character created into a rank-1 Alternative Career that career's advances and costs from the start", () => {
        const crimson = {
            ...CALIX,
            key: 'crimson-guard',
            name: 'Crimson Guard',
            fromRank: 1,
            ranks: [
                { rank: 1, branch: '', title: 'Crimson Guard', minXp: 0, advances: [advance('Psyniscience')] },
                { rank: 2, branch: '', title: 'Crimson Sergeant', minXp: 500, advances: [advance('Command')] },
            ],
        };
        setCareerAdvancementsForTesting({ adept: { ...PSYKER_HOST, ALTERNATIVES: [crimson] } }, 'dh1');
        const created = recordedAs('Crimson Guard', 2);
        expect(dh1.getAvailableAdvances(created).map((a) => a.name)).toEqual(['Psyniscience', 'Command']);
        expect(dh1.getCharacteristicAdvanceCost(created, 'weaponSkill', 0)).toEqual({ cost: 100, tier: 'simple' });
        expect(dh1.takenAlternativeCareers(created)).toEqual([{ name: 'Crimson Guard', rank: 1, wholeCareer: true }]);
        expect(dh1.alternativeCareers(created)).toEqual([]);
    });

    it('finds the career an owned career item names by its identifier, which need not follow its name', () => {
        setCareerAdvancementsForTesting({ adept: PSYKER_HOST }, 'dh1');
        const careerItem = { name: 'Templar of the Calixian Order', isOriginPath: true, system: { step: 'career', identifier: 'templar-calix' } };
        const created: SystemConfigActor = {
            system: { originPath: { career: careerItem.name }, rankOverride: 3 },
            items: { some: (predicate) => [careerItem].some(predicate) },
        };
        expect(dh1.getAvailableAdvances(created).map((a) => a.name)).toEqual(['Literacy', 'Dodge', 'Parry']);
        expect(dh1.takenAlternativeCareers(created)).toEqual([{ name: 'Templar Calix', rank: 2, wholeCareer: true }]);
    });

    /**
     * An Alternate Starting Rank (the Blood of Martyrs Sisters): it stands in for the
     * host's rank 1 only, is never offered in play, and the career goes on from rank 2.
     */
    it('gives a character created into an Alternate Starting Rank its rank-1 table, then the career, and never offers it in play', () => {
        const dialogous = {
            ...CALIX,
            key: 'sister-dialogous',
            name: 'Sister Dialogous',
            fromRank: 1,
            span: 'rank' as const,
            startingOnly: true,
            ranks: [{ rank: 1, branch: '', title: 'Sister Dialogous', minXp: 0, advances: [advance('Logic')] }],
        };
        setCareerAdvancementsForTesting({ adept: { ...PSYKER_HOST, ALTERNATIVES: [dialogous] } }, 'dh1');
        expect(dh1.alternativeCareers(adept(1))).toEqual([]);
        const sister = recordedAs('Sister Dialogous', 2);
        // Rank 1's own advances stay buyable from rank 2 as Missed Career Ranks, like any Alternate Rank's.
        expect(dh1.getAvailableAdvances(sister).map((a) => [a.name, a.missedRank ?? null])).toEqual([
            ['Logic', null],
            ['Inquiry', null],
            ['Literacy', 1],
        ]);
        expect(dh1.takenAlternativeCareers(sister)).toEqual([{ name: 'Sister Dialogous', rank: 1, wholeCareer: false }]);
    });

    /**
     * Operator ruling #132: an Alternate Starting Rank's own cost table (Lathesmaster,
     * Crimson Guard) lasts the whole career, in place of the host's; a characteristic it
     * prints N/A cannot be advanced. `rank` holds only at its rank; `alongside` (an
     * Alternate Rank's default) keeps the cheaper of the two.
     */
    it("applies a starting rank's cost table for its costsScope", () => {
        const starting = (costsScope: 'alongside' | 'career' | 'rank'): CareerTable['ALTERNATIVES'][number] => ({
            ...CALIX,
            key: 'lathe-start',
            name: 'Lathe Start',
            fromRank: 1,
            span: 'rank' as const,
            startingOnly: true,
            costsScope,
            ranks: [{ rank: 1, branch: '', title: 'Lathe Start', minXp: 0, advances: [advance('Logic')] }],
            costs: { weaponSkill: { simple: 1000, intermediate: 1250, trained: 1500, expert: 1750 } },
        });
        const cost = (costsScope: 'alongside' | 'career' | 'rank', rank: number, key: string): number | null => {
            setCareerAdvancementsForTesting({ adept: { ...PSYKER_HOST, ALTERNATIVES: [starting(costsScope)] } }, 'dh1');
            return dh1.getCharacteristicAdvanceCost(recordedAs('Lathe Start', rank), key, 0)?.cost ?? null;
        };
        // Whole career: its price stands even where the host's is cheaper, and what it leaves out is closed.
        expect([cost('career', 1, 'weaponSkill'), cost('career', 4, 'weaponSkill'), cost('career', 4, 'intelligence')]).toEqual([1000, 1000, null]);
        // Its rank only: from rank 2 the host's table is back.
        expect([cost('rank', 1, 'weaponSkill'), cost('rank', 1, 'intelligence'), cost('rank', 2, 'weaponSkill')]).toEqual([1000, null, 500]);
        // Alongside: the cheaper of the two, every characteristic the host prices still open.
        expect([cost('alongside', 4, 'weaponSkill'), cost('alongside', 4, 'intelligence')]).toEqual([500, 100]);
    });

    it('resolves no host for an alternative that several careers offer', () => {
        setCareerAdvancementsForTesting({ adept: PSYKER_HOST, guardsman: { ...GUARDSMAN, ALTERNATIVES: [CALIX] } }, 'dh1');
        expect(dh1.getCharacteristicAdvanceCost(recordedAs('Templar Calix', 2), 'weaponSkill', 0)).toBeNull();
    });
});

/**
 * The DH1 Alternate Ranks (printed in two supplements): one is
 * swapped for the rank it is taken at, its scheme stands in for that rank's, and the
 * career then goes on along its normal path (operator report 2026-12-05: a
 * Tech-Priest could take Factor of the Lathes only at creation, never at rank 3).
 */
describe('alternate ranks (DH1): swapped for one rank, then the career goes on', () => {
    const dh1 = careerConfig('dh1');
    const FACTOR = {
        key: 'factor-of-the-lathes',
        name: 'Factor of the Lathes',
        fromRank: 1,
        span: 'rank' as const,
        startingOnly: false,
        costsScope: 'alongside' as const,
        requirements: [],
        requirementsText: 'Tech-Priest',
        ranks: [{ rank: 1, branch: '', title: 'Factor', minXp: null, advances: [advance('Blather'), advance('Carouse')] }],
        costs: { fellowship: { simple: 100, intermediate: 250, trained: 500, expert: 750 } },
    };
    const MALATEK = {
        ...FACTOR,
        key: 'malatek',
        name: 'Malatek',
        fromRank: 2,
        ranks: [{ rank: 1, branch: '', title: 'Malatek', minXp: null, advances: [advance('Deceive')] }],
        costs: {},
    };
    const TECH_PRIEST: CareerTable = {
        ...ADEPT,
        CHARACTERISTIC_COSTS: { fellowship: { simple: 500, intermediate: 750, trained: 1000, expert: 2500 } },
        ALTERNATIVES: [FACTOR, MALATEK],
    };
    const techPriest = (rank: number, alternativeCareers: Array<{ identifier: string; rank: number }> = []): SystemConfigActor => ({
        system: { originPath: { career: 'Adept' }, rankOverride: rank, alternativeCareers },
        items: { some: () => false },
    });

    it('can be taken at rank 3, the opening rank or any after it', () => {
        setCareerAdvancementsForTesting({ adept: TECH_PRIEST }, 'dh1');
        expect(dh1.alternativeCareers(techPriest(3)).map((a) => [a.alternative.key, a.rankReached, a.rankSwapped])).toEqual([
            ['factor-of-the-lathes', true, false],
            ['malatek', true, false],
        ]);
    });

    it('stands in for the one rank it was taken at; the ranks after it are the career again', () => {
        setCareerAdvancementsForTesting({ adept: TECH_PRIEST }, 'dh1');
        expect(dh1.getAvailableAdvances(techPriest(3, [{ identifier: 'factor-of-the-lathes', rank: 1 }])).map((a) => a.name)).toEqual([
            'Blather',
            'Carouse',
            'Inquiry',
            'Scrutiny',
            'Literacy',
        ]);
        expect(dh1.getAvailableAdvances(techPriest(3, [{ identifier: 'factor-of-the-lathes', rank: 3 }])).map((a) => a.name)).toEqual([
            'Literacy',
            'Inquiry',
            'Blather',
            'Carouse',
        ]);
    });

    it('keeps offering the others, but only one alternate rank per rank', () => {
        setCareerAdvancementsForTesting({ adept: TECH_PRIEST }, 'dh1');
        const tookFactorAt3 = techPriest(3, [{ identifier: 'factor-of-the-lathes', rank: 3 }]);
        expect(dh1.alternativeCareers(tookFactorAt3).map((a) => [a.alternative.key, a.rankSwapped])).toEqual([['malatek', true]]);
        const both = techPriest(3, [
            { identifier: 'factor-of-the-lathes', rank: 1 },
            { identifier: 'malatek', rank: 2 },
        ]);
        expect(dh1.getAvailableAdvances(both).map((a) => a.name)).toEqual(['Blather', 'Carouse', 'Deceive', 'Scrutiny', 'Literacy', 'Inquiry']);
        expect(dh1.takenAlternativeCareers(both)).toEqual([
            { name: 'Factor of the Lathes', rank: 1, wholeCareer: false },
            { name: 'Malatek', rank: 2, wholeCareer: false },
        ]);
    });

    it('offers the replaced rank as Elite Advances from the next rank on, at its cost plus 50 (Missed Career Ranks)', () => {
        setCareerAdvancementsForTesting({ adept: TECH_PRIEST }, 'dh1');
        const atRank = (rank: number): ReturnType<typeof dh1.getAvailableAdvances> =>
            dh1.getAvailableAdvances(techPriest(rank, [{ identifier: 'factor-of-the-lathes', rank: 1 }]));
        expect(atRank(1).some((a) => a.missedRank !== undefined)).toBe(false);
        const missed = atRank(2).filter((a) => a.missedRank !== undefined);
        expect(missed.map((a) => [a.name, a.missedRank])).toEqual([['Literacy', 1]]);
        const listed = TECH_PRIEST.RANKS.find((entry) => entry.rank === 1)?.advances.find((a) => a.name === 'Literacy')?.cost;
        expect(missed[0]?.cost).toBe((listed ?? Number.NaN) + MISSED_RANK_SURCHARGE);
    });

    it("prices a characteristic at the cheaper of the career's and the alternate rank's, both being open", () => {
        setCareerAdvancementsForTesting({ adept: TECH_PRIEST }, 'dh1');
        expect(dh1.getCharacteristicAdvanceCost(techPriest(3), 'fellowship', 0)).toEqual({ cost: 500, tier: 'simple' });
        expect(dh1.getCharacteristicAdvanceCost(techPriest(3, [{ identifier: 'factor-of-the-lathes', rank: 1 }]), 'fellowship', 0)).toEqual({
            cost: 100,
            tier: 'simple',
        });
    });

    it('stands in for the branch choice at its rank; a later branch point is still asked', () => {
        const branching: CareerTable = {
            ...TECH_PRIEST,
            RANKS: [
                ...TECH_PRIEST.RANKS,
                { rank: 3, branch: 'genetor', title: 'Genetor', minXp: 1000, advances: [advance('Medicae')] },
                { rank: 3, branch: 'logis', title: 'Logis', minXp: 1000, advances: [advance('Logic')] },
                { rank: 4, branch: 'genetor', title: 'Biologis', minXp: 2000, advances: [advance('Chem-Use')] },
                { rank: 4, branch: 'logis', title: 'Lexmechanic', minXp: 2000, advances: [advance('Tech-Use')] },
            ],
        };
        setCareerAdvancementsForTesting({ adept: branching }, 'dh1');
        expect(dh1.pendingCareerBranch(techPriest(3, [{ identifier: 'factor-of-the-lathes', rank: 3 }]))).toBeNull();
        expect(dh1.pendingCareerBranch(techPriest(4, [{ identifier: 'factor-of-the-lathes', rank: 3 }]))?.rank).toBe(4);
    });

    it('holds a character created as a Factor of the Lathes in place of rank 1, then goes on as a Tech-Priest', () => {
        setCareerAdvancementsForTesting({ adept: TECH_PRIEST }, 'dh1');
        const createdAsFactor: SystemConfigActor = {
            system: { originPath: { career: 'Factor of the Lathes' }, rankOverride: 2 },
            items: { some: () => false },
        };
        expect(dh1.getAvailableAdvances(createdAsFactor).map((a) => a.name)).toEqual(['Blather', 'Carouse', 'Inquiry', 'Literacy']);
        expect(dh1.takenAlternativeCareers(createdAsFactor)).toEqual([{ name: 'Factor of the Lathes', rank: 1, wholeCareer: false }]);
    });
});
