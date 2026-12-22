/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What an app's `newKey` rule reads as it makes a key — the last key of a
 * record read a page at a time, which an Integer key is one past — kept read
 * ahead of the gesture that asks for one (east-workspace#2063). The keys the
 * rule makes are `given-keys.ts`'.
 *
 * @packageDocumentation
 */

import { useCallback } from "react";
import { SortedSet, StringType, compareFor } from "@elaraai/east";
import { useTrackedEvaluation } from "@elaraai/east-ui-components";

const compareString = compareFor(StringType);

/**
 * Keeps what a rule reads at hand (east-workspace#2063): the rule is asked for
 * a key ahead of any gesture, over no key taken, and again as what it read
 * moves — so its reads have landed, and stand, by the time a gesture asks. A
 * rule asked only then finds its first read still on its way, and makes no key.
 * What it answers here, and what it throws while a read is on its way, are
 * nobody's: a gesture asks it again.
 *
 * @param rule - The rule; `undefined` for a builder given none, or one that adds no entry
 */
export function useRuleAtHand(rule: ((taken: SortedSet<string>) => string) | undefined): void {
    useTrackedEvaluation(useCallback(() => {
        rule?.(new SortedSet([], compareString));
    }, [rule]));
}
