/**
 * Cogitator Console — a terminal stamp's programmed menu (`flags.wh40k-rpg.cogitator`
 * on a Tile). It lists the menu at the current level: a submenu opens in place, a
 * record set opens the {@link CogitatorTerminal} records browser, and a command acts on
 * the scene through the GM (open a door, switch the lights, wake a region). A sealed
 * terminal offers only its seal, whose test unseals it for everyone.
 *
 * Content-agnostic (Direction #7): the menu, its labels and its targets are the map's
 * own data; this class reads the tile's flags on every render, so a GM's edit or an
 * unsealing shows at once. The flag shape and decisions live in
 * `rules/scene-mechanisms.ts`; the scene writes in `canvas/scene-mechanisms-canvas.ts`.
 *
 * Opened from the token HUD of a token within the terminal's reach
 * (`canvas/cogitator-hud.ts`), or `game.wh40k.openCogitatorConsole(sceneId, tileId)`.
 */

import {
    attemptCogitatorSeal,
    cogitatorMechanismOf,
    cogitatorSealed,
    lockLabel,
    type MechanismTile,
    requestMechanism,
} from '../../canvas/scene-mechanisms-canvas.ts';
import { t } from '../../i18n/t.ts';
import { type CogitatorEntry, type CogitatorMechanism, menuAt } from '../../rules/scene-mechanisms.ts';
import { hooksOn } from '../../utils/hooks-on.ts';
import { WH40KSettings } from '../../wh40k-rpg-settings.ts';
import { applicationV2Base } from '../api/application-types.ts';
import ApplicationV2Mixin from '../api/application-v2-mixin.ts';
import { CogitatorTerminal } from './cogitator-terminal.ts';

/** The kind of row an entry shows as. */
export type ConsoleEntryKind = 'menu' | 'records' | 'command';

/** One menu row as the template consumes it. */
export interface ConsoleEntryView {
    readonly index: number;
    readonly label: string;
    readonly kind: ConsoleEntryKind;
}

/** How many command lines the console keeps on screen. */
const LOG_LINES = 6;

/** The rows a menu level shows. */
export function consoleEntries(entries: readonly CogitatorEntry[]): ConsoleEntryView[] {
    return entries.map((entry, index) => ({
        index,
        label: entry.label,
        kind: entry.action === 'menu' || entry.action === 'records' ? entry.action : 'command',
    }));
}

// eslint-disable-next-line no-restricted-syntax -- boundary: Foundry ApplicationV2 lacks a typed constructor signature; cast required for the mixin pattern
export class CogitatorConsole extends ApplicationV2Mixin(applicationV2Base()) {
    readonly #sceneId: string;
    readonly #tileId: string;
    /** The submenu path on view (indices from the root). */
    #path: number[] = [];
    /** The commands sent, newest last. */
    #log: string[] = [];
    #tileHook: number | null = null;

    constructor(options: { sceneId: string; tileId: string }) {
        super({ id: `wh40k-cogitator-console-${options.sceneId}-${options.tileId}` });
        this.#sceneId = options.sceneId;
        this.#tileId = options.tileId;
    }

    /** @override */
    static override DEFAULT_OPTIONS = {
        classes: ['wh40k-rpg', 'wh40k-cogitator'],
        tag: 'div',
        actions: {
            runEntry: CogitatorConsole.#onRunEntry,
            back: CogitatorConsole.#onBack,
            breakSeal: CogitatorConsole.#onBreakSeal,
        },
        position: { width: 460, height: 420 },
        window: {
            // eslint-disable-next-line no-restricted-syntax -- i18n: title set before game.i18n is initialized; resolved at render time and by the `title` getter
            title: 'WH40K.Cogitator.Title',
            resizable: true,
            minimizable: true,
        },
    } as ApplicationV2Config.DefaultOptions;

    /** @override */
    /* eslint-disable no-restricted-syntax -- boundary: PARTS must be cast for the mixin's ApplicationV2 override signature */
    static override PARTS = {
        console: {
            template: 'systems/wh40k-rpg/templates/applications/cogitator-console.hbs',
            scrollable: ['[data-wh40k-hook="cog-console"]'],
        },
    } as Record<string, ApplicationV2Config.PartConfiguration>;
    /* eslint-enable no-restricted-syntax */

