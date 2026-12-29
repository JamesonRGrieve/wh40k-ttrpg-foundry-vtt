import type { Page } from '@playwright/test';
import { installAttackHarness, leanWeapon } from './lib/attack-harness';
import { popOutChatMessage } from './lib/chat-capture';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { compendiumUuid } from './lib/pack-lookup';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B (#768): a turn's actions are spent by what the character does, on a live canvas.
 *
 * - An attack spends its Half Action; a Half Aim taken first is selected in the dialog and used up.
 * - A player with one Half Action left finds a Full Action attack mode closed.
 * - A Desperado who has moved gets a Standard Attack with a pistol as a Free Action, once.
 * - Undoing a declared move gives its action back; so does Undo on an attack's card.
 * - A first step of one square offers a Full Move; diagonal squares cost what the ruler shows, so the whole
 *   Full Move can be walked; past it the GM is asked, and may move freely.
 * - The Combat tab greys an action the turn can't pay for.
 *
 * Each flow records under `turn-budget.flow`. Keys MUST match TURN_BUDGET_FLOWS in
 * scripts/e2e-coverage.mjs.
 */
const TURN_BUDGET_FLOWS = [
    'aim-taken-is-selected',
    'attack-spends-and-uses-aim',
    'full-action-closed-for-player',
    'sheet-action-greys',
    'free-attack-after-move',
    'free-attack-spends-nothing',
    'free-attack-once',
    'undo-refunds-move',
    'undo-refunds-attack',
    'full-move-on-first-step',
    'diagonals-cost-what-the-ruler-shows',
    'gm-moves-past-limit',
] as const;
type FlowName = (typeof TURN_BUDGET_FLOWS)[number];

const LASPISTOL = compendiumUuid({ line: 'dh2', category: 'weapons' }, 'f1G2h3I4j5K6l7M8');
const DESPERADO = compendiumUuid({ line: 'dh2', category: 'origins' }, 'DH2DspRle0000016');

const TOKENS = [
    {
        key: 'shooter',
        name: 'Budget Shooter',
        type: 'dh2-character',
        x: 300,
        y: 500,
        disposition: 1,
        // Without Agility a character has no Move at all.
        system: { characteristics: { agility: { base: 30 } } },
        items: [leanWeapon('Laspistol', LASPISTOL, 30), { name: 'Desperado', type: 'originPath', _stats: { compendiumSource: DESPERADO } }],
    },
    { key: 'target', name: 'Budget Target', type: 'dh2-npc', x: 1000, y: 500, disposition: -1 },
];

/** What the attack dialog shows about cost. */
interface CostView {
    /** The Standard Attack card's action badge. */
    standardCost: string;
    /** The aim option selected, by key, and its badge. */
    aim: string;
    aimCost: string;
    /** The attack modes closed to this user. */
    closed: string[];
}

/** Open the attack dialog, read its costs, capture it, and close it unrolled. With `asPlayer` this client's user reads as a player. */
async function readCosts(page: Page, firer: string, target: string, shot: string, asPlayer = false): Promise<CostView> {
    const view = await page.evaluate(
        async ({ firerId, targetId, player }) => {
            const root = '/systems/wh40k-rpg/module';
            interface DialogLike {
                rendered: boolean;
                element: HTMLElement;
            }
            const targeted = (await import(/* @vite-ignore */ `${root}/actions/targeted-action-manager.js`)) as {
                DHTargetedActionManager: { performWeaponAttack: (f: object, t: object | null, w: object) => void };
            };
            const dialogModule = (await import(/* @vite-ignore */ `${root}/applications/prompts/unified-roll-dialog.js`)) as { default: new () => object };
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                canvas: { tokens: { get: (id: string) => { actor: { items: { contents: Array<{ name: string }> } } | null } | undefined } };
                foundry: { applications: { instances: Map<string, object> } };
                game: { user: object };
            };
            const firerToken = g.canvas.tokens.get(firerId);
            const weapon = firerToken?.actor?.items.contents.find((item) => item.name === 'Laspistol');
            const targetToken = g.canvas.tokens.get(targetId);
            if (firerToken === undefined || weapon === undefined || targetToken === undefined) throw new Error('no shooter, pistol or target');
            const open = (): DialogLike | undefined =>
                [...g.foundry.applications.instances.values()].find(
                    (app): app is DialogLike => app instanceof dialogModule.default && (app as DialogLike).rendered,
                );
            if (player) Object.defineProperty(g.game.user, 'isGM', { get: () => false, configurable: true });
            try {
                targeted.DHTargetedActionManager.performWeaponAttack(firerToken, targetToken, weapon);
                await globalThis.wh40kE2E.waitFor(() => open() !== undefined, 'attack dialog', globalThis.wh40kE2E.scaledMs(15_000));
                await globalThis.wh40kE2E.settle(500);
            } finally {
                if (player) delete (g.game.user as { isGM?: boolean }).isGM;
            }
            const element = open()?.element;
            const badge = (card: Element | null | undefined): string => card?.children.item(2)?.textContent.trim() ?? '';
            const aims = [...(element?.querySelectorAll<HTMLButtonElement>('[data-action="selectAimMode"]') ?? [])];
            const aim = aims.find((card) => card.classList.contains('tw-border-gold-raw'));
            return {
                standardCost: badge(element?.querySelector('[data-mode-key="standard"]')),
                aim: aim?.dataset['aimKey'] ?? '',
                aimCost: badge(aim),
                closed: [...(element?.querySelectorAll<HTMLButtonElement>('[data-action="selectAttackMode"]') ?? [])]
                    .filter((card) => card.disabled)
                    .map((card) => card.dataset['modeKey'] ?? ''),
            };
        },
        { firerId: firer, targetId: target, player: asPlayer },
    );
    await snap(page, shot);
    await page.evaluate(async () => {
        const root = '/systems/wh40k-rpg/module';
        const dialogModule = (await import(/* @vite-ignore */ `${root}/applications/prompts/unified-roll-dialog.js`)) as {
            default: new () => object;
        };
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as { foundry: { applications: { instances: Map<string, { close: () => Promise<void> }> } } };
        const dialogs = [...g.foundry.applications.instances.values()].filter((app) => app instanceof dialogModule.default);
        await Promise.all(dialogs.map(async (app) => app.close()));
    });
    return view;
}

