/**
 * WH40K RPG Compendium Browser - ApplicationV2
 * Enhanced compendium browsing with filtering, searching, and type organization
 */

import { HIT_LOCATION_IDS, hitLocationAbbreviation } from '../rules/hit-locations.ts';
import { capResults, distinctLabels } from '../utils/browser-rows.ts';
import { type QueriedPackMetadata, queryItemIndex } from '../utils/compendium-query.ts';
import { formatSigned } from '../utils/format.ts';
import { indexEntrySourceBook, packLine } from '../utils/index-source.ts';
import type { PackMetadataLike } from '../utils/line-packs.ts';
import { applicationV2Base } from './api/application-types.ts';
import ApplicationV2Mixin from './api/application-v2-mixin.ts';

/* eslint-disable no-restricted-syntax -- boundary: BrowserResult is a structural interface for Foundry CompendiumIndex entries; system/flags/armourData are compendium payloads with no typed schema available */
/** A single result entry in the compendium browser list. */
interface BrowserResult extends CompendiumIndexEntry {
    pack: string;
    packId: string;
    sourceLabel: string;
    categoryLabel: string;
    uuid: string;
    system?: Record<string, unknown>;
    flags?: Record<string, unknown>;
    armourData?: Record<string, unknown>;
    armourModData?: Record<string, unknown>;
    qualityData?: Record<string, unknown>;
}
/* eslint-enable no-restricted-syntax */

/* eslint-disable no-restricted-syntax -- boundary: index entries' system/flags are compendium payloads with no typed schema */
/** A pack index entry with the payload fields the browser reads. */
type BrowserIndexEntry = CompendiumIndexEntry & { system?: Record<string, unknown>; flags?: Record<string, unknown> };
/* eslint-enable no-restricted-syntax */

/** One index entry with its pack and its labels, read once per open (#748). */
interface BrowserRow {
    readonly entry: BrowserIndexEntry;
    readonly pack: { readonly metadata: QueriedPackMetadata };
    readonly isItem: boolean;
    readonly sourceLabel: string;
    readonly categoryLabel: string;
}

/** Every index field the browser reads, asked for in one request per pack (#748). */
const BROWSER_INDEX_FIELDS = [
    'name',
    'type',
    'img',
    'system.source',
    'system.category',
    'flags',
    // Armour-specific fields
    'system.type',
    'system.armourPoints',
    'system.coverage',
    'system.maxAgility',
    'system.properties',
    // Armour modification fields
    'system.restrictions.armourTypes',
    'system.modifiers.armourPoints',
    'system.modifiers.maxAgility',
    'system.modifiers.weight',
    'system.addedProperties',
    'system.removedProperties',
];

/** Rows rendered before "Show all" (#748): an empty search over every pack is thousands of rows. */
const RESULT_LIMIT = 200;

/** The search box waits this long after the last keystroke before re-filtering (#748). */
const SEARCH_DEBOUNCE_MS = 200;

/** Minimal document interface returned by {@link fromUuid}. */
interface FoundryDocWithSheet {
    sheet: { render: (force: boolean) => void };
}

/**
 * Normalize an armour `system.coverage` payload to a string[]. The schema
 * declares coverage as Set<string>, but the value can reach this module
 * from three different surfaces: (1) live DataModel instances (Set), (2)
 * compendium index entries deserialized from LevelDB (array), and (3)
 * legacy / partially-migrated payloads where coverage is a `{ body: true,
 * head: false, … }` map. `_prepareArmourData` runs against compendium
 * index entries (path 2/3) and `_passesFilters` runs against the same —
 * both must tolerate every shape or the browser crashes mid-render the
 * moment it hits a non-Set entry. Mirrors the same normalization shape
 * found inside `ArmourData.prepareDerivedData()`.
 */
/**
 * Legacy coverage payloads use any truthy/falsy primitive as values
 * (boolean per current schema, 0/1 in old DH1 packs, occasional strings).
 * The full primitive set is fine here — `Boolean(v)` narrows them all.
 */
type CoverageMap = { readonly [k: string]: boolean | number | string | null | undefined };

// eslint-disable-next-line no-restricted-syntax -- boundary: raw is a Foundry compendium-index payload (Set | array | legacy map) narrowed by the instanceof / Array.isArray / typeof guards directly below
function normalizeCoverage(raw: unknown): string[] {
    if (raw instanceof Set) return [...raw] as string[];
    if (Array.isArray(raw)) return raw as string[];
    if (raw !== null && raw !== undefined && typeof raw === 'object') {
        const map = raw as CoverageMap;
        return Object.keys(map).filter((k) => Boolean(map[k]));
    }
    return [];
}

