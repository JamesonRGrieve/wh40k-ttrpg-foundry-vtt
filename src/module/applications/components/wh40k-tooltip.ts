/**
 * @file TooltipsWH40K - Rich tooltip system for WH40K RPG
 * Based on dnd5e's Tooltips5e pattern - uses Foundry's native TooltipManager
 * with MutationObserver to provide rich tooltip content.
 */

import { SystemConfigRegistry } from '../../config/game-systems/index.ts';
import type { WH40KBaseActor } from '../../documents/base-actor.ts';
import type { WH40KItem } from '../../documents/item.ts';
import { hitLocationLabel } from '../../rules/hit-locations.ts';
import { ORIGIN_PATH_SOURCE_TYPE } from '../../rules/origin-characteristics.ts';
import { untrainedSkillBase } from '../../rules/untrained-skill.ts';
import type { WH40KArmourLocation, WH40KCharacteristic, WH40KSkill } from '../../types/global.d.ts';
import { capitalize, formatSigned } from '../../utils/format.ts';
import { inferActiveGameLine, materializeItemVariants, normalizeGameLineKey } from '../../utils/item-variant-utils.ts';
import { packLineFlags, skillReferencePack } from '../../utils/line-packs.ts';
import { readPackIndex } from '../../utils/pack-index.ts';
import { parseQualityLevel } from '../../utils/quality-id.ts';
import { type ActivatableTooltipManager, activateRichTooltips, makeRichTooltipsFocusable } from './tooltip-activation.ts';

/** A reference skills pack's index row, as the tooltip cache reads it (`pack-index.ts`). */
interface SkillIndexRow {
    name?: string;
    system?: Record<string, string | boolean | string[] | object | null>;
}

/** The tooltip fields of a skill, after its per-line values resolve. */
interface SkillTooltipSource {
    descriptor?: string;
    uses?: string;
    useTime?: string;
    isBasic?: boolean;
    aptitudes?: string[];
}

/** Minimal typed interface for the Foundry tooltip manager. */
interface TooltipManager extends ActivatableTooltipManager {
    element: (HTMLElement & { dataset: DOMStringMap }) | null;
    _setAnchor?: (direction: string) => void;
}

/** Skill rank definition from system config. */
interface SkillRank {
    level: number;
    key: string;
    tooltip: string;
    bonus: number;
}

function localize(key: string): string {
    return game.i18n.localize(key);
}

/**
 * Whether a line's untrained tests take the flat penalty rather than halving the
 * characteristic: the line config's `usesAptitudes`, the same flag the data
 * models read (#710). A line that cannot be resolved (no actor, no id on the
 * payload) reads as the DH2 family default, the flat penalty.
 */
function usesAptitudesFor(gameSystem: string | null | undefined): boolean {
    if (gameSystem == null) return true;
    return SystemConfigRegistry.getOrNull(gameSystem)?.usesAptitudes ?? true;
}

/**
 * Flatten a skill name/key to the separator-free lowercase form used as the
 * skill-description cache key. Both the populate side (compendium entry names)
 * and the lookup side must agree, so the transform lives in one place (#279).
 */
function normalizeSkillCacheKey(name: string): string {
    return name.toLowerCase().replace(/\s+/g, '').replace(/-/g, '');
}

/* -------------------------------------------- */
/*  Tooltip HTML builder helpers (#277)         */
/* -------------------------------------------- */

/** Tooltip header — title plus an optional total badge. */
function tipHeader(title: string, total?: number | string): string {
    const totalHtml = total !== undefined ? `<div class="wh40k-tooltip__total">${total}</div>` : '';
    return `<div class="wh40k-tooltip__header"><h4 class="wh40k-tooltip__title">${title}</h4>${totalHtml}</div>`;
}

/** A horizontal divider between tooltip sections. */
function tipDivider(): string {
    return `<div class="wh40k-tooltip__divider"></div>`;
}

/** A padded breakdown section holding label/value lines; a line outside one has no padding. */
function tipBreakdown(lines: string): string {
    return `<div class="wh40k-tooltip__breakdown">${lines}</div>`;
}

/** A single label/value breakdown line; `extraClass` appends a modifier class (e.g. `wh40k-tooltip__line--modifier`). */
function tipLine(label: string, value: string | number, extraClass = ''): string {
    const cls = extraClass !== '' ? ` ${extraClass}` : '';
    return `<div class="wh40k-tooltip__line${cls}"><span class="wh40k-tooltip__label">${label}</span><span class="wh40k-tooltip__value">${value}</span></div>`;
}

/**
 * Source name/value rows for a sources block (values signed). A long name wraps
 * rather than running into its value: the row keeps a gap, and the value never
 * shrinks (#691).
 */
function tipSourceRows(sources: readonly TooltipModifierSource[]): string {
    return sources
        .map(
            (s) =>
                `<div class="wh40k-tooltip__source tw-gap-3"><span class="wh40k-tooltip__source-name tw-min-w-0 tw-break-words">${
                    s.name
                }</span><span class="wh40k-tooltip__source-value tw-shrink-0 tw-whitespace-nowrap">${s.display ?? formatSigned(s.value)}</span></div>`,
        )
        .join('');
}

