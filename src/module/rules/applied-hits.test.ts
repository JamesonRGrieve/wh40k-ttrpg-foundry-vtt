import { describe, expect, it } from 'vitest';
import { appliedHitKey, parseHitIndex, readAppliedHits, serializedBy, withAppliedHit } from './applied-hits.ts';

describe('applied hits (#789)', () => {
    it('reads only distinct non-negative integer indexes, sorted', () => {
        expect(readAppliedHits([2, 0, 2, -1, 1.5, '3', null])).toEqual([0, 2]);
        expect(readAppliedHits(undefined)).toEqual([]);
        expect(readAppliedHits('0')).toEqual([]);
    });

    it('adds a hit once', () => {
        expect(withAppliedHit([0], 2)).toEqual([0, 2]);
        expect(withAppliedHit([0, 2], 2)).toEqual([0, 2]);
    });

    it("parses a button's hit index", () => {
        expect(parseHitIndex('0')).toBe(0);
        expect(parseHitIndex('3')).toBe(3);
        expect(parseHitIndex(undefined)).toBeNull();
        expect(parseHitIndex('')).toBeNull();
        expect(parseHitIndex('-1')).toBeNull();
        expect(parseHitIndex('x')).toBeNull();
    });

    it('keys one hit of one card', () => {
        expect(appliedHitKey('msg1', 2)).toBe('msg1:2');
    });
});

describe('serializedBy', () => {
    it("runs a key's tasks one after another, never interleaved", async () => {
        const queues = new Map<string, Promise<void>>();
        const log: string[] = [];
        const task = (name: string, wait: number) => async (): Promise<string> => {
            log.push(`${name} start`);
            await new Promise<void>((resolve) => {
                setTimeout(resolve, wait);
            });
            log.push(`${name} end`);
            return name;
        };
        const results = await Promise.all([serializedBy(queues, 'actor', task('a', 20)), serializedBy(queues, 'actor', task('b', 0))]);
        expect(results).toEqual(['a', 'b']);
        expect(log).toEqual(['a start', 'a end', 'b start', 'b end']);
    });

    it('keeps the queue going after a task fails, and empties it once settled', async () => {
        const queues = new Map<string, Promise<void>>();
        const failed = serializedBy(queues, 'actor', async () => Promise.reject(new Error('boom')));
        const next = serializedBy(queues, 'actor', async () => Promise.resolve('ok'));
        await expect(failed).rejects.toThrow('boom');
        await expect(next).resolves.toBe('ok');
        await new Promise<void>((resolve) => {
            setTimeout(resolve, 0);
        });
        expect(queues.size).toBe(0);
    });

    it('does not hold one key up for another', async () => {
        const queues = new Map<string, Promise<void>>();
        const order: string[] = [];
        const slow = serializedBy(queues, 'a', async () => {
            await new Promise<void>((resolve) => {
                setTimeout(resolve, 20);
            });
            order.push('a');
        });
        const fast = serializedBy(queues, 'b', async () => {
            order.push('b');
            return Promise.resolve();
        });
        await Promise.all([slow, fast]);
        expect(order).toEqual(['b', 'a']);
    });
});
