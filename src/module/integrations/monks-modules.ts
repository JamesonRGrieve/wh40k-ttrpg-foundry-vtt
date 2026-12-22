/** @file Every Monk's module this system fits itself to, hooked up in one call at `setup`. */

import { registerMonksCombat } from './monks-combat.ts';
import { registerMonksEnhancedJournal } from './monks-enhanced-journal.ts';
import { registerMonksSounds } from './monks-sounds.ts';
import { registerMonksTokenBar } from './monks-tokenbar.ts';

/** One module's failure is logged and leaves the others, and the system, working. */
export async function registerMonksModules(): Promise<void> {
    const parts = {
        'combat': registerMonksCombat,
        'enhanced journal': registerMonksEnhancedJournal,
        'sounds': registerMonksSounds,
        'tokenbar': registerMonksTokenBar,
    };
    await Promise.all(
        Object.entries(parts).map(async ([name, register]) => {
            try {
                await register();
            } catch (err) {
                console.error(`monks-modules: ${name} failed to register`, err);
            }
        }),
    );
}
