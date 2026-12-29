import { SYSTEM_ID } from '../constants.ts';
import { firstSystemId } from '../utils/chat-system-id.ts';
import { WH40KSettings } from '../wh40k-rpg-settings.ts';
import { keepModeFormula, type RollKeepMode } from './roll-keep.ts';

// eslint-disable-next-line no-restricted-syntax -- boundary: recursive dot-notation traversal; values are unknown by design
type DotNotationTarget = Record<string, unknown>;
type DotNotationKey = string | string[];

export function uuid(): string {
    const chars = '0123456789abcdef'.split('');

    const uuidStr: string[] = [],
        rnd = Math.random;
    let r: number;
    uuidStr[8] = uuidStr[13] = uuidStr[18] = uuidStr[23] = '-';
    uuidStr[14] = '4'; // version 4

    for (let i = 0; i < 36; i++) {
        if (!uuidStr[i]) {
            r = 0 | (rnd() * 16);
            const idx = i === 19 ? (r & 0x3) | 0x8 : r & 0xf;
            uuidStr[i] = chars[idx] ?? '0';
        }
    }

    return uuidStr.join('');
}

export function getDegree(a: number, b: number): number {
    return Math.floor(a / 10) - Math.floor(b / 10);
}

/** FFG 1st-generation lines (Dark Heresy 1e, Deathwatch, Rogue Trader) count
 * degrees by full 10s of margin; the later lines (Black Crusade, Only War,
 * Dark Heresy 2e) use the tens-digit method. Imperium Maledictum defaults to
 * the Gen-2 method (closest to its Success-Level rule). */
const GEN1_DEGREE_SYSTEMS: ReadonlySet<string> = new Set(['dh1', 'dw', 'rt']);

/** How a line counts degrees: Gen 1 by full tens of margin, Gen 2 by tens digits. */
export type DegreesMethod = 'gen1' | 'gen2';

/** The actor surface {@link actorGameSystemId} reads. */
export interface GameSystemBearer {
    /** The actor's DataModel — a per-type union, so only its object-ness is assumed. */
    readonly system?: object | null;
}

/** The two places a DataModel may carry its line: the schema field, or a static on its class. */
interface GameSystemSlots {
    readonly gameSystem?: string;
    readonly constructor?: { readonly gameSystem?: string };
}

