/**
 * @file Wiring for the GM's exploration round window: it opens for the GM who
 * switches rounds on, a WH40K RPG toolbar button reopens it, and it re-renders when
 * the scene's round, a token's spend, the tokens or the combats change.
 */
import { EXPLORATION_FLAG, SPENT_FLAG, viewedExplorationScene } from '../../canvas/exploration-movement-canvas.ts';
import { SYSTEM_ID } from '../../constants.ts';
import { hooksOn } from '../../utils/hooks-on.ts';
import ExplorationWindow from './exploration-window.ts';

/** The slice of a scene or token update the hooks inspect. */
interface FlagChange {
    readonly flags?: Readonly<Record<string, Readonly<Record<string, object | null>> | undefined>>;
}

/** Register the exploration window's hooks and its toolbar button. */
export function registerExplorationWindow(): void {
    const refresh = (): void => {
        ExplorationWindow.refresh();
    };
    hooksOn('updateScene', (scene: { readonly id: string | null }, changed: FlagChange, _options: object, userId: string) => {
        const state = changed.flags?.[SYSTEM_ID]?.[EXPLORATION_FLAG];
        if (state === undefined || scene.id !== viewedExplorationScene()?.id) return;
        const switchedOn = state !== null && 'active' in state && state.active === true;
        if (switchedOn && userId === game.user.id) ExplorationWindow.show();
        else refresh();
    });
    hooksOn('updateToken', (_document: object, changed: FlagChange) => {
        if (changed.flags?.[SYSTEM_ID]?.[SPENT_FLAG] !== undefined) refresh();
    });
    for (const event of ['canvasReady', 'createToken', 'deleteToken', 'combatStart', 'updateCombat', 'deleteCombat'] as const) hooksOn(event, refresh);
    hooksOn('getSceneControlButtons', (controls: Record<string, foundry.applications.ui.SceneControls.Control>) => {
        if (!game.user.isGM || !('wh40k' in controls)) return;
        const group = controls['wh40k'];
        group.tools['explorationWindow'] = {
            name: 'explorationWindow',
            title: 'WH40K.Exploration.Window.Open',
            icon: 'fa-solid fa-window-restore',
            visible: true,
            button: true,
            onChange: () => {
                ExplorationWindow.show();
            },
            order: Object.keys(group.tools).length,
        };
    });
}
