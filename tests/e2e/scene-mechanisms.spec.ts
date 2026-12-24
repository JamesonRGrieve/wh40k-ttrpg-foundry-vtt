import type { Page } from '@playwright/test';
import { type HarnessScene, installAttackHarness } from './lib/attack-harness';
import { canvasClip } from './lib/canvas-capture';
import { popOutChatMessage } from './lib/chat-capture';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B: scene mechanisms on a live canvas.
 *
 * A DH2 character stands by a locked, damaged door and a sealed cogitator terminal:
 * - a click on the locked door offers its two methods (Tech-Use to unlock, Strength to
 *   force); a passed Tech-Use test unlocks it, a failed Strength test leaves it locked,
 *   a passed one forces it open, and the card shows the mechanism's difficulty;
 * - a sealed door offers nothing and says so;
 * - the token HUD offers "Use Cogitator" beside the terminal; the console offers only
 *   its seal until a Tech-Use test passes; then its menu opens the tagged doors, its
 *   submenu switches the tagged light off and wakes the tagged region, and its records
 *   entry opens the records terminal.
 *
 * The run is a GM's, so the changes are made directly; the player-to-GM relay is
 * covered by the unit tests. Grid: 100 px; the character stands at (500, 500), the
 * terminal on the next square east.
 *
 * Each flow records under `mechanism.flow`. Keys MUST match MECHANISM_FLOWS in
 * scripts/e2e-coverage.mjs.
 */
const MECHANISM_FLOWS = [
    'door-control-installed',
    'door-offers-methods',
    'door-pass-unlocks',
    'door-card-shows-difficulty',
    'door-fail-holds',
    'door-pass-forces-open',
    'sealed-door-refuses',
    'cogitator-hud-button',
    'cogitator-sealed-until-passed',
    'cogitator-command-opens-door',
    'cogitator-submenu-light',
    'cogitator-submenu-region',
    'cogitator-records-open-terminal',
] as const;
type FlowName = (typeof MECHANISM_FLOWS)[number];

const DS = { CLOSED: 0, OPEN: 1, LOCKED: 2 };
/** The tester's token and the terminal tile, by their centres on the canvas. */
const TESTER_CENTRE = { x: 550, y: 550 };
const TERMINAL_CENTRE = { x: 650, y: 550 };

const TOKENS = [
    {
        key: 'tester',
        name: 'Tester',
        type: 'dh2-character',
        x: 500,
        y: 500,
        system: { characteristics: { intelligence: { base: 40 }, strength: { base: 40 } }, skills: { techUse: { advance: 1 } } },
    },
];

/** What the scene holds besides the token. */
interface Fixture {
    gateId: string;
    vaultId: string;
    tileId: string;
    lightId: string;
    regionId: string;
    recordId: string;
}

