/**
 * @file attack-redirect — the GM redirects a rolled attack (#783).
 *
 * A massive failure can send an attack somewhere it was not aimed: at another
 * creature, or back at the attacker. The GM redirects the attack from its card,
 * with the card's Retarget or Hit self control; the redirect keeps the roll that
 * was made (its success, degrees and hit location) unless the GM asks for a new
 * roll to hit. Each redirect is logged on the card and the last one can be undone.
 *
 * Only the client that posted the attack holds its ActionData, so the GM's
 * control posts the request as a chat message whispered to the GMs and the card's
 * author, and that client applies it — the same relay the evasion window uses.
 *
 * This module is pure: the request a control sends, the redirect history and the
 * card's controls. Targets are named by actor UUID: a token's synthetic actor
 * carries its token in its UUID, so copies of one creature and unlinked tokens
 * resolve to the token picked.
 */

/** The flag key a redirect request rides on. */
export const ATTACK_REDIRECT_FLAG = 'attackRedirect';

/** A redirect: at another creature, or back at the attacker. */
type RedirectKind = 'retarget' | 'self';
/** What a redirect request asks: a redirect, or to undo the last one. */
type RedirectRequestKind = RedirectKind | 'undo';

/** The request the GM's control sends to the client holding the attack. */
export interface RedirectRequest {
    /** The attack's ActionData id. */
    readonly attackId: string;
    readonly kind: RedirectRequestKind;
    /** The new target's actor UUID; '' for an undo. */
    readonly targetUuid: string;
    readonly targetName: string;
    /** Roll to hit again against the new target instead of keeping the roll made. */
    readonly reroll: boolean;
}

/** One redirect the card logs: where the attack went, and where it was aimed before. */
export interface RedirectEntry {
    readonly kind: RedirectKind;
    /** The target before this redirect; '' when the attack had none. */
    readonly fromUuid: string;
    readonly fromName: string;
    readonly toUuid: string;
    readonly toName: string;
}

const REQUEST_KINDS: ReadonlySet<string> = new Set<RedirectRequestKind>(['retarget', 'self', 'undo']);

// eslint-disable-next-line no-restricted-syntax -- boundary: Foundry ChatMessage flags are an untyped JSON bag; narrowed field by field below
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

/** A redirect request read off a chat message flag; null when the flag is absent or malformed. */
// eslint-disable-next-line no-restricted-syntax -- boundary: ChatMessage.getFlag returns an untyped JSON value; narrowed field by field below
export function readRedirectRequest(raw: unknown): RedirectRequest | null {
    if (!isRecord(raw)) return null;
    const { attackId, kind, targetUuid, targetName, reroll } = raw;
    if (typeof attackId !== 'string' || attackId === '' || typeof kind !== 'string' || !REQUEST_KINDS.has(kind)) return null;
    const uuid = typeof targetUuid === 'string' ? targetUuid : '';
    if (kind !== 'undo' && uuid === '') return null;
    return {
        attackId,
        kind: kind as RedirectRequestKind,
        targetUuid: kind === 'undo' ? '' : uuid,
        targetName: typeof targetName === 'string' ? targetName : '',
        reroll: kind !== 'undo' && reroll === true,
    };
}

/**
 * Whether an attack card's HTML retires `attackId`: an in-place redirect gives the
 * attack a new id and the card lists the old ones, so the old target's evasion
 * prompt, which names an old id, knows its attack has gone elsewhere.
 */
export function cardRetiresAttack(content: string, attackId: string): boolean {
    if (attackId === '') return false;
    const match = /data-retired-attacks="([^"]*)"/u.exec(content);
    return match?.[1]?.split(' ').includes(attackId) === true;
}

/** The ids a card lists as retired, after retiring `id`. */
export function withRetiredId(retired: string, id: string): string {
    return retired === '' ? id : `${retired} ${id}`;
}

/** The history after a redirect: the entry appended. */
export function withRedirect(history: readonly RedirectEntry[], entry: RedirectEntry): RedirectEntry[] {
    return [...history, entry];
}

/** The history after an undo, and the redirect undone; `undone` is null when there was nothing to undo. */
export function withoutLastRedirect(history: readonly RedirectEntry[]): { history: RedirectEntry[]; undone: RedirectEntry | null } {
    const undone = history.at(-1) ?? null;
    return { history: undone === null ? [...history] : history.slice(0, -1), undone };
}

/**
 * The effect ids an attack card carries for a fumble (a jam, an Overheat, Perils
 * of the Warp): the GM's redirect controls are shown prominently on that card.
 */
const FUMBLE_EFFECTS: ReadonlySet<string> = new Set(['jam', 'overheat', 'perils-of-the-warp']);

/** Whether the attack's effects include a fumble. */
export function isFumble(effects: readonly string[]): boolean {
    return effects.some((effect) => FUMBLE_EFFECTS.has(effect));
}

/** What the attack card's redirect controls show. */
export interface RedirectControls {
    /** The attacker, the target of Hit self. */
    readonly attackerUuid: string;
    readonly attackerName: string;
    /** The attack fumbled: the controls are shown prominently. */
    readonly prominent: boolean;
    /** Each redirect so far, oldest first. */
    readonly log: readonly RedirectEntry[];
    readonly canUndo: boolean;
}

/** The redirect controls for an attack; null when it has no attacker to redirect from. */
export function redirectControls(
    attacker: { uuid: string | null; name: string } | null,
    effects: readonly string[],
    history: readonly RedirectEntry[],
): RedirectControls | null {
    if (attacker?.uuid == null || attacker.uuid === '') return null;
    return { attackerUuid: attacker.uuid, attackerName: attacker.name, prominent: isFumble(effects), log: [...history], canUndo: history.length > 0 };
}

/** What a redirect control on the card carries. */
export interface RedirectButtonData {
    readonly attackId: string;
    readonly kind: RedirectRequestKind;
    readonly attackerUuid: string;
    readonly attackerName: string;
}

/** A redirect control's data, or null when it is incomplete. */
export function readRedirectButton(dataset: Readonly<Record<string, string | undefined>>): RedirectButtonData | null {
    const attackId = dataset['rollId'] ?? '';
    const kind = dataset['redirect'] ?? '';
    if (attackId === '' || !REQUEST_KINDS.has(kind)) return null;
    return { attackId, kind: kind as RedirectRequestKind, attackerUuid: dataset['attackerUuid'] ?? '', attackerName: dataset['attackerName'] ?? '' };
}

/** One token the Retarget dialog offers. */
export interface RedirectTargetOption {
    /** The token's actor UUID (a synthetic actor's names its token). */
    readonly uuid: string;
    readonly name: string;
    readonly selected: boolean;
}

/** What the GM chose in the Retarget dialog. */
export interface RedirectChoice {
    readonly targetUuid: string;
    readonly targetName: string;
    readonly reroll: boolean;
}

/** The Retarget dialog's form, read against the options it offered; null when no offered token is chosen. */
export function readRedirectForm(form: { target: string; reroll: boolean }, options: readonly RedirectTargetOption[]): RedirectChoice | null {
    const option = options.find((candidate) => candidate.uuid === form.target);
    return option === undefined ? null : { targetUuid: option.uuid, targetName: option.name, reroll: form.reroll };
}
