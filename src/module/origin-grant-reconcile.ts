import type { WH40KItem } from './documents/item.ts';
import { isWorldWriter } from './utils/world-writer.ts';
import { WH40KSettings } from './wh40k-rpg-settings.ts';

/**
 * Boot-time origin-grant reconciliation.
 *
 * An active-GM-only pass (one client, #713) run on every world `ready` (sibling to the
 * in-memory inventory hydration in `compendium-hydrate.ts`). For each world actor
 * it re-applies every embedded origin-path item through the now-idempotent
 * {@link WH40KItem.applyOriginToActor}. Because that applier reconciles
 * characteristic/wounds/fate contributions against a recorded per-origin delta
 * (no double-counting) and treats skills/talents/self as skip-if-exists, the
 * pass is safe to run on every boot: it converges to the same state and
 * self-heals missing trained-skill grants without re-running character creation.
 * That origin pass is setting-gated. Then, whatever the setting, every actor's
 * other owned items are reconciled through the item resource ledger
 * (`WH40KBaseActor.syncItemResourceDeltas`, #691), whose first run on an actor
 * only seeds it.
 */

/* eslint-disable no-restricted-syntax -- boundary: Foundry actor/item collections carry open-ended shapes at the framework boundary */
type ReconcileItemLike = WH40KItem & {
    isOriginPath: boolean;
    applyOriginToActor: (actor: unknown, options?: { silent?: boolean }) => Promise<void>;
};

type ReconcileActorLike = {
    name: string | null;
    items: { contents: ReconcileItemLike[] };
    syncItemResourceDeltas: () => Promise<void>;
};
/* eslint-enable no-restricted-syntax */

/** Fired on every client once ready()'s origin reconcile pass has settled (#750). */
export const ORIGINS_RECONCILED_HOOK = 'wh40k-rpg.originsReconciled';

/**
 * Re-apply every embedded origin path on every world actor idempotently, then
 * reconcile every actor's item resource ledger. Active GM only (#713). The origin pass is
 * gated by the `reconcileOriginGrantsOnReady` setting; the item ledger pass is
 * not, because an actor's first pass only seeds its ledger and never moves a
 * total (#691).
 */
export async function reconcileWorldOriginGrants(): Promise<void> {
    if (!isWorldWriter()) return;
    // eslint-disable-next-line no-restricted-syntax -- boundary: game.actors.contents is typed loosely; we narrow to the surface we touch
    const actors = game.actors.contents as unknown as ReconcileActorLike[];
    if (WH40KSettings.isOriginGrantReconcileEnabled()) await reapplyOrigins(actors);

    // Every other owned item's resources go through the item resource ledger the
    // same way (#691). Each actor queues its own runs, so actors reconcile side by side.
    await Promise.all(actors.map(async (actor) => actor.syncItemResourceDeltas()));
}

/**
 * Re-apply every actor's embedded origin paths. Actors run side by side (#750); one
 * actor's origins run one at a time, since each apply reads and writes that actor's
 * flags and resources and concurrent applies would race the delta record.
 */
async function reapplyOrigins(actors: readonly ReconcileActorLike[]): Promise<void> {
    const reconciled = await Promise.all(actors.map(async (actor) => reapplyActorOrigins(actor)));
    const originsReconciled = reconciled.reduce((sum, count) => sum + count, 0);
    const actorsTouched = reconciled.filter((count) => count > 0).length;

    if (originsReconciled > 0) {
        // eslint-disable-next-line no-console
        console.log(`[wh40k-rpg] origin-grant reconcile: ${originsReconciled} origin(s) reconciled across ${actorsTouched} actor(s)`);
    }
}

/** Re-apply one actor's origin paths in order; returns how many reconciled. */
async function reapplyActorOrigins(actor: ReconcileActorLike): Promise<number> {
    let reconciled = 0;
    for (const origin of actor.items.contents.filter((i) => i.isOriginPath)) {
        try {
            // eslint-disable-next-line no-await-in-loop -- sequential by design: each apply reads/writes the same actor's flags + resources; concurrent applies would race the delta record
            await origin.applyOriginToActor(actor, { silent: true });
            reconciled += 1;
        } catch (err) {
            // One malformed origin must not abort the whole pass.
            console.warn(`[wh40k-rpg] origin-grant reconcile: failed to reconcile origin "${origin.name}" on actor "${actor.name}"; skipping.`, err);
        }
    }
    return reconciled;
}
