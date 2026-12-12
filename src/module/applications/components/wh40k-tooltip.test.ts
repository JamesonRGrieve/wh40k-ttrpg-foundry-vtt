import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

interface GameI18nShim {
    i18n: {
        localize: (key: string) => string;
        format: (key: string, data?: Record<string, string | number>) => string;
    };
}

interface QualityDefShim {
    label: string;
    description: string;
    hasLevel: boolean;
    category: string;
    mechanicalEffect: boolean;
}

interface TooltipManagerShim {
    element: HTMLElement | null;
    _setAnchor: (direction: string) => void;
}

interface GlobalWithGame {
    game?: GameI18nShim | undefined;
    CONFIG?: { wh40k?: { getQualityDefinition?: (id: string) => QualityDefShim | null } } | undefined;
}

// eslint-disable-next-line no-restricted-syntax -- boundary: typed view onto Foundry's untyped global `game` object (unit-test shim, not a DataModel surface)
const globalRef = globalThis as unknown as GlobalWithGame;
const ORIGINAL_GAME = globalRef.game;

vi.mock('../../config/game-systems/index.ts', () => ({
    SystemConfigRegistry: {
        getOrNull: () => null,
        get: () => null,
    },
}));

globalRef.game = {
    i18n: {
        localize: (key: string) => key,
        format: (key: string, data: Record<string, string | number> = {}) => {
            // Trivial mock — replicate Foundry's `{name}` interpolation enough for
            // the tooltip's RankWithBonus / UntrainedWithPenalty etc. templates.
            return Object.entries(data).reduce<string>((acc, [name, value]) => acc.replaceAll(`{${name}}`, String(value)), key);
        },
    },
};

afterAll(() => {
    globalRef.game = ORIGINAL_GAME;
});

const { TooltipsWH40K, prepareCharacteristicTooltipData, prepareQualityTooltipData } = await import('./wh40k-tooltip.ts');

describe('skill tooltip fallback ladder (issues #26 / #27)', () => {
    it('renders a localized 4-tier ladder when the game system cannot be resolved', async () => {
        const html = await TooltipsWH40K.prototype._buildSkillTooltip.call({} as InstanceType<typeof TooltipsWH40K>, {
            name: 'Awareness',
            characteristic: 'Per',
            charValue: 35,
            current: 35,
            trained: false,
            plus10: false,
            plus20: false,
            plus30: false,
        });

        // The previous fallback was the truncated, hardcoded-English
        // "Trained(0) → +10 → +20" ladder the reporter saw (#26).
        // After the fix the ladder routes through the RankWithBonus
        // format template; the test mock echoes the localize key
        // verbatim, so the rendered ladder contains the RankWithBonus
        // template marker (proves the new format path fired) plus the
        // per-rank labels and bonus values.
        expect(html).toContain('WH40K.Tooltip.Skill.RankWithBonus');
        // Untrained rung uses the dedicated UntrainedWithPenalty template
        // for non-RT systems (the flat -20 penalty branch).
        expect(html).toContain('WH40K.Tooltip.Skill.UntrainedWithPenalty');
    });
});

describe('prepareQualityTooltipData quality lookup (#403)', () => {
    afterEach(() => {
        globalRef.CONFIG = undefined;
    });

    it('resolves the quality via CONFIG.wh40k (not the never-assigned CONFIG.ROGUE_TRADER) so the description populates', () => {
        globalRef.CONFIG = {
            wh40k: {
                getQualityDefinition: (id: string) => ({
                    label: `WH40K.WeaponQuality.${id}`,
                    description: `WH40K.WeaponQuality.${id}Desc`,
                    hasLevel: false,
                    category: 'offence',
                    mechanicalEffect: true,
                }),
            },
        };
        // The i18n mock echoes the key verbatim, so a populated payload proves the
        // lookup fired (the pre-fix path returned '{}' because CONFIG.ROGUE_TRADER
        // was undefined).
        const data = JSON.parse(prepareQualityTooltipData('tearing')) as { type?: string; label?: string; description?: string };
        expect(data.type).toBe('quality');
        expect(data.label).toBe('WH40K.WeaponQuality.tearing');
        expect(data.description).toBe('WH40K.WeaponQuality.tearingDesc');
    });

    it('returns an empty payload when the wh40k config is unavailable', () => {
        globalRef.CONFIG = {};
        expect(prepareQualityTooltipData('tearing')).toBe('{}');
    });
});

