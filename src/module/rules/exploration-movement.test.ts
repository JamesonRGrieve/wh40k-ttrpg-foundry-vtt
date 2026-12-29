import { describe, expect, it } from 'vitest';
import {
    decideExplorationMove,
    displayMetres,
    displayMetresLeft,
    EXPLORATION_OFF,
    EXPLORATION_SPEEDS,
    EXPLORATION_TIMERS,
    explorationAllowance,
    type ExplorationMoveInput,
    explorationRemaining,
    explorationTicked,
    explorationToggled,
    parseExplorationQueue,
    parseExplorationSpeed,
    parseExplorationSpend,
    parseExplorationState,
    parseExplorationTimer,
    spendAfterMove,
    spentInRound,
    splitExplorationPath,
} from './exploration-movement.ts';

const metered: ExplorationMoveInput = {
    state: { active: true, round: 3, speed: 1, timer: 0 },
    combatActive: false,
    moverIsGM: false,
    playerOwned: true,
    teleport: false,
    levelChange: false,
    allowance: 6,
    spent: 0,
    requested: 4,
};

describe('parseExplorationState', () => {
    it('reads an active state and its round', () => {
        expect(parseExplorationState({ active: true, round: 4, speed: 1, timer: 0 })).toEqual({ active: true, round: 4, speed: 1, timer: 0 });
    });

    it('is off for an absent, malformed or non-object flag', () => {
        expect(parseExplorationState(undefined)).toEqual(EXPLORATION_OFF);
        expect(parseExplorationState('on')).toEqual(EXPLORATION_OFF);
        expect(parseExplorationState([true])).toEqual(EXPLORATION_OFF);
        expect(parseExplorationState({ active: 'yes', round: 2 })).toEqual({ active: false, round: 2, speed: 1, timer: 0 });
    });

    it('floors the round and rejects a negative or non-numeric one', () => {
        expect(parseExplorationState({ active: true, round: 2.7 }).round).toBe(2);
        expect(parseExplorationState({ active: true, round: -1 }).round).toBe(0);
        expect(parseExplorationState({ active: true, round: 'two' }).round).toBe(0);
    });
});

describe('parseExplorationSpend', () => {
    it('reads a spend', () => {
        expect(parseExplorationSpend({ round: 2, metres: 3.5 })).toEqual({ round: 2, metres: 3.5 });
    });

    it('is null when either field is missing or not a number', () => {
        expect(parseExplorationSpend(undefined)).toBeNull();
        expect(parseExplorationSpend({ round: 2 })).toBeNull();
        expect(parseExplorationSpend({ round: '2', metres: 1 })).toBeNull();
    });

    it('clamps a negative spend to zero', () => {
        expect(parseExplorationSpend({ round: 1, metres: -4 })).toEqual({ round: 1, metres: 0 });
    });
});

describe('spend per round', () => {
    it('counts a spend only in its own round', () => {
        expect(spentInRound({ round: 3, metres: 4 }, 3)).toBe(4);
        expect(spentInRound({ round: 2, metres: 4 }, 3)).toBe(0);
        expect(spentInRound(null, 3)).toBe(0);
    });

    it('adds a move to this round and starts afresh in a new one', () => {
        expect(spendAfterMove({ round: 3, metres: 2 }, 3, 1.5)).toEqual({ round: 3, metres: 3.5 });
        expect(spendAfterMove({ round: 2, metres: 5 }, 3, 1)).toEqual({ round: 3, metres: 1 });
        expect(spendAfterMove(null, 1, -2)).toEqual({ round: 1, metres: 0 });
    });
});

describe('the GM controls', () => {
    it('starts a fresh round when switched on, and keeps the round when switched off', () => {
        expect(explorationToggled({ active: false, round: 4, speed: 1, timer: 0 }, true)).toEqual({ active: true, round: 5, speed: 1, timer: 0 });
        expect(explorationToggled({ active: true, round: 5, speed: 1, timer: 0 }, false)).toEqual({ active: false, round: 5, speed: 1, timer: 0 });
    });

    it('changes nothing when switched to the state it is already in', () => {
        const state = { active: true, round: 2, speed: 1, timer: 0 } as const;
        expect(explorationToggled(state, true)).toBe(state);
    });

    it('ticks the round', () => {
        expect(explorationTicked({ active: true, round: 2, speed: 1, timer: 0 })).toEqual({ active: true, round: 3, speed: 1, timer: 0 });
    });
});

