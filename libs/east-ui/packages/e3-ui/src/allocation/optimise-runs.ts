/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Allocation's optimiser, one or several: `optimise` is one function, which may change anything of the day's plan, or
 * a run for each decision the board holds, by a name of the app's own — each its function, what it may change, and what
 * the eye's menu calls it.
 *
 * What a run may change is said by booking kind, by its `events` slot: `"booking"`, where and when it is, its lane and its
 * times; or `"allocations"`, the resources it is on. A run that says nothing may change everything: it is the one the eye
 * itself starts. The menu lists every run, and the board refuses an answer that changes what its run does not decide.
 *
 * One function may take several decisions: from an `Allocation.Types.OptimiseDecisionRequest` it is told which was picked, by
 * its name in `optimise`. The board reads which request a function asks from its type, as the Roster does an optimiser that
 * takes the week's edges.
 *
 * @packageDocumentation
 */

import {
    BooleanType, DateTimeType, DictType, East, Expr, IntegerType, NullType, OptionType, StringType, StructType, VariantType, none, some, variant, type ExprType,
} from "@elaraai/east";
import { FuncBindingType, boundFuncSignature } from "../bind/func.js";
import { OptimiseSliceType, type OptimiseHandle } from "../utils/optimise.js";

/**
 * One request to an optimiser that takes several of the board's decisions: an `Allocation.Types.OptimiseRequest`, and which
 * decision was picked.
 *
 * @property day - The plan day
 * @property run - The run's number, from 1 per board per browser
 * @property slice - The rail's narrowing: each source's, by the source's name ({@link OptimiseSliceType}), the page's scope
 *   among it; empty for a board with no rail
 * @property decision - The decision picked, by its name in the board's `optimise`
 */
export const AllocationOptimiseDecisionRequestType = StructType({ day: DateTimeType, run: IntegerType, slice: OptimiseSliceType, decision: StringType });

/** Type representing {@link AllocationOptimiseDecisionRequestType}. */
export type AllocationOptimiseDecisionRequestType = typeof AllocationOptimiseDecisionRequestType;

/**
 * What of a booking kind a run decides.
 *
 * @property booking - Where and when each booking is: its lane and its times
 * @property allocations - The resources each booking is on, and how much on each
 */
export const AllocationOptimisePartType = VariantType({ booking: NullType, allocations: NullType });

/** Type representing {@link AllocationOptimisePartType}. */
export type AllocationOptimisePartType = typeof AllocationOptimisePartType;

/**
 * One run of the app's optimiser, as the eye's menu lists it.
 *
 * @property key - Its name, the app's
 * @property label - What the menu calls it; `none`, the panels it changes, by their names
 * @property run - Its function, by its `e3.function`'s name
 * @property told - Whether its function is told which decision was picked: asked an {@link AllocationOptimiseDecisionRequestType}
 * @property changes - What it may change of each booking kind, by its `events` slot; `none`, everything
 */
export const AllocationOptimiseRunType = StructType({
    key: StringType, label: OptionType(StringType), run: FuncBindingType, told: BooleanType, changes: OptionType(DictType(StringType, AllocationOptimisePartType)),
});

/** Type representing {@link AllocationOptimiseRunType}. */
export type AllocationOptimiseRunType = typeof AllocationOptimiseRunType;

/**
 * One of the board's decisions, as the app gives it: the run of its optimiser that takes it.
 *
 * @typeParam S - The board's `events` slots
 */
export interface AllocationOptimiseDecision<S extends string = string> {
    /**
     * Its function: `Func.bind` of an `e3.function` from `Allocation.Types.OptimiseRequest` to the board's
     * `Allocation.Types.OptimiseResult`. One from `Allocation.Types.OptimiseDecisionRequest` may serve several runs: it is told,
     * as `decision`, the name of the run picked.
     */
    run: OptimiseHandle;
    /**
     * What it may change, by the booking kind's `events` slot: `"booking"`, the lane and the times of its bookings, or
     * `"allocations"`, the resources they are on. An answer that changes anything else is refused whole. Left out, everything:
     * the first such run is the one the eye itself starts.
     */
    changes?: { readonly [K in S]?: "booking" | "allocations" };
    /** What the eye's menu calls it; the panels it changes by default — `Bays`, `Bays → Shelves`. */
    label?: string;
}