/** Page-side steps against the system's own modules; each answers the shooter's Half Actions left. */
type Step =
    | { kind: 'startCombat'; sceneId: string; tokenIds: string[]; tokenId: string; actorId: string }
    | { kind: 'freshTurn' | 'aimHalf' | 'declaredMove' | 'undoMove' | 'left'; tokenId: string; actorId: string }
    | { kind: 'endCombat' };

async function act(page: Page, step: Step): Promise<number> {
    return page.evaluate(async (s) => {
        const root = '/systems/wh40k-rpg/module';
        interface CombatLike {
            turns: Array<{ tokenId: string | null }>;
            combatant: { tokenId: string | null } | null;
            update: (d: object) => Promise<object>;
            delete: () => Promise<object>;
            createEmbeddedDocuments: (t: string, d: object[]) => Promise<object[]>;
            startCombat: () => Promise<object>;
        }
        interface TokenDocLike {
            x: number;
            y: number;
            update: (d: object, o: object) => Promise<object>;
            setFlag: (scope: string, key: string, value: string) => Promise<object>;
        }
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as {
            Combat: { create: (d: object) => Promise<CombatLike> };
            game: { combats: { contents: CombatLike[] }; combat: CombatLike | null };
            canvas: { tokens: { get: (id: string) => { document: TokenDocLike } | undefined; undoHistory: () => Promise<object[]> } };
        };
        const { settle, waitFor, scaledMs: scaled } = globalThis.wh40kE2E;
        if (s.kind === 'endCombat') {
            await Promise.all(g.game.combats.contents.map(async (combat) => combat.delete()));
            return 0;
        }
        const economy = (await import(/* @vite-ignore */ `${root}/rules/action-economy.js`)) as {
            actionBudgetForActor: (a: string, t: string | null) => { halfRemaining: number } | null;
            resetActionsForActor: (a: string, t: string | null) => object | null;
            spendActionForActor: (a: string, k: string, t: string | null) => object | null;
            takeAimForActor: (a: string, k: string, t: string | null) => Promise<void>;
        };
        const movement = (await import(/* @vite-ignore */ `${root}/rules/movement-enforcement.js`)) as {
            writeDeclared: (combatant: object | null, declared: string) => Promise<void>;
        };
        const takeTurn = async (): Promise<void> => {
            const turn = g.game.combat?.turns.findIndex((c) => c.tokenId === s.tokenId) ?? -1;
            await g.game.combat?.update({ turn });
            await waitFor(() => g.game.combat?.combatant?.tokenId === s.tokenId, "the shooter's turn", scaled(10_000));
        };
        if (s.kind === 'startCombat') {
            const combat = await g.Combat.create({ scene: s.sceneId, active: true });
            await combat.createEmbeddedDocuments(
                'Combatant',
                s.tokenIds.map((tokenId) => ({ tokenId, sceneId: s.sceneId })),
            );
            await combat.startCombat();
            await takeTurn();
        } else if (s.kind === 'freshTurn') {
            // Pass the turn on and take it back, so the turn start clears what the last turn recorded.
            const other = g.game.combat?.turns.findIndex((c) => c.tokenId !== s.tokenId) ?? 0;
            await g.game.combat?.update({ turn: other });
            await settle(500);
            await takeTurn();
        } else if (s.kind === 'aimHalf') {
            await economy.takeAimForActor(s.actorId, 'half', s.tokenId);
        } else if (s.kind === 'declaredMove') {
            // What picking "Half Move" in the prompt does: spend, declare, then repeat the move.
            const doc = g.canvas.tokens.get(s.tokenId)?.document;
            economy.spendActionForActor(s.actorId, 'half', s.tokenId);
            await movement.writeDeclared(g.game.combat?.combatant ?? null, 'half');
            await doc?.update({ x: doc.x + 100 }, { wh40kMoveDeclared: true, wh40kDeclaredBefore: 'none' });
        } else if (s.kind === 'undoMove') {
            await g.canvas.tokens.undoHistory();
        }
        // The combatant flags are written without waiting for them.
        await settle(800);
        return economy.actionBudgetForActor(s.actorId, s.tokenId)?.halfRemaining ?? -1;
    }, step);
}

