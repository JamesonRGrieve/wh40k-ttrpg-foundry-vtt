import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ChatRuntimeHandle, stubChatRuntime } from '../testing/chat-runtime.ts';
import {
    actorGameSystemId,
    degreesResultFormula,
    emitChatFromTemplate,
    getDegreeForMode,
    isD100Success,
    printedDegrees,
    printedDegreesFromCount,
    rawDegreesMethod,
    resolveDegreesMethod,
} from './roll-helpers.ts';

/**
 * Degrees-of-success method selection (#DoS-mode setting).
 *
 * `getDegreeForMode` returns the ADDITIONAL degrees (the caller adds the base
 * 1 for the success/failure itself):
 *   - Gen 1 (DH1 / DW / RT): floor(|a − b| / 10) — one per full 10 of margin.
 *   - Gen 2 (BC / OW / DH2):  tens(a) − tens(b)   — tens-digit difference.
 *
 * `resolveDegreesMethod` honours the `degrees-mode` world setting: `raw`
 * (default) resolves per game system; `gen1` / `gen2` force one method.
 */

interface SettingsStub {
    get: (system: string, key: string) => string;
}
interface GameStub {
    settings: SettingsStub;
}
function stubMode(mode: string): void {
    vi.stubGlobal('game', { settings: { get: (): string => mode } } satisfies GameStub);
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('isD100Success — the single-sourced d100 success rule', () => {
    it('succeeds when the roll is at or below the target', () => {
        expect(isD100Success(35, 50)).toBe(true);
        expect(isD100Success(50, 50)).toBe(true); // exactly on target
    });

    it('fails when the roll is above the target', () => {
        expect(isD100Success(51, 50)).toBe(false);
        expect(isD100Success(99, 50)).toBe(false);
    });

    it('a natural 01 ALWAYS succeeds, even against an impossible target', () => {
        expect(isD100Success(1, 0)).toBe(true);
        expect(isD100Success(1, -30)).toBe(true);
    });

    it('a natural 100 ALWAYS fails, even against a target of 100+', () => {
        expect(isD100Success(100, 100)).toBe(false);
        expect(isD100Success(100, 200)).toBe(false);
    });

    it('honours both naturals at the extremes of the roll-under band', () => {
        // 1 ≤ target trivially, but the natural-01 rule is what guarantees it;
        // 100 > target only when target < 100, the natural-100 rule covers the rest.
        expect(isD100Success(1, 1)).toBe(true);
        expect(isD100Success(100, 99)).toBe(false);
    });
});

describe('getDegreeForMode — additional degrees', () => {
    it('gen1 counts full 10s of the absolute margin', () => {
        expect(getDegreeForMode('gen1', 45, 12)).toBe(3); // floor(33/10)
        expect(getDegreeForMode('gen1', 41, 39)).toBe(0); // floor(2/10)
        expect(getDegreeForMode('gen1', 80, 10)).toBe(7); // floor(70/10)
    });

    it('gen1 is symmetric in its arguments (uses |a − b|)', () => {
        expect(getDegreeForMode('gen1', 12, 45)).toBe(getDegreeForMode('gen1', 45, 12));
    });

    it('gen2 uses the tens-digit difference', () => {
        expect(getDegreeForMode('gen2', 45, 12)).toBe(3); // 4 − 1
        expect(getDegreeForMode('gen2', 41, 39)).toBe(1); // 4 − 3  (diverges from gen1's 0)
        expect(getDegreeForMode('gen2', 80, 10)).toBe(7); // 8 − 1
    });

    it('a success counts (target, roll); the swapped order goes negative under gen2 (#698)', () => {
        // Roll 37 against 42: the roll-transparency spec passed (roll, target) and printed "0 DoS = 1 + -1".
        expect(getDegreeForMode('gen2', 42, 37)).toBe(1);
        expect(getDegreeForMode('gen2', 37, 42)).toBe(-1);
        expect(getDegreeForMode('gen2', 47, 32)).toBe(1);
    });

    it('the two methods diverge inside a single 10-band (the live-game case)', () => {
        // Beating a target by 2 points: Gen 1 = 0 extra, Gen 2 = 1 extra.
        expect(getDegreeForMode('gen1', 41, 39)).not.toBe(getDegreeForMode('gen2', 41, 39));
    });
});

describe('emitChatFromTemplate — the single-sourced template→ChatMessage idiom', () => {
    /** A Foundry ChatSpeaker bag — only the fields the cases set/assert. */
    interface SpeakerStub {
        actor?: string;
        alias?: string;
    }
    /** The chat payload the helper hands to `ChatMessage.create`, beyond `content`. */
    interface EmittedPayload {
        user?: string;
        content?: string;
        rollMode?: string;
        speaker?: SpeakerStub;
        whisper?: string[];
        rolls?: Roll[];
        flavor?: string;
        style?: number;
        type?: unknown;
    }

    let chat: ChatRuntimeHandle;

    beforeEach(() => {
        // Echo the rendered template + context so we can assert the helper feeds
        // the right template path and data through to renderTemplate.
        chat = stubChatRuntime({
            userId: 'gm-7',
            renderTemplate: (tpl, context) => `<card tpl="${tpl}">${JSON.stringify(context)}</card>`,
        });
    });

    afterEach(() => {
        chat.restore();
    });

    function lastPayload(): EmittedPayload {
        // The stub stores the full create() payload; only `content` is typed on
        // the shared handle, so narrow to the chat-payload shape for assertions.
        return chat.created.at(-1) ?? {};
    }

    it('renders the named template with the supplied data and posts the result', async () => {
        await emitChatFromTemplate('systems/wh40k-rpg/templates/chat/example.hbs', { foo: 'bar', n: 3 });
        const payload = lastPayload();
        expect(payload.content).toBe('<card tpl="systems/wh40k-rpg/templates/chat/example.hbs">{"foo":"bar","n":3}</card>');
    });

    it('defaults rollMode to the core world setting and adds no whisper', async () => {
        // The runtime stub's `game.settings.get` returns 'roll' (public). The
        // helper defaults rollMode to it (as postChatCard does) so a routed
        // manager keeps its whisper behavior; with applyWhispers unset no
        // whisper recipients are added (#368).
        await emitChatFromTemplate('tpl.hbs', {});
        const payload = lastPayload();
        expect(payload.user).toBe('gm-7');
        expect(payload.rollMode).toBe('roll');
        expect(payload.whisper).toBeUndefined();
    });

    it('includes an explicit rollMode and speaker when provided', async () => {
        const speaker = { actor: 'actor-1', alias: 'Brother Test' };
        await emitChatFromTemplate('tpl.hbs', {}, { rollMode: 'roll', speaker });
        const payload = lastPayload();
        expect(payload.rollMode).toBe('roll');
        expect(payload.speaker).toEqual(speaker);
        // A plain `roll` (public) mode adds no whisper recipients.
        expect(payload.whisper).toBeUndefined();
    });

    it('applies GM whispers when applyWhispers is set and the rollMode is gmroll', async () => {
        await emitChatFromTemplate('tpl.hbs', {}, { rollMode: 'gmroll', applyWhispers: true });
        const payload = lastPayload();
        expect(payload.rollMode).toBe('gmroll');
        // The stub's getWhisperRecipients returns [], so the key is set to an array.
        expect(Array.isArray(payload.whisper)).toBe(true);
    });

    it('passes rolls / flavor / style through to the created message and never a numeric type (#368, #786)', async () => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: minimal Roll stubs for a pass-through assertion; Foundry's Roll has no lightweight shipped mock.
        const rolls = [{ total: 42 }, { total: 7 }] as unknown as Roll[];
        await emitChatFromTemplate('tpl.hbs', {}, { rolls, flavor: 'Bolt Pistol - Reload', style: 0 });
        const payload = lastPayload();
        expect(payload.rolls).toBe(rolls);
        expect(payload.flavor).toBe('Bolt Pistol - Reload');
        expect(payload.style).toBe(0);
        expect(payload.type).toBeUndefined();
    });

    it('derives _gameSystemId from the render data actor and surfaces it on the card (#422)', async () => {
        await emitChatFromTemplate('tpl.hbs', { actor: { system: { gameSystem: 'dw' } } });
        // The stub renderer JSON-dumps the context; the helper mutated the data
        // to add `_gameSystemId` before render.
        expect(lastPayload().content).toContain('"_gameSystemId":"dw"');
    });

    it('does not overwrite an explicit _gameSystemId already on the render data', async () => {
        await emitChatFromTemplate('tpl.hbs', { _gameSystemId: 'ow', actor: { system: { gameSystem: 'dw' } } });
        expect(lastPayload().content).toContain('"_gameSystemId":"ow"');
    });

    it('honours an explicit user override', async () => {
        await emitChatFromTemplate('tpl.hbs', {}, { user: 'player-3' });
        expect(lastPayload().user).toBe('player-3');
    });
});

