import { describe, expect, it } from 'vitest';
import { isFlaggedMessage } from './chat-message-guard.ts';

/** The guard reads only `getFlag`; anything else a hook payload carries is irrelevant to it. */
interface PayloadProbe {
    getFlag?: () => null;
}

function asMessage(payload: PayloadProbe | null | undefined): ChatMessage {
    // eslint-disable-next-line no-restricted-syntax -- boundary: the renderChatMessageHTML hook payload is whatever Foundry or another module passes; the test builds the non-message shapes it can be
    return payload as unknown as ChatMessage;
}

describe('isFlaggedMessage', () => {
    it('accepts a chat message whose flags can be read', () => {
        expect(isFlaggedMessage(asMessage({ getFlag: () => null }))).toBe(true);
    });

    it('rejects a payload with no getFlag, so a hook skips it rather than throwing', () => {
        expect(isFlaggedMessage(asMessage({}))).toBe(false);
    });

    it('rejects a missing payload', () => {
        expect(isFlaggedMessage(asMessage(null))).toBe(false);
        expect(isFlaggedMessage(asMessage(undefined))).toBe(false);
    });
});
