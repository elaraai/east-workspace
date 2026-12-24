/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A panel's summary (#2113): a stacked bar for each of its columns, a bin or a
 * lane, against the column's capacity, over the panel's rows. What is counted,
 * how it is split and what it is held to are the app's, in one East function
 * over the drafted board; its stages are the Plan's stacked bars'.
 *
 * Here: a summary as an app declares it and as the payload carries it, and
 * what the tag refuses of one.
 *
 * @packageDocumentation
 */

import { ArrayType, BlobType, BooleanType, East, FunctionType, OptionType, StringType, StructType, none, printType, some, type EastType, type ExprType } from "@elaraai/east";
import { resolveBarStages, type PlanBarCellsOptions } from "../plan/builders.js";
import { PlanBarStageType } from "../plan/types.js";
import { overBytes } from "./over-bytes.js";
import * as T from "./types.js";

/** What a panel's summary is worked out by: an East function over the booking kinds on the panel, which the tag holds to their row types as it is built. */
export type AllocationSummaryFunction = ExprType<FunctionType<[EastType], T.AllocationSummaryType>>;

/** A panel's summary, as an app declares it. */
export interface AllocationPanelSummaryConfig {
    /** What it is called, at the head of the panel's rows: `Stock by aisle`. Beside a panel's times there is room for about five letters: `Load`. */
    title: string;
    /**
     * What works it out: an East function from `Allocation.Types.SummaryContext({ <slot>: R, … })` — each booking kind on the
     * panel, its row type by its `events` slot — to `Allocation.Types.Summary`. It is given the panel's columns and the board
     * as drafted, so an unsaved edit moves the bars, and answers a bar for each column.
     */
    of: AllocationSummaryFunction;
    /**
     * What a bar is split by, bottom to top, each stage with its label and its colour: a theme token or a CSS colour, the
     * design system's next one where it gives none. Left out, every key its bars name.
     */
    stages?: PlanBarCellsOptions["stages"];
    /** The legend's caption, at the foot of the board: `By aisle`. The board has one legend, every panel's stages in it once, and the first caption given. */
    legend?: string;
    /** Whether it opens with its bars at their full height, true by default; else folded to one thin row. The viewer's choice, once made, is kept. */
    open?: boolean;
}

/**
 * A panel's summary.
 *
 * @property title - What it is called
 * @property of - The app's function, over its `SummaryContext` as bytes
 * @property stages - What a bar is split by, bottom to top; empty, every key its bars name
 * @property legend - The legend's caption
 * @property open - Whether it first opens at its full height
 */
export const AllocationPanelSummaryType = StructType({
    title: StringType, of: FunctionType([BlobType], T.AllocationSummaryType), stages: ArrayType(PlanBarStageType), legend: OptionType(StringType), open: BooleanType,
});

/** Type representing {@link AllocationPanelSummaryType}. */
export type AllocationPanelSummaryType = typeof AllocationPanelSummaryType;

/**
 * A panel's summary, checked against the booking kinds on it.
 *
 * @param summary - What the app declared, if anything
 * @param slot - The panel's `resources` slot, as a refusal names it
 * @param events - The row type of each booking kind on the panel, by its `events` slot
 * @returns The summary as the payload carries it
 * @throws {Error} For a title that is empty, and for a function that asks or answers another type, naming what it is asked
 * @internal
 */
export function allocationSummaryOf(
    summary: AllocationPanelSummaryConfig | undefined, slot: string, events: T.AllocationSummaryRows,
): ExprType<OptionType<AllocationPanelSummaryType>> {
    if (summary === undefined) return East.value(none, OptionType(AllocationPanelSummaryType));
    if (typeof summary.title !== "string" || summary.title.trim() === "") {
        throw new Error(`Allocation: \`panels\`' "${slot}" gives its \`summary\` no \`title\` — name what its bars count: "Stock by aisle"`);
    }
    const slots = Object.keys(events).sort();
    return East.value(some({
        title: summary.title,
        of: overBytes(summary.of, T.AllocationSummaryContextTypeFor(events), T.AllocationSummaryType,
            `Allocation: \`panels\`' "${slot}" works its \`summary\` out by \`of\`, an East function from Allocation.Types.SummaryContext({ ` +
            `${slots.map((name) => `${name}: ${printType(events[name]!)}`).join(", ")} }) to Allocation.Types.Summary — each booking kind on the panel, by its \`events\` slot`),
        stages: resolveBarStages(summary.stages),
        legend: summary.legend === undefined ? none : some(summary.legend),
        open: summary.open ?? true,
    }) as never, OptionType(AllocationPanelSummaryType));
}