describe('decideExplorationMove', () => {
    it('allows a move within the allowance and reports what is left', () => {
        expect(decideExplorationMove({ ...metered, spent: 1 })).toEqual({ kind: 'allow', remaining: 1 });
    });

    it('allows an exact Full Move, within rounding', () => {
        expect(decideExplorationMove({ ...metered, requested: 6.005 }).kind).toBe('allow');
    });

    it('refuses a move past the allowance and reports what was left before it', () => {
        expect(decideExplorationMove({ ...metered, spent: 4, requested: 3 })).toEqual({ kind: 'refuse', remaining: 2 });
    });

    it('refuses any move once the allowance is spent', () => {
        expect(decideExplorationMove({ ...metered, spent: 6, requested: 0.5 })).toEqual({ kind: 'refuse', remaining: 0 });
    });

    it.each([
        ['inactive', { state: { active: false, round: 3, speed: 1, timer: 0 } }],
        ['combat', { combatActive: true }],
        ['gm', { moverIsGM: true }],
        ['not-player-owned', { playerOwned: false }],
        ['teleport', { teleport: true }],
        ['level-change', { levelChange: true }],
        ['unknown-allowance', { allowance: 0 }],
    ] as const)('exempts a move when %s', (why, change) => {
        expect(decideExplorationMove({ ...metered, ...change, spent: 99, requested: 99 })).toEqual({ kind: 'exempt', why });
    });

    it('lets combat take precedence over every other exemption', () => {
        expect(decideExplorationMove({ ...metered, combatActive: true, moverIsGM: true })).toEqual({ kind: 'exempt', why: 'combat' });
    });
});

describe('explorationRemaining', () => {
    it('is the allowance less this round’s spend', () => {
        expect(explorationRemaining({ active: true, round: 2, speed: 1, timer: 0 }, 6, { round: 2, metres: 2.5 })).toBe(3.5);
        expect(explorationRemaining({ active: true, round: 2, speed: 1, timer: 0 }, 6, { round: 1, metres: 6 })).toBe(6);
        expect(explorationRemaining({ active: true, round: 2, speed: 1, timer: 0 }, 6, { round: 2, metres: 9 })).toBe(0);
    });

    it('is null while rounds are off or the allowance is unknown', () => {
        expect(explorationRemaining({ active: false, round: 2, speed: 1, timer: 0 }, 6, null)).toBeNull();
        expect(explorationRemaining({ active: true, round: 2, speed: 1, timer: 0 }, 0, null)).toBeNull();
    });
});

describe('the speed limit', () => {
    it('is one of the five the GM can set, and one Full Move for anything else', () => {
        expect(EXPLORATION_SPEEDS.map(parseExplorationSpeed)).toEqual([0.5, 1, 2, 3, 4]);
        expect([undefined, null, 0, -1, 5, '2'].map(parseExplorationSpeed)).toEqual([1, 1, 1, 1, 1, 1]);
        expect(parseExplorationState({ active: true, round: 4, speed: 3, timer: 0 })).toEqual({ active: true, round: 4, speed: 3, timer: 0 });
    });

    it('multiplies the Full Move', () => {
        expect(EXPLORATION_SPEEDS.map((speed) => explorationAllowance({ active: true, round: 1, speed, timer: 0 }, 6))).toEqual([3, 6, 12, 18, 24]);
    });

    it('holds across a tick and the switch', () => {
        const state = { active: true, round: 2, speed: 2, timer: 0 } as const;
        expect(explorationTicked(state)).toEqual({ active: true, round: 3, speed: 2, timer: 0 });
        expect(explorationToggled(state, false)).toEqual({ active: false, round: 2, speed: 2, timer: 0 });
        expect(explorationToggled({ ...state, active: false }, true)).toEqual({ active: true, round: 3, speed: 2, timer: 0 });
    });
});

