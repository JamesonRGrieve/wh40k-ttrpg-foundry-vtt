import { afterEach, describe, expect, it, vi } from 'vitest';
import { engagedFoeNames, type EngagementTokenDoc, sceneEngagementTokens } from './engagement-canvas.ts';

const G = 100;
const doc = (id: string, col: number, disposition: number, type: string, extra: Partial<EngagementTokenDoc> = {}): EngagementTokenDoc => ({
    id,
    name: id,
    x: col * G,
    y: 0,
    width: 1,
    height: 1,
    disposition,
    actor: { type },
    ...extra,
});
const scene = (...contents: EngagementTokenDoc[]): void => {
    vi.stubGlobal('canvas', { scene: { grid: { size: G }, tokens: { contents } } });
};

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('engagement on the scene', () => {
    it('a hostile container beside a character engages no one', () => {
        scene(doc('Acolyte', 1, 1, 'dh2-character'), doc('Equipment Locker', 2, -1, 'loot'));
        expect(engagedFoeNames('Acolyte')).toEqual([]);
        expect(sceneEngagementTokens().map((token) => token.id)).toEqual(['Acolyte']);
    });

    it('a foe on the other side still engages the character beside the container', () => {
        scene(doc('Ork', 0, -1, 'dh2-npc'), doc('Acolyte', 1, 1, 'dh2-character'), doc('Equipment Locker', 2, -1, 'loot'));
        expect(engagedFoeNames('Acolyte')).toEqual(['Ork']);
    });

    it('a combatant the GM disengaged is in no melee, for itself or its foes', () => {
        scene(doc('Ork', 0, -1, 'dh2-npc'), doc('Acolyte', 1, 1, 'dh2-character'));
        const acolyte = { actorId: 'a1', tokenId: 'Acolyte', getFlag: (_scope: string, key: string) => key === 'outOfMelee' };
        vi.stubGlobal('game', { combat: { started: true, combatant: acolyte, combatants: [acolyte] } });
        expect(engagedFoeNames('Acolyte')).toEqual([]);
        expect(engagedFoeNames('Ork')).toEqual([]);
    });

    it('a dead foe and a hidden one engage no one', () => {
        scene(
            doc('Ork', 0, -1, 'dh2-npc', { actor: { type: 'dh2-npc', statuses: ['dead'] } }),
            doc('Acolyte', 1, 1, 'dh2-character'),
            doc('Lurker', 2, -1, 'dh2-npc', { hidden: true }),
        );
        expect(engagedFoeNames('Acolyte')).toEqual([]);
    });
});
