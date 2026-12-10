import { SystemConfigRegistry } from '../config/game-systems/index.ts';
import type { GameSystemId } from '../config/game-systems/types.ts';
import type { WH40KBaseActor } from '../documents/base-actor.ts';
import { getShockTableRollModifier } from '../rules/fear.ts';
import type { WH40KGameSystem } from '../types/global.d.ts';
import { isLineBookPack } from './line-packs.ts';

type RollTableResult = Awaited<ReturnType<RollTable['roll']>>;
type RollTableDialog = HTMLDialogElement;
type RollTableRollOptions = {
    displayChat?: boolean;
    roll?: Roll | null;
    /**
     * Optional game line to scope the lookup to. When set, only that line's
     * roll-table packs are searched (after world tables) — so a table name shared
     * across lines (e.g. "Critical Hit") can't mis-resolve to another line's copy.
     */
    line?: string;
    /**
     * Escalate the drawn result by N rows along the table's own ordering, after
     * the roll resolves. Used for "one step more severe on the ladder" riders
     * (per-scene Warp weakness, #137), which are a POSITION shift rather than a
     * numeric bonus: table rows are not evenly sized, so adding to the roll would
     * escalate by an arbitrary and table-dependent amount. Clamped to the last row.
     */
    escalateRows?: number;
};

/**
 * Roll Table Utilities for WH40K RPG
 * Provides integration with Foundry VTT's RollTable system for:
 * - Psychic Phenomena
 * - Perils of the Warp
 * - Fear Effects
 * - Mutations
 * - Malignancies
 * - Navigator Mutations
 * - Gifts of the Gods
 */

