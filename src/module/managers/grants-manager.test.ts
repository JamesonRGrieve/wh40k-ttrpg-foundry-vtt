import { afterAll, beforeAll, describe, expect, it, type Mock, vi } from 'vitest';
import type { WH40KBaseActor } from '../documents/base-actor.ts';
import { installFoundryDataStub } from '../testing/foundry-data-stub.ts';

/**
 * grants-manager.ts transitively imports the grant DataModels, which evaluate
 * `extends foundry.abstract.DataModel` at module-load — undefined under
 * happy-dom. The shared Foundry data stub (whose `utils.getProperty` the resource
 * reversal reads through) is installed BEFORE a dynamic import (static imports
 * hoist above it; a top-level `await import` runs in source order after it). The
 * pure methods under test never instantiate a grant.
 */
afterAll(installFoundryDataStub());

/** A nested numeric fixture, the shape of an actor's resource fields. */
type Tree = { [key: string]: number | Tree };

/** The actor surface the resource reversal reads (`system`) and writes (`update`). */
interface ResourceActorStub {
    system: Tree;
    update: Mock<(data: Record<string, number>) => Promise<undefined>>;
}

const { generateDeterministicId, GrantsManager } = await import('./grants-manager.ts');

/**
 * Characterization tests for the pure, side-effect-free core of GrantsManager.
 * These pin behavior that the #304 GrantsProcessor/GrantsManager merge MUST
 * preserve byte-for-byte:
 *
 *  - generateDeterministicId is the source of every grant's stable `_id`. If the
 *    hash drifts, grants already persisted in actor flags orphan (reversal /
 *    idempotency lookups miss), so the exact output is golden-pinned here.
 *  - _sanitizeKey turns a source key (often a dotted Compendium UUID) into a flag
 *    path segment; its mapping must stay stable or saved state becomes
 *    unreachable.
 *  - _getSkillLevelUpdates is the trained/+10/+20 cascade applied by skill grants.
 *
 * The Foundry-coupled mutation paths (applyItemGrants / reverse* /
 * setFlag-backed persistence) are deliberately out of scope here — they need a
 * Document harness.
 */

describe('generateDeterministicId', () => {
    it('is deterministic — same seed always yields the same id', () => {
        expect(generateDeterministicId('skill:dodge')).toBe(generateDeterministicId('skill:dodge'));
        expect(generateDeterministicId('')).toBe(generateDeterministicId(''));
    });

    it('always returns exactly 16 lowercase-alphanumeric characters', () => {
        for (const seed of ['skill:dodge', 'a', 'Compendium.wh40k-rpg.dh2-core.Item.abc', '', '世界']) {
            expect(generateDeterministicId(seed)).toMatch(/^[a-z0-9]{16}$/);
        }
    });

    it('maps distinct seeds to distinct ids (no trivial collisions)', () => {
        const seeds = ['skill:dodge', 'skill:awareness', 'talent:hardy', 'characteristic:ws', 'resource:fate', 'item:bolt-pistol'];
        const ids = seeds.map((s) => generateDeterministicId(s));
        expect(new Set(ids).size).toBe(seeds.length);
    });

    it('pins the exact hash output for known seeds (grant-id stability golden)', () => {
        // If these change, the GrantsManager hash algorithm changed and every
        // previously-persisted grant id is invalidated — treat a diff as a
        // migration-required event, not a test to re-baseline blindly.
        expect(generateDeterministicId('skill:dodge')).toMatchInlineSnapshot(`"p21egeh97aaw2d25"`);
        expect(generateDeterministicId('talent:hardy')).toMatchInlineSnapshot(`"xlitwgiza3ciw6zg"`);
        // single-char seed: base36 of the char code, then padded with z-filler
        expect(generateDeterministicId('a')).toMatchInlineSnapshot(`"2pzzzzzzzzzzzzzz"`);
    });

    it('quirk: an empty seed yields "undefined" filler (latent bug, pinned not endorsed)', () => {
        // seed.length === 0 makes the padding loop compute charCodeAt(NaN) →
        // chars[NaN] === undefined, which string-concatenates as the literal
        // "undefined". A real grant seed is never empty, so this is dormant —
        // pinned so the #304 merge can't change it silently, NOT a golden to
        // keep. Fixing it would alter a hash output (migration territory).
        expect(generateDeterministicId('')).toBe('0undefinedundefi');
    });
});

