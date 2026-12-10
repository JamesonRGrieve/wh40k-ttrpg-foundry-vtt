import { describe, expect, it } from 'vitest';
import { changesStructuredTime, fatiguedActors, type RefreshableActor } from './structured-time-refresh.ts';

function actor(fatigue: number | undefined): RefreshableActor {
    return { system: fatigue === undefined ? {} : { fatigue: { value: fatigue } }, reset: () => undefined, sheet: null };
}

describe('fatiguedActors (#772)', () => {
    it('keeps only actors carrying fatigue, each once, skipping missing token actors', () => {
        const tired = actor(2);
        const rested = actor(0);
        const vehicle = actor(undefined);
        expect(fatiguedActors([tired, rested, vehicle, null, undefined, tired])).toEqual([tired]);
    });
});

describe('changesStructuredTime (#772)', () => {
    it('reacts to the round change that starts a combat, not to combatStart', () => {
        // Combat#startCombat fires combatStart, then updates { round: 1, turn: 0 }: only that update sees the combat started.
        expect(changesStructuredTime({ round: 1 })).toBe(true);
    });

    it('reacts to a reset to round 0 and to a change of the active combat', () => {
        expect(changesStructuredTime({ round: 0 })).toBe(true);
        expect(changesStructuredTime({ active: false })).toBe(true);
    });

    it('ignores updates that move only the turn', () => {
        expect(changesStructuredTime({})).toBe(false);
    });
});
