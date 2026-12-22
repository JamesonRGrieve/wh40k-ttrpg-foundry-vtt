import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    adaptBloodsplats,
    type BloodsplatsApi,
    combatDetailsHitPoints,
    type EffectTokenPrototype,
    judgeDefeated,
    restoreToggleEffect,
    type SplatToken,
} from './monks-combat.ts';

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("Monk's Combat Details: auto-defeated", () => {
    it('reads Wounds for the zero choices, and Critical Damage as below zero for the negative ones', () => {
        expect(combatDetailsHitPoints({ value: 0, critical: 3 }, 'npc-zero')).toBe(0);
        expect(combatDetailsHitPoints({ value: 0, critical: 3 }, 'npc-negative')).toBe(-3);
        expect(combatDetailsHitPoints({ value: 0, critical: 0 }, 'all-negative')).toBe(0);
        expect(combatDetailsHitPoints({ value: 4, critical: 0 }, 'all-negative')).toBe(4);
        expect(combatDetailsHitPoints({}, 'npc-zero')).toBeUndefined();
    });

    function stub(isSelf: boolean): ReturnType<typeof vi.fn> {
        const autoDefeated = vi.fn();
        vi.stubGlobal('game', {
            users: { activeGM: { isSelf } },
            settings: { get: () => 'npc-zero' },
            MonksCombatDetails: { AutoDefeated: autoDefeated },
        });
        return autoDefeated;
    }

    it("hands the module the actor's Wounds when they change, on the active GM's client only", () => {
        const token = {};
        const actor = { system: { wounds: { value: 0, critical: 0 } }, token };
        const onGM = stub(true);
        judgeDefeated(actor, { system: { wounds: { value: 0 } } });
        expect(onGM).toHaveBeenCalledExactlyOnceWith(0, actor, token);
        judgeDefeated(actor, { system: {} });
        expect(onGM).toHaveBeenCalledTimes(1);
        const onPlayer = stub(false);
        judgeDefeated(actor, { system: { wounds: { value: 0 } } });
        expect(onPlayer).not.toHaveBeenCalled();
    });
});

describe("Monk's Bloodsplats", () => {
    function api(): BloodsplatsApi {
        const splats: BloodsplatsApi = { isDefeated: () => true, getBloodType: () => ({ type: 'blood', color: '#ff0000' }) };
        adaptBloodsplats(splats);
        return splats;
    }
    const token = (type: string, bloodColour = '', onToken?: string): SplatToken => ({
        actor: { type, system: { bio: { bloodColour } } },
        document: { flags: onToken === undefined ? {} : { 'monks-bloodsplats': { 'bloodsplat-colour': onToken } } },
    });

    it.each(['bc', 'dh1', 'dh2', 'dw', 'ow', 'rt'])('leaves a dead %s player character its token, and splats an NPC', (line) => {
        expect(api().isDefeated(token(`${line}-character`))).toBe(false);
        expect(api().isDefeated(token(`${line}-npc`))).toBe(true);
    });

    it("bleeds the actor's own colour, unless the token sets one", () => {
        expect(api().getBloodType(token('dh2-npc', '#00aa00'))).toEqual({ type: 'blood', color: '#00aa00' });
        expect(api().getBloodType(token('dh2-npc'))).toEqual({ type: 'blood', color: '#ff0000' });
        expect(api().getBloodType(token('dh2-npc', '#00aa00', '#ff0000')).color).toBe('#ff0000');
    });
});

describe("Monk's Little Details: Clear All", () => {
    it('toggles the status on the token’s actor', async () => {
        const prototype: EffectTokenPrototype = {};
        restoreToggleEffect(prototype);
        const toggleStatusEffect = vi.fn(async () => Promise.resolve(true));
        await prototype.toggleEffect?.call({ actor: { toggleStatusEffect } }, { id: 'prone' });
        expect(toggleStatusEffect).toHaveBeenCalledExactlyOnceWith('prone');
        await expect(prototype.toggleEffect?.call({ actor: null }, { id: 'prone' })).resolves.toBe(false);
    });

    it('leaves a method another module supplied', () => {
        const supplied = async (): Promise<boolean> => Promise.resolve(true);
        const prototype: EffectTokenPrototype = { toggleEffect: supplied };
        restoreToggleEffect(prototype);
        expect(prototype.toggleEffect).toBe(supplied);
    });
});
