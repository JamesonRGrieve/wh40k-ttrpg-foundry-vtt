import type { Page } from '@playwright/test';

/**
 * Keep every promise a spec's `page.evaluate` waits on alive until it settles.
 *
 * Chrome holds the promise of an evaluation only weakly. When the garbage
 * collector takes it first, the protocol answers "Promise was collected", which
 * Playwright rewrites to "Execution context was destroyed, most likely because of
 * a navigation" — with no navigation in the trace. It failed about one test in a
 * full run, always a different one, in calls that await Foundry document writes.
 *
 * The page keeps each pending promise in a set, so it can't be collected. A call
 * whose promise never settles now runs into the test's timeout instead.
 */
export function holdEvaluations(page: Page): void {
    const evaluate = page.evaluate.bind(page);
    // Playwright sends `String(pageFunction)` to the page, so the wrapper carries its source there.
    const held = (pageFunction: string): (() => void) => {
        const source = `(arg) => {
            const result = (${pageFunction})(arg);
            if (!(result instanceof Promise)) return result;
            const pending = (globalThis.wh40kPendingEvaluations ??= new Set());
            pending.add(result);
            const drop = () => { pending.delete(result); };
            result.then(drop, drop);
            return result;
        }`;
        return Object.assign(() => undefined, { toString: () => source });
    };
    page.evaluate = (async (pageFunction: Parameters<Page['evaluate']>[0], arg?: Parameters<Page['evaluate']>[1]) =>
        evaluate(typeof pageFunction === 'function' ? held(String(pageFunction)) : pageFunction, arg)) as Page['evaluate'];
}
