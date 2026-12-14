import type { Page } from '@playwright/test';
import { type HarnessScene, installAttackHarness, leanWeapon } from './lib/attack-harness';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { compendiumUuid } from './lib/pack-lookup';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B: the combat rules the attack dialog applies by itself, on a live canvas.
 *
 * - Half Aim greys out once a Half Action is spent on the attacker's own turn.
 * - A Heavy weapon fired unbraced selects "Unbraced Heavy Weapon" (-30); bracing clears it.
 * - A target in a Defensive Stance selects "Defensive Stance" (-20) for a melee attacker.
 * - Shooting at a creature next to an ally selects "Engaged in Melee"; once that
 *   creature is dead it is out of the fight and the penalty goes.
 * - Outside combat the Target list offers the scene's tokens (no map click needed).
 * - A player is not told the name of a token it does not own whose nameplate is not public:
 *   the row reads Hostile / Neutral / Friendly by disposition. A combatant the GM hides in
 *   the turn order reads the same way even with a public nameplate.
 *
 * Grid: 100 px = 1 m. The shooter stands at (300, 500); the target (hostile) 4 m east, with a
 * friendly ally on the square beside it, so the two are engaged in melee.
 *
 * Each flow records under `combat-dialog.flow`. Keys MUST match COMBAT_DIALOG_FLOWS in
 * scripts/e2e-coverage.mjs.
 */
const COMBAT_DIALOG_FLOWS = [
    'half-aim-greys-after-half-action',
    'unbraced-heavy-selected',
    'braced-heavy-clears',
    'defensive-stance-penalty',
    'into-melee-penalty',
    'dead-target-not-in-melee',
    'target-list-outside-combat',
    'target-list-unmet-by-disposition',
    'target-list-hidden-combatant',
] as const;
type FlowName = (typeof COMBAT_DIALOG_FLOWS)[number];

const dh2Weapon = (docId: string): string => compendiumUuid({ line: 'dh2', category: 'weapons' }, docId);
const LASGUN = dh2Weapon('z3A4b5C6d7E8f9G0');
const AUTOGUN = dh2Weapon('r5S6t7U8v9W0x1Y2');
const CHAINSWORD = dh2Weapon('z5A6b7C8d9E0f1G2');

const TOKENS = [
    {
        key: 'shooter',
        name: 'Dialog Shooter',
        type: 'dh2-character',
        x: 300,
        y: 500,
        items: [
            leanWeapon('Lasgun', LASGUN, 30),
            { ...leanWeapon('Heavy Autogun', AUTOGUN, 30), system: { clip: { value: 30 }, class: 'heavy' } },
            leanWeapon('Chainsword', CHAINSWORD, 0),
        ],
    },
    { key: 'target', name: 'Dialog Target', type: 'dh2-npc', x: 700, y: 500, disposition: -1 },
    { key: 'ally', name: 'Dialog Ally', type: 'dh2-character', x: 800, y: 500, disposition: 1 },
    { key: 'brawler', name: 'Dialog Brawler', type: 'dh2-npc', x: 400, y: 500 },
];

/** What the open attack dialog shows: its active situationals, the Half Aim button, and its target options. */
interface DialogView {
    situationals: string[];
    halfAimDisabled: boolean;
    targetOptions: string[];
}

/**
 * Open the attack dialog for `weaponName` at `target`, read it, capture it as `shot`
 * when given, and close it without rolling.
 */
async function readDialog(
    page: Page,
    firer: string,
    target: string | null,
    weaponName: string,
    shot: string | null = null,
    asPlayer = false,
): Promise<DialogView> {
    const view = await openAndRead(page, firer, target, weaponName, asPlayer);
    if (shot !== null) {
        // A player's capture is about the target names, which a closed dropdown hides:
        // show the list open, as a listbox, so the screenshot carries the labels.
        if (asPlayer) {
            await page.evaluate(() => {
                for (const select of document.querySelectorAll<HTMLSelectElement>('select[name="targetCombatantId"]')) {
                    select.size = select.options.length;
                    // The dropdown's fixed height would clip the open list to its first line.
                    select.style.height = 'auto';
                    select.style.maxHeight = 'none';
                }
            });
        }
        await snap(page, shot);
    }
    await page.evaluate(async () => {
        const root = '/systems/wh40k-rpg/module';
        const dialogs = (await import(/* @vite-ignore */ `${root}/applications/prompts/unified-roll-dialog.js`)) as {
            default: new () => object;
        };
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as { foundry: { applications: { instances: Map<string, { close: () => Promise<void> }> } } };
        const open = [...g.foundry.applications.instances.values()].filter((app) => app instanceof dialogs.default);
        await Promise.all(open.map(async (app) => app.close()));
    });
    return view;
}

