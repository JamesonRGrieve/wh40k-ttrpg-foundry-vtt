/**
 * @file "Pull to This Level" on the Players list: the GM sends one player to the scene
 * AND level the GM is viewing.
 *
 * Foundry's own "Pull To Scene" on that menu names no level, so a player already on the
 * scene stays on the level they were viewing; only the scene navigation's "Pull Everyone"
 * names one, and it moves every user.
 */
import { hooksOn } from '../../utils/hooks-on.ts';

/** The entry of Foundry's own that this one follows. */
const PULL_TO_SCENE = 'PLAYERS.PullToScene';

/** A user, as far as the entry reads one. */
interface PullableUser {
    readonly active: boolean;
    readonly isSelf: boolean;
    readonly viewedScene: string | null;
    readonly viewedLevel: string | null;
}

/** The canvas on view: its scene, and which of the scene's levels. */
interface ViewedCanvas {
    readonly scene: {
        readonly id: string | null;
        readonly levels: { readonly size: number };
        readonly pullUsers: (users: readonly string[], options: { level: string }) => void;
    } | null;
    readonly level: { readonly id: string } | null;
}

/** An entry of Foundry's V14 context menu. */
export interface PlayerMenuEntry {
    readonly label: string;
    readonly icon: string;
    readonly visible?: (li: HTMLElement) => boolean;
    readonly onClick: (event: Event, li: HTMLElement) => void;
}

function viewedCanvas(): ViewedCanvas {
    // eslint-disable-next-line no-restricted-syntax -- boundary: canvas.level, Scene#levels and pullUsers' view options (V14) are absent from fvtt-types
    return canvas as unknown as ViewedCanvas;
}

/** Whether the listed player can be sent to the level on view: they are connected, not this GM, and not already there. */
function canPull(li: HTMLElement): boolean {
    const { scene, level } = viewedCanvas();
    if (!game.user.isGM || scene === null || level === null || scene.levels.size < 2) return false;
    // eslint-disable-next-line no-restricted-syntax -- boundary: User#viewedLevel (V14) is absent from fvtt-types
    const user = game.users.get(li.dataset['userId'] ?? '') as unknown as PullableUser | undefined;
    if (user === undefined || !user.active || user.isSelf) return false;
    return user.viewedScene !== scene.id || user.viewedLevel !== level.id;
}

/** Send the listed player, and nobody else, to the scene and level on view. */
function pull(li: HTMLElement): void {
    const { scene, level } = viewedCanvas();
    const userId = li.dataset['userId'];
    if (scene !== null && level !== null && userId !== undefined) scene.pullUsers([userId], { level: level.id });
}

/** Add the entry under Foundry's own "Pull To Scene". */
export function addPullToLevel(_players: object, entries: PlayerMenuEntry[]): void {
    const after = entries.findIndex((entry) => entry.label === PULL_TO_SCENE);
    entries.splice(after === -1 ? entries.length : after + 1, 0, {
        label: 'WH40K.Players.PullToLevel',
        icon: 'fa-solid fa-layer-group',
        visible: canPull,
        onClick: (_event, li) => {
            pull(li);
        },
    });
}

/** Register the Players list entry. */
export function registerPullToLevel(): void {
    hooksOn('getUserContextOptions', addPullToLevel);
}
