import { describe, expect, it, type Mock, vi } from 'vitest';
import { installApplicationV2Stub } from '../../../testing/app-v2-stub.ts';
import { packCollection, packMetadata } from '../../../testing/pack-metadata.ts';
import { asCharacterSheet } from '../../../testing/sheet-stub.ts';

// The module binds Foundry's TextEditor / DialogV2 / Toast as it loads (sheet-support.ts),
// so a minimal `foundry` global goes in before it is imported.
vi.stubGlobal('foundry', { applications: { ux: { TextEditor: { implementation: {} } }, api: { DialogV2: {} } } });
installApplicationV2Stub();
const { getOriginPathOptions, grantedAptitudes } = await import('./origin-context.ts');

/** The origin path and aptitude context, split out of the character sheet (#716). */
describe('grantedAptitudes (#331, #716)', () => {
    it('returns the character’s aptitudes', () => {
        expect(grantedAptitudes.call(asCharacterSheet({ actor: { system: { aptitudes: ['Fieldcraft', 'Weapon Skill'] } } }))).toEqual([
            'Fieldcraft',
            'Weapon Skill',
        ]);
    });

    it('returns none for an NPC, whose DataModel has no aptitudes field', () => {
        expect(grantedAptitudes.call(asCharacterSheet({ actor: { system: {} } }))).toEqual([]);
    });
});

describe('getOriginPathOptions (#749)', () => {
    type IndexRow = { name: string; type: string; system?: { step?: string } };
    interface CountedPack {
        documentName: string;
        metadata: ReturnType<typeof packMetadata> & { type: string };
        getIndex: Mock<(options: { fields: string[] }) => Promise<IndexRow[]>>;
    }

    /** An Item pack of `line` and `category` whose index reads are counted. */
    function pack(name: string, line: string, category: string, rows: IndexRow[]): CountedPack {
        const getIndex = vi.fn(async (_options: { fields: string[] }) => Promise.resolve(rows));
        return { documentName: 'Item', metadata: { ...packMetadata(name, line, category), type: 'Item' }, getIndex };
    }

    it("reads only the line's origin packs, once per line across sheets, with the shared fields", async () => {
        const homeworlds = pack('dh2-homeworlds', 'dh2', 'origins-homeworlds', [
            { name: 'Hive World', type: 'originPath', system: { step: 'homeWorld' } },
            { name: 'Feral World', type: 'originPath', system: { step: 'homeWorld' } },
        ]);
        const roles = pack('dh2-roles', 'dh2', 'origins-roles', [{ name: 'Warrior', type: 'originPath', system: { step: 'role' } }]);
        const talents = pack('dh2-talents', 'dh2', 'talents', [{ name: 'Ambidextrous', type: 'talent' }]);
        const otherLine = pack('rt-homeworlds', 'rt', 'origins-homeworlds', [{ name: 'Void Born', type: 'originPath', system: { step: 'homeWorld' } }]);
        vi.stubGlobal('game', { packs: packCollection([homeworlds, roles, talents, otherLine]) });

        expect(await getOriginPathOptions('dh2')).toEqual({ homeWorld: ['Feral World', 'Hive World'], role: ['Warrior'] });
        expect(await getOriginPathOptions('dh2')).toEqual({ homeWorld: ['Feral World', 'Hive World'], role: ['Warrior'] });
        expect(homeworlds.getIndex).toHaveBeenCalledTimes(1);
        expect(homeworlds.getIndex.mock.lastCall?.[0].fields).toContain('system.step');
        expect(talents.getIndex).not.toHaveBeenCalled();
        expect(otherLine.getIndex).not.toHaveBeenCalled();
        vi.unstubAllGlobals();
    });
});