/** A non-empty line id, or undefined. */
function lineId(value: string | undefined): string | undefined {
    return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * An actor's game line. A character carries it as the `system.gameSystem` schema
 * field; an NPC DataModel has no such field and carries the line only as a static
 * on its class (`DH1NPCData.gameSystem = 'dh1'`), so the class is read when the
 * field is absent. Undefined for no actor or a line-less DataModel.
 */
export function actorGameSystemId(actor: GameSystemBearer | null | undefined): string | undefined {
    const system = actor?.system;
    if (system === undefined || system === null) return undefined;
    const slots = system as GameSystemSlots;
    return lineId(slots.gameSystem) ?? lineId(slots.constructor?.gameSystem);
}

/** The degrees method a line's own rules use, with no world setting applied: Gen 1
 * for the 1st-generation lines, Gen 2 for the rest and for no line. Pure, so
 * tooling outside Foundry can read a line's convention without `game`. */
export function rawDegreesMethod(systemId: string | undefined): DegreesMethod {
    return systemId !== undefined && GEN1_DEGREE_SYSTEMS.has(systemId) ? 'gen1' : 'gen2';
}

/** Resolve the effective degrees method for an actor's game system, honouring
 * the `degreesMode` world setting. `raw` (default) → the line's own method
 * ({@link rawDegreesMethod}); `gen1`/`gen2` force one method across every system. */
export function resolveDegreesMethod(systemId: string | undefined): DegreesMethod {
    const mode = WH40KSettings.getDegreesMode();
    if (mode === 'gen1' || mode === 'gen2') return mode;
    return rawDegreesMethod(systemId);
}

/** Additional degrees between `a` and `b` for the given method, NOT counting
 * the base success/failure (the caller adds the leading 1). Gen 1: full 10s of
 * the absolute margin. Gen 2: difference of the tens digits (== {@link getDegree}). */
export function getDegreeForMode(method: DegreesMethod, a: number, b: number): number {
    if (method === 'gen1') return Math.floor(Math.abs(a - b) / 10);
    return Math.floor(a / 10) - Math.floor(b / 10);
}

/**
 * The degrees count a line PRINTS for a resolved test (#335) — what a card shows.
 *
 * Gen 2 (DH2 / BC / OW) counts the initial degree: `1 + tens difference`. Gen 1
 * (DH1 / DW / RT) has no base degree — one degree per full 10 points of margin
 * (Fellowship 44, roll 12 → 3 degrees) — so it is `⌊margin / 10⌋`, and a narrow
 * pass is a success with 0 degrees.
 *
 * The roll engine's own count (`1 + getDegreeForMode`) stays normalised to "the
 * base result plus further degrees" in BOTH methods, because the Gen 1 rules that
 * scale on degrees are phrased "a hit as normal, plus one per degree" — the same
 * arithmetic as Gen 2's "one per degree including the first". Only the printed
 * number differs; {@link printedDegreesFromCount} converts a normalised count.
 */
export function printedDegrees(method: DegreesMethod, success: boolean, target: number, roll: number): number {
    const further = success ? getDegreeForMode(method, target, roll) : getDegreeForMode(method, roll, target);
    return printedDegreesFromCount(method, 1 + further);
}

/**
 * Convert the engine's normalised degree count (base result + further degrees,
 * never below 1) to the count the line prints. Gen 1 drops the base degree.
 */
export function printedDegreesFromCount(method: DegreesMethod, count: number): number {
    return method === 'gen1' ? Math.max(0, count - 1) : count;
}

/** The localiser {@link degreesResultFormula} phrases the readout with. */
type DegreesFormatter = (
    key:
        | 'WH40K.Roll.ResultFormula.Success'
        | 'WH40K.Roll.ResultFormula.Failure'
        | 'WH40K.Roll.ResultFormula.SuccessGen1'
        | 'WH40K.Roll.ResultFormula.FailureGen1'
        | 'WH40K.Roll.ResultFormula.Unnatural',
    data: Record<string, string>,
) => string;

/** A resolved test as {@link degreesResultFormula} reads it. */
export interface ResolvedDegrees {
    readonly method: DegreesMethod;
    readonly success: boolean;
    /** The engine's normalised count (base result plus further degrees). */
    readonly count: number;
    readonly roll: number;
    readonly target: number;
    /** Further degrees an Unnatural Characteristic granted; `count` includes them. */
    readonly unnatural?: number | undefined;
}

/**
 * The card's degrees readout (#335, #489) under the line's method: Gen 2
 * `8 DoS = 1 + 7 (roll 1 vs target 75)`; Gen 1 `7 DoS = ⌊74 ÷ 10⌋ (roll 1 vs
 * target 75)`, the margin being the distance between roll and target.
 */
export function degreesResultFormula(resolved: ResolvedDegrees, format: DegreesFormatter): string {
    const { method, success, count, roll, target } = resolved;
    const shown = String(printedDegreesFromCount(method, count));
    const common = { roll: String(roll), target: String(target) };
    if (method === 'gen1') {
        const margin = String(Math.abs(target - roll));
        return success
            ? format('WH40K.Roll.ResultFormula.SuccessGen1', { ...common, dos: shown, margin })
            : format('WH40K.Roll.ResultFormula.FailureGen1', { ...common, dof: shown, margin });
    }
    const unnatural = success ? resolved.unnatural ?? 0 : 0;
    const degree = String(count - 1 - unnatural);
    const extra = unnatural > 0 ? format('WH40K.Roll.ResultFormula.Unnatural', { degrees: String(unnatural) }) : '';
    return success
        ? `${format('WH40K.Roll.ResultFormula.Success', { ...common, dos: shown, degree })}${extra}`
        : format('WH40K.Roll.ResultFormula.Failure', { ...common, dof: shown, degree });
}

// The d100 success rule lives in the pure dice layer so the Foundry-free rules/
// modules can share it without importing this Foundry-heavy file; re-exported here
// for the many Foundry-side callers that already import it from roll-helpers (#463).
export { isD100Success } from '../rules/_dice.ts';

/**
 * Resolve an instance's prototype getters into a plain object of own
 * properties for Handlebars.
 *
 * Handlebars runs with `allowProtoPropertiesByDefault = false`, so it will
 * NOT read accessor properties defined on a class prototype. RollData exposes
 * `name`, `effectString`, `modifiedTarget`, `activeModifiers`, … as getters on
 * its prototype; passing a live RollData instance straight to `renderTemplate`
 * therefore renders those fields BLANK (the "target is always blank on the
 * chat card" regression). Flattening copies own enumerable props plus every
 * inherited getter's resolved value down to own properties so the template
 * sees them. Walks the whole prototype chain so subclass getters
 * (WeaponRollData / PsychicRollData) are covered too.
 */
/** Copy one property (own field or inherited getter) from an untyped runtime
 * instance into the flattened template record. The single boundary disable
 * contains the unavoidable `any` of JS reflection in one place. */
// eslint-disable-next-line no-restricted-syntax -- boundary: `out` is the plain template-context record assembled from an untyped runtime instance
function copyInstanceProp(out: Record<string, unknown>, instance: object, key: string): void {
    // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/no-unsafe-assignment -- boundary: untyped RollData/ActionData runtime instance property → plain template record value
    out[key] = (instance as Record<string, unknown>)[key];
}

// eslint-disable-next-line no-restricted-syntax -- boundary: produces an untyped plain record for the Handlebars template context
export function resolveGettersForTemplate(instance: object): Record<string, unknown> {
    // eslint-disable-next-line no-restricted-syntax -- boundary: flattened own + inherited-getter values for the Handlebars template
    const out: Record<string, unknown> = {};
    // Own enumerable properties first (baseTarget, roll, success, dos, …).
    for (const key of Object.keys(instance)) {
        copyInstanceProp(out, instance, key);
    }
    // Then inherited getters down the prototype chain (modifiedTarget, name,
    // effectString, activeModifiers, …) — own props win, so we never clobber.
    let proto: object | null = Object.getPrototypeOf(instance) as object | null;
    while (proto !== null && proto !== Object.prototype) {
        for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(proto))) {
            if (typeof descriptor.get === 'function' && !(key in out)) {
                try {
                    copyInstanceProp(out, instance, key);
                } catch {
                    /* a getter that throws (e.g. depends on unset state) is skipped */
                }
            }
        }
        proto = Object.getPrototypeOf(proto) as object | null;
    }
    return out;
}

