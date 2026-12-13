/**
 * @file The GM's party roll request as its form states it (#785). Kept apart from the
 * dialog, which needs a booted Foundry, so the form reading is unit-tested.
 */

import { decodeOpposingTest } from '../../rules/opposed-test.ts';
import type { PartyRollTest } from '../../rules/party-roll.ts';

/** The request as the form states it. */
export interface PartyRollRequest {
    test: PartyRollTest;
    difficulty: string;
    hidden: boolean;
    actorUuids: string[];
}

/**
 * Read the request from the dialog's form; null when no test is chosen.
 * @param root  The form, or any element holding its fields.
 */
export function readPartyRollRequest(root: ParentNode): PartyRollRequest | null {
    const value = (name: string): string => root.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`)?.value ?? '';
    const test = decodeOpposingTest(value('test'));
    if (test === null) return null;
    const specialisation = value('specialisation').trim();
    return {
        test: { ...test, specialisation: test.kind === 'skill' ? specialisation : '' },
        difficulty: value('difficulty'),
        hidden: root.querySelector<HTMLInputElement>('[name="hidden"]')?.checked === true,
        actorUuids: Array.from(root.querySelectorAll<HTMLInputElement>('[name="participants"]:checked'), (input) => input.value),
    };
}