/** A sources block (preceded by a divider) with an optional title; empty string when there are no sources. */
function tipSourceList(sources: readonly TooltipModifierSource[], title?: string): string {
    if (sources.length === 0) return '';
    const titleHtml = title !== undefined ? `<div class="wh40k-tooltip__sources-title">${title}</div>` : '';
    return `${tipDivider()}<div class="wh40k-tooltip__sources">${titleHtml}${tipSourceRows(sources)}</div>`;
}

/** Source modifier entry for tooltip breakdown. */
interface TooltipModifierSource {
    name: string;
    value: number;
    /** Shown instead of the signed value when the component is not a number. */
    display?: string;
}

/** Quality definition from config. */
interface QualityDefinition {
    label: string;
    description: string;
    hasLevel?: boolean;
    category?: string;
    mechanicalEffect?: boolean;
    source?: string | null;
}

/* -------------------------------------------- */
/*  Tooltip Payload Types                       */
/* -------------------------------------------- */

/** Shared cached skill info shape pulled from the compendium index. */
interface CachedSkillInfo {
    name: string | undefined;
    descriptor: string;
    uses: string;
    useTime: string;
    isBasic: boolean;
    aptitudes: string[];
}

/** Discriminated payloads serialised through `data-wh40k-tooltip-data`. */
interface CharacteristicTooltipPayload {
    name?: string;
    label?: string;
    base?: number;
    advance?: number;
    modifier?: number;
    unnatural?: number;
    total?: number;
    bonus?: number;
    sources?: TooltipModifierSource[];
    /** Origin modifiers already written into the base (#793): listed, never added. */
    baseSources?: TooltipModifierSource[];
}

/** A characteristic's modifier source: the actor's provenance entries carry `name` and `type`, older callers `source`. */
export interface CharacteristicSourceInput {
    name?: string;
    source?: string;
    type?: string;
    value: number;
}

interface SkillTooltipPayload {
    name?: string | undefined;
    label?: string | undefined;
    /** Owning actor's game-system id, used to pick the untrained-base rule (aptitude lines −20, career lines ÷2). */
    gameSystem?: string | undefined;
    baseValue?: number | undefined;
    basic?: boolean | undefined;
    trainingBonus?: number | undefined;
    actorUuid?: string | undefined;
    characteristic?: string | undefined;
    charValue?: number | undefined;
    trained?: boolean | undefined;
    plus10?: boolean | undefined;
    plus20?: boolean | undefined;
    plus30?: boolean | undefined;
    current?: number | undefined;
    bonus?: number | undefined;
}

interface ArmorTooltipPayload {
    location?: string;
    total?: number;
    toughnessBonus?: number;
    traitBonus?: number;
    armorValue?: number;
    equipped?: Array<{ img: string; name: string; ap?: number }>;
}

interface WeaponTooltipPayload {
    name?: string;
    damage?: string;
    penetration?: number;
    range?: string;
    rof?: string;
    qualities?: string[];
}

interface ModifierTooltipPayload {
    title?: string;
    sources?: TooltipModifierSource[];
}

interface QualityTooltipPayload {
    label?: string;
    description?: string;
    level?: number | null;
    hasLevel?: boolean;
    category?: string;
    mechanicalEffect?: boolean;
    source?: string | null;
}

interface GenericTooltipPayload {
    title?: string;
    content?: string;
}

/** Union of all known tooltip payloads. */
type TooltipPayload =
    | CharacteristicTooltipPayload
    | SkillTooltipPayload
    | ArmorTooltipPayload
    | WeaponTooltipPayload
    | ModifierTooltipPayload
    | QualityTooltipPayload
    | GenericTooltipPayload;

/** Result returned by a doc's `richTooltip()` (when present). */
interface RichTooltipResult {
    content?: string;
    classes?: string[];
}

/** Optional surface for documents that publish their own rich tooltip body. */
interface RichTooltipProducer {
    richTooltip?: () => Promise<RichTooltipResult>;
}

/** game.wh40k.tooltips shape — just the lookup we use here. */
interface SkillDescriptionLookup {
    getSkillDescription?: (key: string) => CachedSkillInfo | null;
}

/** Foundry CONFIG bag — the system's `wh40k` namespace (attached at init in
 *  hooks-manager) exposes the weapon-quality lookup the quality tooltip uses.
 *  Previously read `CONFIG.ROGUE_TRADER`, which is never assigned, so quality
 *  tooltips rendered empty (#403). */
interface WH40KConfigBag {
    wh40k?: {
        getQualityDefinition?: (id: string) => QualityDefinition | null;
    };
}

function getTooltipManager(): TooltipManager {
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry `game.tooltip` runtime singleton is not surfaced on the v13 type for `game`.
    return (game as unknown as { tooltip: TooltipManager }).tooltip;
}

function getQualityConfig(): WH40KConfigBag['wh40k'] {
    // eslint-disable-next-line no-restricted-syntax -- boundary: CONFIG is Foundry's untyped runtime bag; the system's wh40k namespace is attached after init.
    return (CONFIG as unknown as WH40KConfigBag).wh40k;
}

function getSkillDescriptionLookup(): SkillDescriptionLookup | undefined {
    // eslint-disable-next-line no-restricted-syntax -- boundary: game.wh40k is the system's own namespace, attached after init; types are erased at the boundary.
    const wh40k = (game as { wh40k?: { tooltips?: unknown } }).wh40k;
    return wh40k?.tooltips as SkillDescriptionLookup | undefined;
}

