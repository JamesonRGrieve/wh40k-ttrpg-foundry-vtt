/**
 * @file Monk's TokenBar: requested rolls, contested rolls and experience.
 *
 * The module drives every system through a handler class. It ships none for this
 * system and offers no way to register one, so its own script is loaded and the handler
 * put in place. Our code against its public surface; nothing of it is copied.
 *
 * Two things differ from the systems it knows. Its DC is a number to reach; here it is
 * the modifier to the target, and a request without one is a plain test, so every
 * request is judged. And it gives a contest to the higher total, which is backwards for
 * roll-under dice, so a contested roll's stored total ranks it as the opposed-test rules do.
 */

import { SKILL_DEFINITIONS } from '../data/shared/skill-definitions.ts';
import RequestedTestRoll from '../dice/requested-test-roll.ts';
import { isCharacterActorType, isNpcActorType } from '../documents/actor-types.ts';
import { t } from '../i18n/t.ts';
import { opposingTestLabel, opposingTestOptions } from '../rolls/opposed-test-flow.ts';
import { RequestedTestActionData, type RequestedTestResult } from '../rolls/requested-test-action-data.ts';
import { decodeOpposingTest, type OpposingTest } from '../rules/opposed-test.ts';
import { contestScore, isDieResult, passesRequestedTest, requestedTestOf, type RollLike } from '../rules/requested-test.ts';
import { hooksOn } from '../utils/hooks-on.ts';
import { inferActiveGameLine } from '../utils/item-variant-utils.ts';

export const TOKENBAR_ID = 'monks-tokenbar';
/** The option groups. Enhanced Journal's encounter tests name the first two, so the ids are its. */
const CHARACTERISTIC_GROUP = 'ability';
const SKILL_GROUP = 'skill';
const SPECIALIST_GROUP = 'specialist';

/** A group of tests in the request dialog. */
export interface RequestGroup {
    readonly id: string;
    readonly text: string;
    readonly groups: Readonly<Record<string, string>>;
}

/** A test as a request names it. */
export interface TokenBarRequest {
    readonly type: string;
    readonly key: string;
}

/** A specialist-skill row, whichever sheet stores it. */
interface SpecialisationEntry {
    readonly name?: string | undefined;
}

/** A skill as an actor stores it. */
interface StoredSkill {
    readonly current?: number | undefined;
    readonly entries?: readonly SpecialisationEntry[] | undefined;
}

type StoredSkills = Readonly<Record<string, StoredSkill | undefined>>;

/** The actor surface a request needs. */
export interface RequestedActor {
    readonly type: string;
    readonly name: string;
    readonly system: {
        readonly characteristics?: Readonly<Record<string, { readonly total: number } | undefined>> | undefined;
        /** A character's skills. */
        readonly skills?: StoredSkills | undefined;
        /** An NPC's skills. */
        readonly trainedSkills?: StoredSkills | undefined;
        readonly getSkillTarget?: ((skill: string) => number) | undefined;
        readonly experience?: { readonly total: number } | undefined;
    };
    rollCharacteristicTest?: (
        key: string,
        options: { label: string; instance: RequestedTestActionData; sourcedModifiers: { bucket: string; components: readonly RequestModifier[] } },
    ) => void;
    rollSkill?: (
        key: string,
        speciality: undefined,
        options: {
            label: string;
            instance: RequestedTestActionData;
            specialisation?: string;
            sourcedModifiers: { bucket: string; components: readonly RequestModifier[] };
        },
    ) => Promise<void> | void;
    update: (data: { 'system.experience.total': number }) => Promise<object | undefined>;
}

/** The request's own modifier, as a row of the target. */
interface RequestModifier {
    readonly key: string;
    readonly label: string;
    readonly value: number;
    readonly source: string;
}

/** What the module passes its handler for one roll. */
export interface TokenBarRoll {
    readonly id: string;
    readonly actor: RequestedActor;
    readonly request: TokenBarRequest;
    readonly fastForward?: boolean | undefined;
    /** The request's message; a contested roll passes none. */
    readonly message?: { getFlag: (scope: string, key: string) => string | number | undefined } | undefined;
}

