import { describe, expect, it } from 'vitest';
import { type DeathSweepEffect, effectsEndedByDeath, endsWithDeath, type SurvivesDeath } from './death-sweep.ts';

const CATALOG: Record<string, boolean> = { 'fatigued': false, 'stunned': false, 'prone': false, 'on-fire': true, 'lost-arm': true };
const survives: SurvivesDeath = (status) => CATALOG[status] ?? null;

function effect(id: string, statuses: string[], extra: Partial<DeathSweepEffect> = {}): DeathSweepEffect {
    return { id, name: id, statuses: new Set(statuses), fromItem: false, temporary: false, ...extra };
}

describe('what death ends (#771)', () => {
    it('ends conditions that need a living subject', () => {
        expect(endsWithDeath(effect('a', ['fatigued']), 'dead', survives)).toBe(true);
        expect(endsWithDeath(effect('b', ['stunned']), 'dead', survives)).toBe(true);
        expect(endsWithDeath(effect('c', ['prone']), 'dead', survives)).toBe(true);
    });

    it('keeps conditions that act on the body or the area', () => {
        expect(endsWithDeath(effect('fire', ['on-fire']), 'dead', survives)).toBe(false);
        expect(endsWithDeath(effect('arm', ['lost-arm']), 'dead', survives)).toBe(false);
    });

    it('keeps an effect carrying any surviving condition, even beside one that ends', () => {
        expect(endsWithDeath(effect('mixed', ['stunned', 'on-fire']), 'dead', survives)).toBe(false);
    });

    it('never ends the death marker itself or an effect an owned item carries', () => {
        expect(endsWithDeath(effect('dead', ['dead']), 'dead', survives)).toBe(false);
        expect(endsWithDeath(effect('armour', ['stunned'], { fromItem: true }), 'dead', survives)).toBe(false);
        expect(endsWithDeath(effect('talent', [], { fromItem: true, temporary: true }), 'dead', survives)).toBe(false);
    });

    it('lapses a temporary buff or psychic effect with no condition', () => {
        expect(endsWithDeath(effect('buff', [], { temporary: true }), 'dead', survives)).toBe(true);
    });

    it('leaves a permanent effect the catalog does not recognise', () => {
        expect(endsWithDeath(effect('marker', []), 'dead', survives)).toBe(false);
        expect(endsWithDeath(effect('module', ['some-module-status']), 'dead', survives)).toBe(false);
    });

    it('lists the ended effects in their order on the actor', () => {
        const effects = [effect('dead', ['dead']), effect('a', ['fatigued']), effect('fire', ['on-fire']), effect('b', ['stunned'])];
        expect(effectsEndedByDeath(effects, 'dead', survives).map((e) => e.id)).toEqual(['a', 'b']);
    });
});
