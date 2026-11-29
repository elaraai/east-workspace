/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Shared helpers for `Schedule.Types.Instant` (`{ time: DateTime | number: Float }`):
 * constructing real East variant values, ordering and comparing through East's
 * own utilities, converting to/from Plan's `PlanInstantValue`, and providing
 * axis-safe empty ranges when no canvas window is present.
 *
 * @packageDocumentation
 */
import { compareFor, equalFor, printFor, variant, type ValueTypeOf } from "@elaraai/east";
import { Schedule } from "@elaraai/e3-ui/internal";
import { numberInstant, timeInstant, type PlanInstantValue } from "../../plan/instant.js";

/** One decoded schedule position — `{ time: Date } | { number: number }`. */
export type ScheduleInstantValue = ValueTypeOf<typeof Schedule.Types.Instant>;

/** Which axis a schedule event kind sits on — `{ time: null } | { number: null }`. */
export type ScheduleAxisValue = ValueTypeOf<typeof Schedule.Types.Axis>;

/** A half-open range `[from, to)` over a schedule axis. */
export interface ScheduleRange {
    readonly from: ScheduleInstantValue;
    readonly to: ScheduleInstantValue;
}

/** Total ordering over `Schedule.Types.Instant`, via East's comparator. */
export const compareScheduleInstant: (a: ScheduleInstantValue, b: ScheduleInstantValue) => number = compareFor(Schedule.Types.Instant);

/** Equality over `Schedule.Types.Instant`, via East's equality. */
export const equalScheduleInstant: (a: ScheduleInstantValue, b: ScheduleInstantValue) => boolean = equalFor(Schedule.Types.Instant);

const printScheduleInstant = printFor(Schedule.Types.Instant);

/** Construct a `time` schedule instant (real East variant). */
export function asTimeInstant(d: Date): ScheduleInstantValue {
    return variant("time", d) as ScheduleInstantValue;
}

/** Construct a `number` schedule instant (real East variant). */
export function asNumberInstant(n: number): ScheduleInstantValue {
    return variant("number", n) as ScheduleInstantValue;
}

/** Construct a time-axis `ScheduleRange` from two `Date` bounds. */
export function timeRange(from: Date, to: Date): ScheduleRange {
    return { from: asTimeInstant(from), to: asTimeInstant(to) };
}

/** The comparable numeric value on its own arm: epoch ms for `time`, float value for `number`. */
export function scheduleInstantNumber(p: ScheduleInstantValue): number {
    return p.type === "time" ? p.value.getTime() : p.value;
}

/** Stable cache/map key for a `ScheduleInstantValue`, via East's printer. */
export function scheduleInstantKey(p: ScheduleInstantValue): string {
    return printScheduleInstant(p);
}

/** Lift a `ScheduleInstantValue` into Plan's `PlanInstantValue`. */
export function instantOfSchedule(p: ScheduleInstantValue): PlanInstantValue {
    return p.type === "time" ? timeInstant(p.value) : numberInstant(p.value);
}

/** Lower a Plan `PlanInstantValue` to `ScheduleInstantValue`; `undefined` for `ordinal`. */
export function scheduleOfInstant(i: PlanInstantValue): ScheduleInstantValue | undefined {
    if (i.type === "time") return asTimeInstant(i.value);
    if (i.type === "number") return asNumberInstant(i.value);
    return undefined;
}

/** Unwrap a `time` schedule instant, or `undefined` if it is a `number` instant. */
export function timeOfSchedule(p: ScheduleInstantValue): Date | undefined {
    return p.type === "time" ? p.value : undefined;
}

/** Unwrap a `time` schedule instant on a time-only builder (Calendar, Roster, Allocation). */
export function requireTimeInstant(p: ScheduleInstantValue): Date {
    if (p.type !== "time") {
        throw new Error(`Expected a time ScheduleInstant, got "${p.type}"`);
    }
    return p.value;
}

/** Empty range for a time-axis kind when no window is open. */
export const NO_TIME_RANGE: ScheduleRange = { from: asTimeInstant(new Date(0)), to: asTimeInstant(new Date(0)) };

/** Empty range for a number-axis kind when no window is open. */
export const NO_NUMBER_RANGE: ScheduleRange = { from: asNumberInstant(0), to: asNumberInstant(0) };

/** Empty range matching a kind's axis arm. */
export function noRangeFor(axis: ScheduleAxisValue): ScheduleRange {
    return axis.type === "number" ? NO_NUMBER_RANGE : NO_TIME_RANGE;
}

/** Range matching a kind's axis arm: uses `range` when it matches, otherwise the empty range for `axis`. */
export function rangeForAxis(range: ScheduleRange | undefined, axis: ScheduleAxisValue): ScheduleRange {
    return range !== undefined && range.from.type === axis.type && range.to.type === axis.type
        ? range
        : noRangeFor(axis);
}
