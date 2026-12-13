import { afterAll, afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

/**
 * Characterization tests for the boot-time origin-grant reconcile pass (#306
 * will extract its per-origin reconcile/materialization helper). Pins the gating
 * (GM-only + setting-gated), the per-actor origin filtering, the resilience
 * contract (one failing origin must not abort the pass), and that every origin
 * is re-applied with `{ silent: true }`.
 *
 * `game` is a framework global, stubbed here; the actor/item shapes are the loose
 * ReconcileActorLike surface the function narrows to internally, so no
 * Document-type casts are needed. The module reads `game` at call time, so it is
 * refreshed per test.
 */

/** The applier's call shape as the reconcile pass makes it: the actor, then `{ silent: true }`. */
type ApplyOrigin = (actor: FakeActor, options?: { silent?: boolean }) => Promise<void>;
interface FakeOrigin {
    name: string;
    isOriginPath: boolean;
    applyOriginToActor: Mock<ApplyOrigin>;
}
interface FakeActor {
    name: string;
    items: { contents: FakeOrigin[] };
    syncItemResourceDeltas: ReturnType<typeof vi.fn>;
}
interface GameStub {
    user: { isGM: boolean };
    users: { activeGM: { isSelf: boolean } };
    settings: { get: (scope: string, key: string) => boolean | undefined };
    actors: { contents: FakeActor[] };
}
interface GlobalShim {
    game?: GameStub | undefined;
}

const G = globalThis as GlobalShim;
const ORIGINAL_GAME = G.game;

function origin(name: string, opts: { isOriginPath?: boolean; rejects?: boolean } = {}): FakeOrigin {
    return {
        name,
        isOriginPath: opts.isOriginPath ?? true,
        applyOriginToActor:
            opts.rejects === true ? vi.fn<ApplyOrigin>().mockRejectedValue(new Error(`boom: ${name}`)) : vi.fn<ApplyOrigin>().mockResolvedValue(undefined),
    };
}

function fakeActor(name: string, contents: FakeOrigin[]): FakeActor {
    return { name, items: { contents }, syncItemResourceDeltas: vi.fn().mockResolvedValue(undefined) };
}

/** `isWorldWriter` defaults to `isGM`: a lone GM is the active GM, a player never is (#713). */
function setGame(opts: { isGM?: boolean; isWorldWriter?: boolean; enabled?: boolean | undefined; actors?: FakeActor[] }): void {
    const isGM = opts.isGM ?? true;
    G.game = {
        user: { isGM },
        users: { activeGM: { isSelf: opts.isWorldWriter ?? isGM } },
        settings: { get: (): boolean | undefined => opts.enabled },
        actors: { contents: opts.actors ?? [] },
    };
}

const { reconcileWorldOriginGrants } = await import('./origin-grant-reconcile.ts');

beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
    vi.restoreAllMocks();
});

afterAll(() => {
    G.game = ORIGINAL_GAME;
});

