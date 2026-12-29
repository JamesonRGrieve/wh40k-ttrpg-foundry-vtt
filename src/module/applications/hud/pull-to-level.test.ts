import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addPullToLevel, type PlayerMenuEntry } from './pull-to-level.ts';

/** The Players list's "Pull to This Level": who it is offered for, and whom it moves. */

const pullUsers = vi.fn();
const user = { isGM: true };
const player = { active: true, isSelf: false, viewedScene: 'tomb', viewedLevel: 'ground' };
const canvasStub = {
    scene: { id: 'tomb', levels: { size: 2 }, pullUsers } as { id: string; levels: { size: number }; pullUsers: typeof pullUsers } | null,
    level: { id: 'crypt' } as { id: string } | null,
};

const foundryEntry = (label: string): PlayerMenuEntry => ({ label, icon: '', onClick: () => undefined });

/** The player's row in the Players list. */
function row(userId = 'ada'): HTMLElement {
    const li = document.createElement('li');
    li.dataset['userId'] = userId;
    return li;
}

/** The entry as it is added to Foundry's own. */
function entry(): PlayerMenuEntry {
    const entries: PlayerMenuEntry[] = [];
    addPullToLevel({}, entries);
    const [added] = entries as [PlayerMenuEntry];
    return added;
}

const offered = (userId?: string): boolean => entry().visible?.(row(userId)) === true;

beforeEach(() => {
    pullUsers.mockClear();
    user.isGM = true;
    Object.assign(player, { active: true, isSelf: false, viewedScene: 'tomb', viewedLevel: 'ground' });
    canvasStub.scene = { id: 'tomb', levels: { size: 2 }, pullUsers };
    canvasStub.level = { id: 'crypt' };
    vi.stubGlobal('game', { user, users: new Map([['ada', player]]) });
    vi.stubGlobal('canvas', canvasStub);
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('Pull to This Level', () => {
    it('sits under Foundry’s Pull To Scene', () => {
        const entries = ['PLAYERS.ConfigTitle', 'PLAYERS.PullToScene', 'PLAYERS.Kick'].map(foundryEntry);
        addPullToLevel({}, entries);
        expect(entries.map(({ label }) => label)).toEqual(['PLAYERS.ConfigTitle', 'PLAYERS.PullToScene', 'WH40K.Players.PullToLevel', 'PLAYERS.Kick']);
    });

    it('sends that player alone to the level on view', () => {
        entry().onClick(new Event('click'), row());
        expect(pullUsers).toHaveBeenCalledTimes(1);
        expect(pullUsers).toHaveBeenCalledWith(['ada'], { level: 'crypt' });
    });

    it('is offered for a player on another level or another scene, not for one already there', () => {
        expect(offered()).toBe(true);
        player.viewedLevel = 'crypt';
        expect(offered()).toBe(false);
        player.viewedScene = 'archive';
        expect(offered()).toBe(true);
    });

    it('is not offered to a player, for the GM’s own row, or for someone who is away or unknown', () => {
        expect(offered('nobody')).toBe(false);
        player.active = false;
        expect(offered()).toBe(false);
        Object.assign(player, { active: true, isSelf: true });
        expect(offered()).toBe(false);
        player.isSelf = false;
        user.isGM = false;
        expect(offered()).toBe(false);
    });

    it('is not offered on a scene with one level, or with no scene open, and then moves nobody', () => {
        canvasStub.scene = { id: 'tomb', levels: { size: 1 }, pullUsers };
        expect(offered()).toBe(false);
        canvasStub.scene = null;
        canvasStub.level = null;
        expect(offered()).toBe(false);
        entry().onClick(new Event('click'), row());
        expect(pullUsers).not.toHaveBeenCalled();
    });
});
