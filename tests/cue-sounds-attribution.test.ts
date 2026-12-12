/**
 * Guard for the shipped CC0 cue and status sounds (#609). Every file under
 * `src/packs/sounds/` must carry a credit row in its ATTRIBUTION.md (and no row
 * may name a file that is gone), and every pack document that points a cue or
 * status sound into `systems/wh40k-rpg/packs/sounds/`, and every file the
 * system's default table plays, must name a file that exists, or the sound 404s
 * on every client. The private content is optional
 * here: without it (CI checks the submodule out as an empty folder) only the
 * attribution half runs.
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { allDefaultSoundFiles } from '../src/module/rules/cue-default-sounds.ts';
import { HAS_PRIVATE_CONTENT } from '../src/module/testing/private-content.ts';

const ROOT = path.resolve(__dirname, '..');
const SOUNDS = path.join(ROOT, 'src/packs/sounds');
const PRIVATE = path.join(ROOT, 'src/packs-private');
const SERVED = 'systems/wh40k-rpg/packs/sounds/';

/**
 * The reference check reads every private pack source. Alone that is quick; in the
 * full suite, competing for disk with the other workers, it took 49.7 s on a runner
 * (b863), past vitest's 30 s default.
 */
const PACK_SCAN_TIMEOUT_MS = 120_000;

function filesUnder(dir: string, keep: (name: string) => boolean): string[] {
    const found: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) found.push(...filesUnder(full, keep));
        else if (keep(entry.name)) found.push(full);
    }
    return found;
}

/** The sound files the credits table names, relative to the sounds folder. */
function creditedFiles(): Set<string> {
    const text = fs.readFileSync(path.join(SOUNDS, 'ATTRIBUTION.md'), 'utf8');
    return new Set([...text.matchAll(/^\| `([^`]+\.ogg)` \|/gm)].map((match) => match[1]));
}

/** Every `systems/wh40k-rpg/packs/sounds/…` path a pack source file mentions. */
function referencedSounds(): Set<string> {
    const referenced = new Set<string>();
    const pattern = /"src": "systems\/wh40k-rpg\/packs\/sounds\/([^"]+)"/g;
    for (const file of filesUnder(PRIVATE, (name) => name.endsWith('.json'))) {
        if (!file.includes(`${path.sep}_source${path.sep}`)) continue;
        const text = fs.readFileSync(file, 'utf8');
        if (!text.includes(SERVED)) continue;
        for (const match of text.matchAll(pattern)) referenced.add(match[1]);
    }
    return referenced;
}

describe('shipped cue sounds', () => {
    const shipped = filesUnder(SOUNDS, (name) => name.endsWith('.ogg')).map((file) => path.relative(SOUNDS, file).split(path.sep).join('/'));

    it('ships at least one sound', () => {
        expect(shipped.length).toBeGreaterThan(0);
    });

    it('credits every shipped file, and credits no file that is not shipped', () => {
        const credited = creditedFiles();
        expect(shipped.filter((file) => !credited.has(file))).toEqual([]);
        expect([...credited].filter((file) => !shipped.includes(file))).toEqual([]);
    });

    it('keeps the CC0 licence text beside every Kenney folder', () => {
        const kenney = fs.readdirSync(SOUNDS).filter((name) => name.startsWith('kenney-'));
        expect(kenney.length).toBeGreaterThan(0);
        for (const folder of kenney) expect(fs.existsSync(path.join(SOUNDS, folder, 'License.txt'))).toBe(true);
    });

    it('credits every file the default sound table plays', () => {
        const fromTable = [...allDefaultSoundFiles()].map((src) => src.slice(SERVED.length));
        expect(fromTable.length).toBeGreaterThan(0);
        expect(fromTable.filter((file) => !shipped.includes(file))).toEqual([]);
    });

    // Packs no longer carry the defaults (the system plays them), but a hand-authored
    // list may still point into the shipped set; each such file must exist.
    it.skipIf(!HAS_PRIVATE_CONTENT)(
        'resolves every sound a pack document references to a shipped file',
        () => {
            expect([...referencedSounds()].filter((file) => !shipped.includes(file))).toEqual([]);
        },
        PACK_SCAN_TIMEOUT_MS,
    );
});
