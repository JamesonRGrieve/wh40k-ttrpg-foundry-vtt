import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildConditionCatalog, setConditionCatalog } from '../rules/condition-registry.ts';
import { ENDED_BY_DEATH_FLAG } from '../rules/death-sweep.ts';
import { FATIGUE_SYNC_OPTION } from '../rules/fatigue-icons.ts';
import { conditionPackFixture } from '../testing/condition-catalog.ts';
import { buildLangStub } from '../testing/lang-stub.ts';
import { endEffectsOnDeath, restoreEffectsOnRevive } from './death-sweep-actions.ts';

/** What a fake effect stores in its flags: the effects a death ended. */
type FakeFlagValue = object[];

interface FakeEffect {
    id: string;
    name: string;
    statuses: Set<string>;
    isTemporary: boolean;
    parent: object | null;
    flags: Record<string, FakeFlagValue>;
    toObject: () => object;
    getFlag: (scope: string, key: string) => FakeFlagValue | undefined;
    setFlag: (scope: string, key: string, value: FakeFlagValue) => Promise<FakeEffect>;
}

interface FakeActor {
    name: string;
    system: { gameSystem: string };
    effects: FakeEffect[];
    deleted: string[];
    created: object[];
    deleteEmbeddedDocuments: (type: 'ActiveEffect', ids: string[], options: Record<string, boolean>) => Promise<object[]>;
    createEmbeddedDocuments: (type: 'ActiveEffect', data: object[], options: Record<string, boolean>) => Promise<object[]>;
}

function fakeActor(): FakeActor {
    const actor: FakeActor = {
        name: 'Hab Sentry',
        system: { gameSystem: 'dh2' },
        effects: [],
        deleted: [],
        created: [],
        deleteEmbeddedDocuments: async (_type, ids) => {
            actor.deleted.push(...ids);
            return Promise.resolve([]);
        },
        createEmbeddedDocuments: async (_type, data) => {
            actor.created.push(...data);
            return Promise.resolve(data);
        },
    };
    return actor;
}

function fakeEffect(actor: FakeActor, id: string, statuses: string[], isTemporary = statuses.length > 0): FakeEffect {
    const effect: FakeEffect = {
        id,
        name: id,
        statuses: new Set(statuses),
        isTemporary,
        parent: actor,
        flags: {},
        toObject: () => ({ _id: id, name: id, statuses }),
        getFlag: (_scope, key) => effect.flags[key],
        setFlag: async (_scope, key, value) => {
            effect.flags[key] = value;
            return Promise.resolve(effect);
        },
    };
    actor.effects.push(effect);
    return effect;
}

const create = vi.fn<(data: { content: string }) => Promise<void>>();

beforeEach(() => {
    setConditionCatalog(buildConditionCatalog(conditionPackFixture()));
    create.mockReset();
    create.mockResolvedValue(undefined);
    vi.stubGlobal('game', { i18n: buildLangStub(), user: { id: 'gm' } });
    vi.stubGlobal('ChatMessage', { create, getWhisperRecipients: () => [] });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('death ends what needs a living subject (#771)', () => {
    it('ends Fatigued and Pinned, keeps Fire and the death marker, and keeps the ended effects on the dead effect', async () => {
        const actor = fakeActor();
        const dead = fakeEffect(actor, 'dead', ['dead']);
        fakeEffect(actor, 'fatigued', ['fatigued']);
        fakeEffect(actor, 'on-fire', ['on-fire']);
        fakeEffect(actor, 'pinned', ['pinned']);
        const remove = vi.spyOn(actor, 'deleteEmbeddedDocuments');
        await endEffectsOnDeath(actor, dead);
        expect(actor.deleted).toEqual(['fatigued', 'pinned']);
        // The fatigue sync's marker: ending the Fatigued icons leaves the fatigue track as it was (#773).
        expect(remove).toHaveBeenCalledWith('ActiveEffect', ['fatigued', 'pinned'], { [FATIGUE_SYNC_OPTION]: true });
        expect(dead.flags[ENDED_BY_DEATH_FLAG]).toEqual([
            { _id: 'fatigued', name: 'fatigued', statuses: ['fatigued'] },
            { _id: 'pinned', name: 'pinned', statuses: ['pinned'] },
        ]);
        expect(create).toHaveBeenCalledOnce();
        expect(create.mock.calls[0]?.[0].content).toBe("<p>Hab Sentry's death ends: fatigued, pinned.</p>");
    });

    it('lapses a temporary buff and leaves a permanent unrecognised effect', async () => {
        const actor = fakeActor();
        const dead = fakeEffect(actor, 'dead', ['dead']);
        fakeEffect(actor, 'blessing', [], true);
        fakeEffect(actor, 'marker', [], false);
        await endEffectsOnDeath(actor, dead);
        expect(actor.deleted).toEqual(['blessing']);
    });

    it('does nothing, and posts nothing, when nothing needs ending', async () => {
        const actor = fakeActor();
        const dead = fakeEffect(actor, 'dead', ['dead']);
        fakeEffect(actor, 'on-fire', ['on-fire']);
        await endEffectsOnDeath(actor, dead);
        expect(actor.deleted).toEqual([]);
        expect(create).not.toHaveBeenCalled();
    });

    it('restores the ended effects, with their ids, when the dead status is removed', async () => {
        const actor = fakeActor();
        const dead = fakeEffect(actor, 'dead', ['dead']);
        dead.flags[ENDED_BY_DEATH_FLAG] = [{ _id: 'fatigued', name: 'Fatigued', statuses: ['fatigued'] }];
        const keepId = vi.spyOn(actor, 'createEmbeddedDocuments');
        await restoreEffectsOnRevive(actor, dead);
        expect(actor.created).toEqual([{ _id: 'fatigued', name: 'Fatigued', statuses: ['fatigued'] }]);
        // The fatigue sync's marker: restoring the Fatigued icons does not recount the track (#773).
        expect(keepId).toHaveBeenCalledWith('ActiveEffect', actor.created, { keepId: true, [FATIGUE_SYNC_OPTION]: true });
        expect(create.mock.calls[0]?.[0].content).toBe('<p>Hab Sentry is no longer dead; restored: Fatigued.</p>');
    });

    it('restores nothing for a death that ended nothing', async () => {
        const actor = fakeActor();
        const dead = fakeEffect(actor, 'dead', ['dead']);
        await restoreEffectsOnRevive(actor, dead);
        expect(actor.created).toEqual([]);
        expect(create).not.toHaveBeenCalled();
    });
});