/** Place the doors, the terminal, the light and the region, and a record Item. */
async function placeFixture(page: Page, sceneId: string): Promise<Fixture> {
    return page.evaluate(async (id) => {
        interface Created {
            id: string;
            uuid: string;
            /** A wall's end points. */
            c?: number[];
        }
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as {
            // A refused create comes back short, so each created slot may be missing.
            game: { scenes: { get: (i: string) => { createEmbeddedDocuments: (t: string, d: object[]) => Promise<Array<Created | undefined>> } | undefined } };
            Item: { create: (d: object) => Promise<Created> };
        };
        const scene = g.game.scenes.get(id);
        if (scene === undefined) throw new Error('no scene');
        const record = await g.Item.create({ name: 'Interment Ledger', type: 'gear', system: { description: { value: '<p>Interred: three.</p>' } } });
        const doors = await scene.createEmbeddedDocuments('Wall', [
            {
                c: [400, 300, 400, 400],
                door: 1,
                ds: 2,
                flags: {
                    'wh40k-rpg': {
                        tag: 'crypt-gate',
                        door: {
                            condition: 'damaged',
                            lock: 'jammed',
                            methods: [
                                { test: 'skill', key: 'techUse', modifier: -10, result: 'unlock' },
                                { test: 'characteristic', key: 'strength', modifier: -20, result: 'open' },
                            ],
                        },
                    },
                },
            },
            { c: [700, 300, 700, 400], door: 1, ds: 2, flags: { 'wh40k-rpg': { tag: 'crypt-gate', door: { condition: 'intact', lock: 'sealed' } } } },
        ]);
        // Foundry returns created documents in any order: find each door by where it stands.
        const gate = doors.find((door) => door?.c?.[0] === 400);
        const vault = doors.find((door) => door?.c?.[0] === 700);
        const [tile] = await scene.createEmbeddedDocuments('Tile', [
            {
                x: 600,
                y: 500,
                width: 100,
                height: 100,
                texture: { src: 'icons/svg/book.svg' },
                flags: {
                    'wh40k-rpg': {
                        cogitator: {
                            title: 'Ossuary Cogitator',
                            reach: 1,
                            lock: 'locked',
                            methods: [{ test: 'skill', key: 'techUse', modifier: -20, result: 'unlock' }],
                            menu: [
                                { label: 'Open crypt gate', action: 'door', target: 'crypt-gate', state: 'open' },
                                { label: 'Burial records', action: 'records', records: [record.uuid] },
                                {
                                    label: 'Maintenance',
                                    action: 'menu',
                                    menu: [
                                        { label: 'Lumen strips off', action: 'light', target: 'lumens', state: 'off' },
                                        { label: 'Wake the sentries', action: 'region', target: 'wake', state: 'on' },
                                    ],
                                },
                            ],
                        },
                    },
                },
            },
        ]);
        const [light] = await scene.createEmbeddedDocuments('AmbientLight', [
            { x: 800, y: 550, config: { bright: 2, dim: 4 }, flags: { 'wh40k-rpg': { tag: 'lumens' } } },
        ]);
        const [region] = await scene.createEmbeddedDocuments('Region', [
            {
                name: 'Sentry wake',
                shapes: [{ type: 'rectangle', x: 900, y: 300, width: 200, height: 200 }],
                behaviors: [{ name: 'Wake', type: 'suppressWeather', disabled: true }],
                flags: { 'wh40k-rpg': { tag: 'wake' } },
            },
        ]);
        if (gate === undefined || vault === undefined || tile === undefined || light === undefined || region === undefined)
            throw new Error('fixture not placed');
        return { gateId: gate.id, vaultId: vault.id, tileId: tile.id, lightId: light.id, regionId: region.id, recordId: record.id };
    }, sceneId);
}

/** The scene state the flows check. */
interface SceneState {
    gate: number;
    vault: number;
    lightHidden: boolean;
    behaviourDisabled: boolean[];
    unsealed: boolean;
}

async function sceneState(page: Page, sceneId: string, fixture: Fixture): Promise<SceneState> {
    return page.evaluate(
        ({ id, f }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                game: {
                    scenes: {
                        get: (i: string) =>
                            | {
                                  walls: { get: (w: string) => { ds: number } | undefined };
                                  lights: { get: (l: string) => { hidden: boolean } | undefined };
                                  regions: { get: (r: string) => { behaviors: { contents: Array<{ disabled: boolean }> } } | undefined };
                                  tiles: {
                                      get: (
                                          t: string,
                                      ) => { getFlag: (s: string, k: string) => boolean | string | number | object | null | undefined } | undefined;
                                  };
                              }
                            | undefined;
                    };
                };
            };
            const scene = g.game.scenes.get(id);
            return {
                gate: scene?.walls.get(f.gateId)?.ds ?? -1,
                vault: scene?.walls.get(f.vaultId)?.ds ?? -1,
                lightHidden: scene?.lights.get(f.lightId)?.hidden ?? false,
                behaviourDisabled: scene?.regions.get(f.regionId)?.behaviors.contents.map((b) => b.disabled) ?? [],
                unsealed: scene?.tiles.get(f.tileId)?.getFlag('wh40k-rpg', 'cogitatorUnsealed') === true,
            };
        },
        { id: sceneId, f: fixture },
    );
}

/** Control the tester's token, so its actor makes the tests. */
async function controlTester(page: Page, tokenId: string): Promise<void> {
    await page.evaluate((id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as { canvas: { tokens: { get: (i: string) => { control: (o: object) => boolean } | undefined } } };
        g.canvas.tokens.get(id)?.control({ releaseOthers: true });
    }, tokenId);
}