describe('rawDegreesMethod — the line degrees method, no world setting', () => {
    it('is gen1 for the FFG 1st-gen lines and gen2 for the rest, IM and no line', () => {
        expect(['dh1', 'dw', 'rt'].map((line) => rawDegreesMethod(line))).toEqual(['gen1', 'gen1', 'gen1']);
        expect(['dh2', 'bc', 'ow', 'im', 'xx'].map((line) => rawDegreesMethod(line))).toEqual(['gen2', 'gen2', 'gen2', 'gen2', 'gen2']);
        expect(rawDegreesMethod(undefined)).toBe('gen2');
    });
});

describe('resolveDegreesMethod — RAW resolves per system', () => {
    it('raw → gen1 for the FFG 1st-gen lines (DH1, DW, RT)', () => {
        stubMode('raw');
        expect(resolveDegreesMethod('dh1')).toBe('gen1');
        expect(resolveDegreesMethod('dw')).toBe('gen1');
        expect(resolveDegreesMethod('rt')).toBe('gen1');
    });

    it('raw → gen2 for the later lines (BC, OW, DH2) and IM', () => {
        stubMode('raw');
        expect(resolveDegreesMethod('bc')).toBe('gen2');
        expect(resolveDegreesMethod('ow')).toBe('gen2');
        expect(resolveDegreesMethod('dh2')).toBe('gen2');
        expect(resolveDegreesMethod('im')).toBe('gen2');
    });

    it('raw → gen2 for an unknown / undefined system (safe default)', () => {
        stubMode('raw');
        expect(resolveDegreesMethod(undefined)).toBe('gen2');
        expect(resolveDegreesMethod('xx')).toBe('gen2');
    });

    it('gen1 forces the margin method regardless of system', () => {
        stubMode('gen1');
        expect(resolveDegreesMethod('dh2')).toBe('gen1');
        expect(resolveDegreesMethod('bc')).toBe('gen1');
    });

    it('gen2 forces the tens-digit method regardless of system', () => {
        stubMode('gen2');
        expect(resolveDegreesMethod('dh1')).toBe('gen2');
        expect(resolveDegreesMethod('rt')).toBe('gen2');
    });
});