// eslint-disable-next-line no-restricted-syntax -- boundary: accepts heterogeneous doc / DataModel surfaces to extract an optional richTooltip(); type-erasing the parameter is the safest reading.
function getRichTooltipProducer(value: unknown): RichTooltipProducer {
    return value as RichTooltipProducer;
}

/**
 * A class responsible for orchestrating rich tooltips in the WH40K RPG system.
 */
export class TooltipsWH40K {
    #observer: MutationObserver | undefined;
    #tooltip: HTMLElement | null = null;
    readonly #skillDescriptions = new Map<string, CachedSkillInfo>();

    get tooltip(): HTMLElement | null {
        return this.#tooltip;
    }

    get skillDescriptions(): Map<string, CachedSkillInfo> {
        return this.#skillDescriptions;
    }

    async initialize(): Promise<void> {
        this.#tooltip = document.getElementById('tooltip');
        if (this.#tooltip === null) {
            console.warn('WH40K Tooltips | Could not find #tooltip element');
            return;
        }
        this.observe();
        // Rich tooltips open on hover and keyboard focus, and every one is reachable by Tab (#692).
        activateRichTooltips(document, getTooltipManager);
        makeRichTooltipsFocusable(document.body);
        Hooks.on('renderApplicationV2', (_app: foundry.applications.api.ApplicationV2.Any, element: HTMLElement) => {
            makeRichTooltipsFocusable(element);
        });
        Hooks.on('renderChatMessageHTML', (_message: ChatMessage, html: HTMLElement) => {
            makeRichTooltipsFocusable(html);
        });
        await this._loadSkillDescriptions();
    }