/** Click a door's control as the user would. Returns the control's class name and the notices raised. */
async function clickDoor(page: Page, wallId: string): Promise<{ controlClass: string; notices: string[] }> {
    return page.evaluate(async (id) => {
        interface DoorControlLike {
            constructor: { name: string };
            _onMouseDown: (event: object) => boolean | object | undefined;
        }
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as {
            canvas: { walls: { get: (i: string) => { doorControl: DoorControlLike | null } | undefined } };
            ui: { notifications: { info: (m: string) => void } };
        };
        const control = g.canvas.walls.get(id)?.doorControl ?? null;
        if (control === null) return { controlClass: '', notices: [] };
        const notices: string[] = [];
        const notifications = g.ui.notifications;
        const info = notifications.info;
        notifications.info = (m: string): void => {
            notices.push(m);
            info.call(notifications, m);
        };
        const restoreInfo = (): void => {
            notifications.info = info;
        };
        try {
            control._onMouseDown({ button: 0, nativeEvent: { button: 0 }, stopPropagation: () => undefined });
            await new Promise((resolve) => {
                setTimeout(resolve, 300);
            });
        } finally {
            restoreInfo();
        }
        return { controlClass: control.constructor.name, notices };
    }, wallId);
}

/** The labels of the open method picker's choices; empty when no picker opened. */
async function pickerChoices(page: Page): Promise<string[]> {
    return page.evaluate(async () => {
        await globalThis.wh40kE2E.pollUntil(() => document.querySelector('[data-item-choices] button') !== null, 8000);
        return [...document.querySelectorAll<HTMLButtonElement>('[data-item-choices] button')].map((b) => b.textContent.trim());
    });
}

async function pickChoice(page: Page, index: number): Promise<void> {
    await page.evaluate((i) => {
        document.querySelector<HTMLButtonElement>(`[data-item-choices] button[data-action="${String(i)}"]`)?.click();
    }, index);
}

/** Roll the roll dialog that opens next with `face` on the d100; the text and id of the card it posts. */
async function rollNextDialog(page: Page, face: number): Promise<{ opened: boolean; card: string; cardId: string | null }> {
    return page.evaluate(async (d100) => {
        interface RollApp {
            element?: HTMLElement;
            _systemRoll: () => Promise<void>;
            close: () => Promise<void>;
        }
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as {
            game: { messages: { contents: Array<{ id: string; content: string }> } };
            CONFIG: { Dice: { randomUniform: () => number } };
            foundry: { applications: { instances: Map<string, RollApp> } };
        };
        const before = new Set(g.game.messages.contents.map((m) => m.id));
        const findDialog = (): RollApp | null =>
            [...g.foundry.applications.instances.values()].find((app) => app.element?.classList.contains('unified-roll-dialog') === true) ?? null;
        const opened = await globalThis.wh40kE2E.pollUntil(() => findDialog() !== null, 8000);
        const dialog = findDialog();
        if (dialog === null) return { opened, card: '', cardId: null };
        const dice = g.CONFIG.Dice;
        const original = dice.randomUniform;
        const queue = [1 - (d100 - 0.5) / 100];
        dice.randomUniform = (): number => queue.shift() ?? 0.5;
        try {
            await dialog._systemRoll();
        } finally {
            dice.randomUniform = original;
            await findDialog()
                ?.close()
                .catch(() => undefined);
        }
        await globalThis.wh40kE2E.pollUntil(() => g.game.messages.contents.some((m) => !before.has(m.id)), 8000);
        const posted = g.game.messages.contents.filter((m) => !before.has(m.id)).at(-1);
        const text = posted === undefined ? '' : new DOMParser().parseFromString(posted.content, 'text/html').body.textContent.replace(/\s+/g, ' ');
        return { opened, card: text, cardId: posted?.id ?? null };
    }, face);
}