/** A roll that could not be made, in the module's shape. */
interface TokenBarError {
    readonly id: string;
    readonly error: true;
    readonly msg: string;
}

/** The module's base handler, as far as this one builds on it. */
export interface TokenBarHandler {
    _requestoptions: RequestGroup[];
}
export type TokenBarHandlerClass = new () => TokenBarHandler;

/* -------------------------------------------- */
/*  Naming tests                                 */
/* -------------------------------------------- */

/** The module compares keys in lower case, so each key is offered that way and read back here. */
function groupOf(options: ReadonlyArray<{ value: string; label: string }>): Record<string, string> {
    return Object.fromEntries(options.map(({ value, label }) => [(decodeOpposingTest(value)?.key ?? value).toLowerCase(), label]));
}

/** The world line's characteristics and skills. */
export function requestGroups(): RequestGroup[] {
    const options = opposingTestOptions(inferActiveGameLine(), { kind: 'characteristic', key: 'willpower' });
    return [
        { id: CHARACTERISTIC_GROUP, text: t('WH40K.PartyRoll.Characteristics'), groups: groupOf(options.characteristics) },
        { id: SKILL_GROUP, text: t('WH40K.PartyRoll.Skills'), groups: groupOf(options.skills) },
    ];
}

/** An actor's skills, whichever sheet stores them. */
function skillsOf(actor: RequestedActor): StoredSkills {
    const { skills, trainedSkills } = actor.system;
    return skills ?? trainedSkills ?? {};
}

/** Every specialisation these actors have: "Common Lore (Imperium)". */
export function specialistGroup(actors: Iterable<RequestedActor>): RequestGroup | null {
    const groups: Record<string, string> = {};
    for (const actor of actors) {
        for (const [key, skill] of Object.entries(skillsOf(actor))) {
            for (const { name } of Array.isArray(skill?.entries) ? skill.entries : []) {
                if (name === undefined || name === '') continue;
                groups[`${key}.${name}`.toLowerCase()] = t('WH40K.PartyRoll.Specialised', {
                    skill: opposingTestLabel({ kind: 'skill', key }),
                    specialisation: name,
                });
            }
        }
    }
    if (Object.keys(groups).length === 0) return null;
    const sorted = Object.entries(groups).sort(([, a], [, b]) => a.localeCompare(b));
    return { id: SPECIALIST_GROUP, text: t('WH40K.PartyRoll.Specialists'), groups: Object.fromEntries(sorted) };
}

/** What a request asks of one actor: the test, and the specialisation it names. */
export interface ResolvedRequest extends OpposingTest {
    readonly specialisation: string;
}

/** Read a request back into a test this actor can make, or null when it cannot. */
export function resolveRequest(actor: RequestedActor, request: TokenBarRequest): ResolvedRequest | null {
    const wanted = request.key.toLowerCase();
    if (request.type === CHARACTERISTIC_GROUP) {
        const { characteristics = {} } = actor.system;
        const tested = Object.keys(characteristics).find((candidate) => candidate.toLowerCase() === wanted);
        return tested === undefined || actor.rollCharacteristicTest === undefined ? null : { kind: 'characteristic', key: tested, specialisation: '' };
    }
    if ((request.type !== SKILL_GROUP && request.type !== SPECIALIST_GROUP) || actor.rollSkill === undefined) return null;
    const split = request.type === SPECIALIST_GROUP ? wanted.indexOf('.') : -1;
    const skill = split === -1 ? wanted : wanted.slice(0, split);
    const named = split === -1 ? '' : wanted.slice(split + 1);
    // An NPC stores only the skills it has and tests any other untrained; a character lists every skill of its line.
    const known = isNpcActorType(actor.type) ? Object.keys(SKILL_DEFINITIONS) : Object.keys(skillsOf(actor));
    const key = known.find((candidate) => candidate.toLowerCase() === skill);
    if (key === undefined) return null;
    const entry = skillsOf(actor)[key]?.entries?.find(({ name }) => name?.toLowerCase() === named);
    return { kind: 'skill', key, specialisation: entry?.name ?? named };
}

/* -------------------------------------------- */
/*  Rolling                                      */
/* -------------------------------------------- */