    /**
     * Cache the reference skills pack's descriptions for the skill tooltips. Read
     * from the pack's index, the shared `ready` request (#706), not one document
     * at a time. Index rows are the stored source, so per-line values (`uses` is
     * authored `{ dh2: … }`) resolve to the pack's line here, as the document's
     * own migration would.
     */
    async _loadSkillDescriptions(): Promise<void> {
        try {
            const pack = skillReferencePack(game.packs);
            if (pack === undefined) {
                console.warn('WH40K Tooltips | Could not find skills compendium');
                return;
            }

            const line = normalizeGameLineKey(packLineFlags(pack.metadata)?.line) ?? inferActiveGameLine();
            for (const row of await readPackIndex<SkillIndexRow>(pack)) {
                const name = row.name ?? '';
                const system = materializeItemVariants({ ...row.system }, line) as SkillTooltipSource;
                this.#skillDescriptions.set(normalizeSkillCacheKey(name), {
                    name,
                    descriptor: system.descriptor ?? '',
                    uses: system.uses ?? '',
                    useTime: system.useTime ?? '',
                    isBasic: system.isBasic ?? true,
                    aptitudes: system.aptitudes ?? [],
                });
            }
        } catch (err) {
            console.warn('WH40K Tooltips | Failed to load skill descriptions:', err);
        }
    }

    getSkillDescription(skillKey: string): CachedSkillInfo | null {
        const normalizedKey = normalizeSkillCacheKey(skillKey);
        return this.#skillDescriptions.get(normalizedKey) ?? null;
    }

    observe(): void {
        this.#observer?.disconnect();
        if (this.#tooltip === null) return;

        this.#observer = new MutationObserver(this._onMutation.bind(this));
        this.#observer.observe(this.#tooltip, {
            attributeFilter: ['class'],
            attributeOldValue: true,
        });
    }

    _onMutation(mutationList: MutationRecord[]): void {
        let isActive = false;
        const tooltip = this.#tooltip;
        if (tooltip === null) return;

        for (const { type, attributeName, oldValue } of mutationList) {
            if (type === 'attributes' && attributeName === 'class') {
                const wasActive = oldValue?.includes('active') ?? false;
                const nowActive = tooltip.classList.contains('active');
                if (nowActive && !wasActive) isActive = true;
            }
        }

        if (isActive) void this._onTooltipActivate();
    }

    async _onTooltipActivate(): Promise<void> {
        const tooltipManager = getTooltipManager();
        const element = tooltipManager.element;
        if (element === null) return;

        const tooltipType = element.dataset['wh40kTooltip'];
        const tooltipDataAttr = element.dataset['wh40kTooltipData'];

        if (tooltipType !== undefined && tooltipType !== '' && tooltipDataAttr !== undefined && tooltipDataAttr !== '') {
            try {
                const data = JSON.parse(tooltipDataAttr) as TooltipPayload;
                const content = await this._buildTooltipContent(data, tooltipType);
                if (content !== '' && this.#tooltip !== null) {
                    this.#tooltip.innerHTML = content;
                    // `wh40k-rpg` scopes the content's tw-* utilities: Foundry mounts #tooltip outside every sheet.
                    this.#tooltip.classList.add('wh40k-rpg', 'wh40k-tooltip', `wh40k-tooltip--${tooltipType}`);
                    requestAnimationFrame(() => this._repositionTooltip());
                }
            } catch (err) {
                console.warn('WH40K Tooltips | Failed to parse tooltip data:', err, tooltipDataAttr);
            }
            return;
        }

        if (element.classList.contains('content-link') && element.dataset['uuid'] !== undefined) {
            const doc = await fromUuid(element.dataset['uuid']);
            if (doc !== null) {
                await this._onHoverContentLink(doc as WH40KItem);
            }
        }
    }

    async _onHoverContentLink(doc: WH40KItem): Promise<void> {
        const docWithTooltip = getRichTooltipProducer(doc);
        const sysWithTooltip = getRichTooltipProducer(doc.system);
        const result: RichTooltipResult = await (docWithTooltip.richTooltip?.() ?? sysWithTooltip.richTooltip?.() ?? {});
        const { content, classes } = result;

        if (content === undefined || content === '' || this.#tooltip === null) return;

        this.#tooltip.innerHTML = content;
        this.#tooltip.classList.add('wh40k-tooltip');
        if (classes !== undefined && classes.length > 0) {
            this.#tooltip.classList.add(...classes);
        }

        requestAnimationFrame(() => this._repositionTooltip());
    }

    async _buildTooltipContent(data: TooltipPayload, type: string): Promise<string> {
        if (type === 'characteristic') return this._buildCharacteristicTooltip(data as CharacteristicTooltipPayload);
        if (type === 'skill') return this._buildSkillTooltip(data as SkillTooltipPayload);
        if (type === 'armor' || type === 'armour') return this._buildArmorTooltip(data as ArmorTooltipPayload);
        if (type === 'weapon') return this._buildWeaponTooltip(data as WeaponTooltipPayload);
        if (type === 'modifier') return this._buildModifierTooltip(data as ModifierTooltipPayload);
        if (type === 'quality') return this._buildQualityTooltip(data as QualityTooltipPayload);
        return this._buildGenericTooltip(data as GenericTooltipPayload);
    }

    _buildCharacteristicTooltip(data: CharacteristicTooltipPayload): string {
        const { name, label } = data;
        const base = data.base ?? 0;
        const advance = data.advance ?? 0;
        const modifier = data.modifier ?? 0;
        const unnatural = data.unnatural ?? 1;
        const total = data.total ?? 0;
        const bonus = data.bonus ?? 0;
        const sources = data.sources ?? [];
        const baseSources = data.baseSources ?? [];

        let html = tipHeader(label ?? name ?? '', total);
        html += tipDivider();
        html += `<div class="wh40k-tooltip__breakdown">`;
        html += tipLine(localize('WH40K.Tooltip.Base'), base);
        html += tipLine(
            localize('WH40K.Tooltip.Advances'),
            game.i18n.format('WH40K.Tooltip.AdvancesValue', { advance: String(advance), bonus: String(advance * 5) }),
        );

        if (modifier !== 0) {
            html += tipLine(localize('WH40K.Tooltip.Modifiers'), formatSigned(modifier), 'wh40k-tooltip__line--modifier');
        }

        html += `</div>`;
        html += tipSourceList(baseSources, localize('WH40K.Tooltip.IncludedInBase'));
        html += tipSourceList(sources, localize('WH40K.Tooltip.ModifierSources'));

        html += `
            <div class="wh40k-tooltip__divider"></div>
            <div class="wh40k-tooltip__bonus">
                <span class="wh40k-tooltip__label">${localize('WH40K.Tooltip.Bonus')}</span>
                <span class="wh40k-tooltip__value wh40k-tooltip__value--bonus">${bonus}</span>
                <span class="wh40k-tooltip__bonus-calc">(${Math.floor(total / 10)}${unnatural > 1 ? ` × ${unnatural}` : ''})</span>
            </div>
            <div class="wh40k-tooltip__hint">
                <i class="fas fa-mouse-pointer"></i>
                ${localize('WH40K.Tooltip.ClickCharacteristicToRoll')}
            </div>
        `;

        return html;
    }

    // eslint-disable-next-line complexity -- single-function builder mixes config lookups, actor-derived overrides, and template-rank fallbacks; splitting them would obscure flow.
    async _buildSkillTooltip(data: SkillTooltipPayload): Promise<string> {
        const name = data.name ?? '';
        const { label } = data;
        const { baseValue } = data;
        const dataTB = data.trainingBonus;
        const actorUuid = data.actorUuid;

        let characteristic = data.characteristic ?? '';
        let charValue = data.charValue ?? 0;
        let trained = data.trained ?? false;
        let plus10 = data.plus10 ?? false;
        let plus20 = data.plus20 ?? false;
        let plus30 = data.plus30 ?? false;
        let current = data.current ?? 0;
        let dataBonus = data.bonus;
        let actor: WH40KBaseActor | null = null;

        if (actorUuid !== undefined && actorUuid !== '') {
            actor = await fromUuid(actorUuid);
            if (actor !== null) {
                // The `Record<string, WH40KSkill>` index access returns WH40KSkill per the
                // declared type, but the named key may not be present at runtime (compendium-
                // sourced actors can lack non-core skills); preserve the original undefined
                // guard at the boundary even though TS regards both lookups as defined.
                const skill: WH40KSkill | undefined = actor.system.skills[name];
                /* eslint-disable @typescript-eslint/no-unnecessary-condition -- boundary: index-access on Record<string, ...> can produce undefined at runtime; the declared type omits that. */
                const charKey = skill?.characteristic ?? characteristic;
                const char: WH40KCharacteristic | undefined = actor.system.characteristics[charKey];

                if (skill !== undefined && char !== undefined) {
                    trained = skill.trained;
                    plus10 = skill.plus10;
                    plus20 = skill.plus20;
                    plus30 = skill.plus30 ?? false;
                    current = skill.current;
                    charValue = char.total;
                    characteristic = char.label;
                    dataBonus = skill.bonus;
                }
                /* eslint-enable @typescript-eslint/no-unnecessary-condition */
            }
        }

        const actorGameSystem = (actor?.system as { gameSystem?: string } | undefined)?.gameSystem;
        const gameSystem = actorGameSystem ?? data.gameSystem ?? null;
        const systemConfig = gameSystem !== null ? SystemConfigRegistry.getOrNull(gameSystem) : null;
        // The untrained base follows the line config's `usesAptitudes`, as the
        // data models do: a flat −20 on aptitude lines, half the characteristic
        // on career lines.
        const usesAptitudes = usesAptitudesFor(gameSystem);
        // When the actor's game system can't be resolved the prior fallback
        // showed a truncated, hardcoded-English "Trained(0) → +10 → +20"
        // ladder (issue #26). Fall back to the localized DH2-family 4-tier
        // ladder — DH2 is the canonical default of the FFG family — so the
        // degraded path still shows the correct Known/Trained/Experienced/
        // Veteran progression instead of a misleading one.
        const skillRanks: SkillRank[] = systemConfig?.getLocalizedSkillRanks() ?? [
            { level: 1, key: 'trained', tooltip: localize('WH40K.Skills.Rank.Known'), bonus: 0 },
            { level: 2, key: 'plus10', tooltip: localize('WH40K.Skills.Rank.Trained'), bonus: 10 },
            { level: 3, key: 'plus20', tooltip: localize('WH40K.Skills.Rank.Experienced'), bonus: 20 },
            { level: 4, key: 'plus30', tooltip: localize('WH40K.Skills.Rank.Veteran'), bonus: 30 },
        ];
        if (plus30 && !skillRanks.some((rank) => rank.level === 4)) {
            skillRanks.push({ level: 4, key: 'plus30', tooltip: localize('WH40K.Skills.Rank.Veteran'), bonus: 30 });
        }

        const level = plus30 ? 4 : plus20 ? 3 : plus10 ? 2 : trained ? 1 : 0;
        let training = localize('WH40K.Skills.Untrained');
        let trainingBonus = dataTB ?? 0;
        if (level > 0 && level <= skillRanks.length) {
            const rank = skillRanks[level - 1];
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess guard: array element may be undefined at runtime despite in-bounds check
            if (rank === undefined) throw new Error(`skillRanks[${level - 1}] is undefined; this should be unreachable.`);
            training = rank.tooltip;
            trainingBonus = dataTB ?? rank.bonus;
        }

        const calculatedBase = baseValue ?? (level > 0 ? charValue : untrainedSkillBase(charValue, usesAptitudes));
        const bonus = dataBonus ?? 0;
        const tooltipSystem = getSkillDescriptionLookup();
        const skillInfo = tooltipSystem?.getSkillDescription?.(name) ?? null;
        const descriptor = typeof skillInfo?.descriptor === 'string' ? skillInfo.descriptor : '';

        let html = tipHeader(label ?? name, current);

        if (descriptor !== '') {
            html += `
            <div class="wh40k-tooltip__description">
                ${descriptor}
            </div>
            `;
        }

        // Issue #27: the previous labels — "[Chrstc] Value" and "Base (/2 untrained):"
        // — were jargon-y and unexplained. The replacements spell out exactly what
        // each number is: the characteristic's name + total, and the untrained roll
        // target after the ÷2 halving (RT rule). The `CharacteristicLabel` template
        // takes both the characteristic name and its total so the row reads as a
        // self-contained sentence ("Characteristic: Perception (35)").
        const characteristicRow = game.i18n.format('WH40K.Tooltip.Skill.CharacteristicLabel', {
            name: characteristic,
            value: String(charValue),
        });
        html += `
            <div class="wh40k-tooltip__divider"></div>
            <div class="wh40k-tooltip__breakdown">
                <div class="wh40k-tooltip__line">
                    <span class="wh40k-tooltip__label">${characteristicRow}</span>
                </div>
        `;

        // Untrained base diverges by system: aptitude/career systems (DH2 +
        // DH1e/BC/DW/OW/IM) apply a flat −20 penalty; FFG Rogue Trader halves
        // the characteristic. Either way, surface the resulting roll target.
        if (level === 0) {
            const untrainedTargetRow = game.i18n.format('WH40K.Tooltip.Skill.UntrainedTargetLabel', {
                value: String(calculatedBase),
            });
            html += `
                <div class="wh40k-tooltip__line">
                    <span class="wh40k-tooltip__label">${untrainedTargetRow}</span>
                </div>
            `;
        }

        // The standalone Training: line was previously rendered here; it duplicated the
        // information already shown in the Training Progression track below (current rank
        // highlighted). Dropped per issue #36 collaborator follow-up. The progression track
        // is now the single source of training-state display.
        void training;
        void trainingBonus;

        if (bonus !== 0) {
            html += `
                <div class="wh40k-tooltip__line wh40k-tooltip__line--modifier">
                    <span class="wh40k-tooltip__label">${localize('WH40K.Tooltip.Skill.Modifiers')}:</span>
                    <span class="wh40k-tooltip__value">${formatSigned(bonus)}</span>
                </div>
            `;
        }

        // Issue #26: render rank labels alongside their modifier so the progression
        // makes the rule-correct values explicit (Known (0) → Trained (+10) → …).
        // Untrained for aptitude systems shows the flat -20 penalty; career systems
        // (RT) halve the characteristic instead and surface that as "(÷2)".
        const formatBonus = (bonusValue: number): string => formatSigned(bonusValue);
        const RANK_TOOLTIP_I18N: Record<string, string | undefined> = {
            Known: 'WH40K.Skills.Rank.Known',
            Trained: 'WH40K.Skills.Rank.Trained',
            Experienced: 'WH40K.Skills.Rank.Experienced',
            Veteran: 'WH40K.Skills.Rank.Veteran',
        };
        const localizeRankLabel = (raw: string): string => {
            const key = RANK_TOOLTIP_I18N[raw];
            return key === undefined ? raw : localize(key);
        };
        const renderRank = (rankLabel: string, rankBonus: number): string =>
            game.i18n.format('WH40K.Tooltip.Skill.RankWithBonus', { rank: localizeRankLabel(rankLabel), bonus: formatBonus(rankBonus) });
        const untrainedLabel = usesAptitudes
            ? game.i18n.format('WH40K.Tooltip.Skill.UntrainedWithPenalty', { penalty: '-20' })
            : localize('WH40K.Tooltip.Skill.UntrainedHalfBase');

        html += `
            </div>
            <div class="wh40k-tooltip__divider"></div>
            <div class="wh40k-tooltip__training">
                <div class="wh40k-tooltip__training-title">${localize('WH40K.Tooltip.Skill.TrainingProgression')}:</div>
                <div class="wh40k-tooltip__training-track">
                    <span class="${level === 0 ? 'active' : ''}">${untrainedLabel}</span>
                    ${skillRanks
                        .map(
                            (rank, i) =>
                                `<i class="fas fa-arrow-right"></i><span class="${level === i + 1 ? 'active' : ''}">${renderRank(
                                    rank.tooltip,
                                    rank.bonus,
                                )}</span>`,
                        )
                        .join('')}
                </div>
            </div>
            <div class="wh40k-tooltip__hint">
                <i class="fas fa-mouse-pointer"></i>
                ${localize('WH40K.Tooltip.Skill.ClickNameToRoll')}
            </div>
        `;

        return html;
    }

    _buildArmorTooltip(data: ArmorTooltipPayload): string {
        const { location } = data;
        const total = data.total ?? 0;
        const toughnessBonus = data.toughnessBonus ?? 0;
        const traitBonus = data.traitBonus ?? 0;
        const armorValue = data.armorValue ?? 0;
        const equipped = data.equipped ?? [];

        let html = tipHeader(location ?? localize('WH40K.Tooltip.Armour'), `${localize('WH40K.Armour.AP')} ${total}`);
        html += tipDivider();
        let parts = tipLine(localize('WH40K.Tooltip.ToughnessBonus'), toughnessBonus);
        if (traitBonus > 0) parts += tipLine(localize('WH40K.Tooltip.TraitBonus'), traitBonus);
        if (armorValue > 0) parts += tipLine(localize('WH40K.Tooltip.ArmourLabel'), armorValue);
        html += tipBreakdown(parts);

        // The derivation, not just the parts: a hovering player should be able to
        // read WHY this limb is at this AP. Each contributor is named — equipped
        // pieces by item name — and the terms sum to the header value.
        //
        // Worn pieces are enumerated individually when known, otherwise the summed
        // `armorValue` stands in for them; using both would double-count.
        const terms: string[] = [`${toughnessBonus} (${localize('WH40K.Status.Fatigue.ToughnessBonusAbbr')})`];
        if (traitBonus > 0) terms.push(`${traitBonus} (${localize('WH40K.Traits')})`);
        if (equipped.length > 0) {
            for (const item of equipped) terms.push(`${item.ap ?? 0} (${item.name})`);
        } else if (armorValue > 0) {
            terms.push(`${armorValue} (${localize('WH40K.Tooltip.Armour')})`);
        }
        // A breakdown section of its own, so the line takes the panel's padding (#693).
        html += tipDivider();
        html += tipBreakdown(tipLine(localize('WH40K.Tooltip.Formula'), `${terms.join(' + ')} = ${total}`, 'wh40k-tooltip__formula'));

        if (equipped.length > 0) {
            html += `
                <div class="wh40k-tooltip__divider"></div>
                <div class="wh40k-tooltip__equipped">
                    <div class="wh40k-tooltip__equipped-title">${localize('WH40K.Tooltip.Equipped')}</div>
            `;
            for (const item of equipped) {
                html += `
                    <div class="wh40k-tooltip__equipped-item">
                        <img src="${item.img}" alt="${item.name}" />
                        <span>${item.name}</span>
                        <span class="ap">+${item.ap ?? 0}</span>
                    </div>
                `;
            }
            html += `</div>`;
        }

        return html;
    }

    _buildWeaponTooltip(data: WeaponTooltipPayload): string {
        const name = data.name ?? '';
        const damage = data.damage ?? '—';
        const penetration = data.penetration ?? 0;
        const range = data.range ?? '—';
        const rof = data.rof ?? '—';
        const qualities = data.qualities ?? [];

        let html = tipHeader(name);
        html += tipDivider();
        html += `<div class="wh40k-tooltip__breakdown">`;
        html += tipLine(localize('WH40K.Tooltip.Damage'), damage);
        html += tipLine(localize('WH40K.Tooltip.Penetration'), penetration);
        html += tipLine(localize('WH40K.Tooltip.Range'), range);
        html += tipLine(localize('WH40K.Tooltip.RateOfFire'), rof);
        html += `</div>`;

        if (qualities.length > 0) {
            html += `
                <div class="wh40k-tooltip__divider"></div>
                <div class="wh40k-tooltip__qualities">
                    <div class="wh40k-tooltip__qualities-title">${localize('WH40K.Tooltip.Qualities')}</div>
            `;
            for (const quality of qualities) {
                html += `<div class="wh40k-tooltip__quality">${quality}</div>`;
            }
            html += `</div>`;
        }

        html += `
            <div class="wh40k-tooltip__action">
                <i class="fas fa-crosshairs"></i>
                ${localize('WH40K.Tooltip.ClickToAttack')}
            </div>
        `;

        return html;
    }

    _buildModifierTooltip(data: ModifierTooltipPayload): string {
        const { title } = data;
        const sources = data.sources ?? [];

        let html = tipHeader(title ?? localize('WH40K.Tooltip.ModifiersTitle'));
        html += tipDivider();
        html += `<div class="wh40k-tooltip__sources">${tipSourceRows(sources)}</div>`;
        return html;
    }

    _buildQualityTooltip(data: QualityTooltipPayload): string {
        const label = data.label ?? '';
        const { description, level } = data;
        const hasLevel = data.hasLevel ?? false;
        const category = data.category ?? 'other';
        const mechanicalEffect = data.mechanicalEffect ?? false;
        const { source } = data;

        let html = `
            <div class="wh40k-tooltip__header">
                <h4 class="wh40k-tooltip__title">
                    ${label}${hasLevel && level !== null && level !== undefined ? ` (${level})` : ''}
                </h4>
        `;

        const categoryLabel =
            category === 'simple-modifier'
                ? 'Simple Modifier'
                : category === 'damage-modifier'
                ? 'Damage Modifier'
                : category
                      .split('-')
                      .map((w) => capitalize(w))
                      .join(' ');

        html += `
                <span class="wh40k-tooltip__badge wh40k-tooltip__badge--${category}">
                    ${categoryLabel}
                </span>
            </div>
        `;

        if (description !== undefined && description !== '') {
            html += `
            <div class="wh40k-tooltip__description">
                ${description}
            </div>
            `;
        }

        if (mechanicalEffect) {
            html += `
            <div class="wh40k-tooltip__divider"></div>
            <div class="wh40k-tooltip__info">
                <i class="fas fa-cog"></i>
                <span>${localize('WH40K.Tooltip.AutomatedEffects')}</span>
            </div>
            `;
        }

        if (source !== null && source !== undefined && source !== '') {
            html += `
            <div class="wh40k-tooltip__source-ref">
                <i class="fas fa-book"></i>
                <span>${source}</span>
            </div>
            `;
        }

        return html;
    }

    _buildGenericTooltip(data: GenericTooltipPayload): string {
        const { title, content } = data;
        return `${tipHeader(title ?? localize('WH40K.Tooltip.Information'))}<div class="wh40k-tooltip__content">${content ?? ''}</div>`;
    }

    _repositionTooltip(): void {
        const tooltip = this.#tooltip;
        const tooltipManager = getTooltipManager();
        if (tooltip === null) return;
        // This runs a frame after the content was built: by then the hovered element can
        // be gone (the tooltip deactivated, or a re-render replaced it), and Foundry's
        // _setAnchor measures it ("Cannot read properties of null (reading
        // 'getBoundingClientRect')"). Nothing to anchor to, so nothing to move.
        const anchor = tooltipManager.element;
        if (anchor?.isConnected !== true) return;

        const pos = tooltip.getBoundingClientRect();
        const { innerHeight, innerWidth } = window;

        let direction = anchor.dataset['tooltipDirection'];

        if (direction === undefined || direction === '') {
            direction = 'LEFT';
            tooltipManager._setAnchor?.(direction);
        }

        if (direction === 'LEFT' && pos.x < 0) {
            tooltipManager._setAnchor?.('RIGHT');
        } else if (direction === 'RIGHT' && pos.x + tooltip.offsetWidth > innerWidth) {
            tooltipManager._setAnchor?.('LEFT');
        } else if (direction === 'UP' && pos.y < 0) {
            tooltipManager._setAnchor?.('DOWN');
        } else if (direction === 'DOWN' && pos.y + tooltip.offsetHeight > innerHeight) {
            tooltipManager._setAnchor?.('UP');
        }
    }
}

