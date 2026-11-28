/**
 * @file defineSimpleItemSheet — factory for simple ApplicationV2 item sheets.
 *
 * Many item sheets are 95% identical: they declare classes, a template path,
 * a position size, a tab list, and a default tab — and nothing else. This
 * factory replaces ~40-90 LOC of boilerplate per sheet with a single config
 * object.
 *
 * The emitted class extends `BaseItemSheet` by default, but any subclass of it
 * may be supplied via `baseClass` (e.g. `ContainerItemSheet` for storage
 * locations). Sheets that need additional context, custom actions, or
 * `_onRender` behavior pass optional callbacks; the factory wires them into
 * the emitted class.
 *
 * Foundry V14 gotcha: factory-emitted anonymous classes all get `name=""` and
 * collide inside `DocumentSheetConfig.registerSheet`. We set `name` explicitly
 * via `Object.defineProperty` on the emitted class.
 */

import type { OwnedEditGate } from '../../wh40k-rpg-settings.ts';
import BaseItemSheet from './base-item-sheet.ts';
import type { SchemaSheetLayout } from './schema-sheet-layout.ts';

/* -------------------------------------------- */
/*  Types                                       */
/* -------------------------------------------- */

/** Tab descriptor matching the V14 `static TABS` shape used by `BaseItemSheet`. */
interface SimpleItemSheetTab {
    tab: string;
    group: string;
    label: string;
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry document condition predicates accept any document shape
    condition?: (document: unknown) => boolean;
}

/** Action handler matching the V14 ApplicationV2 action shape. */
// eslint-disable-next-line no-restricted-syntax -- boundary: ApplicationV2 action return type is untyped; unknown is the widest safe type
type SimpleItemSheetAction = (this: BaseItemSheet, event: Event, target: HTMLElement) => unknown;

/** Subset of the V14 `static PARTS.sheet` shape we let callers override. */
interface SimpleItemSheetPartOverrides {
    /** CSS selectors that should be scrollable inside the rendered part. */
    scrollable?: string[];
}

/** Constructor type for any base class derived from `BaseItemSheet`. */
export type BaseItemSheetCtor = typeof BaseItemSheet;

/**
 * Config for {@link defineSimpleItemSheet}. The factory's only job is to wire
 * these fields into the static side of the emitted class — it is not a
 * runtime extension point. Per-sheet-instance behavior comes from the optional
 * callbacks (`prepareContext`, `onRender`).
 */
export interface DefineSimpleItemSheetOptions<TBase extends BaseItemSheetCtor = BaseItemSheetCtor> {
    /** Class name set on the emitted class. Required so V14 sheet registration does not collide. */
    className: string;
    /** Base class to extend. Defaults to `BaseItemSheet`. */
    baseClass?: TBase;
    /** Value for `static DEFAULT_OPTIONS.classes`. Foundry V14 sheets need `'sheet'` in this array. */
    classes: string[];
    /** Handlebars template path for the `sheet` part. */
    template: string;
    /** Sheet width in pixels. */
    width: number;
    /** Sheet height in pixels. */
    height: number;
    /** Optional override of the `sheet` part properties beyond `template`. */
    partOverrides?: SimpleItemSheetPartOverrides;
    /** Static action map. Merged with the base class's actions. */
    actions?: Record<string, SimpleItemSheetAction>;
    /** Tab descriptors. Omit (or pass `[]`) for tabless sheets like `SkillSheet`. */
    tabs?: SimpleItemSheetTab[];
    /** Initially active tab in the `primary` group. Required when `tabs` is non-empty. */
    defaultTab?: string;
    /**
     * Static context fields merged into every render. Use this for enum
     * label maps and other constants — it avoids needing a `prepareContext`
     * callback for the common case.
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: template context is free-form; Record<string, unknown> is the required shape
    extraContext?: Record<string, unknown>;
    /** Optional async hook to extend the rendered context. Called after the base class's `_prepareContext`. */
    // eslint-disable-next-line no-restricted-syntax -- boundary: template context is free-form; Record<string, unknown> is the required shape
    prepareContext?: (sheet: BaseItemSheet, context: Record<string, unknown>) => void | Promise<void>;
    /** Stored fields the sheet edits through the shared schema rows; see `BaseItemSheet.SCHEMA_LAYOUT`. */
    schemaLayout?: SchemaSheetLayout;
    /** The setting that lets a character edit its own copy; see `BaseItemSheet.OWNED_EDIT_GATE`. Defaults to the base class's. */
    ownedEditGate?: OwnedEditGate;
    /** Optional async hook called after the base class's `_onRender`. */
    // eslint-disable-next-line no-restricted-syntax -- boundary: template context and render options are free-form Foundry payloads
    onRender?: (sheet: BaseItemSheet, context: Record<string, unknown>, options: Record<string, unknown>) => void | Promise<void>;
}

