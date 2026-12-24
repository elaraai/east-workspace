/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Allocation's linked panels: a board's two or three resource kinds side
 * by side, each on a time axis of its own, joined by links. A panel books, with
 * the bookings placed in its lanes, or holds, with what is allocated to its
 * resources; of two neighbours, one books and the other holds, and a booking
 * kind joins the two. A kind that holds how much of a booking is in each bin
 * has one panel of its own, across: its bookings are on the resource of their
 * row.
 *
 * Here: a panel as an app declares it and as the payload carries it, with its
 * defaults, and what the tag refuses of a board's panels — a slot missing, a
 * kind whose two panels are not neighbours, resources that need `stock` and
 * give none, and the arrangements that are not drawn yet.
 *
 * @packageDocumentation
 */

import {
    Expr, FloatType, NullType, OptionType, StringType, StructType, VariantType, isVariant, variant,
    type EastType, type SubtypeExprOrValue, type ValueTypeOf,
} from "@elaraai/east";
import { TimeStepType } from "@elaraai/east-ui";
import type { ScheduleEventKind } from "../schedule/events.js";
import type { ScheduleResourceKind } from "../schedule/resources.js";
import { AllocationPanelSummaryType, allocationSummaryOf, type AllocationPanelSummaryConfig } from "./summary.js";

export { AllocationPanelSummaryType, type AllocationPanelSummaryConfig, type AllocationSummaryFunction } from "./summary.js";

// ============================================================================
// A panel, as an app declares it and as the payload carries it
// ============================================================================

/** How much time the board shows at once. */
export type AllocationPeriod = "day" | "week" | "month";

/** The periods, in the switch's order. */
export const ALLOCATION_PERIODS: readonly AllocationPeriod[] = ["day", "week", "month"];

/** One panel of the board, left to right. */
export interface AllocationPanel {
    /** The `resources` slot it draws: a booking kind's lanes, or what the allocations are on. */
    of: string;
    /**
     * Which way its time runs: down, the plan day; or across, the period holding it. By default down where it books, across
     * where it holds, and across for a kind with an amount in each bin.
     */
    axis?: "vertical" | "horizontal";
    /**
     * Its bin, of any size: one step, or one for each period. By default an hour for a vertical panel, and for a horizontal
     * one 4 hours in a day and a day in a week or a month — or a day, for resources that keep no stock, whose panel reaches
     * around the plan day as the board's `horizon` says. A vertical panel draws the plan day whatever the period, so it
     * takes one step. So does the panel of a kind with an amount in each bin, whose amounts are by these bins: a day by
     * default, or a step a day divides into, such as 12 hours.
     */
    every?: SubtypeExprOrValue<TimeStepType> | { readonly [P in AllocationPeriod]?: SubtypeExprOrValue<TimeStepType> };
    /** The hours of a day it draws, `0 ≤ from < to ≤ 24`; the whole day by default, and always for a kind with an amount in each bin, whose bins are its days, or parts of them. */
    hours?: { from: number; to: number };
    /**
     * A summary over its rows (#2113): a stacked bar for each of its columns, a bin or a lane, as tall as the column's
     * capacity, which the app works out in one East function. It stays under the panel's head as its rows scroll. Every panel's
     * folds to one thin row together, by any one's title. It follows every draft, and the bars a run of `optimise` changed light with the bookings it changed. Left
     * out, none.
     */
    summary?: AllocationPanelSummaryConfig;
}

/**
 * Which way a panel's time runs.
 *
 * @property vertical - Down: the plan day, a lane a resource
 * @property horizontal - Across: the period holding the plan day, a row a resource
 */
export const AllocationAxisType = VariantType({ vertical: NullType, horizontal: NullType });

/** Type representing {@link AllocationAxisType}. */
export type AllocationAxisType = typeof AllocationAxisType;

/**
 * One panel of the board.
 *
 * @property slot - The `resources` slot it draws
 * @property name - The resource kind's name, its heading
 * @property icon - The resource kind's Font Awesome icon
 * @property axis - Which way its time runs
 * @property every - Its bin in each period; the same in all three for a vertical panel
 * @property hours - The hours of a day it draws
 * @property summary - The summary over its rows; `none` for none
 */
