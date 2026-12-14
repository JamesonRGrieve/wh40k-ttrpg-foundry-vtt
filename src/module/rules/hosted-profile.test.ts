import { describe, expect, it } from 'vitest';
import { hostedProfile, hostingSpecOf, type HostingSpec, lentItems, profileOf, replacedItems } from './hosted-profile.ts';

const SPEC: HostingSpec = { enabled: true, tier: 'elite', keptItems: ['Spit'] };
const WORM = profileOf({
    tier: 'troop',
    size: 2,
    movementManual: true,
    movement: { half: 3, full: 6, charge: 9, run: 18 },
    characteristics: { strength: { base: 31 }, toughness: { base: 25, damage: 5 }, agility: { base: 38 } },
});
const CORPSE = profileOf({
    tier: 'master',
    size: 4,
    movement: { half: 2, full: 4, charge: 6, run: 12 },
    characteristics: { strength: { base: 40, advance: 1 }, toughness: { base: 35, damage: 10 }, agility: { base: 22, unnatural: 2 } },
});

describe('hostedProfile (#763)', () => {
    it("takes the host's size, movement and Strength, Toughness and Agility, at the trait's tier", () => {
        const hosted = hostedProfile(WORM, CORPSE, SPEC);
        expect(hosted).toMatchObject({ tier: 'elite', size: 4, movementManual: false, movement: { half: 2, full: 4, charge: 6, run: 12 } });
        expect(hosted.characteristics.strength).toMatchObject({ base: 40, advance: 1 });
        expect(hosted.characteristics.agility).toMatchObject({ base: 22, unnatural: 2 });
    });

    it('lends no characteristic damage: the corpse brings its body, not its injuries', () => {
        expect(hostedProfile(WORM, CORPSE, SPEC).characteristics.toughness).toMatchObject({ base: 35, damage: 0 });
        // The host's own profile is left alone.
        expect(CORPSE.characteristics.toughness.damage).toBe(10);
    });

    it("keeps the creature's own tier when the trait names none", () => {
        expect(hostedProfile(WORM, CORPSE, { ...SPEC, tier: '' }).tier).toBe('troop');
    });

    it('reads a character, which stores no tier or printed movement', () => {
        expect(profileOf({ characteristics: { strength: { base: 30 } } })).toMatchObject({
            tier: '',
            size: 4,
            movementManual: false,
            footprint: { length: null, width: null },
            characteristics: { strength: { base: 30 }, agility: { base: 0 } },
        });
    });
});

describe('the items swapped', () => {
    const own = [
        { id: 'host', name: 'Enter Body', type: 'trait' },
        { id: 'crawl', name: 'Crawler', type: 'trait' },
        { id: 'spit', name: ' spit', type: 'weapon' },
        { id: 'fangs', name: 'Fangs', type: 'weapon' },
        { id: 'resist', name: 'Resistance', type: 'talent' },
    ];

    it('replaces its traits and weapons, but not the hosting trait, a kept weapon or a talent', () => {
        expect(replacedItems(own, 'host', SPEC).map((item) => item.id)).toEqual(['crawl', 'fangs']);
    });

    it("takes the host's traits and weapons, never a hosting trait", () => {
        expect(lentItems(own, (item) => item.id === 'host').map((item) => item.id)).toEqual(['crawl', 'spit', 'fangs']);
    });
});

describe('hostingSpecOf', () => {
    it('reads a switched-on block and nothing else', () => {
        expect(hostingSpecOf({ hosting: SPEC })).toEqual(SPEC);
        expect(hostingSpecOf({ hosting: { enabled: true } })).toEqual({ enabled: true, tier: '', keptItems: [] });
        for (const system of [{}, { hosting: null }, { hosting: { ...SPEC, enabled: false } }]) expect(hostingSpecOf(system)).toBeNull();
    });
});
