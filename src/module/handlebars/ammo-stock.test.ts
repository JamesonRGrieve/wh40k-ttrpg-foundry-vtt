import { describe, expect, it } from 'vitest';
import { type AmmoStockLanguage, ammoStockLabel, ammoStockText, compatibleClipSizes, type StockItem } from './ammo-stock.ts';

/** The langpack strings the label reads, as en.json has them. */
const STRINGS: Record<string, string> = {
    'WH40K.Ammunition.Stock.Rounds.One': '1 round',
    'WH40K.Ammunition.Stock.Rounds.Other': '{count} rounds',
    'WH40K.Ammunition.Stock.Magazines.One': '1 magazine',
    'WH40K.Ammunition.Stock.Magazines.Other': '{count} magazines',
    'WH40K.Ammunition.Stock.WithMagazines': '{rounds} ({magazines})',
    'WH40K.Ammunition.Stock.WithLoose': '{rounds} ({magazines} + {loose})',
};
const english: AmmoStockLanguage = { localize: (key) => STRINGS[key] ?? key, lang: () => 'en' };

/** A weapon as the clip-size lookup reads it. */
interface Weapon {
    type: string;
    system: { type: string; usesAmmo: boolean; clip: { max: number } };
}

function weapon(type: string, clip: number, usesAmmo = true): Weapon {
    return { type: 'weapon', system: { type, usesAmmo, clip: { max: clip } } };
}

function ammo(quantity: number, weaponTypes: string[], weapons: Weapon[]): StockItem {
    return { type: 'ammunition', system: { quantity, weaponTypes }, actor: { items: weapons } };
}

describe('ammoStockText', () => {
    it('reads as rounds with whole magazines', () => {
        expect(ammoStockText({ rounds: 30, magazines: 1, loose: 0 }, english)).toBe('30 rounds (1 magazine)');
        expect(ammoStockText({ rounds: 60, magazines: 2, loose: 0 }, english)).toBe('60 rounds (2 magazines)');
        expect(ammoStockText({ rounds: 75, magazines: 2, loose: 15 }, english)).toBe('75 rounds (2 magazines + 15)');
    });

    it('gives only rounds when there is no whole magazine or no one size', () => {
        expect(ammoStockText({ rounds: 12, magazines: 0, loose: 12 }, english)).toBe('12 rounds');
        expect(ammoStockText({ rounds: 1, magazines: null, loose: 0 }, english)).toBe('1 round');
    });
});

describe('compatibleClipSizes', () => {
    it('takes the clips of the owner’s weapons of a listed type', () => {
        const item = ammo(30, ['solidProjectile'], [weapon('solidProjectile', 30), weapon('las', 60), weapon('solidProjectile', 18, false)]);
        expect(compatibleClipSizes(item)).toEqual([30]);
    });

    it('fits every weapon when no type is listed, and none without an owner', () => {
        expect(compatibleClipSizes(ammo(30, [], [weapon('las', 30), weapon('solidProjectile', 18)]))).toEqual([30, 18]);
        expect(compatibleClipSizes({ type: 'ammunition', system: { quantity: 30, weaponTypes: [] } })).toEqual([]);
    });
});

describe('ammoStockLabel', () => {
    it('labels an owned magazine by the owner’s weapon', () => {
        expect(ammoStockLabel(ammo(30, ['solidProjectile'], [weapon('solidProjectile', 30)]), english)).toBe('30 rounds (1 magazine)');
    });

    it('is empty for any item but ammunition', () => {
        expect(ammoStockLabel({ type: 'gear', system: { quantity: 3, weaponTypes: [] } }, english)).toBe('');
    });
});
