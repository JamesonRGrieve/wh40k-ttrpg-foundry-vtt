import { describe, expect, it } from 'vitest';
import { onClickOnce } from './click-once.ts';

/** A handler that stays running until the test lets it finish. */
function pending(): { run: () => Promise<void>; finish: () => void; calls: number } {
    const state = { calls: 0, finish: (): void => undefined };
    return {
        get calls() {
            return state.calls;
        },
        finish: () => state.finish(),
        run: async () => {
            state.calls += 1;
            await new Promise<void>((resolve) => {
                state.finish = resolve;
            });
        },
    };
}

const settle = async (): Promise<void> => {
    await new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
};

describe('onClickOnce', () => {
    it('ignores a second click while the first is still running (a double click)', async () => {
        const button = document.createElement('button');
        const handler = pending();
        onClickOnce(button, handler.run);
        button.click();
        button.click();
        await settle();
        expect(handler.calls).toBe(1);
        handler.finish();
    });

    it('takes a new click once the first has finished', async () => {
        const button = document.createElement('button');
        const handler = pending();
        onClickOnce(button, handler.run);
        button.click();
        await settle();
        handler.finish();
        await settle();
        button.click();
        await settle();
        expect(handler.calls).toBe(2);
        expect(button.hasAttribute('data-wh40k-busy')).toBe(true);
        handler.finish();
        await settle();
        expect(button.hasAttribute('data-wh40k-busy')).toBe(false);
    });

    it('runs the handler inside the click, while event.currentTarget is still the button', () => {
        const button = document.createElement('button');
        const seen: Array<EventTarget | null> = [];
        onClickOnce(button, (event) => {
            seen.push(event.currentTarget);
        });
        button.click();
        expect(seen).toEqual([button]);
    });

    it('clears its guard even when the handler throws', async () => {
        const button = document.createElement('button');
        let calls = 0;
        onClickOnce(button, () => {
            calls += 1;
            throw new Error('boom');
        });
        button.click();
        await settle();
        button.click();
        await settle();
        expect(calls).toBe(2);
    });
});
