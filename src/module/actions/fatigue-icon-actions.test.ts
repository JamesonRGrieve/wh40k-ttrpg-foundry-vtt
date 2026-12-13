import { beforeEach, describe, expect, it } from 'vitest';
import { buildConditionCatalog, setConditionCatalog } from '../rules/condition-registry.ts';
import { FATIGUE_SYNC_OPTION } from '../rules/fatigue-icons.ts';
import { conditionPackFixture } from '../testing/condition-catalog.ts';
import { fatigueTrackLevel, syncFatigueIcons, syncFatigueTrack } from './fatigue-icon-actions.ts';

interface FakeEffect {
    id: string;
    statuses: Set<string>;
    changes: object[];
}

type SyncOptions = Record<typeof FATIGUE_SYNC_OPTION, boolean>;

interface FakeActor {
    system: { gameSystem: string; fatigue: { value: number } };
    effects: FakeEffect[];
    options: SyncOptions[];
    update: (data: { 'system.fatigue.value': number }, options: SyncOptions) => Promise<FakeActor>;
    createEmbeddedDocuments: (type: 'ActiveEffect', data: object[], options: SyncOptions) => Promise<object[]>;
    deleteEmbeddedDocuments: (type: 'ActiveEffect', ids: string[], options: SyncOptions) => Promise<object[]>;
}

function fakeActor(line: string, level: number, effects: FakeEffect[] = []): FakeActor {
    let next = 0;
    const actor: FakeActor = {
        system: { gameSystem: line, fatigue: { value: level } },
        effects,
        options: [],
        // Like Foundry, refuse an update whose options name a parent, and write the parent
        // into the options an embedded write is given.
        update: async (data, options) => {
            if ('parentUuid' in options) return Promise.reject(new Error('Actor is not a valid embedded Document within the Actor Document'));
            actor.system.fatigue.value = data['system.fatigue.value'];
            actor.options.push(options);
            return Promise.resolve(actor);
        },
        createEmbeddedDocuments: async (_type, data, options) => {
            for (const entry of data) {
                const changes =
                    'changes' in entry && Array.isArray(entry.changes) ? entry.changes.filter((c): c is object => typeof c === 'object' && c !== null) : [];
                actor.effects.push({ id: `new${String(next++)}`, statuses: new Set(['fatigued']), changes });
            }
            actor.options.push({ ...options });
            Object.assign(options, { parentUuid: 'Actor.fake' });
            return Promise.resolve(data);
        },
        deleteEmbeddedDocuments: async (_type, ids, options) => {
            actor.effects = actor.effects.filter((effect) => !ids.includes(effect.id));
            actor.options.push({ ...options });
            Object.assign(options, { parentUuid: 'Actor.fake' });
            return Promise.resolve([]);
        },
    };
    return actor;
}

const fatigued = (id: string, changes: object[] = []): FakeEffect => ({ id, statuses: new Set(['fatigued']), changes });

beforeEach(() => {
    setConditionCatalog(buildConditionCatalog(conditionPackFixture()));
});

describe('Fatigued icons and the fatigue track stay in step (#773)', () => {
    it('reads the track, or null for an actor without one', () => {
        expect(fatigueTrackLevel({ system: { fatigue: { value: 2 } } })).toBe(2);
        expect(fatigueTrackLevel({ system: {} })).toBeNull();
    });

    it('puts one icon per level on the token, marking the writes as the sync', async () => {
        const actor = fakeActor('dh2', 3);
        await syncFatigueIcons(actor);
        expect(actor.effects).toHaveLength(3);
        expect(actor.options).toEqual([{ [FATIGUE_SYNC_OPTION]: true }]);
    });

    it('gives only the first icon the condition modifiers (Rogue Trader Fatigued is -10 to every characteristic)', async () => {
        const actor = fakeActor('rt', 2);
        await syncFatigueIcons(actor);
        expect(actor.effects.map((effect) => effect.changes.length > 0)).toEqual([true, false]);
    });

    it('removes icons when the track falls', async () => {
        const actor = fakeActor('dh2', 1, [fatigued('a'), fatigued('b'), fatigued('c')]);
        await syncFatigueIcons(actor);
        expect(actor.effects.map((effect) => effect.id)).toEqual(['a']);
    });

    it('sets the track to the icon count after an icon is added or removed by hand', async () => {
        const actor = fakeActor('dh2', 1, [fatigued('a'), fatigued('b')]);
        await syncFatigueTrack(actor);
        expect(actor.system.fatigue.value).toBe(2);
        expect(actor.options).toEqual([{ [FATIGUE_SYNC_OPTION]: true }]);
    });

    it('gives every write its own options, so an icon write never leaks its parent into the track update', async () => {
        const actor = fakeActor('dh2', 3);
        await syncFatigueIcons(actor);
        actor.effects.pop();
        await syncFatigueTrack(actor);
        expect(actor.system.fatigue.value).toBe(2);
        expect(actor.options).toEqual([{ [FATIGUE_SYNC_OPTION]: true }, { [FATIGUE_SYNC_OPTION]: true }]);
    });

    it('writes nothing when the icons and the track already agree', async () => {
        const actor = fakeActor('dh2', 2, [fatigued('a'), fatigued('b')]);
        await syncFatigueIcons(actor);
        await syncFatigueTrack(actor);
        expect(actor.options).toEqual([]);
    });
});