export async function roll1d100(mode: RollKeepMode = 'normal'): Promise<Roll> {
    // A keep mode rolls the d100 twice and keeps one (rolls/roll-keep.ts); the
    // Roll's total is the kept die, so every consumer reads it unchanged.
    const roll = new Roll(keepModeFormula(mode), {});
    await roll.evaluate();
    return roll;
}

/**
 * Apply whisper recipients to a chatData object based on the current rollMode.
 * Mutates chatData in place.
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: Foundry ChatMessage.create accepts an untyped record-shaped payload
export function applyRollModeWhispers(chatData: Record<string, unknown>): void {
    const rollMode = chatData['rollMode'];
    if (typeof rollMode === 'string' && ['gmroll', 'blindroll'].includes(rollMode)) {
        chatData['whisper'] = ChatMessage.getWhisperRecipients('GM');
    } else if (rollMode === 'selfroll') {
        chatData['whisper'] = [game.user];
    }
}

/**
 * Build the standard chat payload (user + rollMode + content [+ rolls
 * + speaker]), apply roll-mode whispers, and create the message. Collapses
 * the `{ user: game.user.id, rollMode: …, content }` + applyRollModeWhispers
 * + ChatMessage.create boilerplate repeated across the action managers.
 */
export async function postChatCard(
    content: string,
    opts: {
        rolls?: Roll[] | undefined;
        // eslint-disable-next-line no-restricted-syntax -- boundary: speaker is an opaque Foundry ChatSpeaker bag passed straight through to ChatMessage.create
        speaker?: unknown;
        rollMode?: string | undefined;
        flavor?: string | undefined;
        type?: number | undefined;
        flags?: ChatCardFlags | undefined;
    } = {},
): Promise<string | null> {
    const chatData = buildChatPayload(content, { ...opts, applyWhispers: true });
    // eslint-disable-next-line no-restricted-syntax -- boundary: ChatMessage.create accepts an untyped Foundry payload
    const message = await ChatMessage.create(chatData);
    return message?.id ?? null;
}

