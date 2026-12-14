/**
 * @file The GM's redirect controls on an attack card (#783): Retarget, Hit self and
 * Undo. The GM picks the new target; the client holding the attack's ActionData
 * (the one that posted it) re-resolves the attack. When that is not the GM's own
 * client, the request rides on a chat message whispered to the GMs and the card's
 * author, the same relay the evasion window uses.
 */

import { SYSTEM_ID } from '../constants.ts';
import type { WH40KBaseActor } from '../documents/base-actor.ts';
import { t } from '../i18n/t.ts';
import {
    ATTACK_REDIRECT_FLAG,
    type RedirectButtonData,
    type RedirectChoice,
    type RedirectEntry,
    type RedirectRequest,
    type RedirectTargetOption,
    readRedirectButton,
    readRedirectForm,
    readRedirectRequest,
    withoutLastRedirect,
    withRedirect,
} from '../rules/attack-redirect.ts';
import { cardMessage } from './applied-hit-actions.ts';
import { onClickOnce } from './click-once.ts';

const REDIRECT_DIALOG_TEMPLATE = 'systems/wh40k-rpg/templates/prompt/attack-redirect-dialog.hbs';

/** The part of an ActionData a redirect reads and drives. */
export interface RedirectableAction {
    readonly rollData: { readonly targetActor: { readonly uuid: string | null; readonly name: string } | null };
    readonly redirects: readonly RedirectEntry[];
    readonly redirectTo: (target: WH40KBaseActor | null, history: RedirectEntry[], reroll: boolean) => Promise<void>;
}

/** Where the attacks this client posted are held. */
interface RedirectHost {
    readonly getActionData: (id: string | undefined) => RedirectableAction | null;
}

/** The actor a UUID names: an actor, or a token's actor. */
async function actorFromUuid(documentUuid: string): Promise<WH40KBaseActor | null> {
    if (documentUuid === '') return null;
    const doc = await fromUuid(documentUuid);
    // eslint-disable-next-line no-restricted-syntax -- boundary: fromUuid returns an untyped document that may be a TokenDocument carrying .actor
    const actor = doc instanceof Actor ? doc : (doc as unknown as { actor?: unknown } | null)?.actor;
    // eslint-disable-next-line no-restricted-syntax -- boundary: fromUuid's Actor is narrowed by instanceof; the system's document class is not surfaced on it
    return actor instanceof Actor ? (actor as unknown as WH40KBaseActor) : null;
}

/** The scene's tokens the Retarget dialog offers, the attack's current target selected. */
export function redirectTargetOptions(
    tokens: Iterable<{ readonly actor: { readonly uuid: string | null } | null; readonly document: { readonly name: string | null } }>,
    currentUuid: string,
): RedirectTargetOption[] {
    const options: RedirectTargetOption[] = [];
    for (const token of tokens) {
        const uuid = token.actor?.uuid ?? null;
        if (uuid === null) continue;
        options.push({ uuid, name: token.document.name ?? '', selected: uuid === currentUuid });
    }
    return options;
}

/** Ask the GM which token the attack goes to, and whether to roll to hit again; null on cancel. */
async function promptRetarget(currentUuid: string): Promise<RedirectChoice | null> {
    const options = redirectTargetOptions(canvas.tokens?.placeables ?? [], currentUuid);
    if (options.length === 0) {
        ui.notifications.warn(t('WH40K.Redirect.NoTokens'));
        return null;
    }
    const content = await foundry.applications.handlebars.renderTemplate(REDIRECT_DIALOG_TEMPLATE, { options });
    // eslint-disable-next-line no-restricted-syntax -- boundary: DialogV2.prompt resolves to the ok callback's return or null on close; narrowed below
    const result = (await foundry.applications.api.DialogV2.prompt({
        window: { title: t('WH40K.Redirect.DialogTitle') },
        classes: ['wh40k-rpg'],
        position: { width: 380 },
        content,
        ok: {
            label: t('WH40K.Redirect.Submit'),
            callback: (_event: Event, button: HTMLButtonElement): RedirectChoice | null => {
                const form = button.form;
                const target = form?.querySelector<HTMLSelectElement>('select[name="target"]')?.value ?? '';
                const reroll = form?.querySelector<HTMLInputElement>('input[name="reroll"]')?.checked === true;
                return readRedirectForm({ target, reroll }, options);
            },
        },
        rejectClose: false,
    })) as RedirectChoice | null | undefined;
    return result ?? null;
}

