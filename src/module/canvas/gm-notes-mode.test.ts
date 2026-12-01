import { describe, expect, it } from 'vitest';
import { type GmNotesApi, gmNotesApi, leaveGmNotes, type ModuleRegistry } from './gm-notes-mode.ts';

/** The cartography module's GM-notes API, recording the modes it is set to. */
function fakeApi(on = false): GmNotesApi & { calls: boolean[] } {
    const api = {
        on,
        calls: [] as boolean[],
        setGmNotesMode(mode: boolean): void {
            this.on = mode;
            this.calls.push(mode);
        },
        gmNotesMode(): boolean {
            return this.on;
        },
    };
    return api;
}

function registry(entry: { active: boolean; api?: Partial<GmNotesApi> | null } | undefined): ModuleRegistry {
    return { get: (id: string) => (id === 'zephyr-cartography' ? entry : undefined) };
}

describe('gmNotesApi', () => {
    it("is the active module's API, bound to it", () => {
        const api = fakeApi();
        const found = gmNotesApi(registry({ active: true, api }));
        found?.setGmNotesMode(true);
        expect(api.calls).toEqual([true]);
        expect(found?.gmNotesMode()).toBe(true);
    });

    it('is null without the module, with it inactive, or with an older API that lacks the mode', () => {
        expect(gmNotesApi(registry(undefined))).toBeNull();
        expect(gmNotesApi(registry({ active: false, api: fakeApi() }))).toBeNull();
        expect(gmNotesApi(registry({ active: true, api: {} }))).toBeNull();
        expect(gmNotesApi(registry({ active: true, api: null }))).toBeNull();
    });
});

describe('leaveGmNotes', () => {
    it('turns the mode off when it is on', () => {
        const api = fakeApi(true);
        leaveGmNotes(api);
        expect(api.calls).toEqual([false]);
    });

    it('does nothing when the mode is already off or the module is absent', () => {
        const api = fakeApi(false);
        leaveGmNotes(api);
        leaveGmNotes(null);
        expect(api.calls).toEqual([]);
    });
});
