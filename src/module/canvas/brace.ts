/**
 * @file Bracing a Heavy weapon (the Brace Heavy Weapon action): a Half Action that
 * holds until the character moves (pivoting does not break it). Kept as a flag on the
 * token: the Brace action sets it, a move clears it, and the attack dialog reads it
 * for the unbraced -30.
 */

import { SYSTEM_ID } from '../constants.ts';
import { hooksOn } from '../utils/hooks-on.ts';

/** The token flag that marks a braced stance. */
const BRACED_FLAG = 'braced';

/** A token document as bracing reads and writes it. */
export interface BraceToken {
    getFlag: (scope: string, key: string) => boolean | null | undefined;
    setFlag: (scope: string, key: string, value: boolean) => Promise<object | undefined>;
    unsetFlag: (scope: string, key: string) => Promise<object | undefined>;
}

/** Whether the token has braced since it last moved. */
export function isBraced(token: BraceToken | null | undefined): boolean {
    return token?.getFlag(SYSTEM_ID, BRACED_FLAG) === true;
}

/** Brace the token's weapon. */
export async function brace(token: BraceToken): Promise<void> {
    await token.setFlag(SYSTEM_ID, BRACED_FLAG, true);
}

/** A move (not a turn on the spot) breaks the brace; the mover's client clears it. */
export function registerBracing(): void {
    hooksOn('updateToken', (token: BraceToken, changed: { x?: number; y?: number }, _options: object, userId: string) => {
        if (userId !== game.user.id || !('x' in changed || 'y' in changed) || !isBraced(token)) return;
        void token.unsetFlag(SYSTEM_ID, BRACED_FLAG);
    });
}
