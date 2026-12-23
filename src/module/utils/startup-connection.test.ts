import { describe, expect, it, vi } from 'vitest';
import { reloadOnReconnectDuring } from './startup-connection.ts';

/** A connection manager that reports when it has reconnected. */
function connection(): { on: (event: 'reconnect', fn: () => void) => object; off: (event: 'reconnect', fn: () => void) => object; reconnect: () => void } {
    const listeners = new Set<() => void>();
    return {
        on: (_event, fn) => listeners.add(fn),
        off: (_event, fn) => ({ removed: listeners.delete(fn) }),
        reconnect: () => {
            for (const fn of listeners) fn();
        },
    };
}

describe('reloadOnReconnectDuring', () => {
    it('reloads when the connection returns while startup is still waiting', () => {
        const link = connection();
        const reload = vi.fn();
        // A startup step whose reply was lost with the connection never settles.
        void reloadOnReconnectDuring(new Promise<void>(() => undefined), link, reload);
        link.reconnect();
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('leaves a short drop alone once startup has finished', async () => {
        const link = connection();
        const reload = vi.fn();
        await reloadOnReconnectDuring(Promise.resolve(), link, reload);
        link.reconnect();
        expect(reload).not.toHaveBeenCalled();
    });

    it('stops watching when startup fails, and passes the failure on', async () => {
        const link = connection();
        const reload = vi.fn();
        await expect(reloadOnReconnectDuring(Promise.reject(new Error('broken pack')), link, reload)).rejects.toThrow('broken pack');
        link.reconnect();
        expect(reload).not.toHaveBeenCalled();
    });
});