/** Undo an attack from its card, as the player does: the button, then Confirm. */
async function undoAttack(page: Page, messageId: string): Promise<void> {
    await page.evaluate(async (id) => {
        const { pollUntil, settle } = globalThis.wh40kE2E;
        document.querySelector<HTMLButtonElement>(`#sidebar .chat-log .message[data-message-id="${id}"] .roll-control__undo`)?.click();
        const confirm = '.confirmation-dialog [data-action="confirm"]';
        await pollUntil(() => document.querySelector(confirm) !== null, 8000);
        document.querySelector<HTMLButtonElement>(confirm)?.click();
        await settle(1500);
    }, messageId);
}

/** Where a token stands, after moving it by `by` squares, or straight to `to` as a placement. */
async function moveToken(
    page: Page,
    tokenId: string,
    move: { by: { x: number; y: number } } | { to: { x: number; y: number } },
): Promise<{ x: number; y: number }> {
    return page.evaluate(
        async ({ id, step }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                canvas: {
                    tokens: { get: (i: string) => { document: { x: number; y: number; update: (d: object, o?: object) => Promise<object> } } | undefined };
                };
            };
            const doc = g.canvas.tokens.get(id)?.document;
            if (doc === undefined) throw new Error('no token');
            if ('to' in step) await doc.update(step.to, { teleport: true });
            else await doc.update({ x: doc.x + step.by.x * 100, y: doc.y + step.by.y * 100 });
            await globalThis.wh40kE2E.settle(1000);
            return { x: doc.x, y: doc.y };
        },
        { id: tokenId, step: move },
    );
}

/** The move prompt: what it says and offers, captured, then answered with `pick`. */
async function answerMovePrompt(page: Page, shot: string, pick: string): Promise<{ text: string; offered: string[] }> {
    const dialog = page.locator('.application.dialog', { has: page.locator('footer [data-action="free"]') }).last();
    await dialog.waitFor({ timeout: scaledMs(10_000) });
    const offered = await dialog.locator('footer [data-action]').evaluateAll((buttons) => buttons.map((button) => button.getAttribute('data-action') ?? ''));
    const text = (await dialog.innerText()).replace(/\s+/g, ' ');
    await snap(page, shot, { selector: '.application.dialog' });
    await dialog.locator(`footer [data-action="${pick}"]`).click();
    await page.waitForTimeout(scaledMs(1500));
    return { text, offered };
}