/**
 * Open the attack dialog and read it, leaving it open. With `asPlayer` the dialog is built
 * while this client's user reads as a player that owns none of the other tokens.
 */
async function openAndRead(page: Page, firer: string, target: string | null, weaponName: string, asPlayer = false): Promise<DialogView> {
    return page.evaluate(
        async ({ firerId, targetId, weapon, player }) => {
            const root = '/systems/wh40k-rpg/module';
            interface DialogLike {
                rendered: boolean;
                element: HTMLElement;
                _activeCombatSituationals?: Set<string>;
                actionData?: { rollData?: { weapon?: { id: string } } };
                close: () => Promise<void>;
            }
            const targeted = (await import(/* @vite-ignore */ `${root}/actions/targeted-action-manager.js`)) as {
                DHTargetedActionManager: { performWeaponAttack: (f: object, t: object | null, w: object) => void };
            };
            const dialogModule = (await import(/* @vite-ignore */ `${root}/applications/prompts/unified-roll-dialog.js`)) as { default: new () => object };
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                canvas: {
                    tokens: {
                        get: (id: string) => { actor: { items: { contents: Array<{ id: string; name: string }> } } | null } | undefined;
                        placeables: Array<{ id: string; document: object }>;
                    };
                };
                foundry: { applications: { instances: Map<string, object> } };
                game: { user: object };
            };
            const firerToken = g.canvas.tokens.get(firerId);
            const targetToken = targetId === null ? null : g.canvas.tokens.get(targetId) ?? null;
            const item = firerToken?.actor?.items.contents.find((i) => i.name === weapon);
            if (firerToken === undefined || item === undefined) return { situationals: [], halfAimDisabled: false, targetOptions: ['no firer or weapon'] };
            const findDialog = (): DialogLike | null => {
                for (const app of g.foundry.applications.instances.values()) {
                    if (app instanceof dialogModule.default && (app as DialogLike).actionData?.rollData?.weapon?.id === item.id) return app as DialogLike;
                }
                return null;
            };
            // As a player: not a GM, and owning none of the other tokens on the scene.
            const others = g.canvas.tokens.placeables.filter((p) => p.id !== firerId).map((p) => p.document);
            if (player) {
                Object.defineProperty(g.game.user, 'isGM', { get: () => false, configurable: true });
                for (const doc of others) Object.defineProperty(doc, 'isOwner', { get: () => false, configurable: true });
            }
            try {
                targeted.DHTargetedActionManager.performWeaponAttack(firerToken, targetToken, item);
                await globalThis.wh40kE2E.pollUntil(() => findDialog()?.rendered === true, 15000);
                await globalThis.wh40kE2E.settle(500);
            } finally {
                if (player) {
                    delete (g.game.user as { isGM?: boolean }).isGM;
                    for (const doc of others) delete (doc as { isOwner?: boolean }).isOwner;
                }
            }
            const dialog = findDialog();
            if (dialog === null) return { situationals: [], halfAimDisabled: false, targetOptions: ['no dialog'] };
            const view = {
                situationals: [...(dialog._activeCombatSituationals ?? [])],
                halfAimDisabled: dialog.element.querySelector<HTMLButtonElement>('[data-aim-key="half"]')?.disabled === true,
                targetOptions: [...dialog.element.querySelectorAll<HTMLOptionElement>('[data-wh40k-hook="target-combatant-select"] option')]
                    .map((o) => o.textContent.trim())
                    .filter((text) => text !== ''),
            };
            return view;
        },
        { firerId: firer, targetId: target, weapon: weaponName, player: asPlayer },
    );
}

