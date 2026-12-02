/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The plan-nested lab's records: a print works' rows nested three deep — halls, the lines in a hall, the presses on a
 * line — each level storing a share a day of its own, every press holding beneath it a row for each kind of step its
 * jobs land on; and the jobs, one record of about 600,000, each on the step row of the press it runs on. The types its
 * package declares and its generator writes, and the counts and span the generator fills.
 *
 * @packageDocumentation
 */

import {
    ArrayType, DateTimeType, DictType, FloatType, IntegerType, NullType, OptionType, StringType, StructType, VariantType,
} from "@elaraai/east";
import { EventStateType } from "@elaraai/east-ui";

/** What a press row is: a press of a hall, the store's one shared press, or a machine of the finishing room by its kind. */
export const NestRowKind = VariantType({ machine: StringType, shared: NullType, press: NullType });

/** The row a job lands on, by the kind of row and its code. */
export const NestOn = VariantType({ machine: StringType, shared: StringType, press: StringType });

/** A hall's key: the finishing room, a hall by its number (none for the presses no hall holds), or the shared store. */
export const NestHallKey = VariantType({ finishing: NullType, hall: OptionType(StringType), shared: StringType });

/** A line's key in its hall: a line by its number (none for a hall's loose presses), or a kind of machine. */
export const NestLineKey = VariantType({ kind: StringType, line: OptionType(StringType) });

/** A step row beneath a press, by what lands on it: a kind of work, or an intake or an output by its stock. */
export const NestStep = VariantType({ intake: OptionType(StringType), output: OptionType(StringType), work: StringType });

/** A step row: named by its key, nesting nothing. */
export const NestStepRow = StructType({});

/** The one row a press's jobs land on, not drawn, its step rows beneath it. */
export const NestLanding = StructType({ what: NestRowKind, steps: DictType(NestStep, NestStepRow) });

/** A press: what it holds, what it held each day, and that as a share of what it holds, in %. */
export const NestPress = StructType({
    capacity: OptionType(FloatType),
    load: DictType(DateTimeType, FloatType),
    landing: DictType(StringType, NestLanding),
    utilisation: DictType(DateTimeType, FloatType),
});

/** A line: its name, its presses, how many held work each day, and that as a share of its presses, in %. */
export const NestLine = StructType({
    name: OptionType(StringType),
    presses: IntegerType,
    holding: DictType(DateTimeType, IntegerType),
    rows: DictType(StringType, NestPress),
    occupancy: DictType(DateTimeType, FloatType),
});

/** A hall: its name, its presses, how many held work each day, its lines, and that as a share of its presses, in %. */
export const NestHall = StructType({
    name: OptionType(StringType),
    presses: IntegerType,
    holding: DictType(DateTimeType, IntegerType),
    lines: DictType(NestLineKey, NestLine),
    occupancy: DictType(DateTimeType, FloatType),
});

/** The rows record: the halls by their keys. */
export const NestRows = DictType(NestHallKey, NestHall);

/** Where a job stands in its plan. */
export const NestJobState = VariantType({ done: NullType, draft: NullType, planned: NullType, running: NullType });

/** The kinds of work, the rail's Work type. */
export const NEST_WORK = [
    "Plate change", "Wash up", "Proof", "Make ready", "Print", "Varnish", "Dry", "Cut", "Fold", "Stitch", "Trim", "Pack",
    "Inspect", "Ink top-up", "Blanket change", "Calibrate", "Clean", "Count", "Label", "Move", "Intake", "Output",
];

/** One leg of a job: the press it draws from or feeds, and how much. */
export const NestLeg = StructType({ press: StringType, sheets: FloatType });

/** A job's key: its order, and the row it lands on. */
export const NestJobId = StructType({ order: StringType, on: NestOn });

/** A job: where it lands, when, its lifecycle, who does it, and what the inspector reads of it. */
export const NestJob = StructType({
    on: NestOn,
    hall: NestHallKey,
    line: NestLineKey,
    holder: StringType,
    step: NestStep,
    plan: StringType,
    state: NestJobState,
    worktype: OptionType(StringType),
    capability: OptionType(StringType),
    team: OptionType(StringType),
    start: DateTimeType,
    end: DateTimeType,
    lifecycle: EventStateType,
    title: StringType,
    legs: ArrayType(NestLeg),
    others: ArrayType(NestLeg),
    sheets: OptionType(FloatType),
    notes: ArrayType(StringType),
});

/** The jobs record: every job, by its key. */
export const NestJobs = DictType(NestJobId, NestJob);

/** The span the rows' days and the jobs fill: six years, the first day of 2021 to the last of 2026. */
export const NEST_FROM = new Date("2021-01-01T00:00:00Z");
export const NEST_TO = new Date("2027-01-01T00:00:00Z");

/**
 * The Plan's now, which the jobs' lifecycles are split by: actual before it, in progress across it, confirmed for a
 * fortnight after it and estimated beyond. A job that ended before it is done; any other wears a state drawn at random.
 */
export const NEST_NOW = new Date("2026-11-25T09:00:00Z");