/**
 * Whether a function is told which decision was picked, from its type.
 *
 * @param optimise - What the app passed as a run's function
 * @returns Whether its request holds a `decision`; `false` for anything else, which the check refuses or takes
 */
function takesDecision(optimise: unknown): boolean {
    const asked = boundFuncSignature(optimise, "Allocation", "optimise", { drafts: true })?.asks;
    return asked?.type === "Struct" && asked.fields["decision"] !== undefined;
}

/** Whether `optimise` was given as runs by name, rather than as one function. */
const isRuns = (given: unknown): given is Readonly<Record<string, AllocationOptimiseDecision>> => typeof given === "object" && given !== null && !(given instanceof Expr);

/**
 * The runs the payload carries, each function checked.
 *
 * @param given - The `optimise` prop: none, one function, or runs by name
 * @param kinds - The board's booking kinds, each by its `events` slot, which `changes` names, and whether it holds an amount in
 *   each bin (`amounts`): one that does is on no resource but its lane, so it has no allocations of its own to decide
 * @param bind - Checks a run's function against the board's request and result, given the prop as a refusal names it and
 *   whether the function is told which decision was picked ({@link allocationOptimiseBinding})
 * @returns The runs, in the order given
 * @throws {Error} For no run at all, a function where a run goes, one with no `run`, and `changes` that names nothing, names a
 *   slot that is no booking kind's, holds neither of its two words, or asks for the allocations of a kind that has none
 * @internal
 */
export function allocationOptimiseRuns(
    given: unknown, kinds: readonly { readonly slot: string; readonly amounts: boolean }[], bind: (optimise: unknown, prop: string, told: boolean) => ExprType<typeof FuncBindingType>,
): ExprType<typeof AllocationOptimiseRunType>[] {
    if (given === undefined) return [];
    // One function alone takes every decision: there is none to tell it.
    if (!isRuns(given)) return [East.value({ key: "optimise", label: none, run: bind(given, "optimise", false), told: false, changes: none }, AllocationOptimiseRunType)];
    const runs = Object.entries(given), named = kinds.map(({ slot }) => `"${slot}"`).join(", ");
    if (runs.length === 0) throw new Error("Allocation: `optimise` holds a run for each decision — optimise={{ day: { run }, … }} — and this one holds none");
    return runs.map(([key, one]) => {
        if (typeof one !== "object" || one === null || one instanceof Expr || one.run === undefined) {
            throw new Error(`Allocation: optimise.${key} is a run, its function under \`run\` — ${key}: { run: Func.bind(fn), changes: { ${kinds[0]!.slot}: "booking" } } — ` +
                "with no `changes`, one that may change everything");
        }
        const { run, changes, label } = one, told = takesDecision(run);
        if (changes !== undefined && Object.keys(changes).length === 0) {
            throw new Error(`Allocation: optimise.${key}'s \`changes\` names nothing, so its run could change nothing — leave it out for a run that may change everything`);
        }
        for (const [slot, part] of Object.entries(changes ?? {})) {
            const kind = kinds.find(({ slot: of }) => of === slot);
            if (kind === undefined) throw new Error(`Allocation: optimise.${key}'s \`changes\` names a kind's \`events\` slot — ${named} — and it names "${slot}"`);
            if (part !== "booking" && part !== "allocations") throw new Error(`Allocation: optimise.${key} changes a kind's "booking" or its "allocations", and changes.${slot} is ${String(part)}`);
            if (part === "allocations" && kind.amounts) {
                throw new Error(`Allocation: optimise.${key} changes events.${slot}'s "allocations", and it holds an amount in each bin of its own lane, on no other resource — its bookings are "booking"`);
            }
        }
        return East.value({
            key, label: label === undefined ? none : some(label), run: bind(run, `optimise.${key}.run`, told), told,
            changes: changes === undefined ? none : some(new Map(Object.entries(changes).map(([slot, part]) => [slot, variant(part as "booking" | "allocations", null)] as const))),
        }, AllocationOptimiseRunType);
    });
}
