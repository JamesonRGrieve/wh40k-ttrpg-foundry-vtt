import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B: an NPC's Custom Stat Overrides take effect (playtest report: "Use Custom
 * Stats" did nothing). With the overrides on, the prepared NPC the sheet and every
 * roll read carries them: a characteristic's total (and its bonus), initiative,
 * wounds, the Half Move (Full follows at 2×) and Dodge. Switched off, the derived
 * values come back.
 *
 * Each flow records under `npc-custom-stats.flow`. Keys MUST match
 * NPC_CUSTOM_STATS_FLOWS in scripts/e2e-coverage.mjs.
 */

const NPC_CUSTOM_STATS_FLOWS = ['overrides-applied', 'overrides-off-restores'] as const;
type FlowName = (typeof NPC_CUSTOM_STATS_FLOWS)[number];

interface Prepared {
    agility: number;
    agilityBonus: number;
    initiative: number;
    wounds: number;
    half: number;
    full: number;
    dodge: number;
}

test.describe.serial('NPC Custom Stat Overrides (Tier B)', () => {
    test.setTimeout(scaledMs(180_000));
    test('the overrides land on the prepared NPC, and switching them off restores the derived values', async ({ page }) => {
        await joinOrSkip(page);
        const read = await page.evaluate(async () => {
            interface NpcLike {
                id: string;
                system: {
                    characteristics: { agility: { total: number; bonus: number } };
                    initiative: { bonus: number };
                    wounds: { max: number };
                    movement: { half: number; full: number };
                    getSkillTarget: (key: string) => number;
                };
                update: (data: object) => Promise<object>;
                delete: () => Promise<object>;
            }
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as { Actor: { create: (data: object) => Promise<NpcLike | null> } };
            const actor = await g.Actor.create({
                name: 'e2e custom stats',
                type: 'dh2-npc',
                system: { characteristics: { agility: { base: 30 } }, wounds: { max: 10, value: 10 } },
            });
            if (actor === null) return null;
            const snapshot = (): Prepared => ({
                agility: actor.system.characteristics.agility.total,
                agilityBonus: actor.system.characteristics.agility.bonus,
                initiative: actor.system.initiative.bonus,
                wounds: actor.system.wounds.max,
                half: actor.system.movement.half,
                full: actor.system.movement.full,
                dodge: actor.system.getSkillTarget('dodge'),
            });
            await actor.update({
                'system.customStats.enabled': true,
                'system.customStats.characteristics': { agility: 52 },
                'system.customStats.combat.initiative': 9,
                'system.customStats.combat.dodge': 66,
                'system.customStats.wounds': 25,
                'system.customStats.movement': 7,
            });
            const withOverrides = snapshot();
            await actor.update({ 'system.customStats.enabled': false });
            const withoutOverrides = snapshot();
            await actor.delete();
            return { on: withOverrides, off: withoutOverrides };
        });
        const results: Array<{ name: FlowName; ok: boolean; detail: string }> = [];
        if (read === null) throw new Error('the NPC was not created');
        const { on, off } = read;
        results.push({
            name: 'overrides-applied',
            ok: on.agility === 52 && on.agilityBonus === 5 && on.initiative === 9 && on.wounds === 25 && on.half === 7 && on.full === 14 && on.dodge === 66,
            detail: JSON.stringify(on),
        });
        results.push({
            name: 'overrides-off-restores',
            ok: off.agility === 30 && off.wounds === 10 && off.dodge !== 66 && off.half !== 7,
            detail: JSON.stringify(off),
        });

        const failures: string[] = [];
        for (const flow of NPC_CUSTOM_STATS_FLOWS) {
            const result = results.find((r) => r.name === flow);
            if (result?.ok === true) recordCoverage('npc-custom-stats.flow', flow);
            else failures.push(`flow ${flow}: ${result?.detail ?? 'flow did not run'}`);
        }
        expect(failures, failures.join('\n')).toEqual([]);
    });
});