/** Run page-side setup against the system's own modules: start a combat, spend an action, set a stance, brace, mark dead. */
async function act(
    page: Page,
    step: { kind: string; actorId?: string; tokenId?: string; sceneId?: string; tokenIds?: string[]; mode?: number },
): Promise<string> {
    return page.evaluate(async (s) => {
        const root = '/systems/wh40k-rpg/module';
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as {
            Combat: {
                create: (
                    d: object,
                ) => Promise<{ id: string; createEmbeddedDocuments: (t: string, d: object[]) => Promise<object[]>; startCombat: () => Promise<object> }>;
            };
            game: {
                combats: { contents: Array<{ delete: () => Promise<object> }> };
                combat: {
                    turns: Array<{ tokenId: string | null }>;
                    combatant: { tokenId: string | null } | null;
                    update: (d: object) => Promise<object>;
                    combatants: {
                        contents: Array<{
                            tokenId: string | null;
                            update: (d: object) => Promise<object>;
                            getFlag: (s: string, k: string) => { half?: number } | undefined;
                        }>;
                    };
                } | null;
            };
            canvas: {
                tokens: {
                    get: (id: string) =>
                        | {
                              document: {
                                  setFlag: (s: string, k: string, v: boolean) => Promise<object>;
                                  update: (d: object) => Promise<object>;
                              };
                              actor: { toggleStatusEffect: (id: string, o: object) => Promise<object> } | null;
                          }
                        | undefined;
                };
            };
        };
        if (s.kind === 'startCombat') {
            const combat = await g.Combat.create({ scene: s.sceneId, active: true });
            await combat.createEmbeddedDocuments(
                'Combatant',
                (s.tokenIds ?? []).map((tokenId) => ({ tokenId, sceneId: s.sceneId })),
            );
            await combat.startCombat();
            return combat.id;
        }
        if (s.kind === 'endCombat') {
            await Promise.all(g.game.combats.contents.map(async (c) => c.delete()));
            return 'ended';
        }
        const economy = (await import(/* @vite-ignore */ `${root}/rules/action-economy.js`)) as {
            spendActionForActor: (a: string, k: string, t: string | null) => object | null;
            writeStanceForActor: (a: string, t: string | null, st: object) => Promise<void>;
        };
        if (s.kind === 'takeTurn') {
            const turn = g.game.combat?.turns.findIndex((c) => c.tokenId === s.tokenId) ?? -1;
            await g.game.combat?.update({ turn });
            await globalThis.wh40kE2E.pollUntil(() => g.game.combat?.combatant?.tokenId === s.tokenId);
            // The turn start resets the budget without waiting for its flags to land.
            await globalThis.wh40kE2E.settle(500);
            return 'turn';
        }
        if (s.kind === 'spendHalf') {
            const view = economy.spendActionForActor(s.actorId ?? '', 'half', s.tokenId ?? null);
            // The spend writes its combatant flag without waiting for it: read the dialog only once it has landed.
            const combatant = g.game.combat?.combatants.contents.find((c) => c.tokenId === (s.tokenId ?? null));
            await globalThis.wh40kE2E.pollUntil(() => {
                const half = combatant?.getFlag('wh40k-rpg', 'actionsSpentThisTurn')?.half ?? 0;
                return half >= 1;
            });
            return JSON.stringify(view);
        }
        if (s.kind === 'defensiveStance') {
            await economy.writeStanceForActor(s.actorId ?? '', s.tokenId ?? null, {
                allOutAttack: false,
                guarded: false,
                defensiveStance: true,
                feintTargets: [],
            });
            return 'stance';
        }
        if (s.kind === 'brace') {
            await g.canvas.tokens.get(s.tokenId ?? '')?.document.setFlag('wh40k-rpg', 'braced', true);
            return 'braced';
        }
        if (s.kind === 'nameplate') {
            await g.canvas.tokens.get(s.tokenId ?? '')?.document.update({ displayName: s.mode ?? 0 });
            return 'nameplate';
        }
        if (s.kind === 'hideCombatant') {
            await g.game.combat?.combatants.contents.find((c) => c.tokenId === s.tokenId)?.update({ hidden: true });
            return 'hidden';
        }
        if (s.kind === 'dead') {
            await g.canvas.tokens.get(s.tokenId ?? '')?.actor?.toggleStatusEffect('dead', { active: true, overlay: true });
            return 'dead';
        }
        return 'unknown';
    }, step);
}

