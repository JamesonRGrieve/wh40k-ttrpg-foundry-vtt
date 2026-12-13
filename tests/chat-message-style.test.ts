/**
 * Guard for chat messages under Foundry V14 (#786). V14 removed the numeric
 * message-type enum: the old constant is undefined at runtime, so reading `.OTHER`
 * off it throws before the message is created. That is how the reload chat card
 * stopped posting. A message's `type` is now its document subtype; the numeric
 * value belongs in `style`, from `CONST.CHAT_MESSAGE_STYLES`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');

/** The removed constant, assembled so this file does not match its own scan. */
const REMOVED = ['CONST', 'CHAT_MESSAGE_TYPES'].join('.');

function sourceFiles(dir: string): string[] {
    return readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
        .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.stories.ts') && !name.endsWith('.d.ts'))
        .map((name) => join(dir, name));
}

describe('chat message style (#786)', () => {
    it('no module reads the message-type enum V14 removed', () => {
        const offenders: string[] = [];
        for (const file of sourceFiles('src/module')) {
            readFileSync(join(ROOT, file), 'utf8')
                .split('\n')
                .forEach((line, index) => {
                    if (line.includes(REMOVED)) offenders.push(`${file}:${String(index + 1)}`);
                });
        }
        expect(offenders).toEqual([]);
    });

    it('the reload and trait cards post with a CHAT_MESSAGE_STYLES style', () => {
        for (const file of ['src/module/actions/reload-action-manager.ts', 'src/module/data/item/trait.ts']) {
            expect(readFileSync(join(ROOT, file), 'utf8')).toContain('style: CONST.CHAT_MESSAGE_STYLES.OTHER');
        }
    });
});