/** A token's Full Move in metres. */
async function fullMoveOf(page: Page, tokenId: string): Promise<number> {
    return page.evaluate((id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as {
            canvas: { tokens: { get: (i: string) => { document: { actor: { system: { movement: { full: number } } } | null } } | undefined } };
        };
        return g.canvas.tokens.get(id)?.document.actor?.system.movement.full ?? 0;
    }, tokenId);
}

/** The Combat tab's state for one action button, with the sheet captured. */
async function sheetAction(page: Page, actorId: string, key: string, shot: string): Promise<string | null> {
    const sheetId = await page.evaluate(async (id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as {
            game: {
                actors: {
                    get: (
                        i: string,
                    ) =>
                        | { sheet: { id: string; render: (force: boolean) => Promise<object>; changeTab: (tab: string, group: string) => void } | null }
                        | undefined;
                };
            };
        };
        const sheet = g.game.actors.get(id)?.sheet;
        if (sheet == null) throw new Error('no sheet');
        await sheet.render(true);
        sheet.changeTab('combat', 'primary');
        await globalThis.wh40kE2E.settle(500);
        return sheet.id;
    }, actorId);
    const button = page.locator(`#${sheetId} [data-action-key="${key}"]`);
    await button.scrollIntoViewIfNeeded();
    const state = await button.getAttribute('aria-disabled');
    await snap(page, shot, { selector: `#${sheetId}`, closeWindows: true, keepWindow: sheetId });
    await page.evaluate(async (id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as { game: { actors: { get: (i: string) => { sheet: { close: () => Promise<void> } | null } | undefined } } };
        await g.game.actors.get(id)?.sheet?.close();
    }, actorId);
    return state;
}