/** Poll until the scene state satisfies `ok`, then return it. */
async function waitForState(page: Page, sceneId: string, fixture: Fixture, ok: (s: SceneState) => boolean): Promise<SceneState> {
    const deadline = Date.now() + scaledMs(8000);
    let state = await sceneState(page, sceneId, fixture);
    while (!ok(state) && Date.now() < deadline) {
        // eslint-disable-next-line no-await-in-loop -- polling: each read waits for the last write to land
        await page.waitForTimeout(150);
        // eslint-disable-next-line no-await-in-loop -- polling
        state = await sceneState(page, sceneId, fixture);
    }
    return state;
}

async function setWall(page: Page, sceneId: string, wallId: string, ds: number): Promise<void> {
    await page.evaluate(
        async ({ id, wall, state }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                game: { scenes: { get: (i: string) => { updateEmbeddedDocuments: (t: string, u: object[]) => Promise<object[]> } | undefined } };
            };
            await g.game.scenes.get(id)?.updateEmbeddedDocuments('Wall', [{ _id: wall, ds: state }]);
        },
        { id: sceneId, wall: wallId, state: ds },
    );
}

/** The console rows and controls on screen. */
async function consoleView(page: Page): Promise<{ open: boolean; rows: string[]; sealed: boolean; back: boolean }> {
    return page.evaluate(() => {
        const root = document.querySelector('[id^="wh40k-cogitator-console-"]');
        return {
            open: root !== null,
            rows: [...(root?.querySelectorAll<HTMLButtonElement>('[data-action="runEntry"]') ?? [])].map((b) => b.textContent.trim()),
            sealed: root?.querySelector('[data-action="breakSeal"]') !== null && root !== null,
            back: root?.querySelector('[data-action="back"]') != null,
        };
    });
}

async function clickConsole(page: Page, selector: string): Promise<void> {
    await page.evaluate((sel) => {
        document.querySelector<HTMLElement>(`[id^="wh40k-cogitator-console-"] ${sel}`)?.click();
    }, selector);
    await page.waitForTimeout(250);
}

