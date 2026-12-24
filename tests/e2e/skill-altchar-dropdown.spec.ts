import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { readSelectFit } from './select-fit';

interface SkillDropdownState {
    label: string;
    rendered: boolean;
    optionCount: number;
    currentValue: string | null;
    target: string | null;
    halvedVisible: boolean;
    blockedVisible: boolean;
}

interface SkillDropdownProbeResult {
    error: string | null;
    snaps: { initial: SkillDropdownState; afterSwap: SkillDropdownState } | null;
    /** The base the roll commits once Toughness is picked. */
    rolledBase: number | null;
}

interface UnifiedRollDialogInstance {
    _applyModifiersToRollData: () => void;
    rollData: { baseTarget: number };
    render: (force: boolean) => Promise<void>;
    element?: HTMLElement;
    close?: () => Promise<void>;
}

interface UnifiedRollDialogModule {
    default: new (actionData: object) => UnifiedRollDialogInstance;
}

/**
 * e2e coverage for #61 — Alt-characteristic dropdown + untrained-skill halving
 * indicator on the UnifiedRollDialog.
 *
 * Creates a dh2-character with an Athletics-shaped skill item that declares
 * `altCharacteristics: ['toughness']`, opens the unified roll dialog against a
 * skill-typed rollData carrying `rollKey: 'athletics'`, and asserts that:
 *
 *   - the characteristic-override <select> renders with both options;
 *   - selecting the alt option mutates the visible target (Strength → Toughness);
 *   - a default `snap(page, 'skill-altchar-dropdown')` is captured for review.
 */

test.describe.serial('skill alt-characteristic dropdown (#61)', () => {
    test('renders dropdown, swaps characteristic, surfaces indicators', async ({ page }) => {
        await joinOrSkip(page);

        const result = await page.evaluate(async (): Promise<SkillDropdownProbeResult> => {
            const modUrl = '/systems/wh40k-rpg/module/applications/prompts/unified-roll-dialog.js';
            const mod = (await import(/* @vite-ignore */ modUrl)) as UnifiedRollDialogModule;
            // Every production caller hands the dialog a real RollData, so the probe extends one.
            const rollDataUrl = '/systems/wh40k-rpg/module/rolls/roll-data.js';
            const { RollData: RollDataBase } = (await import(/* @vite-ignore */ rollDataUrl)) as { RollData: new () => object };
            const Cls = mod.default;
            if (typeof Cls !== 'function') {
                return { error: 'UnifiedRollDialog default export missing', snaps: null, rolledBase: null };
            }

            // Build a synthetic sourceActor with a skill bag + characteristics
            // bag + items.find returning a skill item carrying altCharacteristics.
            // This sidesteps full DataModel construction (heavy) while exercising
            // the dialog's lookup paths.
            const sourceActor = {
                name: 'Probe',
                img: 'icons/svg/mystery-man.svg',
                // Every real actor has one; the roll reads its modifier sources.
                system: {},
                skills: {
                    athletics: { advance: 1, characteristic: 'strength', current: 35, basic: true },
                },
                characteristics: {
                    strength: { total: 35, label: 'Strength', short: 'S' },
                    toughness: { total: 45, label: 'Toughness', short: 'T' },
                },
                items: {
                    find(
                        cb: (i: {
                            type?: string;
                            name?: string;
                            system?: { identifier?: string; altCharacteristics?: string[]; isBasic?: boolean };
                        }) => boolean,
                    ) {
                        const skillItem = {
                            type: 'skill',
                            name: 'athletics',
                            system: { identifier: 'athletics', altCharacteristics: ['toughness'], isBasic: true },
                        };
                        return cb(skillItem) ? skillItem : undefined;
                    },
                },
            };

            class SimpleRollData extends RollDataBase {
                nameOverride = 'Athletics Test';
                type = 'Skill';
                rollKey = 'athletics';
                baseTarget = 35;
                sourceActor = sourceActor;
                actor = sourceActor;
                modifiers: Record<string, number> = { modifier: 0 };
                rangeBonus = 0;
                calculateTotalModifiers = async (): Promise<void> => {};
                finalize = async (): Promise<void> => {};
                update = async (): Promise<void> => {};
            }
            const actionData = {
                name: 'Athletics Test',
                rollData: new SimpleRollData(),
                performActionAndSendToChat: async (): Promise<void> => {},
                calculateSuccessOrFailure: async (): Promise<void> => {},
            };

            let dialog: UnifiedRollDialogInstance;
            try {
                dialog = new Cls(actionData);
                await dialog.render(true);
            } catch (err) {
                return { error: `dialog render threw: ${err instanceof Error ? err.message : String(err)}`, snaps: null, rolledBase: null };
            }

            // Wait for the characteristic dropdown to render (the assertions report a miss).
            await globalThis.wh40kE2E.pollUntil(
                () => dialog.element?.querySelector('[data-wh40k-hook="skill-char-override"] select[name="characteristicOverride"]') != null,
            );
            const rawRoot = dialog.element;
            if (!(rawRoot instanceof HTMLElement)) {
                return { error: 'dialog.element is not an HTMLElement', snaps: null, rolledBase: null };
            }
            const root: HTMLElement = rawRoot;

            function readState(label: string): SkillDropdownState {
                const charSelect = root.querySelector<HTMLSelectElement>('[data-wh40k-hook="skill-char-override"] select[name="characteristicOverride"]');
                const target = root.querySelector<HTMLElement>('.urd-target__number');
                const halved = root.querySelector<HTMLElement>('[data-testid="skill-untrained-halved"]');
                const blocked = root.querySelector<HTMLElement>('[data-testid="skill-untrained-advanced"]');
                return {
                    label,
                    rendered: charSelect !== null,
                    optionCount: charSelect?.options.length ?? 0,
                    currentValue: charSelect?.value ?? null,
                    target: target?.textContent.trim() ?? null,
                    halvedVisible: halved !== null,
                    blockedVisible: blocked !== null,
                };
            }

            const initial = readState('initial');

            // Switch the dropdown to toughness.
            const select = root.querySelector<HTMLSelectElement>('[data-wh40k-hook="skill-char-override"] select[name="characteristicOverride"]');
            if (select !== null) {
                select.value = 'toughness';
                select.dispatchEvent(new Event('change', { bubbles: true }));
            }
            // Let the change-driven re-render settle before reading back.
            await globalThis.wh40kE2E.settle(80);
            const afterSwap = readState('after-toughness');

            dialog._applyModifiersToRollData();
            return { error: null, snaps: { initial, afterSwap }, rolledBase: dialog.rollData.baseTarget };
        });

        expect(result.error, result.error ?? 'ok').toBeNull();
        const snaps = result.snaps;
        expect(snaps, 'snapshot bundle returned').not.toBeNull();
        if (snaps === null) return;

        expect(snaps.initial.rendered, 'dropdown renders').toBe(true);
        expect(snaps.initial.optionCount).toBe(2);
        expect(snaps.initial.currentValue).toBe('strength');

        // After swap to Toughness the alt option is selected; if the
        // characteristic totals differ the base target updates too.
        expect(snaps.afterSwap.currentValue).toBe('toughness');
        // Strength 35 to Toughness 45: the roll uses the characteristic picked, not only the display.
        expect(result.rolledBase).toBe(45);

        // #624: the chosen characteristic fits the select's box instead of being clipped below it.
        const fit = await readSelectFit(page, '[data-wh40k-hook="skill-char-override"] select[name="characteristicOverride"]');
        expect(fit?.fits, `characteristic select ${JSON.stringify(fit)}`).toBe(true);

        await snap(page, 'skill-altchar-dropdown');
    });
});