export const AllocationPanelType = StructType({
    slot: StringType, name: StringType, icon: StringType, axis: AllocationAxisType,
    every: StructType({ day: TimeStepType, week: TimeStepType, month: TimeStepType }),
    hours: StructType({ from: FloatType, to: FloatType }),
    summary: OptionType(AllocationPanelSummaryType),
});

/** Type representing {@link AllocationPanelType}. */
export type AllocationPanelType = typeof AllocationPanelType;

// ============================================================================
// The tag's reading of them
// ============================================================================

/** A booking kind's place on the board. @internal */
export interface AllocationPlace {
    /** Its `events` slot. */
    readonly slot: string;
    /** The kind. */
    readonly kind: ScheduleEventKind<EastType, EastType>;
    /** The `resources` slot of its lanes, its `resource.of`. */
    readonly lanes: string;
    /** The `resources` slot of the resources its allocations are on, its `allocations.of`; its lanes' own, for a kind with an amount in each bin. */
    readonly allocations: string;
}

/** The board's resource kinds, by slot. */
type Kinds = Readonly<Record<string, ScheduleResourceKind<EastType, EastType>>>;

/** Names as a refusal lists them. */
const quoted = (names: readonly string[]): string => names.length === 0 ? "none" : names.map((name) => `"${name}"`).join(", ");

/**
 * The slots the board's bookings are on, each once: a kind's lanes, then the resources its allocations are on, kind by kind.
 *
 * @param places - The booking kinds' places
 * @returns The `resources` slots, in that order
 * @internal
 */
export function allocationSlotsOf(places: readonly AllocationPlace[]): readonly string[] {
    return [...new Set(places.flatMap((place) => [place.lanes, place.allocations]))];
}

/**
 * The panels of a board that gives none: a panel for each slot the events book into or have allocations on, a kind's lanes
 * and then the resources its allocations are on, kind by kind.
 *
 * @param places - The booking kinds' places
 * @param every - The bin of every panel a kind books into, if given
 * @returns The panels, as an app would give them
 * @internal
 */
export function allocationPanelsFor(places: readonly AllocationPlace[], every: SubtypeExprOrValue<TimeStepType> | undefined): readonly AllocationPanel[] {
    return allocationSlotsOf(places).map((of) => every !== undefined && places.some((place) => place.lanes === of) ? { of, every } : { of });
}

/**
 * Why a board's arrangement of panels is not drawn yet, in one place until it is.
 *
 * @param panels - The panels, each with its axis
 * @param places - The booking kinds' places; one with no allocations of its own names its lanes for both
 * @returns The arrangement, in words; `undefined` for one the board draws
 */
function notDrawnYet(panels: readonly (readonly [string, "vertical" | "horizontal"])[], places: readonly AllocationPlace[]): string | undefined {
    const amounts = places.find((place) => place.kind.amounts);
    if (panels.length === 1) return places.length === 1 && amounts !== undefined ? undefined : `a board of one panel ("${panels[0]![0]}")`;
    if (amounts !== undefined) return `a panel of a kind with \`amounts\` ("${amounts.lanes}") beside another`;
    if (panels.length > 3) return `a board of ${panels.length} panels (${quoted(panels.map(([slot]) => slot))})`;
    for (const [slot, axis] of panels) {
        const books = places.filter((place) => place.lanes === slot);
        const holds = places.some((place) => place.allocations === slot);
        if (books.length > 0 && holds) return `a panel that both books and holds ("${slot}")`;
        if (books.length > 1) return `two kinds booking into one panel ("${slot}")`;
        if (books.length > 0 && axis === "horizontal") return `a horizontal panel that books ("${slot}")`;
        if (holds && axis === "vertical") return `a vertical panel that holds ("${slot}")`;
    }
    return undefined;
}

/** A day, in the units of a step a day may be cut into. */
const IN_A_DAY: Readonly<Record<string, number>> = { minutes: 1440, hours: 24, days: 1 };

/**
 * The bin of a kind with an amount in each: one step in every period, the amounts being by it, which a day is cut into evenly.
 *
 * @param panel - The panel
 * @returns The step in each period
 * @throws {Error} For a step a period, and for one that days are not cut into evenly
 */