/** The request a control makes, after asking the GM where a Retarget goes; null on cancel. */
async function requestFor(data: RedirectButtonData, currentUuid: string): Promise<RedirectRequest | null> {
    if (data.kind === 'undo') return { attackId: data.attackId, kind: 'undo', targetUuid: '', targetName: '', reroll: false };
    if (data.kind === 'self') return { attackId: data.attackId, kind: 'self', targetUuid: data.attackerUuid, targetName: data.attackerName, reroll: false };
    const choice = await promptRetarget(currentUuid);
    return choice === null ? null : { attackId: data.attackId, kind: 'retarget', ...choice };
}

/** The card's control: the GM redirects the attack, or undoes the last redirect. */
async function redirectFromCard(host: RedirectHost, button: HTMLButtonElement): Promise<void> {
    if (!game.user.isGM) {
        ui.notifications.warn(t('WH40K.Redirect.GMOnly'));
        return;
    }
    const data = readRedirectButton(button.dataset);
    if (data === null) return;
    const local = host.getActionData(data.attackId);
    const request = await requestFor(data, local?.rollData.targetActor?.uuid ?? button.dataset['targetUuid'] ?? '');
    if (request === null) return;
    if (local !== null) {
        await applyRedirect(local, request);
        return;
    }
    // Another client holds the attack: send it the request, whispered to the GMs and the card's author.
    const author = cardMessage(button)?.author?.id;
    const whisper = [...ChatMessage.getWhisperRecipients('GM').map((user) => user.id), ...(author === undefined ? [] : [author])];
    await ChatMessage.create({
        content: `<p>${t('WH40K.Redirect.Requested')}</p>`,
        whisper,
        flags: { [SYSTEM_ID]: { [ATTACK_REDIRECT_FLAG]: request } },
    });
}

/**
 * Redirect an attack this client holds: the new target is resolved, the redirect logged
 * (or the last one undone, back to the target it left), and the attack re-resolved.
 */
export async function applyRedirect(action: RedirectableAction, request: RedirectRequest): Promise<void> {
    if (request.kind === 'undo') {
        const { history, undone } = withoutLastRedirect(action.redirects);
        if (undone === null) return;
        await action.redirectTo(await actorFromUuid(undone.fromUuid), history, false);
        return;
    }
    const target = await actorFromUuid(request.targetUuid);
    if (target === null) {
        ui.notifications.warn(t('WH40K.Redirect.TargetMissing', { target: request.targetName }));
        return;
    }
    const from = action.rollData.targetActor;
    const entry: RedirectEntry = { kind: request.kind, fromUuid: from?.uuid ?? '', fromName: from?.name ?? '', toUuid: target.uuid ?? '', toName: target.name };
    await action.redirectTo(target, withRedirect(action.redirects, entry), request.reroll);
}

/** A redirect request in a new chat message: applied when this client holds the attack. */
export function applyRedirectFromMessage(host: RedirectHost, message: ChatMessage): void {
    const request = readRedirectRequest(message.getFlag(SYSTEM_ID, ATTACK_REDIRECT_FLAG));
    if (request === null) return;
    const action = host.getActionData(request.attackId);
    if (action !== null) void applyRedirect(action, request);
}

/** Wire a rendered card's redirect controls: a player never sees them. */
export function wireRedirectControls(host: RedirectHost, html: HTMLElement): void {
    if (!game.user.isGM) {
        for (const controls of html.querySelectorAll<HTMLElement>('[data-redirect-controls]')) controls.remove();
        return;
    }
    for (const button of html.querySelectorAll<HTMLButtonElement>('.roll-control__redirect')) {
        onClickOnce(button, async () => redirectFromCard(host, button));
    }
}