/**
 * Compendium browser for browsing and filtering WH40K system compendiums.
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: Foundry ApplicationV2 lacks typed constructor signature; cast required for mixin pattern
export class RTCompendiumBrowser extends ApplicationV2Mixin(applicationV2Base()) {
    declare _filters: {
        type: string;
        search: string;
        source: string;
        category: string;
        groupBy: string;
        armourType?: string;
        minAP?: number;
        coverage?: string;
        modType?: string;
        hasModifiers?: boolean;
        hasProperties?: boolean;
    };

    // eslint-disable-next-line no-restricted-syntax -- boundary: ApplicationV2 constructor accepts an untyped options bag
    constructor(options: Record<string, unknown> = {}) {
        super(options);
        this._filters = {
            type: (options['type'] as string) || 'all',
            search: '',
            source: 'all',
            category: 'all',
            groupBy: (options['groupBy'] as string) || 'source',
        };
    }

    /* -------------------------------------------- */

    /** @override */
    static override DEFAULT_OPTIONS = {
        id: 'wh40k-compendium-browser',
        classes: ['wh40k-rpg', 'wh40k-compendium-browser', 'standard-form'],
        tag: 'div',
        actions: {
            clearFilters: RTCompendiumBrowser.#clearFilters,
            openItem: RTCompendiumBrowser.#openItem,
            showAllResults: RTCompendiumBrowser.#showAllResults,
        },
        position: {
            width: 900,
            height: 700,
        },
        window: {
            // eslint-disable-next-line no-restricted-syntax -- i18n: title set before game.i18n is initialized; ApplicationV2 re-renders the title at render time via _getHeaderButtons
            title: 'WH40K Compendium Browser',
            resizable: true,
            minimizable: true,
        },
    } as ApplicationV2Config.DefaultOptions;

    /* -------------------------------------------- */

    /** @override */
    /* eslint-disable no-restricted-syntax -- boundary: PARTS must be cast for the mixin's ApplicationV2 override signature */
    static override PARTS = {
        browser: {
            template: 'systems/wh40k-rpg/templates/applications/compendium-browser.hbs',
            scrollable: ['.content'],
        },
    } as Record<string, ApplicationV2Config.PartConfiguration>;
    /* eslint-enable no-restricted-syntax */

    /* -------------------------------------------- */

    /**
     * PrimarySheetMixin expects TABS as a flat array of descriptors
     * (V14), not the V13 nested `{ primary: { tabs: {...} } }` shape.
     */
    static TABS = [
        { tab: 'items', group: 'primary', label: 'WH40K.Tabs.Items' },
        { tab: 'actors', group: 'primary', label: 'WH40K.Tabs.Actors' },
    ];

    /* -------------------------------------------- */

    /** @override */
    declare tabGroups: HandlebarsApplicationV14.TabGroupsState;

    /* -------------------------------------------- */
    /*  Rendering                                   */
    /* -------------------------------------------- */

    /** @inheritDoc */
    override async _prepareContext(options: ApplicationV2Config.RenderOptions): Promise<HandlebarsContext> {
        const context = await super._prepareContext(options);

        const packs = game.packs.filter((p) => p.metadata.system === 'wh40k-rpg');

        context['tabs'] = {
            items: {
                label: game.i18n.localize('WH40K.Tabs.Items'),
                packs: packs.filter((p) => p.documentName === 'Item'),
                icon: 'fa-suitcase',
            },
            actors: {
                label: game.i18n.localize('WH40K.Tabs.Actors'),
                packs: packs.filter((p) => p.documentName === 'Actor'),
                icon: 'fa-users',
            },
        };

        context['sources'] = await this._getSources();
        context['categories'] = await this._getCategories();
        context['filters'] = this._filters;
        const results = await this._getFilteredResults();
        context['results'] = results;
        context['groupByOptions'] = this._getGroupByOptions();
        // The list renders a bounded number of rows until the user asks for all (#748).
        const capped = capResults(results, RESULT_LIMIT, this.#showAll);
        context['resultsTruncated'] = capped.truncated;
        context['resultsShown'] = capped.shown.length;
        context['groupedResults'] = this._groupResults([...capped.shown]);

        // Add armour-specific filters if filtering armour
        const hasArmour = results.some((r) => r.type === 'armour');
        if (hasArmour) {
            /* eslint-disable-next-line no-restricted-syntax -- boundary: CONFIG.wh40k is set dynamically at runtime; no typed schema */
            context['armourTypes'] = (CONFIG.wh40k as unknown as Record<string, unknown> | undefined)?.['armourTypes'] ?? {};
            context['hasArmourFilters'] = true;
        }

        // Add armour modification filters if filtering armour mods
        const hasArmourMods = results.some((r) => r.type === 'armourModification');
        if (hasArmourMods) {
            context['hasArmourModFilters'] = true;
            /* eslint-disable-next-line no-restricted-syntax -- boundary: CONFIG.wh40k is set dynamically at runtime; no typed schema */
            context['armourTypesForMods'] = (CONFIG.wh40k as unknown as Record<string, unknown> | undefined)?.['armourTypes'] ?? {};
        }

        return context;
    }

    /* -------------------------------------------- */
    /*  Event Listeners                             */
    /* -------------------------------------------- */

    /** @inheritDoc */
    override async _onRender(context: HandlebarsContext, options: ApplicationV2Config.RenderOptions): Promise<void> {
        await super._onRender(context, options);

        // Set up event listeners. The controls are found by their hooks: the template's
        // move to Tailwind dropped the old `.search-input` / `.filter-*` / `.compendium-item`
        // classes, so none of these listeners attached and every filter was dead (#658).
        const search = this.element.querySelector<HTMLInputElement>('[data-wh40k-hook="cb-search"]');
        search?.addEventListener('input', (e) => this._onSearch(e as InputEvent));
        if (this.#refocusSearch && search !== null) {
            this.#refocusSearch = false;
            search.focus();
            search.setSelectionRange(search.value.length, search.value.length);
        }
        this.element.querySelector<HTMLSelectElement>('[data-wh40k-hook="cb-filter-source"]')?.addEventListener('change', (e) => this._onFilterSource(e));
        this.element.querySelector<HTMLSelectElement>('[data-wh40k-hook="cb-filter-category"]')?.addEventListener('change', (e) => this._onFilterCategory(e));
        this.element.querySelector<HTMLSelectElement>('[data-wh40k-hook="cb-group-by"]')?.addEventListener('change', (e) => this._onGroupBy(e));

        // Armour-specific filters
        this.element
            .querySelector<HTMLSelectElement>('[data-wh40k-hook="cb-filter-armour-type"]')
            ?.addEventListener('change', (e) => this._onFilterArmourType(e));
        this.element.querySelector<HTMLInputElement>('[data-wh40k-hook="cb-filter-min-ap"]')?.addEventListener('input', (e) => this._onFilterMinAP(e));
        this.element.querySelector<HTMLSelectElement>('[data-wh40k-hook="cb-filter-coverage"]')?.addEventListener('change', (e) => this._onFilterCoverage(e));

        // Armour modification filters
        this.element.querySelector<HTMLSelectElement>('[data-wh40k-hook="cb-filter-mod-type"]')?.addEventListener('change', (e) => this._onFilterModType(e));
        this.element
            .querySelector<HTMLInputElement>('[data-wh40k-hook="cb-filter-has-modifiers"]')
            ?.addEventListener('change', (e) => this._onFilterHasModifiers(e));
        this.element
            .querySelector<HTMLInputElement>('[data-wh40k-hook="cb-filter-has-properties"]')
            ?.addEventListener('change', (e) => this._onFilterHasProperties(e));

        // Drag and click on a result row: one delegated listener each on the window,
        // which outlives re-renders, so they attach once (#748).
        if (!this.#rowListeners) {
            this.#rowListeners = true;
            this.element.addEventListener('dragstart', (event) => this._onDragStart(event));
            this.element.addEventListener('click', (event) => {
                const row = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-wh40k-hook="cb-item"]');
                if (row !== null && row !== undefined) void this._openRow(event, row);
            });
        }
    }

    /** Set once the delegated row listeners are on the window element. */
    #rowListeners = false;

    /* -------------------------------------------- */
    /*  Data Methods                                */
    /* -------------------------------------------- */

    /** Every pack's rows, read once per open through one index request per pack (#748). */
    async _rows(): Promise<BrowserRow[]> {
        if (this.#rows === null) {
            const itemPacks = new Set(game.packs.filter((pack) => pack.documentName === 'Item').map((pack) => pack.metadata.id));
            this.#rows = queryItemIndex<BrowserRow>(BROWSER_INDEX_FIELDS, (indexEntry, pack) => {
                const entry = indexEntry as BrowserIndexEntry;
                return {
                    entry,
                    pack,
                    isItem: itemPacks.has(pack.metadata.id),
                    sourceLabel: this._getEntrySource(entry, pack.metadata),
                    categoryLabel: this._getEntryCategory(entry),
                };
            });
        }
        return this.#rows;
    }

    /** The rows read on this open; filters and searches only re-read them. */
    #rows: Promise<BrowserRow[]> | null = null;

    /** Set by "Show all": the result list renders every row. */
    #showAll = false;

    /** The Item packs' source books, for the source filter. */
    async _getSources(): Promise<string[]> {
        const rows = await this._rows();
        return distinctLabels(
            rows.filter((row) => row.isItem),
            (row) => row.sourceLabel,
        );
    }

    /** The Item packs' categories, for the category filter. */
    async _getCategories(): Promise<string[]> {
        const rows = await this._rows();
        return distinctLabels(
            rows.filter((row) => row.isItem),
            (row) => row.categoryLabel,
        );
    }

    async _getFilteredResults(): Promise<BrowserResult[]> {
        const rows = await this._rows();
        const results: BrowserResult[] = [];
        for (const row of rows) {
            const e = row.entry;
            if (!this._passesFilters(e, row.pack)) continue;
            const result: BrowserResult = {
                ...e,
                pack: row.pack.metadata.label,
                packId: row.pack.metadata.id,
                sourceLabel: row.sourceLabel,
                categoryLabel: row.categoryLabel,
                uuid: `Compendium.${row.pack.metadata.id}.${e._id}`,
            };
            if (e.type === 'armour' && e.system) result.armourData = this._prepareArmourData(e.system);
            if (e.type === 'armourModification' && e.system) result.armourModData = this._prepareArmourModData(e.system);
            if (e.type === 'weaponQuality' && e.system) result.qualityData = this._prepareQualityData(e.system);
            results.push(result);
        }
        results.sort((a, b) => a.name.localeCompare(b.name));
        return results;
    }

    /**
     * Prepare armour-specific display data.
     * @param {object} system  The armour system data
     * @returns {object}       Prepared armour data
     */
    /* eslint-disable no-restricted-syntax -- boundary: system is a compendium payload; armourPoints/coverage/type are raw untyped values */
    _prepareArmourData(system: Record<string, unknown>): Record<string, unknown> {
        const ap = (system['armourPoints'] ?? {}) as Record<string, number>;
        const coverage = normalizeCoverage(system['coverage']);

        // Calculate AP summary
        const locations = HIT_LOCATION_IDS;
        const values = locations.map((loc) => ap[loc] || 0);
        const allSame = values.every((v) => v === values[0]);

        let apSummary: string;
        if (allSame && (coverage.includes('all') || coverage.length === 6)) {
            apSummary = game.i18n.format('WH40K.ArmourSilhouette.AllLocationsAp', { ap: String(values[0]) });
        } else {
            const nonZero = locations.filter((loc) => (ap[loc] || 0) > 0);
            if (nonZero.length <= 3) {
                apSummary = nonZero.map((loc) => `${hitLocationAbbreviation(loc)}:${ap[loc]}`).join(' ');
            } else {
                apSummary = game.i18n.format('WH40K.ArmourSilhouette.ApRange', { min: String(Math.min(...values)), max: String(Math.max(...values)) });
            }
        }

        // Calculate coverage icons
        let coverageIcons: string;
        if (coverage.includes('all')) {
            coverageIcons = '●●●●●●';
        } else {
            const icons: string[] = [];
            icons.push(coverage.includes('head') ? '●' : '○');
            icons.push(coverage.includes('body') ? '●' : '○');
            icons.push(coverage.includes('leftArm') || coverage.includes('rightArm') ? '●' : '○');
            icons.push(coverage.includes('leftLeg') || coverage.includes('rightLeg') ? '●' : '○');
            coverageIcons = icons.join('');
        }

        // Get type label — system.type is unknown, coerce to string safely
        const typeKey = (typeof system['type'] === 'string' ? system['type'] : 'flak')
            .split('-')
            .map((s: string) => s.capitalize())
            .join('');
        const typeLabel = game.i18n.localize(`WH40K.ArmourType.${typeKey}`);

        return {
            type: system['type'],
            typeLabel,
            apSummary,
            coverageIcons,
            maxAP: Math.max(...values),
            minAP: Math.min(...values),
            maxAgility: system['maxAgility'],
            properties: system['properties'] ?? [],
        };
    }
    /* eslint-enable no-restricted-syntax */

    /**
     * Prepare armour modification-specific display data.
     * @param {object} system  The armour modification system data
     * @returns {object}       Prepared armour mod data
     */
    /* eslint-disable no-restricted-syntax -- boundary: system is a compendium payload; restrictions/modifiers/CONFIG.wh40k are dynamically typed at runtime */
    _prepareArmourModData(system: Record<string, unknown>): Record<string, unknown> {
        const restrictions = (system['restrictions'] ?? {}) as { armourTypes?: string[] };
        const modifiers = (system['modifiers'] ?? {}) as { armourPoints?: number; maxAgility?: number; weight?: number };

        // Restriction summary
        const armourTypes = restrictions.armourTypes ?? [];
        let restrictionLabel = game.i18n.localize('WH40K.Modification.AnyArmour');
        if (armourTypes.length > 0 && !armourTypes.includes('any')) {
            interface ArmourTypeConfig {
                label: string;
            }
            const wh40kArmourTypes = (CONFIG.wh40k as unknown as Record<string, Record<string, ArmourTypeConfig>> | undefined)?.['armourTypes'];
            const labels = armourTypes.map((type: string) => {
                const config = wh40kArmourTypes?.[type];
                return config !== undefined ? game.i18n.localize(config.label) : type;
            });
            restrictionLabel = labels.join(', ');
        }

        // Modifier badges
        const modifierBadges = [];
        if (modifiers.armourPoints !== undefined && modifiers.armourPoints !== 0) {
            modifierBadges.push({
                type: 'ap',
                label: `${game.i18n.localize('WH40K.Armour.AP')} ${formatSigned(modifiers.armourPoints)}`,
                positive: modifiers.armourPoints > 0,
            });
        }
        if (modifiers.maxAgility !== undefined && modifiers.maxAgility !== 0) {
            modifierBadges.push({
                type: 'agility',
                label: `${game.i18n.localize('WH40K.Characteristic.Abbr.Agility')} ${formatSigned(modifiers.maxAgility)}`,
                positive: modifiers.maxAgility > 0,
            });
        }
        if (modifiers.weight !== undefined && modifiers.weight !== 0) {
            modifierBadges.push({
                type: 'weight',
                label: `${formatSigned(modifiers.weight)}${game.i18n.localize('WH40K.Common.Kilograms')}`,
                positive: modifiers.weight <= 0, // Lighter is better
            });
        }

        // Properties summary
        const addedCount = (system['addedProperties'] as unknown[] | undefined)?.length ?? 0;
        const removedCount = (system['removedProperties'] as unknown[] | undefined)?.length ?? 0;
        let propertiesSummary = '';
        if (addedCount > 0 || removedCount > 0) {
            const parts: string[] = [];
            if (addedCount > 0) parts.push(`+${addedCount}`);
            if (removedCount > 0) parts.push(`-${removedCount}`);
            propertiesSummary = `${parts.join(' ')} props`;
        }

        return {
            restrictionLabel,
            modifierBadges,
            propertiesSummary,
            hasModifiers: modifierBadges.length > 0,
            hasProperties: addedCount + removedCount > 0,
        };
    }
    /* eslint-enable no-restricted-syntax */

    /**
     * Prepare weapon quality display data.
     * @param {object} system  The weapon quality system data
     * @returns {object}       Prepared quality data
     */
    /* eslint-disable no-restricted-syntax -- boundary: system is a compendium payload; CONFIG.wh40k is set at runtime; all field accesses are via index */
    _prepareQualityData(system: Record<string, unknown>): Record<string, unknown> {
        interface QualityDef {
            label: string;
            description: string;
            hasLevel?: boolean;
        }
        interface WH40KConfigShape {
            getQualityDefinition?: (identifier: string) => QualityDef | null;
            armourTypes?: Record<string, { label: string }>;
        }
        // Access CONFIG.wh40k (set during init hook)
        const wh40kConfig = CONFIG.wh40k as unknown as WH40KConfigShape | undefined;

        if (wh40kConfig === undefined) {
            console.warn('WH40K | CONFIG.wh40k not available in compendium browser');
            return {
                identifier: system['identifier'] ?? '',
                label: system['name'] ?? game.i18n.localize('WH40K.CompendiumBrowser.UnknownQuality'),
                description: '',
            };
        }

        // Try to get quality definition from CONFIG
        const identifier = typeof system['identifier'] === 'string' ? system['identifier'] : '';
        const def: QualityDef | null = wh40kConfig.getQualityDefinition?.(identifier) ?? null;

        // Get localized label
        let label: unknown;
        if (def !== null) {
            label = game.i18n.localize(def.label);
        } else {
            // Fallback to system name
            label = system['name'] ?? game.i18n.localize('WH40K.CompendiumBrowser.UnknownQuality');
        }

        // Get description (truncated for browser display)
        let description: string;
        if (def !== null) {
            description = game.i18n.localize(def.description);
        } else if (typeof system['effect'] === 'string' && system['effect'] !== '') {
            // Legacy: system.effect might be HTML or page number
            const effectStr = system['effect'];
            if (!effectStr.match(/^\d+$/)) {
                description = effectStr.replace(/<[^>]*>/g, ''); // Strip HTML
            } else {
                description = game.i18n.format('WH40K.CompendiumBrowser.SeeRulebookPage', { page: effectStr });
            }
        } else {
            description = game.i18n.localize('WH40K.CompendiumBrowser.NoDescription');
        }

        // Truncate description for list view
        const maxLength = 120;
        if (description.length > maxLength) {
            description = `${description.substring(0, maxLength)}...`;
        }

        // Check if quality has level parameter
        const hasLevel = def?.hasLevel === true || system['hasLevel'] === true;
        const level = system['level'] ?? null;

        return {
            identifier,
            label,
            description,
            hasLevel,
            level,
            effectText: system['effect'],
        };
    }
    /* eslint-enable no-restricted-syntax */

    // eslint-disable-next-line no-restricted-syntax -- boundary: groupBy options are plain UI data; Record<string,unknown> is the shape consumed by the template
    _getGroupByOptions(): Record<string, unknown>[] {
        return [
            { value: 'source', label: game.i18n.localize('WH40K.Common.Source') },
            { value: 'category', label: game.i18n.localize('WH40K.CompendiumBrowser.Category') },
            { value: 'type', label: game.i18n.localize('WH40K.Common.Type') },
            { value: 'pack', label: game.i18n.localize('WH40K.CompendiumBrowser.Pack') },
        ];
    }

    _groupResults(results: BrowserResult[]): { label: string; items: BrowserResult[] }[] {
        const groups = new Map<string, BrowserResult[]>();
        for (const entry of results) {
            const label = this._getGroupLabel(entry);
            if (!groups.has(label)) {
                groups.set(label, []);
            }
            const groupItems = groups.get(label);
            if (groupItems !== undefined) groupItems.push(entry);
        }

        return Array.from(groups.entries())
            .sort(([labelA], [labelB]) => labelA.localeCompare(labelB))
            .map(([label, items]) => ({ label, items }));
    }

    _getGroupLabel(entry: BrowserResult): string {
        const groupBy = this._filters.groupBy;
        if (groupBy === 'pack') return entry.pack !== '' ? entry.pack : game.i18n.localize('WH40K.CompendiumBrowser.UnknownPack');
        if (groupBy === 'type') return entry.type !== undefined && entry.type !== '' ? entry.type : game.i18n.localize('WH40K.CompendiumBrowser.UnknownType');
        if (groupBy === 'category') return entry.categoryLabel !== '' ? entry.categoryLabel : game.i18n.localize('WH40K.CompendiumBrowser.Uncategorized');
        return entry.sourceLabel !== '' ? entry.sourceLabel : game.i18n.localize('WH40K.CompendiumBrowser.UnknownSource');
    }

    /* eslint-disable no-restricted-syntax -- boundary: entry.system and entry.flags are Foundry compendium index payloads with no typed schema */
    /** The entry's source book, from the per-line `system.source` the packs store (#658). */
    _getEntrySource(entry: CompendiumIndexEntry & { system?: Record<string, unknown> }, pack: PackMetadataLike): string {
        return indexEntrySourceBook(entry.system?.['source'], packLine(pack));
    }

    _getEntryCategory(entry: CompendiumIndexEntry & { system?: Record<string, unknown>; flags?: Record<string, unknown> }): string {
        const category = entry.system?.['category'];
        if (typeof category === 'string' && category !== '') return category;
        const flags = entry.flags as Record<string, Record<string, unknown>> | undefined;
        if (flags?.['rt']?.['kind'] !== undefined) {
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: flags['wh40k'] may be absent at runtime
            const kind = flags['wh40k']?.['kind'];
            return typeof kind === 'string' ? kind : '';
        }
        const skillType = entry.system?.['skillType'];
        if (entry.type === 'skill' && typeof skillType === 'string' && skillType !== '') {
            return skillType;
        }
        return '';
    }
    /* eslint-enable no-restricted-syntax */

    /* eslint-disable no-restricted-syntax -- boundary: entry.system is a compendium payload; _passesFilters operates on raw index data */
    // eslint-disable-next-line complexity -- filter method is inherently branchy: each filter type adds 2–4 branches; extracting sub-methods would scatter the guard logic
    _passesFilters(
        entry: CompendiumIndexEntry & { system?: Record<string, unknown>; flags?: Record<string, unknown> },
        pack: { readonly metadata: PackMetadataLike },
    ): boolean {
        // Search filter
        if (this._filters.search !== '') {
            const searchLower = this._filters.search.toLowerCase();
            if (!entry.name.toLowerCase().includes(searchLower)) return false;
        }

        // Source filter
        if (this._filters.source !== 'all') {
            if (this._getEntrySource(entry, pack.metadata) !== this._filters.source) return false;
        }

        // Category filter
        if (this._filters.category !== 'all') {
            if (this._getEntryCategory(entry) !== this._filters.category) return false;
        }

        // Armour-specific filters
        if (entry.type === 'armour' && entry.system !== undefined) {
            // Armour type filter
            if (this._filters.armourType !== undefined && this._filters.armourType !== 'all') {
                if (entry.system['type'] !== this._filters.armourType) return false;
            }

            // Minimum AP filter
            if (this._filters.minAP !== undefined && this._filters.minAP > 0) {
                const ap = (entry.system['armourPoints'] ?? {}) as Record<string, number>;
                const maxAP = Math.max(ap['head'] || 0, ap['body'] || 0, ap['leftArm'] || 0, ap['rightArm'] || 0, ap['leftLeg'] || 0, ap['rightLeg'] || 0);
                if (maxAP < this._filters.minAP) return false;
            }

            // Coverage filter
            if (this._filters.coverage !== undefined && this._filters.coverage !== 'all') {
                const coverage = normalizeCoverage(entry.system['coverage']);
                if (this._filters.coverage === 'full') {
                    if (!coverage.includes('all')) return false;
                } else if (this._filters.coverage === 'partial') {
                    if (coverage.includes('all')) return false;
                }
            }
        }

        // Armour modification filters
        if (entry.type === 'armourModification' && entry.system !== undefined) {
            // Filter by applicable armour type
            if (this._filters.modType !== undefined && this._filters.modType !== 'all') {
                const restrictions = (entry.system['restrictions'] ?? {}) as { armourTypes?: string[] };
                const types = restrictions.armourTypes ?? [];
                if (!types.includes('any') && !types.includes(this._filters.modType)) {
                    return false;
                }
            }

            // Filter by has modifiers
            if (this._filters.hasModifiers === true) {
                const mods = (entry.system['modifiers'] ?? {}) as { armourPoints?: number; maxAgility?: number; weight?: number };
                const hasAny =
                    (mods.armourPoints !== undefined && mods.armourPoints !== 0) ||
                    (mods.maxAgility !== undefined && mods.maxAgility !== 0) ||
                    (mods.weight !== undefined && mods.weight !== 0);
                if (!hasAny) return false;
            }

            // Filter by has properties
            if (this._filters.hasProperties === true) {
                const added = (entry.system['addedProperties'] as unknown[] | undefined)?.length ?? 0;
                const removed = (entry.system['removedProperties'] as unknown[] | undefined)?.length ?? 0;
                if (added === 0 && removed === 0) return false;
            }
        }

        return true;
    }
    /* eslint-enable no-restricted-syntax */

    /* -------------------------------------------- */
    /*  Instance Event Handlers                     */
    /* -------------------------------------------- */

    _onSearch(event: InputEvent): void {
        this._filters.search = (event.target as HTMLInputElement).value;
        // The re-render waits for a pause in the typing (#748) and keeps typing in the box.
        this.#refocusSearch = true;
        this.#renderAfterTyping();
    }

    /** Re-render once the typing pauses: each keystroke resets the wait (#748). */
    #renderAfterTyping(): void {
        if (this.#typingTimer !== undefined) clearTimeout(this.#typingTimer);
        this.#typingTimer = setTimeout(() => {
            this.#typingTimer = undefined;
            void this.render();
        }, SEARCH_DEBOUNCE_MS);
    }

    /** The pending re-render while the user types. */
    #typingTimer: ReturnType<typeof setTimeout> | undefined = undefined;

    /** Set by a search keystroke so the re-render hands focus back to the search box. */
    #refocusSearch = false;

    _onFilterSource(event: Event): void {
        this._filters.source = (event.target as HTMLSelectElement).value;
        void this.render();
    }

    _onFilterCategory(event: Event): void {
        this._filters.category = (event.target as HTMLSelectElement).value;
        void this.render();
    }

    _onGroupBy(event: Event): void {
        this._filters.groupBy = (event.target as HTMLSelectElement).value;
        void this.render();
    }

    _onFilterArmourType(event: Event): void {
        this._filters.armourType = (event.target as HTMLSelectElement).value;
        void this.render();
    }

    _onFilterMinAP(event: Event): void {
        this._filters.minAP = parseInt((event.target as HTMLInputElement).value, 10) || 0;
        void this.render();
    }

    _onFilterCoverage(event: Event): void {
        this._filters.coverage = (event.target as HTMLSelectElement).value;
        void this.render();
    }

    _onFilterModType(event: Event): void {
        this._filters.modType = (event.target as HTMLSelectElement).value;
        void this.render();
    }

    _onFilterHasModifiers(event: Event): void {
        this._filters.hasModifiers = (event.target as HTMLInputElement).checked;
        void this.render();
    }

    _onFilterHasProperties(event: Event): void {
        this._filters.hasProperties = (event.target as HTMLInputElement).checked;
        void this.render();
    }

    async _onItemClick(event: PointerEvent): Promise<void> {
        await this._openRow(event, event.currentTarget as HTMLElement);
    }

    /** Open the document a result row names. */
    async _openRow(event: Event, row: HTMLElement): Promise<void> {
        event.preventDefault();
        const uuid = row.dataset['uuid'];
        if (uuid === undefined) return;
        const doc = await fromUuid(uuid);
        // eslint-disable-next-line no-restricted-syntax -- boundary: fromUuid returns Document with untyped sheet; FoundryDocWithSheet is the minimal local interface
        if (doc !== null) (doc as unknown as FoundryDocWithSheet).sheet.render(true);
    }

    _onDragStart(event: DragEvent): void {
        const uuid = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-wh40k-hook="cb-item"]')?.dataset['uuid'];
        if (uuid === undefined || event.dataTransfer === null) return;
        event.dataTransfer.setData(
            'text/plain',
            JSON.stringify({
                type: 'Item',
                uuid: uuid,
            }),
        );
    }

    /* -------------------------------------------- */
    /*  Static Action Handlers                      */
    /* -------------------------------------------- */

    /**
     * Handle clearing all filters.
     * @this {RTCompendiumBrowser}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static #clearFilters(this: RTCompendiumBrowser, _event: Event, _target: HTMLElement): void {
        this._filters = { type: 'all', search: '', source: 'all', category: 'all', groupBy: 'source' };
        void this.render();
    }

    /** Render every result row, past the row budget (#748). */
    static #showAllResults(this: RTCompendiumBrowser, _event: Event, _target: HTMLElement): void {
        this.#showAll = true;
        void this.render();
    }

    /**
     * Handle opening an item from the browser.
     * @this {RTCompendiumBrowser}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static async #openItem(_event: Event, target: HTMLElement): Promise<void> {
        const uuid = target.dataset['uuid'];
        if (uuid === undefined) return;
        const doc = await fromUuid(uuid);
        // eslint-disable-next-line no-restricted-syntax -- boundary: fromUuid returns Document with untyped sheet; FoundryDocWithSheet is the minimal local interface
        if (doc !== null) (doc as unknown as FoundryDocWithSheet).sheet.render(true);
    }

    /* -------------------------------------------- */
    /*  Static Methods                              */
    /* -------------------------------------------- */

    /**
     * Open a new compendium browser instance.
     * @param {object} options  Options to pass to the browser.
     * @returns {RTCompendiumBrowser}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: open() accepts an untyped options bag passed directly to the ApplicationV2 constructor
    static open(options: Record<string, unknown> = {}): RTCompendiumBrowser {
        const browser = new RTCompendiumBrowser(options);
        void browser.render({ force: true });
        return browser;
    }
}
