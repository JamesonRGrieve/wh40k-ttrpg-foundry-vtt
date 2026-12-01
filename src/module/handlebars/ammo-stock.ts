/**
 * @file The ammunition stock label: "30 rounds (1 magazine)". An ammunition item's
 * quantity counts rounds, and a bare "Autogun Magazine 30" reads as thirty magazines,
 * so the inventory and the reload picker show the rounds with the whole magazines they
 * make in the owner's weapons. The counting is `rules/magazine.ts` `ammoStock`.
 */

import { pluralKey } from '../i18n/plural.ts';
import { type AmmoStock, ammoStock } from '../rules/magazine.ts';

/** The language the label is written in: Foundry's `game.i18n`, or the Storybook harness's lookup. */
export interface AmmoStockLanguage {
    localize: (key: string) => string;
    lang: () => string;
}

/** A weapon the owner carries, as the clip-size lookup reads it. */
interface StockWeapon {
    readonly type: string;
    readonly system: { readonly type: string; readonly usesAmmo?: boolean; readonly clip?: { readonly max?: number } };
}

/** An item the label may be asked about; only ammunition gets one. */
export interface StockItem {
    readonly type: string;
    readonly system: { readonly quantity?: number | null; readonly weaponTypes: Iterable<string> };
    readonly actor?: { readonly items: Iterable<StockWeapon> } | null;
}

/** Put `{name}` parameters into a localized string. */
function fill(text: string, params: Readonly<Record<string, string | number>>): string {
    return text.replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? String(params[name]) : match));
}

/** The clip sizes of the owner's weapons this ammunition fits (no weapon types listed fits every weapon). */
export function compatibleClipSizes(item: StockItem): number[] {
    const types = new Set(item.system.weaponTypes);
    const sizes: number[] = [];
    for (const weapon of item.actor?.items ?? []) {
        if (weapon.type !== 'weapon' || weapon.system.usesAmmo !== true) continue;
        if (types.size > 0 && !types.has(weapon.system.type)) continue;
        const max = weapon.system.clip?.max;
        if (typeof max === 'number') sizes.push(max);
    }
    return sizes;
}

/** "30 rounds", "30 rounds (1 magazine)", "75 rounds (2 magazines + 15)". */
export function ammoStockText(stock: AmmoStock, language: AmmoStockLanguage): string {
    const lang = language.lang();
    const rounds = fill(language.localize(pluralKey('WH40K.Ammunition.Stock.Rounds', stock.rounds, lang)), { count: stock.rounds });
    if (stock.magazines === null || stock.magazines === 0) return rounds;
    const magazines = fill(language.localize(pluralKey('WH40K.Ammunition.Stock.Magazines', stock.magazines, lang)), { count: stock.magazines });
    if (stock.loose === 0) return fill(language.localize('WH40K.Ammunition.Stock.WithMagazines'), { rounds, magazines });
    return fill(language.localize('WH40K.Ammunition.Stock.WithLoose'), { rounds, magazines, loose: stock.loose });
}

/** The stock label of an ammunition item; empty for any other item. */
export function ammoStockLabel(item: StockItem, language: AmmoStockLanguage): string {
    if (item.type !== 'ammunition') return '';
    const quantity = item.system.quantity;
    return ammoStockText(ammoStock(typeof quantity === 'number' ? quantity : 0, compatibleClipSizes(item)), language);
}
