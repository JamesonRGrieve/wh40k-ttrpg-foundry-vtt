/**
 * @file Puts a creature into a host's body and takes it out again (#763). The swap is
 * planned by `rules/hosted-profile.ts`; this writes it, for the GM.
 *
 * What the host replaces is kept on the creature's `hostedProfile` flag before anything
 * is removed, and the host's items carry a `hostItem` flag, so leaving always restores
 * the creature even if entering was cut short.
 */

import { SYSTEM_ID } from '../constants.ts';
import {
    type HostedState,
    type HostItem,
    hostedProfile,
    type HostingSpec,
    hostingSpecOf,
    type HostProfile,
    lentItems,
    profileOf,
    type ProfileSource,
    replacedItems,
} from '../rules/hosted-profile.ts';
import { tokensOf } from '../utils/actor-tokens.ts';
import { type PhysicalDimensions, tokenPresetFromActor } from '../utils/token-footprint.ts';

/** The creature's flag holding the profile and items to restore. */
const HOSTED_FLAG = 'hostedProfile';

/** The flag on an item the host lent. */
const HOST_ITEM_FLAG = 'hostItem';

/** An item's stored data, as `toObject` gives it. */
interface StoredItem {
    _id: string | null;
    flags?: Record<string, object | undefined>;
}

/** The embedded-item surface the swap writes through. */
interface SwapItem extends HostItem {
    system: object;
    flags: Record<string, Record<string, boolean | undefined> | undefined>;
    toObject: () => StoredItem;
}

/** The actor surface the swap reads and writes. */
interface SwapActor {
    id: string | null;
    name: string;
    flags: Record<string, { [HOSTED_FLAG]?: HostedState<StoredItem> } | undefined>;
    items: Iterable<SwapItem>;
    _source: { system: ProfileSource };
    system: { wounds?: { max: number } };
    update: (data: object) => Promise<object | undefined>;
    unsetFlag: (scope: string, key: string) => Promise<object | undefined>;
    createEmbeddedDocuments: (type: 'Item', data: StoredItem[], options?: { keepId: boolean }) => Promise<object[]>;
    deleteEmbeddedDocuments: (type: 'Item', ids: string[]) => Promise<object[]>;
}

/** The actor as the swap uses it. */
function swapActor(actor: Actor.Implementation): SwapActor {
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry types Actor flags, _source and embedded writes per configured document; the swap uses this one slice across every actor type
    return actor as unknown as SwapActor;
}

/** The name of the host an actor is inside, or null. */
export function hostNameOf(actor: Actor.Implementation): string | null {
    return swapActor(actor).flags[SYSTEM_ID]?.[HOSTED_FLAG]?.hostName ?? null;
}

/** The ids of a list of items. */
function idsOf(items: readonly HostItem[]): string[] {
    return items.map((item) => item.id).filter((id): id is string => id !== null);
}

/** Fit every token of the actor to the profile's size, through the preset a new token gets. */
async function fitTokens(actor: Actor.Implementation, profile: { size: number; footprint: PhysicalDimensions }): Promise<void> {
    await Promise.all(
        tokensOf(actor).map(async (token) => {
            const grid = token.parent?.grid;
            const fit = tokenPresetFromActor({
                currentWidth: token.width,
                currentHeight: token.height,
                size: profile.size,
                dimensions: profile.footprint,
                grid: grid === undefined ? null : { distance: grid.distance, units: grid.units },
                force: true,
            });
            if (Object.keys(fit).length > 0) await token.update(fit);
        }),
    );
}

/** The actor update that puts a profile on. A character has no tier, so an empty one is left alone. */
function profileUpdate(profile: HostProfile): object {
    const { tier, ...rest } = profile;
    return tier === '' ? rest : { ...rest, tier };
}

/** Enter a host: keep the creature's own profile on its flag, then take on the host's. */
async function enterHost(creature: Actor.Implementation, traitId: string | null, spec: HostingSpec, host: Actor.Implementation): Promise<void> {
    const actor = swapActor(creature);
    const body = swapActor(host);
    const own = profileOf(actor._source.system);
    const profile = hostedProfile(own, profileOf(body._source.system), spec);
    const replaced = replacedItems(actor.items, traitId, spec);
    const lent = lentItems(body.items, (item) => hostingSpecOf(item.system) !== null).map((item): StoredItem => {
        const data = item.toObject();
        return { ...data, flags: { ...data.flags, [SYSTEM_ID]: { ...data.flags?.[SYSTEM_ID], [HOST_ITEM_FLAG]: true } } };
    });
    const state: HostedState<StoredItem> = { hostName: body.name, profile: own, items: replaced.map((item) => item.toObject()) };
    await actor.update({ flags: { [SYSTEM_ID]: { [HOSTED_FLAG]: state } }, system: profileUpdate(profile) });
    await actor.deleteEmbeddedDocuments('Item', idsOf(replaced));
    await actor.createEmbeddedDocuments('Item', lent);
    await fitTokens(creature, profile);
}

/** Leave the host: drop what it lent, restore the creature's own profile and items, and heal it. */
async function leaveHost(creature: Actor.Implementation, state: HostedState<StoredItem>): Promise<void> {
    const actor = swapActor(creature);
    const owned = [...actor.items];
    const ownedIds = new Set(idsOf(owned));
    await actor.deleteEmbeddedDocuments('Item', idsOf(owned.filter((item) => item.flags[SYSTEM_ID]?.[HOST_ITEM_FLAG] === true)));
    await actor.createEmbeddedDocuments(
        'Item',
        state.items.filter((item) => item._id !== null && !ownedIds.has(item._id)),
        { keepId: true },
    );
    await actor.update({ system: { ...profileUpdate(state.profile), wounds: { value: actor.system.wounds?.max ?? 0, critical: 0 } } });
    await actor.unsetFlag(SYSTEM_ID, HOSTED_FLAG);
    await fitTokens(creature, state.profile);
}

/**
 * Switch a hosting trait: out of a host, its bearer enters the GM's one targeted
 * token's body; in one, it leaves.
 */
export async function toggleHosting(actor: Actor.Implementation, trait: Item.Implementation): Promise<void> {
    const spec = hostingSpecOf(trait.system);
    if (spec === null || !game.user.isGM) return;
    const state = swapActor(actor).flags[SYSTEM_ID]?.[HOSTED_FLAG];
    if (state !== undefined) {
        await leaveHost(actor, state);
        ui.notifications.info(game.i18n.format('WH40K.Hosting.Left', { name: actor.name, host: state.hostName }));
        return;
    }
    const targets = Array.from(game.user.targets);
    const host = targets.length === 1 ? targets.at(0)?.actor ?? null : null;
    if (host === null || host === actor || !('characteristics' in host.system)) {
        ui.notifications.warn(game.i18n.localize('WH40K.Hosting.TargetOne'));
        return;
    }
    await enterHost(actor, trait.id, spec, host);
    ui.notifications.info(game.i18n.format('WH40K.Hosting.Entered', { name: actor.name, host: host.name }));
}
