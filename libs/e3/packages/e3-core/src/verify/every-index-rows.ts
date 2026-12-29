/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A row every index kind files, drawn at random: what a spec that holds an
 * index of each kind to a rebuild gives its records.
 *
 * @packageDocumentation
 */

import {
  DateTimeType, DictType, FloatType, IntegerType, OptionType, SetType, SortedMap, SortedSet, StringType, StructType, compareFor, none, some,
  type ValueTypeOf,
} from '@elaraai/east';
import { ADVERSARIAL_INTEGERS, ADVERSARIAL_STRINGS, SCHEDULE_BOUNDARY_DATETIMES } from './record-oracle.js';

const StepType = StructType({ title: StringType, start: OptionType(DateTimeType), end: OptionType(DateTimeType) });

/** The row's type. */
export const RowType = StructType({
  hall: StringType,
  press: StringType,
  priority: IntegerType,
  tags: SetType(StringType),
  start: OptionType(DateTimeType),
  end: OptionType(DateTimeType),
  x: OptionType(FloatType),
  y: OptionType(FloatType),
  w: FloatType,
  h: FloatType,
  metrics: DictType(StringType, IntegerType),
  steps: DictType(StringType, StepType),
  load: DictType(DateTimeType, FloatType),
});
/** One such row. */
export type Row = ValueTypeOf<typeof RowType>;

const textOrder = compareFor(StringType);
const timeOrder = compareFor(DateTimeType);
const HOUR = 3_600_000;
const SCHEDULE = SCHEDULE_BOUNDARY_DATETIMES[0]!.getTime();
const TAGS = ['rush', 'vip', 'night', 'qa'] as const;
const METRICS = ['cpu', 'mem', 'io', '\u{E000}', '\u{10FFFF}'] as const;

const pick = <T>(next: () => number, from: readonly T[]): T => from[Math.floor(next() * from.length)]!;
const times = <T>(next: () => number, most: number, make: (i: number) => T): T[] => Array.from({ length: Math.floor(next() * most) }, (_, i) => make(i));

/** A span on the schedule: on a tile's edge, inside it, open at its end, or none. */
function span(next: () => number): { start: Row['start']; end: Row['end'] } {
  const drawn = next();
  if (drawn < 0.1) return { start: none, end: none };
  const start = drawn < 0.25 ? pick(next, SCHEDULE_BOUNDARY_DATETIMES).getTime() : SCHEDULE + Math.floor(next() * 24 * 90) * HOUR;
  return { start: some(new Date(start)), end: next() < 0.1 ? none : some(new Date(start + Math.floor(next() * 72) * HOUR)) };
}

/**
 * Draws a row.
 *
 * @param next - The stream it is drawn from: numbers in [0, 1)
 * @returns The row
 */
export function makeRow(next: () => number): Row {
  const placed = next() < 0.9;
  return {
    hall: next() < 0.1 ? pick(next, ADVERSARIAL_STRINGS) : `H${Math.floor(next() * 4)}`,
    press: `P${Math.floor(next() * 6)}`,
    priority: BigInt(Math.floor(next() * 10) - 2),
    tags: new SortedSet(times(next, 4, () => pick(next, TAGS)), textOrder),
    ...span(next),
    x: placed ? some((next() - 0.5) * 400) : none,
    y: placed ? some((next() - 0.5) * 400) : none,
    w: next() * 25,
    h: next() * 25,
    metrics: new SortedMap(times(next, 4, () => [pick(next, METRICS), next() < 0.2 ? pick(next, ADVERSARIAL_INTEGERS) : BigInt(Math.floor(next() * 100))] as [string, bigint]), textOrder),
    steps: new SortedMap(times(next, 3, (i) => [`s${i}`, { title: `step ${i}`, ...span(next) }] as [string, ValueTypeOf<typeof StepType>]), textOrder),
    load: new SortedMap(times(next, 3, () => [new Date(SCHEDULE + Math.floor(next() * 24 * 60) * HOUR), Math.round(next() * 100) / 10] as [Date, number]), timeOrder),
  };
}

/**
 * Changes a row in a few fields, or draws it anew.
 *
 * @param row - The row
 * @param next - The stream the change is drawn from
 * @returns The row it becomes
 */
export function changeRow(row: Row, next: () => number): Row {
  const fresh = makeRow(next);
  return next() < 0.5 ? fresh : { ...row, hall: fresh.hall, tags: fresh.tags, metrics: fresh.metrics };
}
