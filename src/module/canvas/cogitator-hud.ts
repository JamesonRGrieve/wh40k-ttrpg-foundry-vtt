/**
 * @file "Use Cogitator" on the token HUD: one button per cogitator terminal (a Tile
 * with `flags.wh40k-rpg.cogitator`) within its reach of the token. Players cannot
 * click tiles, so the token standing at the terminal is how a character uses it.
 */
import { CogitatorConsole } from '../applications/cogitator/cogitator-console.ts';
import { t } from '../i18n/t.ts';
import { type CogitatorHudToken, terminalsInReach } from './scene-mechanisms-canvas.ts';

/** The TokenHUD as the hook hands it. */
export interface CogitatorTokenHUDLike {
    readonly object?: { readonly document?: CogitatorHudToken } | null;
}

function hudRoot(html: HTMLElement | JQuery): HTMLElement | null {
    if (html instanceof HTMLElement) return html;
    const first = html[0];
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess parser mismatch: tsconfig.json types html[0] as possibly undefined, tsconfig.test.json (the ESLint parser project) does not
    return first ?? null;
}

/** Add a "Use Cogitator" button for each terminal in reach of the HUD's token. */
export function onCogitatorTokenHUD(app: CogitatorTokenHUDLike, html: HTMLElement | JQuery): void {
    const token = app.object?.document;
    const sceneId = token?.parent?.id ?? null;
    if (token === undefined || sceneId === null) return;
    const terminals = terminalsInReach(token);
    if (terminals.length === 0) return;
    const root = hudRoot(html);
    if (root === null) return;
    // The left column, where the vehicle-interior control sits: the right one ends in the palettes.
    const column = root.querySelector('.col.left') ?? root;
    for (const terminal of terminals) {
        const button = document.createElement('button');
        button.type = 'button';
        // `control-icon` is Foundry's own HUD button class, so the control takes core's HUD styling.
        button.classList.add('control-icon');
        button.dataset['action'] = 'useCogitator';
        button.dataset['tileId'] = terminal.tileId;
        button.title = terminal.title === '' ? t('WH40K.Mechanism.UseCogitator') : t('WH40K.Mechanism.UseNamedCogitator', { title: terminal.title });
        button.setAttribute('aria-label', button.title);
        button.innerHTML = '<i class="fa-solid fa-terminal"></i>';
        button.addEventListener('click', () => {
            CogitatorConsole.open(sceneId, terminal.tileId);
        });
        column.appendChild(button);
    }
}
