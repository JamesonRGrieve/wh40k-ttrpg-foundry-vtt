/** Foundry's `CONST.TOKEN_DISPOSITIONS`. Local so this module stays Foundry-free. */
const HOSTILE = -1;
export const FRIENDLY = 1;

/** The part of an actor's creation data that names its token's side. */
export interface TokenSideData {
    readonly prototypeToken?: { readonly disposition?: number | undefined } | undefined;
}

/**
 * The side a new actor's token takes: the one its creation data names, else its
 * kind's default. HOSTILE is also Foundry's own schema default, so data read from
 * a document (a compendium import) carries it unasked; it never counts as named.
 */
export function newTokenDisposition(createData: TokenSideData | undefined, kindDefault: number): number {
    const named = createData?.prototypeToken?.disposition;
    return named === undefined || named === HOSTILE ? kindDefault : named;
}
