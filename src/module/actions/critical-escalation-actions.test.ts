import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as CriticalEscalation from '../rolls/critical-escalation.ts';
import { escalationCard } from '../rolls/critical-escalation.ts';
import { postCriticalEscalation } from './critical-escalation-actions.ts';

vi.mock('../rolls/critical-escalation.ts', async (original) => ({
    ...(await original<typeof CriticalEscalation>()),
    escalationCard: vi.fn(),
}));

/** Stands in for Foundry's Actor class, so `instanceof Actor` holds. */
class ActorStub {
    readonly name = 'Warp Beast';
    readonly system = { gameSystem: 'dh2' };
}

const CARD = {
    actorName: 'Warp Beast',
    actorUuid: 'Actor.beast',
    damageType: 'Impact',
    location: 'leftArm',
    label: 'Tentacle',
    table: 'Arm',
    severity: 5,
    effect: 'The limb hangs useless.',
};

const create = vi.fn(async (_data: { user: string; content: string; whisper: string[] }) => Promise.resolve());
const warn = vi.fn();

function button(dataset: Record<string, string> = {}): HTMLButtonElement {
    const el = document.createElement('button');
    Object.assign(el.dataset, { actorUuid: 'Actor.beast', damageType: 'Impact', location: 'leftArm', severity: '4', label: 'Tentacle', ...dataset });
    return el;
}

beforeEach(() => {
    vi.mocked(escalationCard).mockResolvedValue(CARD);
    vi.stubGlobal('Actor', ActorStub);
    vi.stubGlobal('fromUuid', async (uuid: string) => Promise.resolve(uuid === 'Actor.beast' ? new ActorStub() : null));
    vi.stubGlobal('ChatMessage', { create, getWhisperRecipients: (who: string) => [`all-${who}`] });
    vi.stubGlobal('game', { user: { id: 'gm1' }, i18n: { localize: (key: string) => key, format: (key: string) => key } });
    vi.stubGlobal('ui', { notifications: { warn } });
    vi.stubGlobal('foundry', {
        applications: { handlebars: { renderTemplate: async (path: string, data: { severity: number }) => Promise.resolve(`${path}#${data.severity}`) } },
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

describe('postCriticalEscalation (#791)', () => {
    it('whispers the next severity to the GMs, in the struck creature’s line', async () => {
        const el = button();
        await postCriticalEscalation(el);
        expect(vi.mocked(escalationCard)).toHaveBeenCalledWith(expect.objectContaining({ location: 'leftArm', severity: 4, label: 'Tentacle' }), {
            name: 'Warp Beast',
            gameSystem: 'dh2',
        });
        expect(create.mock.calls[0]?.[0]).toMatchObject({ user: 'gm1', whisper: ['all-GM'] });
        expect(create.mock.calls[0]?.[0].content).toContain('#5');
        expect(el.disabled, 'one press per severity').toBe(true);
    });

    it('does nothing at the top severity', async () => {
        const el = button({ severity: '10' });
        await postCriticalEscalation(el);
        expect(create).not.toHaveBeenCalled();
        expect(el.disabled).toBe(false);
    });

    it('says so when the table has no row at the next severity', async () => {
        vi.mocked(escalationCard).mockResolvedValue(null);
        await postCriticalEscalation(button());
        expect(warn).toHaveBeenCalledWith('WH40K.BodyPlan.Escalation.NoRow');
        expect(create).not.toHaveBeenCalled();
    });

    it('posts nothing for a creature that is gone', async () => {
        await postCriticalEscalation(button({ actorUuid: 'Actor.gone' }));
        expect(create).not.toHaveBeenCalled();
    });
});
