/**
 * @file The GM's request for a party roll (#785): the test (a skill, a specialisation
 * of one, or a characteristic), the difficulty, whether the results are hidden from
 * the players, and who rolls. Posting it puts one card in chat with a row per
 * character. All the state rules live in `rules/party-roll.ts`; this is a UI shell.
 */

import { t } from '../../i18n/t.ts';
import { opposingTestOptions } from '../../rolls/opposed-test-flow.ts';
import { postPartyRoll } from '../../rolls/party-roll-flow.ts';
import { defaultPartyRollParticipants, type PartyRollCandidate, type PartyRollTest } from '../../rules/party-roll.ts';
import { buildDifficultyPresets } from '../../utils/difficulty-presets.ts';
import { applicationV2Base } from '../api/application-types.ts';
import ApplicationV2Mixin from '../api/application-v2-mixin.ts';
import { readPartyRollRequest } from './party-roll-request.ts';

/** The test a new request starts on. */
const DEFAULT_TEST: PartyRollTest = { kind: 'skill', key: 'awareness', specialisation: '' };

// eslint-disable-next-line no-restricted-syntax -- boundary: Handlebars context is an open bag; Record<string, unknown> matches the mixin's return type
interface PartyRollDialogContext extends Record<string, unknown> {
    testOptions: ReturnType<typeof opposingTestOptions>;
    specialisation: string;
    difficulties: Array<{ key: string; label: string; isSelected: boolean }>;
    hidden: boolean;
    candidates: Array<PartyRollCandidate & { checked: boolean }>;
}

/** Everyone the GM may call on: the selected tokens and every player character, each once. */
function partyRollCandidates(): PartyRollCandidate[] {
    const candidates = new Map<string, PartyRollCandidate>();
    const scene = canvas.scene;
    const linkedOnScene = new Set<string>();
    if (scene !== null) {
        for (const token of scene.tokens) {
            const uuid = token.actorLink ? token.actor?.uuid : null;
            if (typeof uuid === 'string') linkedOnScene.add(uuid);
        }
    }
    for (const token of canvas.tokens?.controlled ?? []) {
        const actor = token.actor;
        const uuid = actor?.uuid;
        if (actor === null || typeof uuid !== 'string') continue;
        candidates.set(uuid, {
            actorUuid: uuid,
            name: token.name,
            controlled: true,
            playerCharacter: actor.hasPlayerOwner,
            onScene: linkedOnScene.has(uuid),
        });
    }
    for (const actor of game.actors) {
        if (!actor.hasPlayerOwner || candidates.has(actor.uuid)) continue;
        candidates.set(actor.uuid, {
            actorUuid: actor.uuid,
            name: actor.name,
            controlled: false,
            playerCharacter: true,
            onScene: linkedOnScene.has(actor.uuid),
        });
    }
    return [...candidates.values()];
}

class PartyRollDialog extends ApplicationV2Mixin(applicationV2Base()) {
    /** @override */
    static override DEFAULT_OPTIONS: ApplicationV2Config.DefaultOptions = {
        tag: 'form',
        classes: ['wh40k-rpg', 'dialog', 'party-roll-dialog', 'standard-form'],
        actions: {
            post: PartyRollDialog.#onPost,
            cancel: PartyRollDialog.#onCancel,
        },
        position: { width: 420 },
        window: { title: 'WH40K.PartyRoll.DialogTitle', resizable: false },
    };

    /** @override */
    static override PARTS: Record<string, ApplicationV2Config.PartConfiguration> = {
        form: { template: 'systems/wh40k-rpg/templates/prompt/party-roll-dialog.hbs', classes: [], scrollable: [] },
    };

    /** @inheritDoc */
    override async _prepareContext(options: ApplicationV2Config.RenderOptions): Promise<PartyRollDialogContext> {
        const context = await super._prepareContext(options);
        const candidates = partyRollCandidates();
        const chosen = new Set(defaultPartyRollParticipants(candidates));
        return {
            ...context,
            testOptions: opposingTestOptions(undefined, DEFAULT_TEST),
            specialisation: '',
            difficulties: buildDifficultyPresets().map((preset) => ({ key: preset.key, label: preset.label, isSelected: preset.default === true })),
            hidden: false,
            candidates: candidates.map((candidate) => ({ ...candidate, checked: chosen.has(candidate.actorUuid) })),
        };
    }

    static async #onPost(this: PartyRollDialog, event: Event, target: HTMLElement): Promise<void> {
        event.preventDefault();
        const root: ParentNode = target.closest('form, .application') ?? target.ownerDocument;
        const request = readPartyRollRequest(root);
        if (request === null) return;
        if (request.actorUuids.length === 0) {
            ui.notifications.warn(t('WH40K.PartyRoll.NoParticipants'));
            return;
        }
        const names = new Map(partyRollCandidates().map((candidate) => [candidate.actorUuid, candidate.name]));
        const participants = request.actorUuids.map((actorUuid) => ({ actorUuid, name: names.get(actorUuid) ?? actorUuid }));
        await postPartyRoll(request.test, request.difficulty, request.hidden, participants);
        await this.close();
    }

    static async #onCancel(this: PartyRollDialog, event: Event): Promise<void> {
        event.preventDefault();
        await this.close();
    }
}

/** Open the party roll request (GM only). */
export function openPartyRollDialog(): void {
    if (!game.user.isGM) return;
    void new PartyRollDialog().render({ force: true });
}

/**
 * Put a Request Party Roll button among the combat tracker's encounter controls (GM
 * only; the controls render for the GM alone). Idempotent across re-renders.
 * @param root  The rendered combat tracker.
 */
export function addPartyRollTrackerButton(root: HTMLElement): void {
    const controls = root.querySelector('nav.encounters');
    if (controls?.querySelector('[data-wh40k-party-roll]') !== null) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'inline-control icon fa-solid fa-people-group';
    button.dataset['wh40kPartyRoll'] = '';
    button.dataset['tooltip'] = '';
    button.setAttribute('aria-label', t('WH40K.PartyRoll.Request'));
    button.addEventListener('click', (event) => {
        event.preventDefault();
        openPartyRollDialog();
    });
    controls.append(button);
}
