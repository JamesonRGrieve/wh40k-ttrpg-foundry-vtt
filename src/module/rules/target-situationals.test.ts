import { describe, expect, it } from 'vitest';
import {
    buildTargetRoster,
    shouldSkipSelfTargetDefenderMods,
    TARGET_GROUP_COLOR_CLASS,
    TARGET_GROUP_ORDER,
    targetDispositionGroup,
    targetNameKnown,
    withTokensOutsideCombat,
} from './target-situationals';

/**
 * The target-condition modifiers (Prone, Stunned, Unaware, …) are no longer
 * selected here from condition NAMES: they are the condition documents'
 * `system.targeted`, applied by the Path B collector — see
 * `targeted-conditions.test.ts`.
 */

describe('targetDispositionGroup (#400)', () => {
    it('maps Foundry token dispositions to groups (HOSTILE -1, NEUTRAL 0, FRIENDLY 1)', () => {
        expect(targetDispositionGroup(-1, false)).toBe('hostile');
        expect(targetDispositionGroup(0, false)).toBe('neutral');
        expect(targetDispositionGroup(1, false)).toBe('friendly');
    });

    it('falls back to neutral for SECRET / unset dispositions', () => {
        expect(targetDispositionGroup(-2, false)).toBe('neutral');
        expect(targetDispositionGroup(null, false)).toBe('neutral');
        expect(targetDispositionGroup(undefined, false)).toBe('neutral');
    });

    it('classifies the attacker as self regardless of disposition', () => {
        expect(targetDispositionGroup(-1, true)).toBe('self');
        expect(targetDispositionGroup(1, true)).toBe('self');
    });

    it('orders hostile → neutral → friendly → self, self last', () => {
        expect(TARGET_GROUP_ORDER.hostile).toBeLessThan(TARGET_GROUP_ORDER.neutral);
        expect(TARGET_GROUP_ORDER.neutral).toBeLessThan(TARGET_GROUP_ORDER.friendly);
        expect(TARGET_GROUP_ORDER.friendly).toBeLessThan(TARGET_GROUP_ORDER.self);
    });

    it('pairs each group with its red/white/green/yellow text colour', () => {
        expect(TARGET_GROUP_COLOR_CLASS.hostile).toContain('red');
        expect(TARGET_GROUP_COLOR_CLASS.neutral).toContain('white');
        expect(TARGET_GROUP_COLOR_CLASS.friendly).toContain('green');
        expect(TARGET_GROUP_COLOR_CLASS.self).toContain('yellow');
    });
});

describe('shouldSkipSelfTargetDefenderMods (#393)', () => {
    it('skips defender mods only when homebrew is on AND target is the attacker', () => {
        expect(shouldSkipSelfTargetDefenderMods(true, 'actor1', 'actor1')).toBe(true);
    });

    it('does not skip when homebrew self-targeting is off, even for a self target', () => {
        expect(shouldSkipSelfTargetDefenderMods(false, 'actor1', 'actor1')).toBe(false);
    });

    it('does not skip when the target is a different actor', () => {
        expect(shouldSkipSelfTargetDefenderMods(true, 'actor2', 'actor1')).toBe(false);
    });

    it('does not skip when either actor id is missing (cannot prove self)', () => {
        expect(shouldSkipSelfTargetDefenderMods(true, null, 'actor1')).toBe(false);
        expect(shouldSkipSelfTargetDefenderMods(true, 'actor1', null)).toBe(false);
        expect(shouldSkipSelfTargetDefenderMods(true, null, null)).toBe(false);
    });
});

describe('buildTargetRoster (#250, #400, #764)', () => {
    const crawlers = [
        { id: 'c1', name: 'Corpse-Crawler', actorId: 'crawler', tokenId: 't1', disposition: -1 },
        { id: 'c2', name: 'Corpse-Crawler', actorId: 'crawler', tokenId: 't2', disposition: -1 },
        { id: 'c3', name: 'Corpse-Crawler', actorId: 'crawler', tokenId: 't3', disposition: -1 },
    ];
    const selected = (rows: Array<{ id: string; isSelected: boolean }>): string[] => rows.filter((r) => r.isSelected).map((r) => r.id);

    it('selects the targeted token, not every copy of its actor', () => {
        expect(selected(buildTargetRoster(crawlers, { actorId: 'crawler', tokenId: 't2' }, 'pc'))).toEqual(['c2']);
    });

    it('selects nothing for a targeted token that is not in the combat', () => {
        expect(selected(buildTargetRoster(crawlers, { actorId: 'tawny', tokenId: 't9' }, 'pc'))).toEqual([]);
    });

    it('falls back to the actor when the token is unknown', () => {
        expect(selected(buildTargetRoster([{ id: 'a', name: 'Heretic', actorId: 'h' }], { actorId: 'h', tokenId: null }, 'pc'))).toEqual(['a']);
    });

    it('orders hostile, neutral, friendly, then self, and skips rows without an id', () => {
        const rows = buildTargetRoster(
            [
                { id: 'self', name: 'Me', actorId: 'pc', disposition: 1 },
                { id: 'ally', name: 'Ally', actorId: 'a', disposition: 1 },
                { id: '', name: 'Ghost', actorId: 'g' },
                { id: 'foe', name: 'Foe', actorId: 'f', disposition: -1 },
                { id: 'bystander', name: 'Bystander', actorId: 'b', disposition: 0 },
            ],
            { actorId: null, tokenId: null },
            'pc',
        );
        expect(rows.map((r) => r.id)).toEqual(['foe', 'bystander', 'ally', 'self']);
        expect(rows[0]?.colorClass).toBe(TARGET_GROUP_COLOR_CLASS.hostile);
    });
});

