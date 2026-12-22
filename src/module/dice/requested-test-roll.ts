import { t } from '../i18n/t.ts';
import { degreesResultFormula } from '../rolls/roll-helpers.ts';
import { passesRequestedTest, REQUESTED_TEST_OPTION, type RequestedTest, requestedTestDegrees, requestedTestOf } from '../rules/requested-test.ts';

/** A signed modifier: "+10", "-20". */
function signed(value: number): string {
    return value < 0 ? String(value) : `+${value}`;
}

/** "45 (base) +10 (Aim) = 55": the target with every part named. */
export function requestedTargetFormula(test: RequestedTest): string {
    const parts = test.parts.map((part) => ` ${signed(part.value)} (${part.label})`).join('');
    return t('WH40K.RequestedTest.Target', { base: test.base, parts, target: test.target });
}

/** How the result was reached, in the line's own count. */
export function requestedResultFormula(test: RequestedTest, die: number): string {
    return degreesResultFormula(
        {
            method: test.degreesMethod,
            success: passesRequestedTest(test, die),
            count: requestedTestDegrees(test, die),
            roll: die,
            target: test.target,
        },
        (key, data) => game.i18n.format(key, data),
    );
}

/**
 * The d100 of a test another module asked for. It carries the test in its options, so
 * the tooltip on that module's card explains the target and the result on every client.
 */
export default class RequestedTestRoll extends Roll {
    /** The same evaluated roll, carrying its test. */
    static forTest(roll: Roll, test: RequestedTest): RequestedTestRoll {
        const json = roll.toJSON();
        // Foundry builds the class the data names, so the plain roll's name is replaced.
        const data = { ...json, class: RequestedTestRoll.name, options: { ...json.options, [REQUESTED_TEST_OPTION]: test } };
        return RequestedTestRoll.fromJSON(JSON.stringify(data));
    }

    /** The dice, then the target and result formulas. */
    override async getTooltip(): Promise<string> {
        const html = await super.getTooltip();
        const test = requestedTestOf(this);
        if (test === null) return html;
        const holder = document.createElement('template');
        holder.innerHTML = html.trim();
        const root = holder.content.querySelector('.dice-tooltip') ?? holder.content.firstElementChild;
        if (root === null) return html;
        for (const line of [requestedTargetFormula(test), requestedResultFormula(test, this.dieResult)]) {
            const row = document.createElement('div');
            row.className = 'tw-px-2 tw-py-1 tw-text-[0.85rem]';
            row.textContent = line;
            root.append(row);
        }
        return holder.innerHTML;
    }

    /** The kept d100: the total may have been replaced by a contest's score. */
    get dieResult(): number {
        return this.dice[0]?.total ?? this.total ?? 0;
    }
}