/**
 * System-scoped flags a card carries for the clients that react to it (e.g. the
 * evasion outcome an attack card waits on, #414). Stored under `flags['wh40k-rpg']`.
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: Foundry document flags are an untyped JSON bag; each reader validates its own key
export type ChatCardFlags = Record<string, unknown>;

/** Options controlling how {@link emitChatFromTemplate} builds its payload.
 * Each field maps a chat key the prompt-dialog / rules / action-manager call
 * sites set by hand; `user` defaults to the current user and `rollMode` to the
 * `core.rollMode` world setting (see {@link buildChatPayload}). */
export interface EmitChatOptions {
    /** Posting user id (defaults to the current user). */
    user?: string | undefined;
    /** Opaque Foundry ChatSpeaker bag, included only when provided. */
    // eslint-disable-next-line no-restricted-syntax -- boundary: speaker is an opaque Foundry ChatSpeaker bag passed straight through to ChatMessage.create
    speaker?: unknown;
    /** Explicit rollMode; defaults to the `core.rollMode` world setting (as
     * {@link postChatCard} does) so a routed manager keeps its whisper behavior. */
    rollMode?: string | undefined;
    /** When true, run {@link applyRollModeWhispers} after assembling the payload
     * so a `gmroll` / `blindroll` / `selfroll` rollMode is honoured. */
    applyWhispers?: boolean | undefined;
    /** Rolls to attach to the message (dice-so-nice / roll plumbing). */
    rolls?: Roll[] | undefined;
    /** Flavor line rendered above the card content. */
    flavor?: string | undefined;
    /** Chat message style (a `CONST.CHAT_MESSAGE_STYLES` value). V14 removed the
     * numeric `CHAT_MESSAGE_TYPES`; a message's `type` is now its document subtype. */
    style?: number | undefined;
    /** System-scoped flags for the clients that react to the card. */
    flags?: ChatCardFlags | undefined;
    /** User ids to whisper the card to (overrides any roll-mode whisper). */
    whisper?: readonly string[] | undefined;
}