test.describe.serial("a turn's action budget (Tier B, #768)", () => {
    test.setTimeout(scaledMs(420_000));
    test('attacks, aims and moves spend the turn, and an undone move gives it back', async ({ page }) => {
        await joinOrSkip(page);
        await installAttackHarness(page);
        const passed = new Map<FlowName, string | null>();
        const pass = (flow: FlowName, ok: boolean, detail: string): void => {
            passed.set(flow, ok ? null : detail);
        };
        try {
            const scene = await page.evaluate(async (tokens) => globalThis.wh40kAttack.setup({ width: 1600, height: 1000, tokens }), TOKENS);
            const tokenId = scene.tokens['shooter'] ?? '';
            const actorId = scene.actors['shooter'] ?? '';
            const target = scene.tokens['target'] ?? '';
            const shoot = async (): Promise<string> => {
                const shot = await page.evaluate(
                    async ({ firer, aimedAt }) =>
                        globalThis.wh40kAttack.attack({
                            firer,
                            target: aimedAt,
                            weaponName: 'Laspistol',
                            faces: [
                                [9, 10],
                                [5, 10],
                            ],
                        }),
                    { firer: tokenId, aimedAt: target },
                );
                return shot.messageIds.at(0) ?? '';
            };
            await act(page, { kind: 'startCombat', sceneId: scene.sceneId, tokenIds: [tokenId, target], tokenId, actorId });

            // --- Half Aim from the sheet, then the attack ---------------------------------------
            const afterAim = await act(page, { kind: 'aimHalf', tokenId, actorId });
            const aimed = await readCosts(page, tokenId, target, 'turn-budget-half-aim-taken');
            pass('aim-taken-is-selected', afterAim === 1 && aimed.aim === 'half' && aimed.aimCost === 'Taken', `left ${afterAim}, ${JSON.stringify(aimed)}`);
            const player = await readCosts(page, tokenId, target, 'turn-budget-full-action-closed', true);
            pass(
                'full-action-closed-for-player',
                player.closed.includes('overwatch') && !player.closed.includes('standard'),
                `closed ${JSON.stringify(player.closed)}`,
            );
            const greyed = await sheetAction(page, actorId, 'aimFull', 'turn-budget-sheet-greyed');
            pass('sheet-action-greys', greyed === 'true', `aria-disabled ${greyed ?? 'null'}`);
            await shoot();
            const afterShot = await act(page, { kind: 'left', tokenId, actorId });
            const spent = await readCosts(page, tokenId, target, 'turn-budget-spent');
            pass('attack-spends-and-uses-aim', afterShot === 0 && spent.aim === 'none', `left ${afterShot}, aim ${spent.aim}`);

            // --- Move, then Move and Shoot ------------------------------------------------------
            await act(page, { kind: 'freshTurn', tokenId, actorId });
            const afterMove = await act(page, { kind: 'declaredMove', tokenId, actorId });
            const free = await readCosts(page, tokenId, target, 'turn-budget-move-and-shoot');
            pass('free-attack-after-move', afterMove === 1 && free.standardCost === 'Free', `left ${afterMove}, cost ${free.standardCost}`);
            await shoot();
            const afterFree = await act(page, { kind: 'left', tokenId, actorId });
            pass('free-attack-spends-nothing', afterFree === 1, `left ${afterFree}`);
            const again = await readCosts(page, tokenId, target, 'turn-budget-free-attack-used');
            pass('free-attack-once', again.standardCost === 'Half', `cost ${again.standardCost}`);

            // --- Undo a declared move -----------------------------------------------------------
            const fresh = await act(page, { kind: 'freshTurn', tokenId, actorId });
            const moved = await act(page, { kind: 'declaredMove', tokenId, actorId });
            const undone = await act(page, { kind: 'undoMove', tokenId, actorId });
            pass('undo-refunds-move', fresh === 2 && moved === 1 && undone === 2, `fresh ${fresh}, moved ${moved}, undone ${undone}`);

            // --- Undo an attack from its card ---------------------------------------------------
            const cardId = await shoot();
            const afterAttack = await act(page, { kind: 'left', tokenId, actorId });
            await undoAttack(page, cardId);
            const afterUndo = await act(page, { kind: 'left', tokenId, actorId });
            await snap(page, 'turn-budget-attack-undone', { selector: await popOutChatMessage(page, cardId) });
            pass('undo-refunds-attack', afterAttack === 1 && afterUndo === 2, `card ${cardId}, after ${afterAttack}, undone ${afterUndo}`);

            // --- Walk a Full Move square by square, diagonally, then past it ----------------------
            await moveToken(page, tokenId, { to: { x: 100, y: 100 } });
            await act(page, { kind: 'freshTurn', tokenId, actorId });
            const full = await fullMoveOf(page, tokenId);
            await moveToken(page, tokenId, { by: { x: 1, y: 1 } });
            const first = await answerMovePrompt(page, 'turn-budget-first-step-prompt', 'full');
            const paid = await act(page, { kind: 'left', tokenId, actorId });
            pass(
                'full-move-on-first-step',
                full > 2 && ['half', 'full', 'run'].every((choice) => first.offered.includes(choice)) && paid === 0,
                `full ${full}, left ${paid}, ${JSON.stringify(first)}`,
            );
            // Zigzag, so the walk stays clear of the target.
            let at = { x: 0, y: 0 };
            for (let step = 1; step < full; step += 1) {
                // eslint-disable-next-line no-await-in-loop -- sequential: each step starts where the last one ended
                at = await moveToken(page, tokenId, { by: { x: 1, y: step % 2 === 0 ? 1 : -1 } });
            }
            await snap(page, 'turn-budget-full-move-walked', { selector: '#board' });
            pass('diagonals-cost-what-the-ruler-shows', at.x === 100 + full * 100, `full ${full}, stands at ${JSON.stringify(at)}`);
            const held = await moveToken(page, tokenId, { by: { x: 1, y: 0 } });
            const past = await answerMovePrompt(page, 'turn-budget-gm-past-limit', 'free');
            const freed = await moveToken(page, tokenId, { by: { x: 0, y: 0 } });
            pass(
                'gm-moves-past-limit',
                held.x === at.x && past.offered.length === 1 && past.text.includes('0m left') && freed.x === at.x + 100,
                `held ${JSON.stringify(held)}, freed ${JSON.stringify(freed)}, ${JSON.stringify(past)}`,
            );
        } finally {
            await act(page, { kind: 'endCombat' }).catch(() => 0);
            await page.evaluate(async () => globalThis.wh40kAttack.teardown());
        }

        const failures: string[] = [];
        for (const flow of TURN_BUDGET_FLOWS) {
            const detail = passed.get(flow);
            if (detail === null) recordCoverage('turn-budget.flow', flow);
            else failures.push(`flow ${flow}: ${detail ?? 'flow did not run'}`);
        }
        expect(failures, failures.join('\n')).toEqual([]);
    });
});