/* -------------------------------------------- */
/*  Static Tooltip Data Helpers                  */
/* -------------------------------------------- */

export function prepareCharacteristicTooltipData(
    key: string,
    characteristic: WH40KCharacteristic,
    modifierSources: Record<string, readonly CharacteristicSourceInput[]> = {},
): string {
    const rows = new Map(Object.entries(modifierSources)).get(key) ?? [];
    const toRow = (s: CharacteristicSourceInput): TooltipModifierSource => ({ name: s.name ?? s.source ?? '', value: s.value });
    const data: CharacteristicTooltipPayload = {
        name: key,
        label: characteristic.label,
        base: characteristic.base,
        advance: characteristic.advance,
        modifier: characteristic.modifier,
        unnatural: characteristic.unnatural,
        total: characteristic.total,
        bonus: characteristic.bonus,
        sources: rows.filter((s) => s.type !== ORIGIN_PATH_SOURCE_TYPE).map(toRow),
        baseSources: rows.filter((s) => s.type === ORIGIN_PATH_SOURCE_TYPE).map(toRow),
    };
    return JSON.stringify(data);
}

/** Legacy specialist-entry skill shape sometimes seen in older data. */
interface LegacySkillFields {
    char?: string;
    name?: string;
}

export function prepareSkillTooltipData(
    key: string,
    skill: WH40KSkill,
    characteristics: Record<string, WH40KCharacteristic> = {},
    actorUuid?: string,
    gameSystem?: string,
): string {
    // eslint-disable-next-line no-restricted-syntax -- boundary: WH40KSkill may carry the legacy `char`/`name` fields from pre-DH2e data; surface them without widening the canonical type.
    const legacy = skill as unknown as LegacySkillFields;
    const charKey = skill.characteristic !== '' ? skill.characteristic : legacy.char ?? 'strength';
    /* eslint-disable @typescript-eslint/no-unnecessary-condition -- boundary: Record<string, WH40KCharacteristic> index access can produce undefined at runtime when a legacy actor lacks the key; the declared type omits that. */
    const char: WH40KCharacteristic | undefined = characteristics[charKey];
    const charTotal = char?.total ?? 0;
    const charLabel = char?.label ?? charKey;
    /* eslint-enable @typescript-eslint/no-unnecessary-condition */
    const trained = skill.trained;
    const plus10 = skill.plus10;
    const plus20 = skill.plus20;
    const plus30 = skill.plus30 ?? false;
    const basic = skill.basic ?? false;
    const level = plus30 ? 4 : plus20 ? 3 : plus10 ? 2 : trained ? 1 : 0;
    const baseValue = level > 0 ? charTotal : untrainedSkillBase(charTotal, usesAptitudesFor(gameSystem));
    const trainingBonus = level >= 4 ? 30 : level >= 3 ? 20 : level >= 2 ? 10 : 0;
    const bonus = skill.bonus;
    const data: SkillTooltipPayload = {
        name: key,
        label: skill.label ?? legacy.name ?? key,
        ...(gameSystem !== undefined ? { gameSystem } : {}),
        characteristic: charLabel,
        charValue: charTotal,
        baseValue,
        trained,
        plus10,
        plus20,
        plus30,
        current: skill.current,
        basic,
        trainingBonus,
        bonus,
        actorUuid,
    };
    return JSON.stringify(data);
}