/** The number set as the request's DC: here, the modifier to every target. */
function requestModifier(message: TokenBarRoll['message']): number {
    const value = Number(message?.getFlag(TOKENBAR_ID, 'dc') ?? 0);
    return Number.isFinite(value) ? Math.trunc(value) : 0;
}

/** Roll a request through the actor's own dialog, or its defaults at once; null when nothing was rolled. */
export async function rollRequest(actor: RequestedActor, test: ResolvedRequest, modifier: number, immediate: boolean): Promise<RequestedTestResult> {
    return new Promise((resolve, reject) => {
        const instance = new RequestedTestActionData(immediate, resolve);
        const name = opposingTestLabel(test);
        const label = t('WH40K.Roll.TestLabel', {
            name: test.specialisation === '' ? name : t('WH40K.PartyRoll.Specialised', { skill: name, specialisation: test.specialisation }),
        });
        const components =
            modifier === 0 ? [] : [{ key: 'request', label: t('WH40K.RequestedTest.Modifier'), value: modifier, source: t('WH40K.RequestedTest.Source') }];
        const sourcedModifiers = { bucket: 'request', components };
        if (test.kind === 'characteristic') {
            actor.rollCharacteristicTest?.(test.key, { label, instance, sourcedModifiers });
            return;
        }
        const specialisation = test.specialisation === '' ? {} : { specialisation: test.specialisation };
        Promise.resolve(actor.rollSkill?.(test.key, undefined, { label, instance, sourcedModifiers, ...specialisation })).catch(reject);
    });
}

/** This system's handler, built on the module's own base class. */
export function tokenBarHandler(Base: TokenBarHandlerClass, candidates: () => Iterable<RequestedActor>): TokenBarHandlerClass {
    return class WH40KTokenBarRolls extends Base {
        constructor() {
            super();
            this._requestoptions = [...requestGroups(), ...this._requestoptions];
            Object.defineProperty(this, '_supportedSystem', { value: true });
        }

        /** The line's tests, and the specialisations of the characters in play. */
        get requestoptions(): RequestGroup[] {
            const specialists = specialistGroup(candidates());
            if (specialists === null) return this._requestoptions;
            const at = this._requestoptions.findIndex((group) => group.id === SKILL_GROUP) + 1;
            return [...this._requestoptions.slice(0, at), specialists, ...this._requestoptions.slice(at)];
        }

        get contestedoptions(): RequestGroup[] {
            return this.requestoptions;
        }

        get defaultStats(): Array<{ stat: string; icon: string }> {
            return [
                { stat: 'wounds.value', icon: 'fa-heart' },
                { stat: 'fate.value', icon: 'fa-star' },
            ];
        }

        get showXP(): boolean {
            return true;
        }

        /** The target a choice between tests shows beside each. */
        getValue(actor: RequestedActor, type: string, key: string): number | null {
            const test = resolveRequest(actor, { type, key });
            if (test === null) return null;
            if (test.kind === 'characteristic') return actor.system.characteristics?.[test.key]?.total ?? null;
            return actor.system.getSkillTarget?.(test.key) ?? skillsOf(actor)[test.key]?.current ?? null;
        }

        defaultContested(): string {
            return `${CHARACTERISTIC_GROUP}:strength`;
        }

        /** The module's marks are for a d20's 20 and 1; a d100 test has neither. */
        isCritical(): false {
            return false;
        }

        /** Judge a test by its own target; a plain die by the number to reach, as the module does. */
        rollSuccess(roll: RollLike | null | undefined, dc: number): { passed: boolean } {
            const total = roll?.total ?? 0;
            const test = requestedTestOf(roll);
            return { passed: test === null ? total >= dc : passesRequestedTest(test, total) };
        }

        async roll({ id, actor, request, fastForward, message }: TokenBarRoll, callback: (roll: Roll) => Promise<object>): Promise<object | TokenBarError> {
            const error = (msg: string): TokenBarError => ({ id, error: true, msg });
            const test = resolveRequest(actor, request);
            if (test === null) return error(t('WH40K.RequestedTest.CannotRoll'));
            const result = await rollRequest(actor, test, requestModifier(message), fastForward === true);
            return result === null ? error(t('WH40K.RequestedTest.NotRolled')) : callback(RequestedTestRoll.forTest(result.roll, result.test));
        }

        /** The module sorts and splits a party by level; experience is what ranks one here. */
        getLevel(actor: RequestedActor): number {
            return actor.system.experience?.total ?? 0;
        }

        getXP(actor: RequestedActor): { value: number; max: number } {
            return { value: this.getLevel(actor), max: 1 };
        }

        async assignXP({ id, xp }: { id: string; xp: number | string }): Promise<void> {
            const actor = game.actors.get(id) as RequestedActor | undefined;
            const gained = Number.parseInt(String(xp), 10);
            if (actor?.system.experience === undefined || Number.isNaN(gained)) return;
            await actor.update({ 'system.experience.total': actor.system.experience.total + gained });
        }
    };
}