/**
 * Assemble the standard `{ user, rollMode, content }` chat payload (plus the
 * optional `speaker` / `rolls` / `flavor` / `style` keys), default `rollMode`
 * to the `core.rollMode` world setting, and apply roll-mode whispers when
 * requested. The single home of the payload shaping that {@link postChatCard}
 * and {@link emitChatFromTemplate} previously duplicated (#368 P3).
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: ChatMessage.create accepts an untyped Foundry payload; Record<string, unknown> is the correct boundary type
function buildChatPayload(content: string, opts: EmitChatOptions): Record<string, unknown> {
    // eslint-disable-next-line no-restricted-syntax -- boundary: ChatMessage.create payload shape lives outside our shipped types
    const chatData: Record<string, unknown> = {
        user: opts.user ?? game.user.id,
        rollMode: opts.rollMode ?? game.settings.get('core', 'rollMode'),
        content,
    };
    if (opts.rolls !== undefined) chatData['rolls'] = opts.rolls;
    if (opts.speaker !== undefined) chatData['speaker'] = opts.speaker;
    if (opts.flavor !== undefined) chatData['flavor'] = opts.flavor;
    if (opts.style !== undefined) chatData['style'] = opts.style;
    if (opts.flags !== undefined && Object.keys(opts.flags).length > 0) chatData['flags'] = { [SYSTEM_ID]: opts.flags };
    if (opts.applyWhispers === true) applyRollModeWhispers(chatData);
    if (opts.whisper !== undefined) chatData['whisper'] = [...opts.whisper];
    return chatData;
}

/**
 * Render a chat `.hbs` template and post the result as a ChatMessage — the
 * single home of the `renderTemplate` → build `{ user, content }` →
 * `ChatMessage.create` idiom that was hand-rolled across the prompt dialogs
 * and several `rules/` sites (each repeating the same boundary cast +
 * eslint-disable). The boundary cast to `Parameters<typeof ChatMessage.create>[0]`
 * lives here once.
 *
 * The payload is shaped by {@link buildChatPayload}: `user` defaults to the
 * current user and `rollMode` to the `core.rollMode` world setting; pass
 * `applyWhispers` to honour whisper modes, `speaker` to attribute the message,
 * or `rolls` / `flavor` / `style` for the action-manager cards routed here (#368).
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: ChatMessage.create payload (Foundry framework type) — `data` is the untyped Handlebars context bag fed to renderTemplate then ChatMessage.create
export async function emitChatFromTemplate(template: string, data: Record<string, unknown>, opts: EmitChatOptions = {}): Promise<void> {
    // Surface the speaking actor's game system so the chat card's `{{themeClassFor}}`
    // resolves per-system from `@root._gameSystemId` (cards render outside a sheet
    // root). Probe the render data first, then the speaker's actor (#422).
    if (data['_gameSystemId'] === undefined) {
        const speakerActor =
            opts.speaker !== undefined
                ? // eslint-disable-next-line no-restricted-syntax -- boundary: ChatMessage.getSpeakerActor takes an opaque Foundry ChatSpeaker bag
                  ChatMessage.getSpeakerActor(opts.speaker as Parameters<typeof ChatMessage.getSpeakerActor>[0])
                : null;
        const systemId = firstSystemId(data['actor'], data['sourceActor'], speakerActor);
        if (systemId !== undefined) data['_gameSystemId'] = systemId;
    }
    const html = await foundry.applications.handlebars.renderTemplate(template, data);
    const chatData = buildChatPayload(html, opts);
    // eslint-disable-next-line no-restricted-syntax -- boundary: ChatMessage.create accepts an untyped Foundry payload
    await ChatMessage.create(chatData);
}

/** Options for {@link postFlattenedInstanceToChat}. */
interface PostInstanceOptions {
    /** Actor whose `system.gameSystem` pins the card's per-system theme (`_gameSystemId`). */
    // eslint-disable-next-line no-restricted-syntax -- boundary: heterogeneous Foundry actor handle, narrowed inside firstSystemId
    actor?: unknown;
    /** Rolls to attach to the posted message. */
    rolls?: Roll[] | undefined;
    /** Extra own-property patches merged onto the flattened context after
     * flattening (e.g. a nested pre-flattened `rollData`). */
    // eslint-disable-next-line no-restricted-syntax -- boundary: a pre-flattened Handlebars context bag, merged onto the template context as-is
    extraContext?: Record<string, unknown> | undefined;
    /** System-scoped flags for the clients that react to the card. */
    flags?: ChatCardFlags | undefined;
}

/**
 * Flatten a runtime instance's getters into a Handlebars context, surface the
 * card's per-system `_gameSystemId` from `opts.actor`, and render `template`.
 */
async function renderFlattenedInstance(instance: object, template: string, opts: PostInstanceOptions): Promise<string> {
    // Flatten own + inherited-getter values so Handlebars can read prototype
    // getters (passing the live instance renders those fields blank — the
    // proto-property guard). See {@link resolveGettersForTemplate}.
    const context = resolveGettersForTemplate(instance);
    if (opts.extraContext !== undefined) Object.assign(context, opts.extraContext);
    // Surface the rolling actor's game system so `{{themeClassFor}}` resolves the
    // per-system themed class from `@root._gameSystemId` on chat cards (rendered
    // outside any sheet root) rather than falling back to the RT default (#422).
    const systemId = firstSystemId(opts.actor);
    if (systemId !== undefined) context['_gameSystemId'] = systemId;
    return foundry.applications.handlebars.renderTemplate(template, context);
}

/**
 * Flatten a runtime instance's getters into a Handlebars context, surface the
 * card's per-system `_gameSystemId` from `opts.actor`, render `template`, and
 * post the result. The single home of the `resolveGettersForTemplate → set
 * _gameSystemId → renderTemplate → postChatCard` idiom that
 * {@link sendActionDataToChat}, ForceFieldData, and AssignDamageData each
 * re-implemented (#368).
 * @returns {Promise<string | null>}  The posted message's id.
 */
