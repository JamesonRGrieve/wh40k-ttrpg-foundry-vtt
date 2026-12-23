import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildLangStub } from '../testing/lang-stub.ts';
import type { JournalLinkResolver } from './event-graph.ts';
import { brokenFactionLabel, worldFactionLookup, worldFactionRosters } from './faction-rosters.ts';

const CULT = 'JournalEntry.cultcultcultcult';
const GONE = 'JournalEntry.gonegonegonegone';

/** The journal named "The Cult" is the only one a name finds. */
const byName: JournalLinkResolver = ({ name }) => (name === 'The Cult' ? CULT : null);

beforeEach(() => {
    vi.stubGlobal('fromUuidSync', (uuid: string) => (uuid === CULT ? { name: 'The Cult' } : null));
    vi.stubGlobal('game', {
        i18n: buildLangStub(),
        actors: [
            { name: 'Zeth', uuid: 'Actor.z', system: { faction: CULT, allegiance: 'The Cult' } },
            { name: 'Arden', uuid: 'Actor.a', system: { faction: 'The Cult' } },
            { name: 'Lost', uuid: 'Actor.l', system: { faction: GONE } },
            // A vehicle has no faction fields.
            { name: 'Skiff', uuid: 'Actor.s', system: { armour: 4 } },
        ],
    });
});

afterEach(() => vi.unstubAllGlobals());

describe('worldFactionLookup (#796)', () => {
    it('names a journal by its UUID and finds one by its name', () => {
        const lookup = worldFactionLookup(byName);
        expect(lookup.journalName(CULT)).toBe('The Cult');
        expect(lookup.journalName(GONE)).toBeNull();
        expect(lookup.journalByName('The Cult')).toBe(CULT);
    });
});

describe('worldFactionRosters (#796)', () => {
    it('groups the linked and the typed members of one faction, each listed once', () => {
        const rosters = worldFactionRosters(byName);
        const cult = rosters.find((roster) => roster.ref.uuid === CULT);
        expect(cult?.members).toEqual([
            { name: 'Arden', uuid: 'Actor.a', fields: ['faction'] },
            { name: 'Zeth', uuid: 'Actor.z', fields: ['faction', 'allegiance'] },
        ]);
    });

    it('keeps a link whose journal is gone, labelled as missing', () => {
        const lost = worldFactionRosters(byName).find((roster) => roster.ref.uuid === GONE);
        expect(lost?.ref.label).toBe(brokenFactionLabel());
        expect(brokenFactionLabel()).toBe('Missing journal');
    });

    it('lists no actor without a faction field', () => {
        const names = worldFactionRosters(byName).flatMap((roster) => roster.members.map((member) => member.name));
        expect(names).not.toContain('Skiff');
    });
});