/* -------------------------------------------- */
/*  The module's messages                        */
/* -------------------------------------------- */

/** A request about to be posted. */
export interface PendingRequest {
    dc?: string | number | undefined;
    readonly requests: readonly TokenBarRequest[];
}

/** The module judges a result only against a DC. A request of ours without one is an unmodified test. */
export function judgeEveryRequest(pending: PendingRequest): void {
    const hasDc = pending.dc !== undefined && pending.dc !== '';
    if (!hasDc && pending.requests.every((request) => request.type !== 'dice')) pending.dc = '0';
}

/** A contested side as the module stores it on its message. */
interface ContestedSide {
    roll?: { total?: number | null; options?: object } | null;
}

/** The message, and an update to it. */
interface TokenBarMessage {
    readonly flags?: { readonly [TOKENBAR_ID]?: { readonly what?: string } };
}
interface TokenBarMessageUpdate {
    readonly flags?: { readonly [TOKENBAR_ID]?: Readonly<Record<string, ContestedSide | string | number | boolean | null | undefined>> };
}

/** Store a contested roll's rank as its total. The die stays on the card, which keeps its own copy. */
export function rankContestedRolls(message: TokenBarMessage, update: TokenBarMessageUpdate): void {
    if (message.flags?.[TOKENBAR_ID]?.what !== 'contestedroll') return;
    for (const [key, side] of Object.entries(update.flags?.[TOKENBAR_ID] ?? {})) {
        if (!key.startsWith('token') || typeof side !== 'object' || side?.roll == null) continue;
        const requested = requestedTestOf(side.roll);
        if (requested !== null && isDieResult(side.roll.total)) side.roll.total = contestScore(requested, side.roll.total);
    }
}

/** A finished contest, as the module reports it. */
export interface ContestResult {
    readonly tokenresults: Array<{ roll?: RollLike | null; passed?: boolean }>;
}

/** Two failures are a stalemate, but the module calls the first side the winner. Nobody won. */
export function settleStalemate(result: ContestResult): void {
    const first = result.tokenresults.at(0);
    if (first === undefined || requestedTestOf(first.roll) === null) return;
    if (result.tokenresults.every(({ roll }) => roll?.total === first.roll?.total)) for (const side of result.tokenresults) side.passed = false;
}

/** The request card's buttons, as far as this file replaces one. */
export interface SavingThrowApi {
    onRollAll: (which: string, message: RequestMessage, event: Event) => Promise<object | undefined>;
    onRollAbility: (ids: string[], message: RequestMessage, fastForward: boolean, event: Event) => Promise<object | undefined>;
}
interface RequestMessage {
    readonly flags: { readonly [TOKENBAR_ID]?: Readonly<Record<string, RequestedToken | string | number | boolean | object | null | undefined>> };
}
interface RequestedToken {
    readonly id: string;
    readonly actorid: string;
    readonly roll?: object | undefined;
}