// biome-ignore lint/complexity/noStaticOnlyClass: stable API surface with many callers across the codebase
export class RollTableUtils {
    /**
     * Roll on a roll table by name and send results to chat.
     * @param {string} tableName - The name of the roll table
     * @param {object} options - Options for the roll
     * @param {boolean} options.displayChat - Whether to display in chat (default: true)
     * @param {Roll} [options.roll] - Optional pre-rolled Roll object
     * @returns {Promise<TableResult | null>} The table result
     */
    static async rollTable(tableName: string, options: RollTableRollOptions = {}): Promise<RollTableResult | null> {
        const { displayChat = true, roll = null, line, escalateRows = 0 } = options;

        // Find the table in world tables first, then compendiums (scoped to
        // `line` when given, so a shared table name can't mis-resolve).
        let table: RollTable | null = game.tables.getName(tableName) as RollTable | null;

        // eslint-disable-next-line no-restricted-syntax -- boundary: ??= is the idiomatic null-fill pattern; table is initialised from getName() above, not from schema
        table ??= await this.findTableInCompendiums(tableName, line);

        if (table === null) {
            ui.notifications.warn(game.i18n.format('WH40K.Notify.RollTable.NotFound', { name: tableName }));
            return null;
        }

        // Roll on the table. A roll the caller made is drawn by its own total:
        // Foundry's RollTable#roll re-rolls any roll it is handed, so the result
        // shown would come from a different roll than the one the caller reads
        // afterwards (the Perils of the Warp check, #809).
        let rollResult: RollTableResult;
        if (roll === null) {
            rollResult = await table.roll();
        } else {
            if (roll.total === undefined) await roll.evaluate();
            rollResult = { roll, results: table.getResultsForRoll(roll.total ?? 0) };
        }

        // Out-of-range fallback. `table.roll(...)` returns `results: []` when
        // the rolled total falls outside every result's range — e.g. a Psy
        // Rating modifier pushes a 1d100 Psychic Phenomena roll to 105, or the
        // Rogue Trader phenomena table tops out at 75 and the roll lands at
        // 80. Without this, `table.toMessage([], {roll})` displays only the
        // bare number and the player has no resolved effect — the regression
        // surfaced as "perils of the warp / psychic phenomena print the number
        // instead of evaluating the target". Clamp the rolled value to the
        // closest in-range result so the player always sees a resolved effect.
        // `table.results` is an EmbeddedCollection at runtime, not an Array: an
        // `Array.isArray` guard made this clamp (and the escalation below) dead in
        // play, so an out-of-range roll drew nothing (#187).
        // eslint-disable-next-line no-restricted-syntax -- boundary: table.results is Foundry's untyped Collection; iterating to compute closest range
        const tableRows = Array.from(table.results as Iterable<{ range: [number, number] }>);
        if (rollResult.results.length === 0 && tableRows.length > 0) {
            const total = rollResult.roll.total ?? 0;
            const clamped = tableRows.reduce(
                (best, current) => {
                    const distance = Math.min(Math.abs(total - current.range[0]), Math.abs(total - current.range[1]));
                    return distance < best.distance ? { distance, result: current } : best;
                },
                { distance: Number.POSITIVE_INFINITY, result: null as { range: [number, number] } | null },
            );
            if (clamped.result !== null) {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry's RollTable result Collection is untyped; structural [{range}] satisfies the shape at runtime
                rollResult.results = [clamped.result] as unknown as typeof rollResult.results;
            }
        }

        // Ladder escalation (#137). Applied AFTER the out-of-range clamp above so a
        // clamped result escalates from where it actually landed, not from nothing.
        if (escalateRows > 0 && rollResult.results.length > 0 && tableRows.length > 0) {
            const ordered = tableRows;
            // eslint-disable-next-line no-restricted-syntax -- boundary: rollResult.results is Foundry's untyped result array; matched against the ordered rows by identity then range
            const drawn = rollResult.results[0] as unknown as { range: [number, number] };
            let index = ordered.indexOf(drawn);
            if (index < 0) index = ordered.findIndex((row) => row.range[0] === drawn.range[0] && row.range[1] === drawn.range[1]);
            if (index >= 0) {
                // `.at()` rather than `[…]`: it is typed `T | undefined` under BOTH
                // tsconfigs, so the guard below is not a noUncheckedIndexedAccess
                // parser mismatch that would need suppressing.
                const escalated = ordered.at(Math.min(ordered.length - 1, index + Math.trunc(escalateRows)));
                if (escalated !== undefined) {
                    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry's RollTable result Collection is untyped; structural [{range}] satisfies the shape at runtime
                    rollResult.results = [escalated] as unknown as typeof rollResult.results;
                }
            }
        }

        if (displayChat) {
            await table.toMessage(rollResult.results, {
                roll: rollResult.roll,
                messageData: {
                    speaker: ChatMessage.getSpeaker(),
                },
            });
        }

        return rollResult;
    }

    /**
     * Find a roll table in compendium packs.
     * @param {string} tableName - The name of the table to find
     * @param {string} [line] - When set, search only this line's roll-table packs
     *   instead of all RollTable packs (scopes a shared table name to one line's copy).
     * @returns {Promise<RollTable|null>} The found table or null
     */
    static async findTableInCompendiums(tableName: string, line?: string): Promise<RollTable | null> {
        for (const pack of game.packs) {
            if (pack.documentName !== 'RollTable') continue;
            // Scope to one line's packs when requested, so a table name shared
            // across lines doesn't mis-resolve to another line's copy.
            if (line !== undefined && !isLineBookPack(pack.metadata, line, 'rolltables')) continue;

            // eslint-disable-next-line no-await-in-loop -- sequential pack search; early-exit on first match requires ordered iteration
            const index = await pack.getIndex();
            // Case-insensitive: some books print the heading in capitals (Only
            // War's table is "MALIGNANCIES"), so an exact match misses it.
            const wanted = tableName.toLowerCase();
            const entry = index.find((e) => e.name?.toLowerCase() === wanted);

            if (entry) {
                // eslint-disable-next-line no-await-in-loop -- sequential pack search; early-exit on first match requires ordered iteration
                const document = await pack.getDocument(entry._id);
                // eslint-disable-next-line no-restricted-syntax -- boundary: pack.getDocument returns abstract Document; no shipped type for RollTable subclass
                return document as unknown as RollTable;
            }
        }
        return null;
    }