test.describe.serial('scene mechanisms (Tier B)', () => {
    test.setTimeout(scaledMs(300_000));
    test('locked doors take a test; a cogitator unseals and its menu acts on the scene', async ({ page }) => {
        await joinOrSkip(page);
        await installAttackHarness(page);
        const passed = new Map<FlowName, string | null>();
        const pass = (flow: FlowName, ok: boolean, detail: string): void => {
            passed.set(flow, ok ? null : detail);
        };
        let recordId: string | null = null;
        try {
            const scene: HarnessScene = await page.evaluate(async (tokens) => globalThis.wh40kAttack.setup({ width: 1400, height: 1000, tokens }), TOKENS);
            const fixture = await placeFixture(page, scene.sceneId);
            recordId = fixture.recordId;
            const tokenId = scene.tokens['tester'] ?? '';
            await controlTester(page, tokenId);

            // --- The door: offer, unlock, fail, force --------------------------------------
            const first = await clickDoor(page, fixture.gateId);
            pass('door-control-installed', first.controlClass === 'MechanismDoorControl', `control class ${JSON.stringify(first.controlClass)}`);
            const choices = await pickerChoices(page);
            pass(
                'door-offers-methods',
                choices.length === 2 && choices[0].includes('Tech-Use') && choices[1].includes('Strength'),
                `choices ${JSON.stringify(choices)}`,
            );
            if (choices.length > 0) await snap(page, 'mechanism-door-methods', { selector: '.application.dialog', keepWindow: 'dialog' });
            await pickChoice(page, 0);
            const unlock = await rollNextDialog(page, 5);
            const afterUnlock = await waitForState(page, scene.sceneId, fixture, (s) => s.gate === DS.CLOSED);
            pass(
                'door-pass-unlocks',
                unlock.opened && afterUnlock.gate === DS.CLOSED,
                `opened ${String(unlock.opened)}; gate ${afterUnlock.gate}; card ${unlock.card.slice(0, 300)}`,
            );
            pass(
                'door-card-shows-difficulty',
                unlock.card.includes('Mechanism difficulty') && unlock.card.includes('The lock gives'),
                `card ${unlock.card.slice(0, 400)}`,
            );
            if (unlock.cardId !== null) await snap(page, 'mechanism-door-unlock-card', { selector: await popOutChatMessage(page, unlock.cardId) });
            // The popped-out card would sit over the token HUD and the console captured later.
            await page.evaluate(async () => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                const g = globalThis as unknown as { foundry: { applications: { instances: Map<string, { id: string; close: () => Promise<object> }> } } };
                const popouts = [...g.foundry.applications.instances.values()].filter((app) => app.id.includes('chat-popout'));
                await Promise.all(popouts.map(async (app) => app.close().catch(() => undefined)));
            });

            await setWall(page, scene.sceneId, fixture.gateId, DS.LOCKED);
            await clickDoor(page, fixture.gateId);
            await pickerChoices(page);
            await pickChoice(page, 1);
            const fail = await rollNextDialog(page, 95);
            const afterFail = await sceneState(page, scene.sceneId, fixture);
            pass(
                'door-fail-holds',
                fail.opened && afterFail.gate === DS.LOCKED && fail.card.includes('does not give'),
                `gate ${afterFail.gate}; card ${fail.card.slice(0, 300)}`,
            );

            await clickDoor(page, fixture.gateId);
            await pickerChoices(page);
            await pickChoice(page, 1);
            const force = await rollNextDialog(page, 5);
            const afterForce = await waitForState(page, scene.sceneId, fixture, (s) => s.gate === DS.OPEN);
            pass('door-pass-forces-open', force.opened && afterForce.gate === DS.OPEN, `gate ${afterForce.gate}; card ${force.card.slice(0, 300)}`);

            const sealed = await clickDoor(page, fixture.vaultId);
            const sealedChoices = await page.evaluate(() => document.querySelectorAll('[data-item-choices] button').length);
            pass(
                'sealed-door-refuses',
                sealedChoices === 0 && sealed.notices.some((n) => n.includes('sealed')),
                `choices ${sealedChoices}; notices ${sealed.notices.join(' | ')}`,
            );

            // --- The cogitator -------------------------------------------------------------
            const hud = await page.evaluate(async (id) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                const g = globalThis as unknown as {
                    canvas: {
                        tokens: { get: (i: string) => object | undefined };
                        hud: { render: (o: object) => Promise<object>; token: { bind: (t: object) => Promise<object> } };
                    };
                };
                const token = g.canvas.tokens.get(id);
                if (token === undefined) return [];
                // The HUD container is a frameless window on <body>; a capture that closes the
                // floating windows closes it too, and the token HUD then has nowhere to mount.
                if (document.getElementById('hud') === null) await g.canvas.hud.render({ force: true });
                await g.canvas.hud.token.bind(token);
                await globalThis.wh40kE2E.pollUntil(() => document.querySelector('#token-hud [data-action="useCogitator"]') !== null, 8000);
                // Only a button a user can see and click counts: it has a size and is the top element at its centre.
                return [...document.querySelectorAll<HTMLElement>('#token-hud [data-action="useCogitator"]')]
                    .filter((b) => {
                        const box = b.getBoundingClientRect();
                        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
                        return box.width > 0 && box.height > 0 && top?.closest('[data-action="useCogitator"]') === b;
                    })
                    .map((b) => b.title);
            }, tokenId);
            pass('cogitator-hud-button', hud.length === 1 && hud[0] === 'Use Ossuary Cogitator', `buttons ${JSON.stringify(hud)}`);
            if (hud.length > 0) {
                // The HUD frames the token, so its centre is the canvas: capture the token and terminal's area instead.
                const clip = await canvasClip(page, [TESTER_CENTRE, TERMINAL_CENTRE], 250);
                await snap(page, 'mechanism-cogitator-hud', clip === null ? { selector: '#board' } : { clip });
            }
            await page.evaluate(() => {
                document.querySelector<HTMLElement>('#token-hud [data-action="useCogitator"]')?.click();
            });
            await page.waitForTimeout(400);

            const sealedView = await consoleView(page);
            if (sealedView.open)
                await snap(page, 'mechanism-cogitator-sealed', { selector: '[id^="wh40k-cogitator-console-"]', keepWindow: 'wh40k-cogitator-console' });
            await clickConsole(page, '[data-action="breakSeal"]');
            const seal = await rollNextDialog(page, 5);
            const afterSeal = await waitForState(page, scene.sceneId, fixture, (s) => s.unsealed);
            await page.waitForTimeout(400);
            const openView = await consoleView(page);
            pass(
                'cogitator-sealed-until-passed',
                sealedView.open && sealedView.sealed && sealedView.rows.length === 0 && seal.opened && afterSeal.unsealed && openView.rows.length === 3,
                `sealed view ${JSON.stringify(sealedView)}; seal opened ${String(seal.opened)}; unsealed ${String(
                    afterSeal.unsealed,
                )}; open view ${JSON.stringify(openView)}`,
            );
            if (openView.open)
                await snap(page, 'mechanism-cogitator-menu', { selector: '[id^="wh40k-cogitator-console-"]', keepWindow: 'wh40k-cogitator-console' });

            await clickConsole(page, '[data-action="runEntry"][data-index="0"]');
            const afterGate = await waitForState(page, scene.sceneId, fixture, (s) => s.vault === DS.OPEN);
            pass('cogitator-command-opens-door', afterGate.vault === DS.OPEN && afterGate.gate === DS.OPEN, `vault ${afterGate.vault}; gate ${afterGate.gate}`);

            await clickConsole(page, '[data-action="runEntry"][data-index="2"]');
            const submenu = await consoleView(page);
            await clickConsole(page, '[data-action="runEntry"][data-index="0"]');
            const afterLight = await waitForState(page, scene.sceneId, fixture, (s) => s.lightHidden);
            pass(
                'cogitator-submenu-light',
                submenu.back && submenu.rows.length === 2 && afterLight.lightHidden,
                `submenu ${JSON.stringify(submenu)}; light hidden ${String(afterLight.lightHidden)}`,
            );
            await clickConsole(page, '[data-action="runEntry"][data-index="1"]');
            const afterRegion = await waitForState(page, scene.sceneId, fixture, (s) => s.behaviourDisabled.length > 0 && s.behaviourDisabled.every((d) => !d));
            pass(
                'cogitator-submenu-region',
                afterRegion.behaviourDisabled.length === 1 && !afterRegion.behaviourDisabled[0],
                `behaviours ${JSON.stringify(afterRegion.behaviourDisabled)}`,
            );
            const logged = await consoleView(page);
            if (logged.open)
                await snap(page, 'mechanism-cogitator-submenu-log', { selector: '[id^="wh40k-cogitator-console-"]', keepWindow: 'wh40k-cogitator-console' });

            await clickConsole(page, '[data-action="back"]');
            await clickConsole(page, '[data-action="runEntry"][data-index="1"]');
            const terminal = await page.evaluate(async () => {
                await globalThis.wh40kE2E.pollUntil(() => document.querySelector('#wh40k-cogitator-terminal') !== null, 8000);
                return document.querySelector('#wh40k-cogitator-terminal')?.textContent.replace(/\s+/g, ' ') ?? '';
            });
            pass(
                'cogitator-records-open-terminal',
                terminal.includes('Interment Ledger') && terminal.includes('Burial records'),
                `terminal ${terminal.slice(0, 300)}`,
            );
            if (terminal !== '')
                await snap(page, 'mechanism-cogitator-records', { selector: '#wh40k-cogitator-terminal', keepWindow: 'wh40k-cogitator-terminal' });
        } finally {
            await page.evaluate(async (id) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                const g = globalThis as unknown as {
                    game: { items: { get: (i: string) => { delete: () => Promise<object> } | undefined } };
                    foundry: { applications: { instances: Map<string, { id: string; close: () => Promise<object> }> } };
                };
                for (const app of g.foundry.applications.instances.values()) {
                    // eslint-disable-next-line no-await-in-loop -- sequential: close each window this spec opened
                    if (app.id.startsWith('wh40k-cogitator')) await app.close().catch(() => undefined);
                }
                if (id !== null) await g.game.items.get(id)?.delete();
            }, recordId);
            await page.evaluate(async () => globalThis.wh40kAttack.teardown());
        }

        const failures: string[] = [];
        for (const flow of MECHANISM_FLOWS) {
            const detail = passed.get(flow);
            if (detail === null) recordCoverage('mechanism.flow', flow);
            else failures.push(`flow ${flow}: ${detail ?? 'flow did not run'}`);
        }
        expect(failures, failures.join('\n')).toEqual([]);
    });
});
