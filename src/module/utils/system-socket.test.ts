import { afterEach, describe, expect, it, vi } from 'vitest';
import { emitSystemSocket, emitSystemSocketTo } from './system-socket.ts';

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('the system socket', () => {
    it('sends to every client, or names the only users the server may deliver to (#785)', () => {
        const emit = vi.fn();
        vi.stubGlobal('game', { socket: { emit, on: vi.fn() } });
        emitSystemSocket({ type: 'open' });
        expect(emit).toHaveBeenLastCalledWith('system.wh40k-rpg', { type: 'open' });
        emitSystemSocketTo(['gm1'], { type: 'secret' });
        expect(emit).toHaveBeenLastCalledWith('system.wh40k-rpg', { type: 'secret' }, { recipients: ['gm1'] });
    });
});
