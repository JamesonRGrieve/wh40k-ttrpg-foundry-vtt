import { describe, expect, it } from 'vitest';
import { fatiguedActors, type RefreshableActor } from './structured-time-refresh.ts';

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
