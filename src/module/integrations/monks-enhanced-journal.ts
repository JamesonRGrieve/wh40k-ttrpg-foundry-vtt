/**
 * @file Monk's Enhanced Journal: money, prices and encounter tests.
 *
 * The module knows no currency for this system, so its shops and loot had none to
 * spend. It gets throne gelt, the coin items are priced in (`system.price`) and
 * characters carry. Other modules of the family read a system's lists of abilities and
 * skills from `CONFIG[<SYSTEM ID>]`, which is filled in here too.
 */

import { WH40K } from '../config.ts';
import { t } from '../i18n/t.ts';
import { requestGroups } from './monks-tokenbar.ts';

const JOURNAL_ID = 'monks-enhanced-journal';
/** The path of a character's purse under `system`, which is how the module addresses a currency. */
const GELT = (Object.values(WH40K.currencies).find(({ primary }) => primary === true)?.walletPath ?? 'system.throneGelt').replace(/^system\./, '');

/** The unit `system.price` names, which the module reads as a currency id. */
const PRICE_UNIT = /\bthrone$/;

/** A currency as the module lists one; the base currency converts at 0. */
interface JournalCurrency {
    readonly id: string;
    readonly name: string;
    readonly convert: number;
}

/** The module's class, as far as this file sets it. */
export interface EnhancedJournalApi {
    currencyname: string;
    system?: object | undefined;
    readonly defaultCurrencies: readonly JournalCurrency[];
}

/** An item, or the plain data of one. */
interface PricedItem {
    readonly type?: string;
    readonly system?: { readonly price?: object | number | string | null };
}

/** The module's price reader. */
export interface JournalHelpers {
    getSystemPrice: (item: PricedItem | string, name?: string, ignorePrice?: boolean) => string | number | null;
}

/** The lists the family's dialogs read from `CONFIG[<SYSTEM ID>]`. */
export function systemLists(): { abilities: object; savingThrows: object; skills: object; currencies: object } {
    const groups = Object.fromEntries(requestGroups().map(({ id, groups: tests }) => [id, tests]));
    return { abilities: groups['ability'] ?? {}, savingThrows: {}, skills: groups['skill'] ?? {}, currencies: { [GELT]: t('WH40K.Currency.ThroneGelt') } };
}

/** Give the module throne gelt, held directly under `system`. A GM's own currency list still wins. */
export function adaptEnhancedJournal(api: EnhancedJournalApi, lists: object): void {
    api.currencyname = '';
    api.system = lists;
    Object.defineProperty(api, 'defaultCurrencies', {
        configurable: true,
        get: (): JournalCurrency[] => [{ id: GELT, name: t('WH40K.Currency.ThroneGelt'), convert: 0 }],
    });
}

/**
 * A price here is worked out from an item's cost, so an item's plain data (one drawn
 * from a roll table) has none. Read it from the item that data makes. The unit of a
 * price becomes the id of the currency above.
 */
export function priceItemData(helpers: JournalHelpers, itemFrom: (data: PricedItem) => PricedItem): void {
    const getSystemPrice = helpers.getSystemPrice.bind(helpers);
    helpers.getSystemPrice = (item, name, ignorePrice) => {
        const isData = typeof item !== 'string' && item.type !== undefined && item.system !== undefined && item.system.price === undefined;
        const price = getSystemPrice(isData ? itemFrom(item) : item, name, ignorePrice);
        return typeof price === 'string' ? price.replace(PRICE_UNIT, GELT) : price;
    };
}

/** Hook up the journal when it is active, and publish the lists for the rest of the family. Call at `setup`. */
export async function registerMonksEnhancedJournal(): Promise<void> {
    const lists = systemLists();
    Object.assign(CONFIG, { [game.system.id.toUpperCase()]: lists });
    if (game.MonksEnhancedJournal === undefined) return;
    adaptEnhancedJournal(game.MonksEnhancedJournal, lists);
    const { MEJHelpers } = (await import(foundry.utils.getRoute(`modules/${JOURNAL_ID}/helpers.js`))) as { MEJHelpers: JournalHelpers };
    priceItemData(MEJHelpers, (data) => new CONFIG.Item.documentClass(data as Item.CreateData) as PricedItem);
}
