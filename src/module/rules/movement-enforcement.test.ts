/**
 * Tests for combat movement-enforcement decision logic + wiring (#235).
 *
 * The canvas-touching hook handlers (distance measurement, flag tracking, turn
 * reset) need the Foundry runtime; here we assert the pure decision and that the
 * hooks are registered. The budget maths live in movement-budget.test.ts.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { readRepoFile } from '../testing/repo-file.ts';
import { clearTurnSubscribers } from './combat-turn-hooks.ts';
import { decideTokenMove, movedThisTurn, registerMovementEnforcement } from './movement-enforcement.ts';

describe('decideTokenMove', () => {
    it('only enforces under full automation in an active combat', () => {
        const off = { hasActiveCombat: true, isActorsTurn: false, movedThisTurnMetres: 0, requestedMetres: 99, allowanceMetres: 5 };
        expect(decideTokenMove({ automation: 'display', ...off }).allowed).toBe(true);
        expect(decideTokenMove({ automation: 'none', ...off }).allowed).toBe(true);
        expect(
            decideTokenMove({
                automation: 'full',
                hasActiveCombat: false,
                isActorsTurn: false,
                movedThisTurnMetres: 0,
                requestedMetres: 99,
                allowanceMetres: 5,
            }).allowed,
        ).toBe(true);
    });

    it('blocks off-turn movement under full automation', () => {
        const r = decideTokenMove({
            automation: 'full',
            hasActiveCombat: true,
            isActorsTurn: false,
            movedThisTurnMetres: 0,
            requestedMetres: 1,
            allowanceMetres: 8,
        });
        expect(r.allowed).toBe(false);
        expect(r.reason).toBe('not-your-turn');
    });

    it("blocks an over-budget move on the actor's turn", () => {
        const r = decideTokenMove({
            automation: 'full',
            hasActiveCombat: true,
            isActorsTurn: true,
            movedThisTurnMetres: 6,
            requestedMetres: 4,
            allowanceMetres: 8,
        });
        expect(r.allowed).toBe(false);
        expect(r.reason).toBe('over-budget');
    });

    it("allows a within-budget move on the actor's turn", () => {
        expect(
            decideTokenMove({ automation: 'full', hasActiveCombat: true, isActorsTurn: true, movedThisTurnMetres: 2, requestedMetres: 4, allowanceMetres: 8 })
                .allowed,
        ).toBe(true);
    });
});

describe('movement enforcement wiring (#235)', () => {
    const src = readRepoFile('src/module/rules/movement-enforcement.ts');
    const hooks = readRepoFile('src/module/hooks-manager.ts');
    const turnHooks = readRepoFile('src/module/rules/combat-turn-hooks.ts');

    it('registers the token move-gate hooks and resets via the shared turn-start boundary', () => {
        expect(src).toContain("Hooks.on('preUpdateToken'");
        expect(src).toContain("Hooks.on('updateToken'");
        // The per-turn budget reset moved onto the shared turn-start hook (#413):
        // movement-enforcement subscribes to onTurnStart instead of registering
        // its own updateCombat listener; combat-turn-hooks owns the updateCombat wiring.
        expect(src).toContain('onTurnStart(resetMovementOnTurnStart)');
        expect(turnHooks).toContain("Hooks.on('updateCombat'");
    });

    it('records the distance moved under every automation level: it is how a moving vehicle is known (#678)', () => {
        const onUpdate = /function onUpdateToken[\s\S]*?\n\}/.exec(src)?.[0] ?? '';
        expect(onUpdate).toContain('writeMovedMetres');
        expect(onUpdate).not.toContain('getMovementAutomation');
    });

    it('is conservative: GM bypass and allow-on-error', () => {
        expect(src).toContain('game.user.isGM');
        expect(src).toContain('allowing on error');
    });

    it('lets a teleport through before any move prompt: a placement is not a move action (#805, #770)', () => {
        const onPre = /function onPreUpdateToken[\s\S]*?\n\}/.exec(src)?.[0] ?? '';
        const teleportAt = onPre.indexOf("options['teleport'] === true");
        expect(teleportAt).toBeGreaterThan(-1);
        expect(teleportAt).toBeLessThan(onPre.indexOf('movePrompt('));
        const leaveMelee = readRepoFile('src/module/canvas/leave-melee-canvas.ts');
        const leavePre = /function onPreUpdateToken[\s\S]*?\n\}/.exec(leaveMelee)?.[0] ?? '';
        expect(leavePre).toContain('options.teleport === true');
    });

    it('is wired into the boot hook registration', () => {
        expect(hooks).toContain('registerMovementEnforcement()');
    });
});

describe("recording and undoing this turn's moves (#768)", () => {
    type Flag = number | string | boolean | object | null | undefined;
    type TokenHook = (doc: object, changes: object, options: object, userId: string) => boolean | undefined;
    const flags = new Map<string, Flag>();
    const hooks = new Map<string, TokenHook>();
    const combatant = {
        actorId: 'mover',
        tokenId: 'token-mover',
        getFlag: (_scope: string, key: string): Flag => flags.get(key),
        setFlag: async (_scope: string, key: string, value: Flag): Promise<void> => {
            flags.set(key, value);
            return Promise.resolve();
        },
    };

    /** The hooks as the boot registers them, on a 100 px = 1 m grid with the mover's turn running. */
    function boot(automation: 'full' | 'none' = 'full'): void {
        flags.clear();
        vi.stubGlobal('Hooks', { on: (event: string, fn: TokenHook) => hooks.set(event, fn) });
        vi.stubGlobal('canvas', { grid: { size: 100, distance: 1 } });
        vi.stubGlobal('ui', { notifications: { warn: vi.fn() } });
        vi.stubGlobal('game', {
            user: { id: 'me', isGM: false },
            i18n: { localize: (key: string) => key, format: (key: string) => key },
            settings: { get: () => automation },
            combat: { started: true, combatant, combatants: [combatant] },
        });
        registerMovementEnforcement();
    }
    /** The token after moving from `from` to `to` (metres along x), as V14's updateToken sees it. */
    function moved(from: number, to: number, options: object = {}, userId = 'me', method = 'dragging'): void {
        const doc = { id: 'token-mover', x: to * 100, y: 0, actor: { id: 'mover' }, movement: { origin: { x: from * 100, y: 0 }, method } };
        hooks.get('updateToken')?.(doc, { x: to * 100 }, options, userId);
    }

    afterEach(() => {
        clearTurnSubscribers();
        vi.unstubAllGlobals();
    });

    it('measures from where the move started, on the moving client only', () => {
        boot();
        moved(0, 3, {}, 'someone-else');
        expect(flags.get('movedThisTurnMetres')).toBeUndefined();
        moved(0, 3, { wh40kDeclaredBefore: 'none' });
        expect(flags.get('movedThisTurnMetres')).toBe(3);
        expect(flags.get('movesThisTurn')).toEqual([{ x: 0, y: 0, metres: 3, before: 'none' }]);
    });

    it('an undone move gives back its action and what was declared', async () => {
        boot();
        flags.set('actionsSpentThisTurn', { full: 0, half: 1, free: 0, reaction: 0, evasion: 0 });
        flags.set('moveDeclared', 'half');
        moved(0, 3, { wh40kDeclaredBefore: 'none' });
        // Foundry marks an undo's displacement as a teleport too.
        moved(3, 0, { isUndo: true, teleport: true }, 'me', 'undo');
        await vi.waitFor(() => {
            expect(flags.get('movesThisTurn')).toEqual([]);
        });
        expect(flags.get('actionsSpentThisTurn')).toMatchObject({ half: 0 });
        expect(flags.get('movedThisTurnMetres')).toBe(0);
    });

    it('lets the undo itself through without asking for an action', () => {
        boot();
        const doc = { id: 'token-mover', x: 300, y: 0, actor: { id: 'mover', system: { movement: { half: 3, full: 6, run: 18 } } } };
        expect(hooks.get('preUpdateToken')?.(doc, { x: 0 }, { isUndo: true }, 'me')).toBe(true);
    });

    it('refuses a move the actions left cannot pay for', () => {
        boot();
        flags.set('actionsSpentThisTurn', { full: 1, half: 0, free: 0, reaction: 0, evasion: 0 });
        const doc = { id: 'token-mover', x: 0, y: 0, actor: { id: 'mover', system: { movement: { half: 3, full: 6, run: 18 } } } };
        expect(hooks.get('preUpdateToken')?.(doc, { x: 200 }, {}, 'me')).toBe(false);
        expect(ui.notifications.warn).toHaveBeenCalledWith('WH40K.Combat.NoActionsForMove');
    });

    it("a GM's free move is not a Move action, and a declared one is", () => {
        boot('none');
        moved(0, 3, { wh40kFreeMove: true });
        expect(movedThisTurn('token-mover')).toBe(false);
        moved(3, 5);
        expect(movedThisTurn('token-mover')).toBe(true);
        expect(movedThisTurn('token-other')).toBe(false);
    });
});