test.describe.serial('combat rules in the attack dialog (Tier B)', () => {
    test.setTimeout(scaledMs(300_000));
    test('the attack dialog applies the combat rules by itself', async ({ page }) => {
        await joinOrSkip(page);
        await installAttackHarness(page);
        const passed = new Map<FlowName, string | null>();
        const pass = (flow: FlowName, ok: boolean, detail: string): void => {
            passed.set(flow, ok ? null : detail);
        };
        try {
            const scene: HarnessScene = await page.evaluate(async (tokens) => globalThis.wh40kAttack.setup({ width: 1200, height: 1000, tokens }), TOKENS);
            const shooter = scene.tokens['shooter'] ?? '';
            const target = scene.tokens['target'] ?? '';
            const brawler = scene.tokens['brawler'] ?? '';
            const shooterActor = scene.actors['shooter'] ?? '';
            const brawlerActor = scene.actors['brawler'] ?? '';

            // --- Outside combat: the target list holds the scene's tokens -----------------------
            const free = await readDialog(page, shooter, null, 'Lasgun');
            pass(
                'target-list-outside-combat',
                free.targetOptions.some((o) => o.includes('Dialog Target')),
                `options ${JSON.stringify(free.targetOptions)}`,
            );

            // --- A player is not told the name of a token it has not met -------------------------
            // TOKEN_DISPLAY_MODES: NONE 0, ALWAYS 50.
            await act(page, { kind: 'nameplate', tokenId: target, mode: 0 });
            await act(page, { kind: 'nameplate', tokenId: brawler, mode: 0 });
            await act(page, { kind: 'nameplate', tokenId: scene.tokens['ally'] ?? '', mode: 50 });
            const unmet = await readDialog(page, shooter, null, 'Lasgun', 'combat-dialog-unknown-targets', true);
            const masked = ['Hostile', 'Neutral', 'Friendly'];
            pass(
                'target-list-unmet-by-disposition',
                unmet.targetOptions.some((o) => o.includes('Hostile')) &&
                    !unmet.targetOptions.some((o) => o.includes('Dialog Target') || o.includes('Dialog Brawler')) &&
                    unmet.targetOptions.some((o) => o.includes('Dialog Ally')) &&
                    unmet.targetOptions.filter((o) => masked.some((m) => o.includes(m))).length >= 2,
                `options ${JSON.stringify(unmet.targetOptions)}`,
            );
            await act(page, { kind: 'nameplate', tokenId: target, mode: 50 });

            await act(page, { kind: 'startCombat', sceneId: scene.sceneId, tokenIds: [shooter, target, scene.tokens['ally'] ?? '', brawler] });

            // --- A combatant hidden in the turn order is not named, even with a public nameplate --
            await act(page, { kind: 'hideCombatant', tokenId: target });
            const hidden = await readDialog(page, shooter, null, 'Lasgun', 'combat-dialog-hidden-combatant', true);
            pass(
                'target-list-hidden-combatant',
                hidden.targetOptions.some((o) => o.includes('Hostile')) && !hidden.targetOptions.some((o) => o.includes('Dialog Target')),
                `options ${JSON.stringify(hidden.targetOptions)}`,
            );

            // --- Into melee, then a dead target is out of the fight ----------------------------
            const engaged = await readDialog(page, shooter, target, 'Lasgun');
            pass('into-melee-penalty', engaged.situationals.includes('engagedInMelee'), `situationals ${JSON.stringify(engaged.situationals)}`);
            await act(page, { kind: 'dead', tokenId: target });
            const corpse = await readDialog(page, shooter, target, 'Lasgun');
            pass('dead-target-not-in-melee', !corpse.situationals.includes('engagedInMelee'), `situationals ${JSON.stringify(corpse.situationals)}`);

            // --- Unbraced Heavy, then braced --------------------------------------------------
            const unbraced = await readDialog(page, shooter, brawler, 'Heavy Autogun');
            pass('unbraced-heavy-selected', unbraced.situationals.includes('unbracedHeavy'), `situationals ${JSON.stringify(unbraced.situationals)}`);
            await act(page, { kind: 'brace', tokenId: shooter });
            const braced = await readDialog(page, shooter, brawler, 'Heavy Autogun');
            pass('braced-heavy-clears', !braced.situationals.includes('unbracedHeavy'), `situationals ${JSON.stringify(braced.situationals)}`);

            // --- Defensive Stance: -20 WS for the melee attacker -------------------------------
            await act(page, { kind: 'defensiveStance', actorId: brawlerActor, tokenId: brawler });
            const melee = await readDialog(page, shooter, brawler, 'Chainsword');
            pass('defensive-stance-penalty', melee.situationals.includes('defensiveStance'), `situationals ${JSON.stringify(melee.situationals)}`);

            // --- Half Aim after a Half Action --------------------------------------------------
            await act(page, { kind: 'takeTurn', tokenId: shooter });
            await act(page, { kind: 'spendHalf', actorId: shooterActor, tokenId: shooter });
            const aimed = await readDialog(page, shooter, brawler, 'Lasgun', 'combat-dialog-half-aim-spent');
            pass('half-aim-greys-after-half-action', aimed.halfAimDisabled, 'Half Aim stayed open after a Half Action');
        } finally {
            await act(page, { kind: 'endCombat' }).catch(() => 'ignored');
            await page.evaluate(async () => globalThis.wh40kAttack.teardown());
        }

        const failures: string[] = [];
        for (const flow of COMBAT_DIALOG_FLOWS) {
            const detail = passed.get(flow);
            if (detail === null) recordCoverage('combat-dialog.flow', flow);
            else failures.push(`flow ${flow}: ${detail ?? 'flow did not run'}`);
        }
        expect(failures, failures.join('\n')).toEqual([]);
    });
});
