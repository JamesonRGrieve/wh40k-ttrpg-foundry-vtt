import { describe, expect, it } from 'vitest';
import { damageFormulaParts } from './damage-formula-parts.ts';

describe('damageFormulaParts', () => {
    it('breaks before each "+"', () => {
        expect(damageFormulaParts('1d10+2+SB')).toEqual(['1d10', '+2', '+SB']);
    });

    it.each(['1d10', '—', '1d10+9 E / 3d10+9 E / 6d10+12 E', '1d10-1+SB'])('the parts of %s join back to it', (formula) => {
        expect(damageFormulaParts(formula).join('')).toBe(formula);
    });

    it('leaves a formula with nothing to break at whole', () => {
        expect(damageFormulaParts('2d10')).toEqual(['2d10']);
    });
});