export async function postFlattenedInstanceToChat(instance: object, template: string, opts: PostInstanceOptions = {}): Promise<string | null> {
    const html = await renderFlattenedInstance(instance, template, opts);
    return postChatCard(html, { rolls: opts.rolls, flags: opts.flags });
}

/**
 * The part of an ActionData the chat helpers read. Declared structurally so this
 * module stays out of the action-data import graph: action-data imports this file,
 * so naming its class here closed every roll-pipeline cycle through roll-helpers.
 */
interface PostableAction {
    template: string;
    messageId: string | null;
    chatFlags: ChatCardFlags;
    rollData: { sourceActor: object | null; roll: Roll | null; isManualRoll?: boolean };
}

/** The render options an action card is posted — and re-rendered — with. */
function actionDataRenderOptions(actionData: PostableAction): PostInstanceOptions {
    const rollData = actionData.rollData;
    const roll = rollData.roll;
    return {
        actor: actionData.rollData.sourceActor,
        rolls: roll != null && rollData.isManualRoll !== true ? [roll] : undefined,
        // The ActionData's RollData is flattened separately and nested under `rollData`
        // so the template can read its prototype getters too.
        extraContext: { rollData: resolveGettersForTemplate(actionData.rollData) },
        flags: actionData.chatFlags,
    };
}

/**
 * Post an action's card.
 * @returns {Promise<string | null>}  The posted message's id, for an in-place re-render ({@link rerenderActionDataInChat}).
 */
export async function sendActionDataToChat(actionData: PostableAction): Promise<string | null> {
    return postFlattenedInstanceToChat(actionData, actionData.template, actionDataRenderOptions(actionData));
}

/**
 * Re-render an action's posted card in place from its current state — e.g. once
 * the defender's evasion has resolved against the attack (#414). Only the client
 * that posted the card holds its ActionData, and the poster owns the message, so
 * the update is permitted there. A card that was never posted is left alone.
 */
export async function rerenderActionDataInChat(actionData: PostableAction): Promise<void> {
    if (actionData.messageId === null) return;
    const message = game.messages.get(actionData.messageId);
    if (message === undefined) return;
    const content = await renderFlattenedInstance(actionData, actionData.template, actionDataRenderOptions(actionData));
    await message.update({ content });
}

export function recursiveUpdate(targetObject: DotNotationTarget, updateObject: DotNotationTarget): void {
    for (const key of Object.keys(updateObject)) {
        handleDotNotationUpdate(targetObject, key, updateObject[key]);
    }
}

// eslint-disable-next-line no-restricted-syntax -- boundary: recursive dot-notation update traverses arbitrary nested unknown values
export function handleDotNotationUpdate(targetObject: DotNotationTarget, key: DotNotationKey, value: unknown): void {
    if (typeof key === 'string') {
        // Key Starts as string and we split across dots
        handleDotNotationUpdate(targetObject, key.split('.'), value);
    } else if (key.length === 1) {
        // Final Key -- either delete or set parent field
        const leafKey = key[0];
        if (!leafKey) return;
        if (value === undefined || value === null) {
            delete targetObject[leafKey];
        } else if ('object' === typeof value && !Array.isArray(value)) {
            const current = targetObject[leafKey];
            if (current != null && typeof current === 'object' && !Array.isArray(current)) {
                recursiveUpdate(current as DotNotationTarget, value as DotNotationTarget);
            } else {
                targetObject[leafKey] = value;
            }
        } else if ('number' === typeof targetObject[leafKey]) {
            // Coerce numbers
            targetObject[leafKey] = Number(value);
        } else {
            targetObject[leafKey] = value;
        }
    } else {
        // Go a layer deeper into object
        const [head, ...tail] = key;
        if (!head) return;
        const next = targetObject[head];
        if (next == null || typeof next !== 'object' || Array.isArray(next)) return;
        handleDotNotationUpdate(next as DotNotationTarget, tail, value);
    }
}
