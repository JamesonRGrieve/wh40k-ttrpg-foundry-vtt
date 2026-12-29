/**
 * @file Wiring for the GM's exploration round window: its WH40K RPG toolbar button
 * opens it, and it re-renders when the scene's round, a token's spend, queue or movement style, the tokens or
 * the combats change. The round timers start with it, and the window shows their count.
 */
import { EXPLORATION_FLAG, movementStyleChanged, QUEUE_FLAG, SPENT_FLAG, viewedExplorationScene } from '../../canvas/exploration-movement-canvas.ts';
import { startExplorationTimers } from '../../canvas/exploration-timer.ts';
import { SYSTEM_ID } from '../../constants.ts';
import { hooksOn } from '../../utils/hooks-on.ts';
import ExplorationWindow from './exploration-window.ts';

/** The slice of a scene or token update the hooks inspect. */
interface FlagChange {
    readonly flags?: Readonly<Record<string, Readonly<Record<string, object | string | null>> | undefined>>;
    readonly movementAction?: string | null;
}

/** Register the exploration window's hooks and its toolbar button. */
export function registerExplorationWindow(): void {
    const refresh = (): void => {
        ExplorationWindow.refresh();
    };
    hooksOn('updateScene', (scene: { readonly id: string | null }, changed: FlagChange) => {
        if (changed.flags?.[SYSTEM_ID]?.[EXPLORATION_FLAG] !== undefined && scene.id === viewedExplorationScene()?.id) refresh();
    });
    hooksOn('updateToken', (_document: object, changed: FlagChange) => {
        const flags = changed.flags?.[SYSTEM_ID];
        if (flags?.[SPENT_FLAG] !== undefined || flags?.[QUEUE_FLAG] !== undefined || movementStyleChanged(changed)) refresh();
    });
    for (const event of ['canvasReady', 'createToken', 'deleteToken', 'combatStart', 'updateCombat', 'deleteCombat'] as const) hooksOn(event, refresh);
    Hooks.once('ready', () => {
        startExplorationTimers(() => {
            ExplorationWindow.showCountdown();
        });
    });
    hooksOn('getSceneControlButtons', (controls: Record<string, foundry.applications.ui.SceneControls.Control>) => {
        if (!game.user.isGM || !('wh40k' in controls)) return;
        const group = controls['wh40k'];
        group.tools['explorationWindow'] = {
            name: 'explorationWindow',
            title: 'WH40K.Exploration.Window.Open',
            icon: 'fa-solid fa-shoe-prints',
            visible: true,
            button: true,
            onChange: () => {
                ExplorationWindow.show();
            },
            order: Object.keys(group.tools).length,
        };
    });
}