/* -------------------------------------------- */
/*  Factory                                     */
/* -------------------------------------------- */

/**
 * Build a simple item sheet class from a config object.
 *
 * @param opts Sheet configuration. See {@link DefineSimpleItemSheetOptions}.
 * @returns A class suitable for `DocumentSheetConfig.registerSheet`.
 */
export default function defineSimpleItemSheet<TBase extends BaseItemSheetCtor = BaseItemSheetCtor>(opts: DefineSimpleItemSheetOptions<TBase>): TBase {
    const Base = (opts.baseClass ?? BaseItemSheet) as TBase;
    const tabs = opts.tabs ?? [];
    const hasTabs = tabs.length > 0;

    if (hasTabs && opts.defaultTab === undefined) {
        throw new Error(`defineSimpleItemSheet(${opts.className}): defaultTab is required when tabs is non-empty.`);
    }

    // V14 TS2417: subclassing `BaseItemSheet` with new static fields trips
    // strict static-side inheritance checking. The existing hand-written
    // sheets all `@ts-expect-error` this; we encapsulate the suppression here
    // so call sites are clean.
    // @ts-expect-error - TS2417 static side inheritance
    const Cls = class extends Base {
        static override DEFAULT_OPTIONS = {
            classes: opts.classes,
            position: {
                width: opts.width,
                height: opts.height,
            },
            ...(opts.actions ? { actions: opts.actions } : {}),
        };

        static override PARTS = {
            sheet: {
                template: opts.template,
                scrollable: opts.partOverrides?.scrollable ?? ['.wh40k-tab-content'],
            },
        };

        static override TABS = tabs;

        static override SCHEMA_LAYOUT = opts.schemaLayout ?? null;

        static override OWNED_EDIT_GATE: OwnedEditGate = opts.ownedEditGate ?? Base.OWNED_EDIT_GATE;

        override tabGroups: Record<string, string> = hasTabs ? { primary: opts.defaultTab as string } : {};

        /**
         * Foundry V14 ApplicationV2._prepareContext auto-calls _prepareTabs
         * when `Object.keys(this.constructor.TABS).length === 1`. Our `TABS`
         * is a flat array (`[{tab, group, label}]`); for an array of length
         * 1, `Object.keys` returns `['0']`, tripping the auto-prepare path.
         * Foundry then calls `_getTabsConfig('0')` which returns the
         * descriptor object (not `{tabs: [...]}`), and the destructure
         * yields `tabs = undefined` → `.reduce` throws.
         *
         * `PrimarySheetMixin._prepareContext` already populates
         * `context['tabs']` via `_getTabs()` using the same flat-array
         * source, so the Foundry-side auto-prepare is redundant. Return an
         * empty record to defuse the broken default path.
         */
        override _prepareTabs(_group: string): ReturnType<BaseItemSheet['_prepareTabs']> {
            return {};
        }

        override async _prepareContext(options: ApplicationV2Config.RenderOptions): Promise<HandlebarsContext> {
            /* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, no-restricted-syntax -- boundary: super._prepareContext is not typed in the mixin chain */
            // biome-ignore lint/suspicious/noExplicitAny: boundary - super._prepareContext is not typed in the mixin chain
            const context = (await (super._prepareContext as any).call(this, options)) as Record<string, unknown>;
            /* eslint-enable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, no-restricted-syntax */

            if (opts.extraContext !== undefined) {
                Object.assign(context, opts.extraContext);
            }

            if (opts.prepareContext !== undefined) {
                await opts.prepareContext(this, context);
            }

            return context;
        }

        // eslint-disable-next-line no-restricted-syntax -- boundary: _onRender context/options are free-form Foundry payloads
        override async _onRender(context: HandlebarsContext, renderOptions: Record<string, unknown>): Promise<void> {
            /* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- boundary: super._onRender is not typed in the mixin chain */
            // biome-ignore lint/suspicious/noExplicitAny: boundary - super._onRender is not typed in the mixin chain
            await (super._onRender as any).call(this, context, renderOptions);
            /* eslint-enable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access */
            if (opts.onRender !== undefined) {
                await opts.onRender(this, context, renderOptions);
            }
        }
    };

    // V14: factory-returned anonymous classes default to `name=""` and collide
    // inside DocumentSheetConfig.registerSheet. Set the class name explicitly.
    Object.defineProperty(Cls, 'name', { value: opts.className, configurable: true });

    return Cls;
}