    /**
     * Roll on the Psychic Phenomena table.
     *
     * `ladderStep` shifts the drawn result UP the ladder — per-scene Warp weakness
     * makes results one step more severe (#137). It is applied as a step along the
     * table's own row ordering rather than as a numeric bonus, because "one step
     * more severe" is a position on the ladder, not a modifier: the rows are not
     * evenly sized, so adding a number would shift by an arbitrary amount. The row
     * ordering is table structure, not content, so this stays Direction #7-clean.
     *
     * @param {WH40KBaseActor} actor - The actor rolling
     * @param {number} modifier - Modifier to the roll (e.g., from Psy Rating)
     * @param {number} ladderStep - Rows to escalate the drawn result by (0 = RAW)
     * @param {() => void} [onPerils] - Called when the result escalates to Perils of the Warp, before that table is drawn
     * @returns {Promise<TableResult | null>}
     */
    static async rollPsychicPhenomena(actor: WH40KBaseActor, modifier = 0, ladderStep = 0, onPerils?: () => void): Promise<RollTableResult | null> {
        const roll = new Roll(`1d100 + ${modifier}`);
        await roll.evaluate();

        const result = await this.rollTable('Psychic Phenomena', {
            displayChat: true,
            roll: roll,
            escalateRows: ladderStep,
        });

        // Check if result triggers Perils of the Warp (typically on 75+)
        if ((roll.total ?? 0) >= 75) {
            onPerils?.();
            await this.rollPerilsOfTheWarp(actor);
        }

        return result;
    }

    /**
     * Roll on the Perils of the Warp table.
     * @param {WH40KBaseActor} actor - The actor rolling
     * @returns {Promise<TableResult | null>}
     */
    static async rollPerilsOfTheWarp(_actor: WH40KBaseActor): Promise<RollTableResult | null> {
        return this.rollTable('Perils of the Warp', { displayChat: true });
    }

    /**
     * Roll on the Fear Effects (Shock) table (#808).
     * @param {number} _fearRating - The Fear rating (1-4); kept for the macro API, it does not change the Shock roll
     * @param {number} degreeOfFailure - Degrees of failure on the Fear test
     * @param {GameSystemId} [gameSystem] - The frightened character's line, whose config says whether
     *   the first degree counts; without one, the DH2 reading (the first degree is free)
     * @returns {Promise<TableResult>}
     */
    static async rollFearEffects(_fearRating = 1, degreeOfFailure = 1, gameSystem?: GameSystemId): Promise<RollTableResult | null> {
        const firstDegreeFree = gameSystem === undefined ? true : SystemConfigRegistry.getOrNull(gameSystem)?.shockFirstDegreeFree ?? true;
        const modifier = getShockTableRollModifier(degreeOfFailure, firstDegreeFree);
        const roll = new Roll(`1d100 + ${modifier}`);
        await roll.evaluate();

        return this.rollTable('Fear Effects', {
            displayChat: true,
            roll: roll,
        });
    }

    /**
     * Roll on the Mutations table.
     * @param {GameSystemId} [gameSystem] - Scope the lookup to this line's
     *   roll-table packs (as {@link rollMalignancy} does), so a Twisted Flesh
     *   mutation draws the rolling line's table.
     * @returns {Promise<TableResult>}
     */
    static async rollMutation(gameSystem?: GameSystemId): Promise<RollTableResult | null> {
        return this.rollTable('Mutations', {
            displayChat: true,
            ...(gameSystem !== undefined ? { line: gameSystem } : {}),
        });
    }

    /**
     * Roll on the Malignancies table.
     * @param {GameSystemId} [gameSystem] - Scope the lookup to this line's
     *   roll-table packs, so a failed Malignancy Test draws that line's table rather
     *   than whichever line's copy of the shared name is found first.
     * @returns {Promise<TableResult>}
     */
    static async rollMalignancy(gameSystem?: GameSystemId): Promise<RollTableResult | null> {
        return this.rollTable('Malignancies', {
            displayChat: true,
            ...(gameSystem !== undefined ? { line: gameSystem } : {}),
        });
    }