describe('GrantsManager._sanitizeKey', () => {
    it('replaces dots, slashes, and backslashes with underscores', () => {
        expect(GrantsManager._sanitizeKey('foo.bar')).toBe('foo_bar');
        expect(GrantsManager._sanitizeKey('foo/bar\\baz')).toBe('foo_bar_baz');
    });

    it('keeps a dotted Compendium UUID resolvable as a flag segment', () => {
        expect(GrantsManager._sanitizeKey('Compendium.wh40k-rpg.dh2-core.Item.abc123')).toBe('Compendium_wh40k-rpg_dh2-core_Item_abc123');
    });

    it('strips characters outside [A-Za-z0-9_-]', () => {
        expect(GrantsManager._sanitizeKey('a b!c@d')).toBe('abcd');
        expect(GrantsManager._sanitizeKey('keep-this_one')).toBe('keep-this_one');
    });
});

describe('GrantsManager._getSkillLevelUpdates', () => {
    it('plus20 cascades trained + plus10 + plus20', () => {
        expect(GrantsManager._getSkillLevelUpdates('plus20')).toEqual({
            'system.trained': true,
            'system.plus10': true,
            'system.plus20': true,
        });
    });

    it('plus10 cascades trained + plus10 only', () => {
        expect(GrantsManager._getSkillLevelUpdates('plus10')).toEqual({
            'system.trained': true,
            'system.plus10': true,
            'system.plus20': false,
        });
    });

    it('trained sets only trained', () => {
        expect(GrantsManager._getSkillLevelUpdates('trained')).toEqual({
            'system.trained': true,
            'system.plus10': false,
            'system.plus20': false,
        });
    });

    it('an unknown level clears every flag', () => {
        expect(GrantsManager._getSkillLevelUpdates('untrained')).toEqual({
            'system.trained': false,
            'system.plus10': false,
            'system.plus20': false,
        });
    });
});

describe('_reverseResourceGrant writes the real schema paths (#91 follow-up)', () => {
    /** A schema-shaped character after an additive grant of 3 Wounds, 1 Fate, 10 Corruption, 5 Insanity. */
    function grantedActor(): ResourceActorStub {
        return {
            system: { wounds: { max: 15, value: 12, critical: 0 }, fate: { max: 4, value: 3 }, corruption: 17, insanity: 9 },
            update: vi.fn<(data: Record<string, number>) => Promise<undefined>>().mockResolvedValue(undefined),
        };
    }
    const applied = (rolledValue: number, previousValue: number): object => ({
        formula: String(rolledValue),
        rolledValue,
        additive: true,
        previousValue,
        previousMax: null,
        newValue: previousValue + rolledValue,
        newMax: null,
    });

    it('reverses wounds, fate, corruption and insanity on the paths ResourceGrantData wrote', async () => {
        const actor = grantedActor();
        const result = { notifications: [] as string[] };
        await GrantsManager._reverseResourceGrant(
            actor,
            {
                wounds: applied(3, 9),
                fate: applied(1, 2),
                corruption: applied(10, 7),
                insanity: applied(5, 4),
            },
            result,
        );
        expect(actor.update).toHaveBeenCalledWith({
            'system.wounds.value': 9,
            'system.wounds.max': 12,
            'system.fate.value': 2,
            'system.fate.max': 3,
            'system.corruption': 7,
            'system.insanity': 4,
        });
        expect(result.notifications).toHaveLength(4);
    });

    it('skips unknown resources and malformed stored state', async () => {
        const actor = grantedActor();
        const result = { notifications: [] as string[] };
        await GrantsManager._reverseResourceGrant(actor, { fatePoints: applied(1, 2), corruption: 'x' }, result);
        expect(actor.update).not.toHaveBeenCalled();
        expect(result.notifications).toEqual([]);
    });
});