describe('the round timer', () => {
    it('is one of the seconds the GM can set, and off for anything else', () => {
        expect(EXPLORATION_TIMERS.map(parseExplorationTimer)).toEqual([0, 5, 10, 15, 30, 60]);
        expect([undefined, null, -5, 7, '10'].map(parseExplorationTimer)).toEqual([0, 0, 0, 0, 0]);
        expect(parseExplorationState({ active: true, round: 4, timer: 30 }).timer).toBe(30);
    });

    it('holds across a tick', () => {
        expect(explorationTicked({ active: true, round: 2, speed: 1, timer: 10 })).toEqual({ active: true, round: 3, speed: 1, timer: 10 });
    });
});

describe('splitExplorationPath', () => {
    const origin = { x: 0, y: 0, elevation: 0 };
    const spaces = [100, 200, 300, 400].map((x) => ({ x, y: 0, elevation: 0, cost: 1 }));

    it('walks whole spaces up to what is left, and queues the rest', () => {
        expect(splitExplorationPath(origin, spaces, 3, false)).toEqual({ now: spaces.slice(0, 3), later: spaces.slice(3) });
        expect(splitExplorationPath(origin, spaces, 2.5, false)).toEqual({ now: spaces.slice(0, 2), later: spaces.slice(2) });
        expect(splitExplorationPath(origin, spaces, 0, false)).toEqual({ now: [], later: spaces });
        expect(splitExplorationPath(origin, spaces, 4, false)).toEqual({ now: spaces, later: [] });
    });

    it('counts what each space costs, not how many there are', () => {
        const rough = spaces.map((space, index) => ({ ...space, cost: index === 1 ? 2 : 1 }));
        expect(splitExplorationPath(origin, rough, 3, false).now).toHaveLength(2);
        expect(splitExplorationPath(origin, [{ ...origin, x: 100, cost: Infinity }], 6, true).now).toEqual([]);
    });

    it('cuts a step at the metres left where there is no grid, never past them', () => {
        const [near, far] = [
            { x: 100, y: 0, elevation: 0, cost: 1 },
            { x: 100, y: 1000, elevation: 5, cost: 10 },
        ];
        const { now, later } = splitExplorationPath(origin, [near, far], 4, true);
        expect(now).toEqual([near, { x: 100, y: 300, elevation: 1.5, cost: 3 }]);
        expect(later).toEqual([{ ...far, cost: 7 }]);
        // Too little left to reach the next pixel is nothing left.
        expect(splitExplorationPath(origin, [{ x: 10, y: 0, elevation: 0, cost: 10 }], 0.5, true).now).toEqual([]);
    });
});

describe('parseExplorationQueue', () => {
    const queue = {
        user: 'player',
        from: { x: 100, y: 0, level: null },
        metres: 2,
        waypoints: [{ x: 300, y: 0, elevation: 0, action: 'walk', snapped: true, explicit: true, checkpoint: false }],
        autoRotate: false,
        showRuler: true,
    };

    it('reads a queued path', () => {
        expect(parseExplorationQueue(queue)).toEqual(queue);
    });

    it.each([
        ['absent', undefined],
        ['cleared', null],
        ['without a path', { ...queue, waypoints: [] }],
        ['without a start', { ...queue, from: { x: 100 } }],
        ['with a broken point', { ...queue, waypoints: [{ x: 'far', y: 0 }] }],
        ['without its user', { ...queue, user: undefined }],
    ])('is none when %s', (_what, raw) => {
        expect(parseExplorationQueue(raw)).toBeNull();
    });
});

describe('displayMetresLeft', () => {
    it('never shows more than can be moved, and shows a whole figure whole', () => {
        expect(displayMetresLeft(3.75)).toBe('3.7');
        expect(displayMetresLeft(2.9999999)).toBe('3');
        expect(displayMetresLeft(0)).toBe('0');
    });
});

describe('displayMetres', () => {
    it('shows one decimal and drops a trailing zero', () => {
        expect(displayMetres(3)).toBe('3');
        expect(displayMetres(2.46)).toBe('2.5');
    });
});
