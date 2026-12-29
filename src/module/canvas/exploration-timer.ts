/**
 * @file The exploration round timer: with one set, a scene's next round starts by
 * itself when the seconds run out.
 *
 * Every GM client counts, so each can show the seconds left; only the active GM's
 * client starts the round. The count holds while the game is paused, while a combat
 * governs the scene, and while nobody is viewing the scene. A round started any other
 * way starts the count afresh.
 */

import type { ExplorationState } from '../rules/exploration-movement.ts';
import { combatOnScene, type ExplorationScene, explorationStateOf, tickExplorationRound } from './exploration-movement-canvas.ts';

const SECOND = 1000;

/** Milliseconds between counts: short enough that a round starts close to its second. */
const COUNT_EVERY = 250;

/** How long a scene's round has run, in milliseconds the timer was counting. */
interface Count {
    readonly round: number;
    elapsed: number;
}

const counts = new Map<string, Count>();
let lastCounted: number | null = null;

/** Whether a scene's timer counts now. */
function isCounting(sceneId: string): boolean {
    if (game.paused || combatOnScene(sceneId)) return false;
    return game.users.some((user) => user.active && user.viewedScene === sceneId);
}

/** Whole seconds until the scene's next round starts by itself; null when it has no timer running. */
export function explorationSecondsLeft(scene: ExplorationScene): number | null {
    const state = explorationStateOf(scene);
    if (!state.active || state.timer === 0) return null;
    const count = scene.id === null ? undefined : counts.get(scene.id);
    const elapsed = count?.round === state.round ? count.elapsed : 0;
    return Math.max(0, Math.ceil(state.timer - elapsed / SECOND));
}

/** Count one scene's round on by `passed` milliseconds, and start its next round when the time is up. */
function countScene(scene: ExplorationScene, id: string, state: ExplorationState, passed: number): void {
    const count = counts.get(id);
    if (count?.round !== state.round) {
        counts.set(id, { round: state.round, elapsed: 0 });
        return;
    }
    if (!isCounting(id)) return;
    count.elapsed += passed;
    if (count.elapsed < state.timer * SECOND || game.users.activeGM?.isSelf !== true) return;
    // Counted afresh at once, so the round is started once, not again before the write lands.
    count.elapsed = 0;
    void tickExplorationRound(scene);
}

/** Count every timed scene on to `now` (milliseconds). */
export function countExplorationTimers(now: number): void {
    const passed = lastCounted === null ? 0 : Math.max(0, now - lastCounted);
    lastCounted = now;
    // eslint-disable-next-line no-restricted-syntax -- boundary: game.scenes is Foundry's Scenes collection; the timer reads and writes each scene's exploration flag
    for (const scene of game.scenes as unknown as Iterable<ExplorationScene>) {
        if (scene.id === null) continue;
        const state = explorationStateOf(scene);
        if (state.active && state.timer > 0) countScene(scene, scene.id, state, passed);
        else counts.delete(scene.id);
    }
}

/** Start counting on a GM's client; `onCount` runs after each count. */
export function startExplorationTimers(onCount: () => void): void {
    if (!game.user.isGM) return;
    setInterval(() => {
        countExplorationTimers(Date.now());
        onCount();
    }, COUNT_EVERY);
}
