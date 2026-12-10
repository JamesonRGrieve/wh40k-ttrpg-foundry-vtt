import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stateToneClass } from '../applications/dialogs/event-tracker-view.ts';
import {
    ATTITUDES,
    attitudeBand,
    BASELINE_ATTITUDES,
    isAttitude,
    isRelationshipState,
    isRelationshipType,
    RELATIONSHIP_STATES,
    RELATIONSHIP_TYPES,
    vocabularyKeySegment,
} from './attitude-vocabulary.ts';

interface LangTree {
    [key: string]: string | LangTree;
}

const LANG = JSON.parse(readFileSync(resolve(__dirname, '../../lang/en.json'), 'utf8')) as LangTree;

function langValue(key: string): string | undefined {
    let node: string | LangTree | undefined = LANG;
    for (const part of key.split('.')) {
        if (node === undefined || typeof node === 'string') return undefined;
        node = Object.entries(node).find(([name]) => name === part)?.[1];
    }
    return typeof node === 'string' ? node : undefined;
}

describe('attitude vocabulary (#755)', () => {
    it('labels every attitude, relationship state and relationship type in the langpack', () => {
        const missing = [
            ...ATTITUDES.map((value) => `WH40K.EventTracker.Attitude.${vocabularyKeySegment(value)}`),
            ...RELATIONSHIP_STATES.map((value) => `WH40K.EventTracker.RelationshipState.${vocabularyKeySegment(value)}`),
            ...RELATIONSHIP_TYPES.map((value) => `WH40K.EventTracker.RelationshipType.${vocabularyKeySegment(value)}`),
        ].filter((key) => langValue(key) === undefined);
        expect(missing).toEqual([]);
    });

    it('lists each attitude once', () => {
        expect(new Set(ATTITUDES).size).toBe(ATTITUDES.length);
    });

    it('files a nuance attitude under the baseline band it shades', () => {
        expect(attitudeBand('warm')).toBe('helpful');
        expect(attitudeBand('guarded')).toBe('cautious-neutral');
        expect(attitudeBand('cornered')).toBe('wary');
        for (const baseline of BASELINE_ATTITUDES) expect(attitudeBand(baseline)).toBe(baseline);
        expect(attitudeBand('missing')).toBe('missing');
    });

    it('colours a nuance attitude as its band, and leaves an unknown value the default tone', () => {
        expect(stateToneClass('warm')).toBe(stateToneClass('helpful'));
        expect(stateToneClass('cornered')).toBe(stateToneClass('wary'));
        expect(stateToneClass('hostle')).toBe('tw-text-[#aaa]');
    });

    it('recognises only vocabulary values', () => {
        expect(isAttitude('trusting')).toBe(true);
        expect(isAttitude('hostle')).toBe(false);
        expect(isRelationshipState('rival')).toBe(true);
        expect(isRelationshipState('hostile')).toBe(false);
        expect(isRelationshipType('contagii-bond')).toBe(true);
        expect(isRelationshipType('friend')).toBe(false);
    });

    it('turns a slug into its key segment', () => {
        expect(vocabularyKeySegment('cautious-neutral')).toBe('CautiousNeutral');
        expect(vocabularyKeySegment('contagii-bond')).toBe('ContagiiBond');
        expect(vocabularyKeySegment('warm')).toBe('Warm');
    });
});