describe('buildTargetRoster: tokens the roller cannot see', () => {
    const roster = [
        { id: 'c1', name: 'Seen Cultist', actorId: 'cultist', tokenId: 't1', disposition: -1, seen: true },
        { id: 'c2', name: 'Hidden Ambull', actorId: 'ambull', tokenId: 't2', disposition: -1, seen: false },
        { id: 'c3', name: 'Distant Cultist', actorId: 'cultist2', tokenId: 't3', disposition: -1, seen: false },
        { id: 'c4', name: 'Ibnad', actorId: 'pc', tokenId: 't4', disposition: 1, seen: false },
    ];
    const ids = (rows: Array<{ id: string }>): string[] => rows.map((r) => r.id);

    it('leaves out hidden and out-of-sight tokens', () => {
        expect(ids(buildTargetRoster(roster, { actorId: null, tokenId: null }, 'pc'))).toEqual(['c1', 'c4']);
    });

    it('keeps a token already targeted, and the roller itself', () => {
        expect(ids(buildTargetRoster(roster, { actorId: 'ambull', tokenId: 't2' }, 'pc'))).toEqual(['c1', 'c2', 'c4']);
    });

    it('lists every combatant when nothing says it is unseen', () => {
        const unmarked = roster.map(({ seen: _seen, ...rest }) => rest);
        expect(ids(buildTargetRoster(unmarked, { actorId: null, tokenId: null }, 'pc'))).toHaveLength(4);
    });
});

describe('withTokensOutsideCombat: an opposed test or skill use may pick anyone present', () => {
    const fighters = [
        { id: 'c1', name: 'Cultist', actorId: 'cultist', tokenId: 't1', disposition: -1, seen: true },
        { id: 'c2', name: 'Hidden Ambull', actorId: 'ambull', tokenId: 't2', disposition: -1, seen: false },
    ];
    const present = [
        { id: 'token:t1', name: 'Cultist', actorId: 'cultist', tokenId: 't1', disposition: -1, seen: true },
        { id: 'token:t2', name: 'Hidden Ambull', actorId: 'ambull', tokenId: 't2', disposition: -1, seen: true },
        { id: 'token:t3', name: 'Clerk', actorId: 'clerk', tokenId: 't3', disposition: 0, seen: true },
    ];

    it('adds the tokens outside the encounter, each combatant listed once', () => {
        expect(withTokensOutsideCombat(fighters, present).map((c) => c.id)).toEqual(['c1', 'c2', 'token:t3']);
    });

    it('fills the list of an encounter with nobody in it', () => {
        expect(withTokensOutsideCombat([], present)).toEqual(present);
    });

    it('never brings back a combatant the roller cannot see', () => {
        const rows = buildTargetRoster(withTokensOutsideCombat(fighters, present), { actorId: null, tokenId: null }, 'pc');
        expect(rows.map((row) => row.id)).toEqual(['c1', 'token:t3']);
    });
});

describe('targetNameKnown: the dropdown names only tokens the roller may know', () => {
    const player = { isGM: false, isOwner: false };
    const met = { hiddenInTurnOrder: false, publicNameplate: true };

    it('names a token whose nameplate shows to everyone', () => {
        expect(targetNameKnown(player, met)).toBe(true);
    });

    it('withholds the name of an NPC whose nameplate only its owner sees (Sir Valdrek before the party met him)', () => {
        expect(targetNameKnown(player, { ...met, publicNameplate: false })).toBe(false);
    });

    it('withholds the name of a combatant hidden in the turn order', () => {
        expect(targetNameKnown(player, { ...met, hiddenInTurnOrder: true })).toBe(false);
    });

    it("a GM and the token's owner always see the name", () => {
        const unknown = { hiddenInTurnOrder: true, publicNameplate: false };
        expect(targetNameKnown({ isGM: true, isOwner: false }, unknown)).toBe(true);
        expect(targetNameKnown({ isGM: false, isOwner: true }, unknown)).toBe(true);
    });
});