    /** The terminal tile, or null once it is gone. */
    #tile(): MechanismTile | null {
        // eslint-disable-next-line no-restricted-syntax -- boundary: game.scenes.get returns Foundry's Scene; the console reads the tile's MechanismTile slice
        const scene = game.scenes.get(this.#sceneId) as unknown as { tiles: { get: (id: string) => MechanismTile | undefined } } | undefined;
        return scene?.tiles.get(this.#tileId) ?? null;
    }

    #mechanism(): { tile: MechanismTile; cogitator: CogitatorMechanism } | null {
        const tile = this.#tile();
        const cogitator = tile === null ? null : cogitatorMechanismOf(tile);
        return tile === null || cogitator === null ? null : { tile, cogitator };
    }

    /** @override — the terminal's own title, else the generic one. */
    override get title(): string {
        const title = this.#mechanism()?.cogitator.title ?? '';
        return title === '' ? t('WH40K.Cogitator.Title') : title;
    }

    /** @inheritDoc */
    override async _prepareContext(options: ApplicationV2Config.RenderOptions): Promise<HandlebarsContext> {
        const context = await super._prepareContext(options);
        const found = this.#mechanism();
        const sealed = found !== null && cogitatorSealed(found.tile, found.cogitator);
        const level = found === null ? [] : menuAt(found.cogitator.menu, this.#path) ?? [];
        return {
            ...context,
            title: this.title,
            sealed,
            lockLabel: found?.cogitator.lock == null ? '' : lockLabel(found.cogitator.lock),
            entries: consoleEntries(level),
            canGoBack: this.#path.length > 0,
            log: this.#log,
        };
    }

    /** @inheritDoc */
    override async _onRender(context: HandlebarsContext, options: ApplicationV2Config.RenderOptions): Promise<void> {
        await super._onRender(context, options);
        // Surface the active game line so `<id>:tw-*` accent variants fire on the console.
        this.element.dataset['wh40kSystem'] = WH40KSettings.getPrimaryGameSystem();
        // An edit to the tile (unsealed by another player, a GM's change) re-renders the console.
        if (this.#tileHook === null) {
            this.#tileHook = hooksOn('updateTile', (tile: { id: string | null }) => {
                if (tile.id === this.#tileId && this.rendered) void this.render();
            });
        }
    }

    /** @override */
    override _onClose(options: ApplicationRenderOptions): void {
        super._onClose(options);
        if (this.#tileHook !== null) Hooks.off('updateTile', this.#tileHook);
        this.#tileHook = null;
    }

    #record(line: string): void {
        this.#log = [...this.#log, line].slice(-LOG_LINES);
    }

    /* -------------------------------------------- */
    /*  Actions                                     */
    /* -------------------------------------------- */

    /** A menu row: open a submenu, open records, or send a command. */
    static async #onRunEntry(this: CogitatorConsole, _event: Event, target: HTMLElement): Promise<void> {
        const found = this.#mechanism();
        const index = Number(target.dataset['index']);
        if (found === null || cogitatorSealed(found.tile, found.cogitator) || !Number.isInteger(index)) return;
        const entry = menuAt(found.cogitator.menu, this.#path)?.[index];
        if (entry === undefined) return;
        if (entry.action === 'menu') {
            this.#path = [...this.#path, index];
        } else if (entry.action === 'records') {
            CogitatorTerminal.open({ recordUuids: [...entry.records], title: entry.label });
            return;
        } else if (await requestMechanism({ type: 'mechanismCogitatorCommand', sceneId: this.#sceneId, tileId: this.#tileId, path: [...this.#path, index] })) {
            this.#record(t('WH40K.Mechanism.CommandSent', { label: entry.label }));
        }
        await this.render();
    }

    /** Up one menu level. */
    static async #onBack(this: CogitatorConsole): Promise<void> {
        this.#path = this.#path.slice(0, -1);
        await this.render();
    }

    /** Try the terminal's seal. */
    static #onBreakSeal(this: CogitatorConsole): void {
        const found = this.#mechanism();
        if (found === null) return;
        attemptCogitatorSeal(this.#sceneId, this.#tileId, found.cogitator, () => {
            this.#record(t('WH40K.Mechanism.CogitatorUnsealed'));
            void this.render();
        });
    }

    /* -------------------------------------------- */
    /*  Factory                                     */
    /* -------------------------------------------- */

    /** Open (and render) the console of a terminal tile. */
    static open(sceneId: string, tileId: string): CogitatorConsole {
        const app = new CogitatorConsole({ sceneId, tileId });
        void app.render({ force: true });
        return app;
    }
}