/**
 * The count a line PRINTS (#335). Gen 1 gives one degree per full 10 points of
 * margin — Fellowship 44, roll 12 is 3 degrees, not 4. Gen 2 counts the initial degree.
 */
describe('printedDegrees — the count the card shows (#335)', () => {
    it('DH1 01 vs 75 is 7 DoS, not the DH2 8 (the reported card)', () => {
        expect(printedDegrees('gen1', true, 75, 1)).toBe(7);
        expect(printedDegrees('gen2', true, 75, 1)).toBe(8);
    });

    it('reproduces the DH1 worked example: Fellowship 44, roll 12 → 3 degrees', () => {
        expect(printedDegrees('gen1', true, 44, 12)).toBe(3);
    });

    it('a Gen 1 pass by under 10 is a success with 0 degrees; Gen 2 counts the base and the tens step', () => {
        expect(printedDegrees('gen1', true, 41, 39)).toBe(0);
        expect(printedDegrees('gen2', true, 41, 39)).toBe(2);
        expect(printedDegrees('gen2', true, 45, 41)).toBe(1);
    });

    it('counts failures the same way', () => {
        expect(printedDegrees('gen1', false, 30, 55)).toBe(2);
        expect(printedDegrees('gen2', false, 30, 55)).toBe(3);
    });

    it('converts the engine count: Gen 1 drops the base degree, never below 0', () => {
        expect(printedDegreesFromCount('gen1', 8)).toBe(7);
        expect(printedDegreesFromCount('gen1', 1)).toBe(0);
        expect(printedDegreesFromCount('gen2', 8)).toBe(8);
    });
});

describe('degreesResultFormula — the card readout per method (#335)', () => {
    const format = (key: string, data: Record<string, string>): string =>
        `${key}|${Object.entries(data)
            .map(([k, v]) => `${k}=${v}`)
            .sort((a, b) => a.localeCompare(b))
            .join(',')}`;

    it('Gen 1 phrases the margin over ten with the printed count', () => {
        expect(degreesResultFormula({ method: 'gen1', success: true, count: 8, roll: 1, target: 75 }, format)).toBe(
            'WH40K.Roll.ResultFormula.SuccessGen1|dos=7,margin=74,roll=1,target=75',
        );
        expect(degreesResultFormula({ method: 'gen1', success: false, count: 3, roll: 55, target: 30 }, format)).toBe(
            'WH40K.Roll.ResultFormula.FailureGen1|dof=2,margin=25,roll=55,target=30',
        );
    });

    it('Gen 2 keeps "1 + further degrees"', () => {
        expect(degreesResultFormula({ method: 'gen2', success: true, count: 8, roll: 1, target: 75 }, format)).toBe(
            'WH40K.Roll.ResultFormula.Success|degree=7,dos=8,roll=1,target=75',
        );
        expect(degreesResultFormula({ method: 'gen2', success: false, count: 3, roll: 55, target: 30 }, format)).toBe(
            'WH40K.Roll.ResultFormula.Failure|degree=2,dof=3,roll=55,target=30',
        );
    });
});

describe('actorGameSystemId — a character field or an NPC class static (#335)', () => {
    class NpcModel {
        static gameSystem = 'dh1';
    }

    it('reads the schema field a character carries', () => {
        expect(actorGameSystemId({ system: { gameSystem: 'rt' } })).toBe('rt');
    });

    it("reads an NPC DataModel's static line when it has no field", () => {
        expect(actorGameSystemId({ system: new NpcModel() })).toBe('dh1');
    });

    it('is undefined for no actor, no system or an empty line', () => {
        expect(actorGameSystemId(null)).toBeUndefined();
        expect(actorGameSystemId({ system: null })).toBeUndefined();
        expect(actorGameSystemId({ system: { gameSystem: '' } })).toBeUndefined();
    });
});
