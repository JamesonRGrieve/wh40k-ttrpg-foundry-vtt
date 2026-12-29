/**
 * @file ExplorationWindow — the GM's exploration round controls in a small window
 * that stays open beside sheets and other windows: the round in play, the next
 * round, the switch, and what each player character has left to move.
 *
 * It follows the viewed scene and re-renders as players move. The Escape key, which
 * closes every open window, leaves it open; its own close button closes it. The
 * state and the writes are `canvas/exploration-movement-canvas.ts`.
 */
import { explorationView, setExplorationActive, tickExplorationRound, viewedExplorationScene } from '../../canvas/exploration-movement-canvas.ts';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export default class ExplorationWindow extends HandlebarsApplicationMixin(ApplicationV2) {
    /** @override */
    static override DEFAULT_OPTIONS = {
        id: 'wh40k-exploration-window',
        classes: ['wh40k-rpg', 'exploration-window'],
        tag: 'aside',
        window: {
            title: 'WH40K.Exploration.Window.Title',
            icon: 'fa-solid fa-shoe-prints',
            minimizable: true,
            resizable: false,
        },
        position: {
            top: 320,
            left: 120,
            width: 280,
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry V2 accepts the literal 'auto' though the upstream type narrows to number.
            height: 'auto' as unknown as number,
        },
        actions: {
            nextRound: ExplorationWindow.#nextRound,
            toggleRounds: ExplorationWindow.#toggleRounds,
        },
    };

    /** @override */
    static PARTS = {
        panel: {
            template: 'systems/wh40k-rpg/templates/hud/exploration-window.hbs',
        },
    };

    /** Re-declared: HandlebarsApplicationMixin flattens the base type and drops the getter (mirrors WorldTimeWidget). */
    declare rendered: boolean;

    static #instance: ExplorationWindow | null = null;

    /** Open the window, or bring it forward when it is already open (GM only). */
    static show(): void {
        if (!game.user.isGM) return;
        const instance = ExplorationWindow.#instance ?? new ExplorationWindow();
        ExplorationWindow.#instance = instance;
        void instance.render({ force: true });
    }

    /** Re-render the window if it is open. */
    static refresh(): void {
        const instance = ExplorationWindow.#instance;
        if (instance?.rendered === true) void instance.render();
    }

    /** @override */
    override async close(options: ApplicationRenderOptions & { closeKey?: boolean } = {}): Promise<this> {
        if (options.closeKey === true) return this;
        await super.close(options);
        return this;
    }

    /** @override */
    override async _prepareContext(options: ApplicationRenderOptions): Promise<HandlebarsContext> {
        const context = await super._prepareContext(options);
        const scene = viewedExplorationScene();
        if (scene === null) return { ...context, hasScene: false };
        return { ...context, hasScene: true, ...explorationView(scene) };
    }

    /** Start the next round, refilling every allowance. */
    static async #nextRound(this: ExplorationWindow): Promise<void> {
        const scene = viewedExplorationScene();
        if (scene !== null) await tickExplorationRound(scene);
    }

    /** Switch the viewed scene's exploration rounds on or off. */
    static async #toggleRounds(this: ExplorationWindow): Promise<void> {
        const scene = viewedExplorationScene();
        if (scene !== null) await setExplorationActive(scene, !explorationView(scene).active);
    }
}