describe('an item grant saved on an actor', () => {
    const SOURCE = 'Actor.hero.Item.granter';
    const [first, second] = ['Compendium.wh40k-rpg.dh2-core.Item.alpha', 'Actor.other.Item.beta'];

    /** Foundry's `expandObject`: every dotted key, at any depth, becomes nested objects. */
    function split(value: object): object {
        const out: Record<string, object | string | number> = {};
        for (const [key, inner] of Object.entries(value) as Array<[string, object | string | number]>) {
            const path = key.split('.');
            const last = path.pop() ?? key;
            let at = out;
            for (const step of path) {
                if (!(step in at)) at[step] = {};
                at = at[step] as typeof out;
            }
            at[last] = typeof inner === 'object' && !Array.isArray(inner) ? split(inner) : inner;
        }
        return out;
    }

    /** An actor holding the granted items, whose saved flags come back split as Foundry stores them. */
    function flaggedActor(grants: object): { actor: WH40KBaseActor; owned: Map<string, { name: string }>; flags: () => object | undefined } {
        const owned = new Map(['item-1', 'item-2', 'own-item'].map((id) => [id, { name: id }]));
        let flags: object | undefined = split({ [GrantsManager._sanitizeKey(SOURCE)]: { appliedAt: 1, sourceName: 'Granter', sourceType: 'talent', grants } });
        const actor = {
            items: owned,
            getFlag: () => flags,
            unsetFlag: async () => {
                flags = undefined;
                return Promise.resolve();
            },
            deleteEmbeddedDocuments: async (_type: string, ids: string[]) => {
                for (const id of ids) owned.delete(id);
                return Promise.resolve();
            },
        };
        // eslint-disable-next-line no-restricted-syntax -- test double: the undo reads only the item map, the flag accessors and the delete
        return { actor: actor as unknown as WH40KBaseActor, owned, flags: () => flags };
    }

    const itemGrant = { type: 'item', applied: { [first]: 'item-1', [second]: 'item-2' } };

    beforeAll(() => {
        vi.stubGlobal('game', { wh40k: { log: vi.fn() } });
    });
    afterAll(() => {
        vi.unstubAllGlobals();
    });

    it('reads back one item ID per whole source UUID', () => {
        const { actor, flags } = flaggedActor({ g1: itemGrant });
        const before = JSON.stringify(flags());
        expect(GrantsManager.loadAppliedState(actor, SOURCE)?.grants).toEqual({ g1: itemGrant });
        expect(JSON.stringify(flags()), 'the stored flag is not changed by reading').toBe(before);
    });

    it('removes the granted items when undone, and only those', async () => {
        const { actor, owned, flags } = flaggedActor({ g1: itemGrant });
        const result = await GrantsManager.reverseAppliedGrants(actor, SOURCE);
        expect(result.errors).toEqual([]);
        expect([...owned.keys()]).toEqual(['own-item']);
        expect(flags()).toBeUndefined();
    });

    it('removes the items a choice granted', async () => {
        const choice = { type: 'choice', applied: { selectedOptions: ['A'], grantResults: { 'A:0': itemGrant } } };
        const { actor, owned } = flaggedActor({ g1: choice });
        expect(GrantsManager.loadAppliedState(actor, SOURCE)?.grants).toEqual({ g1: choice });
        await GrantsManager.reverseAppliedGrants(actor, SOURCE);
        expect([...owned.keys()]).toEqual(['own-item']);
    });

    it('leaves the records of other grant types as stored', () => {
        const skill = { type: 'skill', applied: { dodge: { created: true, itemId: 'item-1' } } };
        const { actor } = flaggedActor({ g1: skill });
        expect(GrantsManager.loadAppliedState(actor, SOURCE)?.grants).toEqual({ g1: skill });
    });
});
