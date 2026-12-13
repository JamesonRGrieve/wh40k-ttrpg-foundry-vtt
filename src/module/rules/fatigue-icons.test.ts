import { describe, expect, it } from 'vitest';
import { type FatigueIcon, fatigueIconPlan } from './fatigue-icons.ts';

const full = (id: string): FatigueIcon => ({ id, hasChanges: true });
const marker = (id: string): FatigueIcon => ({ id, hasChanges: false });

describe('Fatigue icons follow the track (#773)', () => {
    it('adds one icon per level, the first carrying the condition', () => {
        expect(fatigueIconPlan(3, [])).toEqual({ add: 3, addFull: true, remove: [] });
    });

    it('adds plain markers once the full condition is there', () => {
        expect(fatigueIconPlan(3, [full('a')])).toEqual({ add: 2, addFull: false, remove: [] });
    });

    it('adds the full condition when only markers are left', () => {
        expect(fatigueIconPlan(2, [marker('m')])).toEqual({ add: 1, addFull: true, remove: [] });
    });

    it('removes markers before the full condition, newest first', () => {
        expect(fatigueIconPlan(1, [full('a'), marker('b'), marker('c')])).toEqual({ add: 0, addFull: false, remove: ['c', 'b'] });
    });

    it('removes every icon at no fatigue', () => {
        expect(fatigueIconPlan(0, [full('a'), marker('b')]).remove).toEqual(['b', 'a']);
    });

    it('does nothing when the icons already match, and treats a negative or fractional level as whole and at least zero', () => {
        expect(fatigueIconPlan(2, [full('a'), marker('b')])).toEqual({ add: 0, addFull: false, remove: [] });
        expect(fatigueIconPlan(-1, [])).toEqual({ add: 0, addFull: false, remove: [] });
        expect(fatigueIconPlan(2.7, [full('a')])).toEqual({ add: 1, addFull: false, remove: [] });
    });
});
