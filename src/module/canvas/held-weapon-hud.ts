/**
 * @file "Drop held" on the token HUD (#778): one click drops what the token's actor
 * holds into a pile at its feet, a Free Action in combat. Shown only to a user who
 * owns the actor, and only while it holds a weapon.
 */
import { dropHeldWeapons } from '../actions/weapon-readiness-actions.ts';
import type { WH40KBaseActor } from '../documents/base-actor.ts';
import { t } from '../i18n/t.ts';

/** The actor surface the control reads: ownership and whether a weapon is in hand. */
interface HeldWeaponHudActor {
    readonly isOwner: boolean;
    readonly items: Iterable<{ readonly type: string; readonly system: { readonly state?: { readonly equipped?: boolean } } }>;
}

/** The TokenHUD as the hook hands it. */
export interface HeldWeaponTokenHUDLike {
    readonly object?: { readonly actor?: WH40KBaseActor | null } | null;
}

/** Whether the actor holds a weapon its user may drop. */
export function canDropHeld(actor: HeldWeaponHudActor | null | undefined): boolean {
    if (actor?.isOwner !== true) return false;
    return [...actor.items].some((item) => item.type === 'weapon' && item.system.state?.equipped === true);
}

function hudRoot(html: HTMLElement | JQuery): HTMLElement | null {
    if (html instanceof HTMLElement) return html;
    const first = html[0];
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess parser mismatch: tsconfig.json types html[0] as possibly undefined, tsconfig.test.json (the ESLint parser project) does not
    return first ?? null;
}

/** The HUD's "Drop held" button, running `onClick` when pressed. */
export function heldDropButton(onClick: () => void): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    // `control-icon` is Foundry's own HUD button class, so the control takes core's HUD styling.
    button.classList.add('control-icon');
    button.dataset['action'] = 'dropHeld';
    button.title = t('WH40K.HeldDrop.DropHeldTip');
    button.setAttribute('aria-label', t('WH40K.HeldDrop.DropHeld'));
    button.innerHTML = '<i class="fa-solid fa-hand-holding"></i>';
    button.addEventListener('click', onClick);
    return button;
}

/** Add "Drop held" to the HUD of a token whose actor holds a weapon. */
export function onHeldWeaponTokenHUD(app: HeldWeaponTokenHUDLike, html: HTMLElement | JQuery): void {
    const actor = app.object?.actor ?? null;
    if (actor === null || !canDropHeld(actor)) return;
    const root = hudRoot(html);
    if (root === null) return;
    // The HUD's actor is the token's own (synthetic for an unlinked token), as dropHeldWeapons expects.
    const button = heldDropButton(() => void dropHeldWeapons(actor));
    // The left column, where the vehicle-interior and cogitator controls sit.
    (root.querySelector('.col.left') ?? root).appendChild(button);
}