function amountBinOf(panel: AllocationPanel): Readonly<Record<AllocationPeriod, SubtypeExprOrValue<TimeStepType>>> {
    const given = panel.every ?? variant("days", 1.0);
    if (!(given instanceof Expr) && !isVariant(given)) {
        throw new Error(`Allocation: \`panels\`' "${panel.of}" draws an amount in each bin, the same bins in every period — give its \`every\` as one step`);
    }
    if (!(given instanceof Expr)) {
        const step = given as ValueTypeOf<TimeStepType>, times = (IN_A_DAY[step.type] ?? 0) / step.value;
        // One worked out as the board is drawn is taken as it is.
        if (!((step.value as unknown) instanceof Expr) && (times < 1 || !Number.isInteger(times))) {
            throw new Error(`Allocation: \`panels\`' "${panel.of}" draws an amount in each bin, and its bins are days or parts of one — ` +
                "give its `every` as a day, or as a step a day divides into: variant(\"hours\", 12)");
        }
    }
    const step = given as SubtypeExprOrValue<TimeStepType>;
    return { day: step, week: step, month: step };
}

/** A panel's bin in each period, resolved: a panel of resources that keep no stock draws whole days around the plan day by default. */
function binsOf(panel: AllocationPanel, axis: "vertical" | "horizontal", stocked: boolean): Readonly<Record<AllocationPeriod, SubtypeExprOrValue<TimeStepType>>> {
    const hour = variant("hours", 1.0), day = variant("days", 1.0);
    const byDefault = axis === "vertical" ? { day: hour, week: hour, month: hour } : { day: stocked ? variant("hours", 4.0) : day, week: day, month: day };
    const given = panel.every;
    if (given === undefined) return byDefault;
    if (given instanceof Expr || isVariant(given)) {
        const step = given as SubtypeExprOrValue<TimeStepType>;
        return { day: step, week: step, month: step };
    }
    const each = given as Partial<Readonly<Record<AllocationPeriod, SubtypeExprOrValue<TimeStepType>>>>;
    for (const period of Object.keys(each)) {
        if (!(ALLOCATION_PERIODS as readonly string[]).includes(period)) {
            throw new Error(`Allocation: \`panels\`' "${panel.of}" gives its \`every\` for "${period}" — a panel's bin is one step, or one for each of ${quoted(ALLOCATION_PERIODS)}`);
        }
    }
    if (axis === "vertical") throw new Error(`Allocation: \`panels\`' "${panel.of}" draws the plan day in every period — give its \`every\` as one step`);
    return { day: each.day ?? byDefault.day, week: each.week ?? byDefault.week, month: each.month ?? byDefault.month };
}

/**
 * The board's panels, checked against its booking kinds and resolved.
 *
 * @param panels - The `panels` prop
 * @param places - The booking kinds' places
 * @param resources - The board's resource kinds, by slot
 * @returns The panels as the payload carries them, left to right
 * @throws {Error} When `panels` lists other slots than the ones the events book into or have allocations on, or one twice;
 *   for an axis, an `every` or `hours` of another form, or of one a kind with an amount in each bin does not take; for an
 *   arrangement that is not drawn yet; for a kind whose two panels are not beside each other; and for a `summary` with no
 *   title, or whose function is over other booking kinds than the panel's
 * @internal
 */
