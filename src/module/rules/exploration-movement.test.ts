import { describe, expect, it } from 'vitest';
import {
    decideExplorationMove,
    displayMetres,
    EXPLORATION_OFF,
    type ExplorationMoveInput,
    explorationRemaining,
    explorationTicked,
    explorationToggled,
    parseExplorationSpend,
    parseExplorationState,
    spendAfterMove,
    spentInRound,
} from './exploration-movement.ts';

const metered: ExplorationMoveInput = {
    state: { active: true, round: 3 },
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
        expect(parseExplorationState({ active: true, round: 4 })).toEqual({ active: true, round: 4 });
    });

    it('is off for an absent, malformed or non-object flag', () => {
        expect(parseExplorationState(undefined)).toEqual(EXPLORATION_OFF);
        expect(parseExplorationState('on')).toEqual(EXPLORATION_OFF);
        expect(parseExplorationState([true])).toEqual(EXPLORATION_OFF);
        expect(parseExplorationState({ active: 'yes', round: 2 })).toEqual({ active: false, round: 2 });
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
        expect(explorationToggled({ active: false, round: 4 }, true)).toEqual({ active: true, round: 5 });
        expect(explorationToggled({ active: true, round: 5 }, false)).toEqual({ active: false, round: 5 });
    });

    it('changes nothing when switched to the state it is already in', () => {
        const state = { active: true, round: 2 };
        expect(explorationToggled(state, true)).toBe(state);
    });

    it('ticks the round', () => {
        expect(explorationTicked({ active: true, round: 2 })).toEqual({ active: true, round: 3 });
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
        ['inactive', { state: { active: false, round: 3 } }],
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
        expect(explorationRemaining({ active: true, round: 2 }, 6, { round: 2, metres: 2.5 })).toBe(3.5);
        expect(explorationRemaining({ active: true, round: 2 }, 6, { round: 1, metres: 6 })).toBe(6);
        expect(explorationRemaining({ active: true, round: 2 }, 6, { round: 2, metres: 9 })).toBe(0);
    });

    it('is null while rounds are off or the allowance is unknown', () => {
        expect(explorationRemaining({ active: false, round: 2 }, 6, null)).toBeNull();
        expect(explorationRemaining({ active: true, round: 2 }, 0, null)).toBeNull();
    });
});

describe('displayMetres', () => {
    it('shows one decimal and drops a trailing zero', () => {
        expect(displayMetres(3)).toBe('3');
        expect(displayMetres(2.46)).toBe('2.5');
    });
});