    /**
     * Roll on the Navigator Mutations table.
     * @returns {Promise<TableResult>}
     */
    static async rollNavigatorMutation(): Promise<RollTableResult | null> {
        return this.rollTable('Navigator Mutations', { displayChat: true });
    }

    /**
     * Roll on the Gifts of the Gods table.
     * @param {string} godName - Optional god name to filter results
     * @returns {Promise<TableResult>}
     */
    static async rollGiftOfTheGods(godName: string | null = null): Promise<RollTableResult | null> {
        const tableName = godName !== null && godName !== '' ? `Gifts of ${godName}` : 'Gifts of the Gods';
        return this.rollTable(tableName, { displayChat: true });
    }

    /**
     * Roll for a critical injury based on damage type and location.
     * @param {string} damageType - The damage type (Energy, Impact, Rending, Explosive)
     * @param {string} location - The hit location (Head, Body, Arm, Leg)
     * @param {number} severity - The critical damage value
     * @returns {Promise<TableResult>}
     */
    static async rollCriticalInjury(damageType: string, location: string, severity: number): Promise<RollTableResult | null> {
        const tableName = `Critical ${damageType} - ${location}`;
        const roll = new Roll(`${severity}`);
        await roll.evaluate();

        return this.rollTable(tableName, {
            displayChat: true,
            roll: roll,
        });
    }

    /**
     * Create a quick roll dialog for common tables.
     * Opens a dialog allowing the user to select which table to roll on.
     */
    static showRollTableDialog(): void {
        const tables = [
            { name: 'Psychic Phenomena', category: 'Psychic' },
            { name: 'Perils of the Warp', category: 'Psychic' },
            { name: 'Fear Effects', category: 'Mental' },
            { name: 'Mutations', category: 'Corruption' },
            { name: 'Malignancies', category: 'Corruption' },
            { name: 'Navigator Mutations', category: 'Navigator' },
            { name: 'Gifts of the Gods', category: 'Corruption' },
        ];

        const content = `
            <form>
                <div class="form-group">
                    <label>${game.i18n.localize('WH40K.Notify.RollTable.Select')}</label>
                    <select name="tableName">
                        ${tables.map((t) => `<option value="${t.name}">${t.name} (${t.category})</option>`).join('')}
                    </select>
                </div>
                <div class="form-group">
                    <label>${game.i18n.localize('WH40K.Status.Modifier')}</label>
                    <input type="number" name="modifier" value="0" />
                </div>
            </form>
        `;

        void foundry.applications.api.DialogV2.prompt({
            window: { title: game.i18n.localize('WH40K.Notify.RollTable.Title') },
            content,
            ok: {
                icon: 'fas fa-dice',
                label: game.i18n.localize('WH40K.Common.Roll'),
                callback: async (_event: Event, _button: HTMLButtonElement, dialog: Element) => {
                    const dialogElement = dialog as RollTableDialog;
                    const tableField = dialogElement.querySelector<HTMLSelectElement>('[name="tableName"]');
                    const modifierField = dialogElement.querySelector<HTMLInputElement>('[name="modifier"]');
                    const tableName = tableField?.value ?? '';
                    const modifier = parseInt(modifierField?.value ?? '0', 10) || 0;

                    if (modifier !== 0) {
                        const roll = new Roll(`1d100 + ${modifier}`);
                        await roll.evaluate();
                        await this.rollTable(tableName, { roll });
                    } else {
                        await this.rollTable(tableName);
                    }
                },
            },
            rejectClose: false,
        });
    }
}

// Register global access
if (typeof Hooks !== 'undefined') {
    Hooks.once('ready', () => {
        // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/no-unnecessary-condition -- boundary: progressive initialisation of game.wh40k namespace; ??= is defensive for partial initialisation order
        game.wh40k ??= {} as WH40KGameSystem;
        game.wh40k.rollTable = RollTableUtils;
    });
}