describe('armour tooltip shows the derivation, not just the parts', () => {
    /** Langpack keys of the generic formula terms (the mock echoes keys). */
    const TB = 'WH40K.Status.Fatigue.ToughnessBonusAbbr';
    const TRAITS = 'WH40K.Traits';

    const build = (payload: Parameters<typeof TooltipsWH40K.prototype._buildArmorTooltip>[0]): string =>
        TooltipsWH40K.prototype._buildArmorTooltip.call({} as InstanceType<typeof TooltipsWH40K>, payload);

    it('names every contributor and sums them to the header total', () => {
        const html = build({
            location: 'Body',
            total: 11,
            toughnessBonus: 3,
            traitBonus: 4,
            armorValue: 4,
            equipped: [{ img: '', name: 'Flak Armour', ap: 4 }],
        });
        // The i18n mock echoes keys: each generic term is localized, item names pass through.
        expect(html).toContain(`3 (${TB}) + 4 (${TRAITS}) + 4 (Flak Armour) = 11`);
    });

    it('enumerates each worn piece separately rather than a lumped subtotal', () => {
        const html = build({
            location: 'Body',
            total: 9,
            toughnessBonus: 3,
            traitBonus: 0,
            armorValue: 6,
            equipped: [
                { img: '', name: 'Flak Vest', ap: 4 },
                { img: '', name: 'Carapace Plate', ap: 2 },
            ],
        });
        expect(html).toContain(`3 (${TB}) + 4 (Flak Vest) + 2 (Carapace Plate) = 9`);
    });

    it('falls back to the summed armour value when the worn pieces are unknown', () => {
        const html = build({ location: 'Head', total: 7, toughnessBonus: 3, traitBonus: 0, armorValue: 4, equipped: [] });
        // Never both the per-item terms AND the subtotal — that would double-count.
        expect(html).toContain(`3 (${TB}) + 4 (WH40K.Tooltip.Armour) = 7`);
    });

    // #693: the formula line sat outside any breakdown section, flush against the border.
    it('puts the formula line inside a padded breakdown section', () => {
        const root = document.createElement('div');
        root.innerHTML = build({ location: 'Head', total: 3, toughnessBonus: 3, traitBonus: 0, armorValue: 0, equipped: [] });
        const formula = root.querySelector('.wh40k-tooltip__formula');
        expect(formula?.classList.contains('wh40k-tooltip__line')).toBe(true);
        expect(formula?.parentElement?.classList.contains('wh40k-tooltip__breakdown')).toBe(true);
        expect([...root.querySelectorAll('.wh40k-tooltip__line')].filter((line) => line.closest('.wh40k-tooltip__breakdown') === null)).toEqual([]);
    });

    it('omits a zero trait bonus from the formula', () => {
        const html = build({ location: 'Head', total: 3, toughnessBonus: 3, traitBonus: 0, armorValue: 0, equipped: [] });
        expect(html).toContain(`3 (${TB}) = 3`);
        expect(html).not.toContain(TRAITS);
    });
});

describe('characteristic tooltip origin rows (#793)', () => {
    const intelligence = { label: 'Intelligence', short: 'Int', base: 40, advance: 0, modifier: 5, unnatural: 1, total: 45, bonus: 4 };
    const sources = {
        intelligence: [
            { name: 'Voidborn', type: 'originPath', value: 5 },
            { name: 'Cortex Implant', type: 'cybernetic', value: 5 },
        ],
    };

    it('lists origin rows as part of the base and keeps them out of the added modifiers', () => {
        const payload = JSON.parse(prepareCharacteristicTooltipData('intelligence', intelligence, sources)) as {
            sources: Array<{ name: string; value: number }>;
            baseSources: Array<{ name: string; value: number }>;
        };
        expect(payload.baseSources).toEqual([{ name: 'Voidborn', value: 5 }]);
        expect(payload.sources).toEqual([{ name: 'Cortex Implant', value: 5 }]);
    });

    it('names a row by its source when it has no name, as older callers pass it', () => {
        const payload = JSON.parse(prepareCharacteristicTooltipData('intelligence', intelligence, { intelligence: [{ source: 'Cover', value: -10 }] })) as {
            sources: Array<{ name: string; value: number }>;
        };
        expect(payload.sources).toEqual([{ name: 'Cover', value: -10 }]);
    });

    it('renders the origin rows under their own heading, before the modifier sources', () => {
        const html = TooltipsWH40K.prototype._buildCharacteristicTooltip.call(
            {} as InstanceType<typeof TooltipsWH40K>,
            JSON.parse(prepareCharacteristicTooltipData('intelligence', intelligence, sources)) as Parameters<
                typeof TooltipsWH40K.prototype._buildCharacteristicTooltip
            >[0],
        );
        const root = document.createElement('div');
        root.innerHTML = html;
        const titles = [...root.querySelectorAll('.wh40k-tooltip__sources-title')].map((title) => title.textContent);
        expect(titles).toEqual(['WH40K.Tooltip.IncludedInBase', 'WH40K.Tooltip.ModifierSources']);
        expect(html).toContain('WH40K.Tooltip.ClickCharacteristicToRoll');
    });
});

describe('repositioning a tooltip whose hovered element is gone', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        document.body.innerHTML = '';
    });

    it('leaves the anchor alone when the element is gone or detached, and anchors a live one', async () => {
        document.body.innerHTML = '<div id="tooltip"></div>';
        const setAnchor = vi.fn<(direction: string) => void>();
        const manager: TooltipManagerShim = { element: null, _setAnchor: setAnchor };
        vi.stubGlobal('game', { i18n: { localize: (key: string) => key, format: (key: string) => key }, tooltip: manager });
        vi.stubGlobal('Hooks', { on: vi.fn() });
        const tips = new TooltipsWH40K();
        vi.spyOn(tips, 'observe').mockImplementation(() => undefined);
        vi.spyOn(tips, '_loadSkillDescriptions').mockResolvedValue(undefined);
        await tips.initialize();

        // Foundry's _setAnchor measures the element; a frame after a re-render it was null.
        expect(() => tips._repositionTooltip()).not.toThrow();
        manager.element = document.createElement('span');
        tips._repositionTooltip();
        expect(setAnchor).not.toHaveBeenCalled();

        const live = document.createElement('span');
        document.body.append(live);
        manager.element = live;
        tips._repositionTooltip();
        expect(setAnchor).toHaveBeenCalledWith('LEFT');
    });
});
