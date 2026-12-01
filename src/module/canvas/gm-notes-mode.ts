/**
 * @file "GM notes" in the WH40K toolbar group: the zephyr-cartography module's
 * GM-notes cursor mode. The module draws the GM's hidden map notes only while the
 * mode is on and activates the notes layer, so the cursor reaches only those notes;
 * with the mode off they are not drawn at all and never cover a token.
 *
 * The tool turns the mode on; leaving the notes layer (any other tool group) turns
 * it off. The system never depends on the module: without it active, there is no
 * tool and no hook does anything.
 */

import { hooksOn } from '../utils/hooks-on.ts';

/** The module that owns GM notes. */
const CARTOGRAPHY_MODULE = 'zephyr-cartography';

/** The part of the cartography module's API the tool calls. */
export interface GmNotesApi {
    setGmNotesMode: (on: boolean) => void;
    gmNotesMode: () => boolean;
}

/** The module registry, as the lookup reads it. */
export interface ModuleRegistry {
    get: (id: string) => { readonly active: boolean; readonly api?: Partial<GmNotesApi> | null } | undefined;
}

/** The module's GM-notes API, or null when the module is absent, inactive or too old to have it. */
export function gmNotesApi(modules: ModuleRegistry): GmNotesApi | null {
    const entry = modules.get(CARTOGRAPHY_MODULE);
    const api = entry?.active === true ? entry.api : null;
    if (typeof api?.setGmNotesMode !== 'function' || typeof api.gmNotesMode !== 'function') return null;
    return { setGmNotesMode: api.setGmNotesMode.bind(api), gmNotesMode: api.gmNotesMode.bind(api) };
}

/** Turn the mode off as the notes layer is left, if it is on. */
export function leaveGmNotes(api: GmNotesApi | null): void {
    if (api?.gmNotesMode() === true) api.setGmNotesMode(false);
}

function moduleRegistry(): ModuleRegistry {
    // eslint-disable-next-line no-restricted-syntax -- boundary: game.modules is Foundry's module Collection; the tool reads one module's active flag and api
    return game.modules as unknown as ModuleRegistry;
}

/** Register the GM-notes tool and its exit hook. */
export function registerGmNotesMode(): void {
    hooksOn('getSceneControlButtons', (controls: Record<string, foundry.applications.ui.SceneControls.Control>) => {
        if (!game.user.isGM || !('wh40k' in controls) || gmNotesApi(moduleRegistry()) === null) return;
        const group = controls['wh40k'];
        group.tools['gmNotes'] = {
            name: 'gmNotes',
            title: 'WH40K.SceneControls.GmNotes',
            icon: 'fa-solid fa-note-sticky',
            visible: true,
            button: true,
            onChange: () => {
                gmNotesApi(moduleRegistry())?.setGmNotesMode(true);
            },
            order: Object.keys(group.tools).length,
        };
    });
    hooksOn('deactivateNotesLayer', () => {
        leaveGmNotes(gmNotesApi(moduleRegistry()));
    });
}
