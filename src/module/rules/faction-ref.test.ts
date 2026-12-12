import { describe, expect, it } from 'vitest';
import { type FactionLookup, factionFieldView, factionKey, factionRosters, readFactionRef } from './faction-ref.ts';

const GUARD = 'JournalEntry.astraMilitarum01';
const PAGE = 'Compendium.wh40k-rpg.factions.JournalEntry.ordoHereticus001.JournalEntryPage.cellOfVigil00001';
const GONE = 'JournalEntry.deletedJournal01';

const lookup: FactionLookup = {
    journalName: (uuid) => ({ [GUARD]: 'Astra Militarum', [PAGE]: 'Cell of Vigil' })[uuid] ?? null,
    journalByName: (name) => (name === 'Astra Militarum' ? GUARD : null),
};

describe('readFactionRef (#796)', () => {
    it('reads a stored journal UUID (entry or compendium page) as a link with its name', () => {
        expect(readFactionRef(GUARD, lookup, 'Missing')).toEqual({ uuid: GUARD, label: 'Astra Militarum' });
        expect(readFactionRef(PAGE, lookup, 'Missing')).toEqual({ uuid: PAGE, label: 'Cell of Vigil' });
    });

    it('reads a string written before journal links as free text, linked when a journal carries that name', () => {
        expect(readFactionRef('Astra Militarum', lookup, 'Missing')).toEqual({ uuid: GUARD, label: 'Astra Militarum' });
        expect(readFactionRef('  Dock Union ', lookup, 'Missing')).toEqual({ uuid: null, label: 'Dock Union' });
    });

    it('keeps a dead link and labels it, and reads empty as no faction', () => {
        expect(readFactionRef(GONE, lookup, 'Missing')).toEqual({ uuid: GONE, label: 'Missing' });
        expect(readFactionRef('   ', lookup, 'Missing')).toBeNull();
    });

    it('treats a UUID-like string that is not a journal as free text', () => {
        expect(readFactionRef('Actor.astraMilitarum001', lookup, 'Missing')).toEqual({ uuid: null, label: 'Actor.astraMilitarum001' });
    });
});

describe('factionKey (#796)', () => {
    it('keys a linked faction by its journal and a free-text one by its folded name', () => {
        expect(factionKey({ uuid: GUARD, label: 'Astra Militarum' })).toBe(GUARD);
        expect(factionKey({ uuid: null, label: ' Dock UNION ' })).toBe('name:dock union');
    });
});

describe('factionRosters (#796)', () => {
    it('groups actors by faction across the three fields, one row per actor, sorted', () => {
        const rosters = factionRosters(
            [
                { name: 'Sergeant Kael', uuid: 'Actor.kael', fields: { faction: GUARD, allegiance: 'Astra Militarum' } },
                { name: 'Abel Harsk', uuid: 'Actor.harsk', fields: { faction: 'dock union' } },
                { name: 'Mira Doss', uuid: 'Actor.mira', fields: { subfaction: 'Dock Union', allegiance: '' } },
                { name: 'Trooper Venn', uuid: 'Actor.venn', fields: { faction: 'Astra Militarum' } },
            ],
            lookup,
            'Missing',
        );
        expect(rosters.map((roster) => [roster.key, roster.ref.label, roster.members.map((member) => [member.name, member.fields])])).toEqual([
            [
                GUARD,
                'Astra Militarum',
                [
                    ['Sergeant Kael', ['faction', 'allegiance']],
                    ['Trooper Venn', ['faction']],
                ],
            ],
            [
                'name:dock union',
                'dock union',
                [
                    ['Abel Harsk', ['faction']],
                    ['Mira Doss', ['subfaction']],
                ],
            ],
        ]);
    });

    it('lists no faction for actors without faction fields', () => {
        expect(factionRosters([{ name: 'Servo-skull', uuid: 'Actor.skull', fields: {} }], lookup, 'Missing')).toEqual([]);
    });
});

describe('factionFieldView (#796)', () => {
    const context = { lookup, brokenLabel: 'Missing', editable: true };

    it('renders a linked value as a link and free text as the text input', () => {
        expect(factionFieldView('faction', GUARD, context)).toEqual({
            field: 'faction',
            name: 'system.faction',
            value: GUARD,
            link: { uuid: GUARD, label: 'Astra Militarum' },
            editable: true,
        });
        expect(factionFieldView('allegiance', 'Dock Union', { ...context, editable: false })).toEqual({
            field: 'allegiance',
            name: 'system.allegiance',
            value: 'Dock Union',
            link: null,
            editable: false,
        });
        expect(factionFieldView('subfaction', '', context).link).toBeNull();
    });
});
