import { runInThisContext } from 'node:vm';
import type { Page } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import { holdEvaluations } from './e2e/lib/hold-evaluations.ts';

interface PendingGlobal {
    wh40kPendingEvaluations?: Set<object>;
}

type PageFunction = (arg?: object | number | boolean) => Promise<string | number> | string | number;

/** A page whose `evaluate` runs the source Playwright would send, in this realm. */
function fakePage(): Page {
    const evaluate = async (pageFunction: string | PageFunction, arg?: object | number | boolean): Promise<string | number> => {
        if (typeof pageFunction === 'string') return pageFunction;
        // Playwright serialises the function with `String()` and calls it in the page.
        const inPage = runInThisContext(`(${String(pageFunction)})`) as PageFunction;
        return inPage(arg);
    };
    const page: Pick<Page, 'evaluate'> = { evaluate: evaluate as Page['evaluate'] };
    return page as Page;
}

const pendingCount = (): number => (globalThis as PendingGlobal).wh40kPendingEvaluations?.size ?? 0;

describe('holdEvaluations', () => {
    it('passes the argument in and the result out, async or not', async () => {
        const page = fakePage();
        holdEvaluations(page);
        expect(await page.evaluate(async (n) => Promise.resolve(n + 1), 1)).toBe(2);
        expect(await page.evaluate((n) => n + 1, 2)).toBe(3);
    });

    it('holds a pending promise until it settles', async () => {
        const page = fakePage();
        holdEvaluations(page);
        const refused = page
            .evaluate(
                async () =>
                    new Promise<string>((_resolve, reject) => {
                        setTimeout(() => {
                            reject(new Error('refused'));
                        }, 5);
                    }),
            )
            .catch((error: Error) => error.message);
        await Promise.resolve();
        expect(pendingCount()).toBe(1);
        expect(await refused).toBe('refused');
        expect(pendingCount()).toBe(0);
    });

    it('leaves a string expression alone', async () => {
        const page = fakePage();
        holdEvaluations(page);
        expect(await page.evaluate('1 + 1')).toBe('1 + 1');
    });
});