/** System bag for armour items — `system.armour` is a per-location map. */
interface ArmourItemSystem {
    armour?: Record<string, number>;
}

/**
 * Equipped armour entries for the location tooltip. Callers pass either:
 * - display pieces already resolved by the sheet (`{ name, img, ap }`), or
 * - live `WH40KItem`s (AP read from `system.armour[location]`).
 */
export interface ArmorTooltipEquippedPiece {
    name: string;
    img?: string | null;
    ap?: number;
    system?: ArmourItemSystem;
}

function resolveEquippedArmorAp(piece: ArmorTooltipEquippedPiece, location: string): number {
    if (typeof piece.ap === 'number') return piece.ap;
    return piece.system?.armour?.[location] ?? 0;
}

export function prepareArmorTooltipData(location: string, armorData: WH40KArmourLocation, equipped: ArmorTooltipEquippedPiece[] = []): string {
    const data: ArmorTooltipPayload = {
        location: hitLocationLabel(location),
        total: armorData.total,
        toughnessBonus: armorData.toughnessBonus,
        traitBonus: armorData.traitBonus,
        armorValue: armorData.value,
        equipped: equipped.map((item) => ({
            name: item.name,
            img: item.img ?? '',
            ap: resolveEquippedArmorAp(item, location),
        })),
    };
    return JSON.stringify(data);
}