export function allocationPanelsOf(panels: readonly AllocationPanel[], places: readonly AllocationPlace[], resources: Kinds) {
    const slots = allocationSlotsOf(places);
    const listed = panels.map((panel) => panel.of);
    if (listed.length !== slots.length || slots.some((slot) => !listed.includes(slot))) {
        throw new Error("Allocation: `panels` lists each slot the events book into or have allocations on, once each — " +
            `${quoted(slots)} — and it lists ${quoted(listed)}`);
    }
    const amounts = (slot: string) => places.some((place) => place.lanes === slot && place.kind.amounts);
    const axes = panels.map((panel): readonly [string, "vertical" | "horizontal"] => {
        const axis = panel.axis ?? (places.some((place) => place.lanes === panel.of) && !amounts(panel.of) ? "vertical" : "horizontal");
        if (axis !== "vertical" && axis !== "horizontal") {
            throw new Error(`Allocation: \`panels\`' "${panel.of}" runs "vertical" or "horizontal" — and its \`axis\` is "${String(axis)}"`);
        }
        if (axis === "vertical" && amounts(panel.of)) {
            throw new Error(`Allocation: \`panels\`' "${panel.of}" draws an amount in each bin of a booking, along its row — its \`axis\` is "horizontal", its own by default`);
        }
        return [panel.of, axis];
    });
    const undrawn = notDrawnYet(axes, places);
    if (undrawn !== undefined) throw new Error(`Allocation: ${undrawn} is not drawn yet`);
    for (const { slot, kind, lanes, allocations } of places) {
        if (!kind.amounts && Math.abs(listed.indexOf(lanes) - listed.indexOf(allocations)) !== 1) {
            throw new Error(`Allocation: events.${slot} books into "${lanes}" and has its allocations on "${allocations}", and those panels are not beside each other — ` +
                "a link joins two neighbours");
        }
    }
    return panels.map((panel, i) => {
        const axis = axes[i]![1], kind = resources[panel.of]!, { from, to } = panel.hours ?? { from: 0, to: 24 };
        if (panel.hours !== undefined && amounts(panel.of)) {
            throw new Error(`Allocation: \`panels\`' "${panel.of}" draws an amount in each bin, and its bins are days or parts of one, whole — leave \`hours\` out`);
        }
        if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to > 24 || from >= to) {
            throw new Error(`Allocation: \`panels\`' "${panel.of}" draws its \`hours\` from ${from} to ${to} — hours are within a day, 0 to 24, from before to`);
        }
        // The booking kinds on it: the one it books, or every one with allocations on it.
        const on = Object.fromEntries(places.filter((place) => place.lanes === panel.of || place.allocations === panel.of).map((place) => [place.slot, place.kind.rowType]));
        return {
            slot: panel.of, name: kind.name, icon: kind.icon, axis: variant(axis, null), hours: { from, to },
            every: amounts(panel.of) ? amountBinOf(panel) : binsOf(panel, axis, kind.accessors.stock !== undefined),
            summary: allocationSummaryOf(panel.summary, panel.of, on),
        };
    });
}

/**
 * Refuses a resources slot whose allocations need its `stock` where it gives none: resources that keep no stock hold what is
 * on them for a day, which no landing set later, no draw and no second kind says anything of. Refuses one that gives it where
 * its bookings hold an amount in each bin, which takes up to its `max` in one and keeps nothing after.
 *
 * @param slot - The `resources` slot
 * @param resources - Its kind
 * @param places - The booking kinds' places
 * @throws {Error} Naming the slot and the kind that needs it
 * @internal
 */
export function allocationStockCheck(slot: string, resources: ScheduleResourceKind<EastType, EastType>, places: readonly AllocationPlace[]): void {
    const on = places.filter((place) => place.allocations === slot), amounts = on.find((place) => place.kind.amounts);
    if (amounts !== undefined && resources.accessors.stock !== undefined) {
        throw new Error(`Allocation: resources.${slot} gives its \`stock\`, and events.${amounts.slot} holds an amount in each bin of it, up to its \`max\` — leave \`stock\` out`);
    }
    if (resources.accessors.stock !== undefined) return;
    const lands = on.find((place) => place.kind.landing), drawn = on.find((place) => place.kind.flow === "out");
    const needs = lands !== undefined ? `events.${lands.slot} lands on it later than it starts`
        : drawn !== undefined ? `events.${drawn.slot} is drawn from it`
            : on.length > 1 ? `${on.map((place) => `events.${place.slot}`).join(" and ")} both have allocations on it`
                : undefined;
    if (needs === undefined) return;
    throw new Error(`Allocation: resources.${slot} gives no \`stock\` — ${needs}, which needs what each was last counted at: stock: row => ({ at, quantity })`);
}

/**
 * The panels the board first opens, checked: those `view.open` names, or every one.
 *
 * @param open - `view.open`, if given
 * @param panels - The panels' slots, left to right
 * @returns The open panels' slots, left to right
 * @throws {Error} When it names none, or one that is no panel
 * @internal
 */
export function allocationOpenOf(open: readonly string[] | undefined, panels: readonly string[]): readonly string[] {
    if (open === undefined) return panels;
    if (open.length === 0 || open.some((slot) => !panels.includes(slot))) {
        throw new Error(`Allocation: \`view.open\` names panels, at least one — ${quoted(panels)}`);
    }
    return panels.filter((slot) => open.includes(slot));
}
