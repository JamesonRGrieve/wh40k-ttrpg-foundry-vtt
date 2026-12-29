/**
 * The GM's turn corrections on Foundry's Update Combatant window: give the combatant
 * a fresh turn's actions, and take it out of its melee until its next turn.
 */
import { engagedFoeNames } from '../../canvas/engagement-canvas.ts';
import { actionBudgetForActor, isOutOfMelee, resetActionsForActor, setOutOfMelee } from '../../rules/action-economy.ts';
import { hooksOn } from '../../utils/hooks-on.ts';

const TEMPLATE = 'systems/wh40k-rpg/templates/combat/combatant-turn-controls.hbs';

/** The part of Foundry's CombatantConfig this module reads. */
interface CombatantConfigApp {
    readonly document: { readonly actorId: string | null; readonly tokenId: string | null };
}

/** Draw the controls above the window's footer, replacing those of an earlier render. */
async function onRenderCombatantConfig(app: CombatantConfigApp, root: HTMLElement): Promise<void> {
    const { actorId, tokenId } = app.document;
    if (!game.user.isGM || actorId === null || tokenId === null) return;
    const budget = actionBudgetForActor(actorId, tokenId);
    if (budget === null) return;
    const outOfMelee = isOutOfMelee(tokenId);
    const html = await foundry.applications.handlebars.renderTemplate(TEMPLATE, { budget, outOfMelee, engagedWith: engagedFoeNames(tokenId) });
    root.querySelector('[data-combatant-turn-controls]')?.remove();
    const footer = root.querySelector('.form-footer');
    if (footer === null) root.insertAdjacentHTML('beforeend', html);
    else footer.insertAdjacentHTML('beforebegin', html);
    root.querySelector('[data-turn-control="reset"]')?.addEventListener('click', () => {
        resetActionsForActor(actorId, tokenId);
    });
    root.querySelector('[data-turn-control="disengage"]')?.addEventListener('click', () => {
        void setOutOfMelee(actorId, tokenId, !outOfMelee);
    });
}

/** Register the Update Combatant window's turn controls. */
export function registerCombatantTurnControls(): void {
    hooksOn('renderCombatantConfig', (app: CombatantConfigApp, root: HTMLElement) => {
        void onRenderCombatantConfig(app, root);
    });
}