export function prepareWeaponTooltipData(weapon: WH40KItem): string {
    const sys = weapon.system as {
        damage?: string;
        penetration?: number;
        range?: string;
        rof?: string;
        qualities?: Array<{ name: string } | string>;
    };
    const data = {
        name: weapon.name,
        damage: sys.damage ?? '—',
        penetration: sys.penetration ?? 0,
        range: sys.range ?? '—',
        rof: sys.rof ?? '—',
        qualities: sys.qualities?.map((q) => (typeof q === 'string' ? q : q.name)) ?? [],
    };
    return JSON.stringify(data);
}

// The modifier tooltip's serialiser lives with the pure utilities so the roll layer can
// use it without importing this application; re-exported for the tooltip's callers.
export { type ModifierTooltipSource, prepareModifierTooltipData } from '../../utils/modifier-tooltip.ts';

export function prepareQualityTooltipData(identifier: string, level: number | null = null): string {
    const config = getQualityConfig();
    if (config === undefined) return '{}';
    const def = config.getQualityDefinition?.(identifier) ?? null;
    if (def === null) return '{}';
    const resolvedLevel = level ?? parseQualityLevel(identifier).level;
    const label = game.i18n.localize(def.label);
    const description = game.i18n.localize(def.description);
    const data = {
        type: 'quality',
        identifier,
        label,
        description,
        level: resolvedLevel,
        hasLevel: def.hasLevel ?? false,
        category: def.category ?? 'other',
        mechanicalEffect: def.mechanicalEffect ?? false,
        source: def.source ?? null,
    };
    return JSON.stringify(data);
}
