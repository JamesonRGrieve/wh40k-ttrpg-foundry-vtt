/**
 * @file One click, one action: a chat-card button whose handler is still running
 * ignores further clicks, so a double click on Roll Damage or Apply Damage does
 * not roll or apply twice. The guard is an attribute on the button, cleared when
 * the handler settles; a handler that disables its button for good keeps that.
 */

/** The attribute that marks a button whose action is still running. */
const BUSY = 'data-wh40k-busy';

/** Wire `run` to `el`'s clicks, ignoring any click while an earlier one is still running. */
export function onClickOnce(el: Element, run: (event: Event) => Promise<void> | void): void {
    el.addEventListener('click', (event: Event) => {
        if (el.hasAttribute(BUSY)) {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        el.setAttribute(BUSY, '');
        // The handler starts inside the click's dispatch: it reads `event.currentTarget`,
        // which the browser clears once the dispatch is over.
        let outcome: Promise<void> | void;
        try {
            outcome = run(event);
        } catch (err) {
            console.error('WH40K | chat card action failed', err);
            el.removeAttribute(BUSY);
            return;
        }
        void Promise.resolve(outcome)
            .catch((err: Error) => {
                console.error('WH40K | chat card action failed', err);
            })
            .finally(() => {
                el.removeAttribute(BUSY);
            });
    });
}
