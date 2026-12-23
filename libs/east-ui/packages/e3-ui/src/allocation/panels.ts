/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Allocation's linked panels: a board of two or three resource kinds side
 * by side, each on a time axis of its own, joined by links. A panel books, with
 * the bookings placed in its lanes, or holds, with what is allocated to its
 * resources; of two neighbours, one books and the other holds, and a booking
 * kind joins the two.
 *
 * Here: a panel as an app declares it and as the payload carries it, with its
 * defaults, and what the tag refuses of a board's panels — a slot missing, a
 * kind whose two panels are not neighbours, resources that need `stock` and
 * give none, and the arrangements that are not drawn yet.
 *
 * @packageDocumentation
 */

import {
    Expr, FloatType, NullType, StringType, StructType, VariantType, isVariant, variant,
    type EastType, type SubtypeExprOrValue,
} from "@elaraai/east";
import { TimeStepType } from "@elaraai/east-ui";
import type { ScheduleEventKind } from "../schedule/events.js";
import type { ScheduleResourceKind } from "../schedule/resources.js";

// ============================================================================
// A panel, as an app declares it and as the payload carries it
// ============================================================================

/** How much time a board of panels shows at once. */
export type AllocationPeriod = "day" | "week" | "month";

/** The periods, in the switch's order. */
export const ALLOCATION_PERIODS: readonly AllocationPeriod[] = ["day", "week", "month"];

/** One panel of the board, left to right. */
export interface AllocationPanel {
    /** The `resources` slot it draws: a booking kind's lanes, or what the allocations are on. */
    of: string;
    /** Which way its time runs: down, the plan day; or across, the period holding it. By default down where it books, across where it holds. */
    axis?: "vertical" | "horizontal";
    /**
     * Its bin, of any size: one step, or one for each period. By default an hour for a vertical panel, and for a horizontal
     * one 4 hours in a day and a day in a week or a month. A vertical panel draws the plan day whatever the period, so it
     * takes one step.
     */
    every?: SubtypeExprOrValue<TimeStepType> | { readonly [P in AllocationPeriod]?: SubtypeExprOrValue<TimeStepType> };
    /** The hours of a day it draws, `0 ≤ from < to ≤ 24`; the whole day by default. */
    hours?: { from: number; to: number };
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
 */
export const AllocationPanelType = StructType({
    slot: StringType, name: StringType, icon: StringType, axis: AllocationAxisType,
    every: StructType({ day: TimeStepType, week: TimeStepType, month: TimeStepType }),
    hours: StructType({ from: FloatType, to: FloatType }),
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
    /** The `resources` slot of the resources its allocations are on, its `allocations.of`. */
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
 * Why a board's arrangement of panels is not drawn yet, in one place until it is.
 *
 * @param panels - The panels, each with its axis
 * @param places - The booking kinds' places; one with no allocations of its own names its lanes for both
 * @returns The arrangement, in words; `undefined` for one the board draws
 */
function notDrawnYet(panels: readonly (readonly [string, "vertical" | "horizontal"])[], places: readonly AllocationPlace[]): string | undefined {
    if (panels.length === 1) return `a board of one panel ("${panels[0]![0]}")`;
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

/** A panel's bin in each period, resolved. */
function binsOf(panel: AllocationPanel, axis: "vertical" | "horizontal"): Readonly<Record<AllocationPeriod, SubtypeExprOrValue<TimeStepType>>> {
    const hour = variant("hours", 1.0), day = variant("days", 1.0);
    const byDefault = axis === "vertical" ? { day: hour, week: hour, month: hour } : { day: variant("hours", 4.0), week: day, month: day };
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
 *   for an axis, an `every` or `hours` of another form; for an arrangement that is not drawn yet; and for a kind whose two
 *   panels are not beside each other
 * @internal
 */
export function allocationPanelsOf(panels: readonly AllocationPanel[], places: readonly AllocationPlace[], resources: Kinds) {
    const slots = allocationSlotsOf(places);
    const listed = panels.map((panel) => panel.of);
    if (listed.length !== slots.length || slots.some((slot) => !listed.includes(slot))) {
        throw new Error("Allocation: `panels` lists each slot the events book into or have allocations on, once each — " +
            `${quoted(slots)} — and it lists ${quoted(listed)}`);
    }
    const axes = panels.map((panel): readonly [string, "vertical" | "horizontal"] => {
        const axis = panel.axis ?? (places.some((place) => place.lanes === panel.of) ? "vertical" : "horizontal");
        if (axis !== "vertical" && axis !== "horizontal") {
            throw new Error(`Allocation: \`panels\`' "${panel.of}" runs "vertical" or "horizontal" — and its \`axis\` is "${String(axis)}"`);
        }
        return [panel.of, axis];
    });
    const undrawn = notDrawnYet(axes, places);
    if (undrawn !== undefined) throw new Error(`Allocation: ${undrawn} is not drawn yet`);
    for (const { slot, lanes, allocations } of places) {
        if (Math.abs(listed.indexOf(lanes) - listed.indexOf(allocations)) !== 1) {
            throw new Error(`Allocation: events.${slot} books into "${lanes}" and has its allocations on "${allocations}", and those panels are not beside each other — ` +
                "a link joins two neighbours");
        }
    }
    return panels.map((panel, i) => {
        const axis = axes[i]![1], kind = resources[panel.of]!, { from, to } = panel.hours ?? { from: 0, to: 24 };
        if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to > 24 || from >= to) {
            throw new Error(`Allocation: \`panels\`' "${panel.of}" draws its \`hours\` from ${from} to ${to} — hours are within a day, 0 to 24, from before to`);
        }
        return { slot: panel.of, name: kind.name, icon: kind.icon, axis: variant(axis, null), every: binsOf(panel, axis), hours: { from, to } };
    });
}

/**
 * Refuses a resources slot whose allocations need its `stock` where it gives none: resources that keep no stock hold what is
 * on them for a day, which no landing set later, no draw and no second kind says anything of.
 *
 * @param slot - The `resources` slot
 * @param resources - Its kind
 * @param places - The booking kinds' places
 * @throws {Error} Naming the slot and the kind that needs it
 * @internal
 */
export function allocationStockCheck(slot: string, resources: ScheduleResourceKind<EastType, EastType>, places: readonly AllocationPlace[]): void {
    if (resources.accessors.stock !== undefined) return;
    const on = places.filter((place) => place.allocations === slot);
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