describe('reconcileWorldOriginGrants', () => {
    it('is a no-op for a non-GM user', async () => {
        const o = origin('Hive World');
        const pc = fakeActor('PC', [o]);
        setGame({ isGM: false, enabled: true, actors: [pc] });

        await reconcileWorldOriginGrants();

        expect(o.applyOriginToActor).not.toHaveBeenCalled();
        expect(pc.syncItemResourceDeltas).not.toHaveBeenCalled();
    });

    it('is a no-op for a second GM who is not the active GM, so two GM clients never reconcile together (#713)', async () => {
        const o = origin('Hive World');
        const pc = fakeActor('PC', [o]);
        setGame({ isGM: true, isWorldWriter: false, enabled: true, actors: [pc] });

        await reconcileWorldOriginGrants();

        expect(o.applyOriginToActor).not.toHaveBeenCalled();
        expect(pc.syncItemResourceDeltas).not.toHaveBeenCalled();
    });

    it('skips the origins when the setting is explicitly disabled, but still runs the item ledger (its first run only seeds, #691)', async () => {
        const o = origin('Hive World');
        const pc = fakeActor('PC', [o]);
        setGame({ isGM: true, enabled: false, actors: [pc] });

        await reconcileWorldOriginGrants();

        expect(o.applyOriginToActor).not.toHaveBeenCalled();
        expect(pc.syncItemResourceDeltas).toHaveBeenCalledTimes(1);
    });

    it('runs when the setting is undefined (only an explicit false disables)', async () => {
        const o = origin('Hive World');
        setGame({ isGM: true, enabled: undefined, actors: [fakeActor('PC', [o])] });

        await reconcileWorldOriginGrants();

        expect(o.applyOriginToActor).toHaveBeenCalledTimes(1);
    });

    it('reconciles actors side by side, and one actor’s origins one after another (#750)', async () => {
        const order: string[] = [];
        let releaseFirst = (): void => undefined;
        const firstHeld = new Promise<void>((resolve) => {
            releaseFirst = resolve;
        });
        const held = origin('Hive World');
        held.applyOriginToActor.mockImplementation(async () => {
            order.push('a:hive:start');
            await firstHeld;
            order.push('a:hive:end');
        });
        const second = origin('Scavenger');
        second.applyOriginToActor.mockImplementation(async () => {
            order.push('a:scavenger');
            await Promise.resolve();
        });
        const other = origin('Feral World');
        other.applyOriginToActor.mockImplementation(async () => {
            order.push('b:feral');
            await Promise.resolve();
        });
        setGame({ isGM: true, enabled: true, actors: [fakeActor('A', [held, second]), fakeActor('B', [other])] });

        const pass = reconcileWorldOriginGrants();
        await vi.waitFor(() => {
            expect(order).toContain('b:feral');
        });
        // B reconciled while A's first origin was still in flight; A's second waits for its first.
        expect(order).toEqual(['a:hive:start', 'b:feral']);
        releaseFirst();
        await pass;
        expect(order).toEqual(['a:hive:start', 'b:feral', 'a:hive:end', 'a:scavenger']);
    });

    it('re-applies every origin-path item silently and skips non-origin items', async () => {
        const homeWorld = origin('Hive World');
        const background = origin('Scavenger');
        const notAnOrigin = origin('Bolt Pistol', { isOriginPath: false });
        const actor = fakeActor('PC', [homeWorld, notAnOrigin, background]);
        setGame({ isGM: true, enabled: true, actors: [actor] });

        await reconcileWorldOriginGrants();

        expect(homeWorld.applyOriginToActor).toHaveBeenCalledWith(actor, { silent: true });
        expect(background.applyOriginToActor).toHaveBeenCalledWith(actor, { silent: true });
        expect(notAnOrigin.applyOriginToActor).not.toHaveBeenCalled();
    });

    it('continues past an origin whose apply throws (one bad origin does not abort the pass)', async () => {
        const bad = origin('Corrupt Origin', { rejects: true });
        const good = origin('Hive World');
        const actor = fakeActor('PC', [bad, good]);
        setGame({ isGM: true, enabled: true, actors: [actor] });

        await expect(reconcileWorldOriginGrants()).resolves.toBeUndefined();

        expect(bad.applyOriginToActor).toHaveBeenCalledTimes(1);
        expect(good.applyOriginToActor).toHaveBeenCalledTimes(1);
    });

    it('skips actors with no origin-path items', async () => {
        const lone = origin('Bolt Pistol', { isOriginPath: false });
        const withOrigin = origin('Hive World');
        setGame({
            isGM: true,
            enabled: true,
            actors: [fakeActor('Gear Only', [lone]), fakeActor('PC', [withOrigin])],
        });

        await reconcileWorldOriginGrants();

        expect(lone.applyOriginToActor).not.toHaveBeenCalled();
        expect(withOrigin.applyOriginToActor).toHaveBeenCalledTimes(1);
    });

    it("reconciles every actor's item resource ledger, origins or not, after the origins (#691)", async () => {
        const order: string[] = [];
        const recordStep = (step: string): Mock<() => Promise<void>> =>
            vi.fn(async (): Promise<void> => {
                order.push(step);
                return Promise.resolve();
            });
        const homeWorld: FakeOrigin = { ...origin('Hive World'), applyOriginToActor: recordStep('origin') };
        const gearOnly = fakeActor('Gear Only', [origin('Bolt Pistol', { isOriginPath: false })]);
        const pc: FakeActor = { ...fakeActor('PC', [homeWorld]), syncItemResourceDeltas: recordStep('items') };
        setGame({ isGM: true, enabled: true, actors: [gearOnly, pc] });

        await reconcileWorldOriginGrants();

        expect(gearOnly.syncItemResourceDeltas).toHaveBeenCalledTimes(1);
        expect(pc.syncItemResourceDeltas).toHaveBeenCalledTimes(1);
        expect(order).toEqual(['origin', 'items']);
    });
});