/** "Roll all NPCs" rolls everyone not typed `character`, so it would roll the players' characters too. */
export function keepPlayersOutOfNpcRolls(api: SavingThrowApi): void {
    const onRollAll = api.onRollAll.bind(api);
    api.onRollAll = async (which, message, event) => {
        if (which !== 'npc' || !game.user.isGM) return onRollAll(which, message, event);
        const tokens = Object.entries(message.flags[TOKENBAR_ID] ?? {})
            .filter(([key]) => key.startsWith('token'))
            .map(([, token]) => token as RequestedToken);
        const ids = tokens
            .filter((token) => token.roll === undefined && !isCharacterActorType(game.actors.get(token.actorid)?.type ?? 'character'))
            .map((token) => token.id);
        return api.onRollAbility(ids, message, true, event);
    };
}

/* -------------------------------------------- */
/*  Putting it in place                          */
/* -------------------------------------------- */

/** The module's scripts, as far as this file uses them. */
interface TokenBarScript {
    readonly MonksTokenBar: { system: TokenBarHandler };
}
interface SavingThrowScript {
    readonly SavingThrow: SavingThrowApi;
}

interface EditStatsScript {
    readonly EditStats: { readonly prototype: StatEditor };
}

/** The Edit Stats window: the paths it suggests while the GM types one. */
export interface StatEditor {
    attributes?: string[];
}

/**
 * The window takes its suggestions from the first actor of type "character", a type no
 * line here has, and is left without any. Give it a player character's instead.
 */
export function suggestStats(editor: StatEditor, trackedPaths: () => string[]): void {
    if (editor.attributes === undefined) Object.defineProperty(editor, 'attributes', { configurable: true, get: trackedPaths });
}

/** The number and bar paths of the first player character in the world. */
function characterStatPaths(): string[] {
    const character = game.actors.find((actor) => isCharacterActorType(actor.type));
    if (character === undefined) return [];
    const { bar, value } = CONFIG.Token.documentClass.getTrackedAttributes(character.system);
    return [...value, ...bar].map((path) => path.join('.'));
}

/** The module's words for a d20 system, in this system's terms. */
function renameTerms(): void {
    const terms = {
        'MonksTokenBar.AbilityCheck': t('WH40K.RequestedTest.Test'),
        'MonksTokenBar.Check': t('WH40K.RequestedTest.Test'),
        'MonksTokenBar.SavingDC': t('WH40K.RequestedTest.Modifier'),
        // The mean of the dice on the card, which is no difficulty here.
        'MonksTokenBar.GroupDC': t('WH40K.RequestedTest.AverageRoll'),
    };
    for (const [key, value] of Object.entries(terms)) foundry.utils.setProperty(game.i18n.translations, key, value);
}

/** The characters in play: every player's, and the selected tokens'. */
function charactersInPlay(): RequestedActor[] {
    const owned = game.actors.filter((actor) => actor.hasPlayerOwner && isCharacterActorType(actor.type));
    const selected = canvas.tokens?.controlled.flatMap((token) => token.actor ?? []) ?? [];
    // eslint-disable-next-line no-restricted-syntax -- boundary: a Foundry Actor's `system` is a per-type union; RequestedActor names the parts read, each optional
    return [...new Set([...owned, ...selected])];
}

/** Install the handler. The module sets its own at `setup`, so call this there: the load resolves after it. */
export async function registerMonksTokenBar(): Promise<void> {
    if (game.modules.get(TOKENBAR_ID)?.active !== true) return;
    hooksOn('monks-tokenbar.requestRoll', judgeEveryRequest);
    hooksOn('monks-tokenbar.updateContested', settleStalemate);
    hooksOn('preUpdateChatMessage', rankContestedRolls);
    renameTerms();
    const root = foundry.utils.getRoute(`modules/${TOKENBAR_ID}`);
    const { MonksTokenBar } = (await import(`${root}/monks-tokenbar.js`)) as TokenBarScript;
    const Handler = tokenBarHandler(MonksTokenBar.system.constructor as TokenBarHandlerClass, charactersInPlay);
    MonksTokenBar.system = new Handler();
    const { SavingThrow } = (await import(`${root}/apps/savingthrow.js`)) as SavingThrowScript;
    keepPlayersOutOfNpcRolls(SavingThrow);
    const { EditStats } = (await import(`${root}/apps/editstats.js`)) as EditStatsScript;
    suggestStats(EditStats.prototype, characterStatPaths);
}
