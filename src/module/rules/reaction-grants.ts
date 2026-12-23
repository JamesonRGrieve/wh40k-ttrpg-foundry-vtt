/**
 * @file Extra Reactions from the bearer's talents, traits and gear (#776). Each grant
 * is a dynamic-modifier hook on the item with `target: 'additionalReactions'`, so its
 * count is data: a static `value` or a characteristic-scaled one (`scale`, such as
 * Agility bonus). A blank `targetKey` grants a Reaction usable for anything; any
 * other key (`evasion`, `dodge`, `parry`) limits it to Evasion, since the budget
 * tracks Evasion as one kind. Gear grants only while equipped (a clone field in a
 * pack grants nothing); talents and traits have no equipped state and always grant.
 */

import type { ReactionGrants } from './action-budget.ts';
import { collectDynamicComponents, type DynamicModifierContext, type DynamicModifierItemLike, type DynamicModifierSituation } from './dynamic-modifiers.ts';

/** The dynamic-modifier target that grants Reactions. */
const REACTION_GRANT_TARGET = 'additionalReactions';

/** An owned item as the grant reads it: its hooks, and whether gear is equipped. */
export type GrantingItem = DynamicModifierItemLike & { readonly system: { readonly state?: { readonly equipped?: boolean | undefined } | undefined } };

/**
 * Sum the Reactions the bearer's items grant, in the situation the bearer is in
 * (its states, for a grant that only holds while, say, fatigued).
 */
export function collectReactionGrants(items: Iterable<GrantingItem>, ctx: DynamicModifierContext, situation: DynamicModifierSituation = {}): ReactionGrants {
    let any = 0;
    let evasion = 0;
    const granting = [...items].filter((item) => item.system.state?.equipped !== false);
    for (const component of collectDynamicComponents(granting, ctx, situation)) {
        if (component.target !== REACTION_GRANT_TARGET || component.mode !== 'add') continue;
        const count = Math.max(0, Math.floor(component.value));
        if (component.targetKey === '') any += count;
        else evasion += count;
    }
    return { any, evasion };
}
