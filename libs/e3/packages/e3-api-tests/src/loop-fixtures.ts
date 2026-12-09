/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The loops the loop suites run (east-workspace#1949), over datasets their
 * caller declares: a plan over shifts, each step fanning out a unit per line
 * with `e3.forEach`, and the halving of an amount while it is above ten. The
 * API suite deploys them through a server; the runner parity spec runs them on
 * each stock runner, beside the one task that computes the same.
 */

import { ArrayType, DictType, East, FloatType, IntegerType, StringType, StructType } from '@elaraai/east';
import e3, { type DatasetDef, type LoopDef, type Runner } from '@elaraai/e3';

/** A shift: its day, and the hours its lines run. */
export const ShiftType = StructType({ day: StringType, hours: FloatType });
/** The shifts a plan runs over, a step each. */
export const ShiftsType = ArrayType(ShiftType);
/** A line: its name, and the units it makes an hour. */
export const LineType = StructType({ name: StringType, rate: FloatType });
/** The lines every step fans out over. */
export const LinesType = ArrayType(LineType);
/** Units by name: what each line can make in a shift, and what each day made. */
export const MadeType = DictType(StringType, FloatType);

/** What a day makes: what its lines can, and no more than is left. */
export const madeOf = East.function([MadeType, FloatType], FloatType, ($, byLine, left) => {
  const total = $.let(0.0);
  $.for(byLine, ($, units) => { $.assign(total, total.add(units)); });
  return East.less(total, left).ifElse(() => total, () => left);
});

/** The datasets a plan runs over, and the runner of its tasks. */
export interface PlanLoopParts {
  /** The shifts, a step each. */
  readonly shifts: DatasetDef<typeof ShiftsType>;
  /** The lines each step fans out over. */
  readonly lines: DatasetDef<typeof LinesType>;
  /** The backlog the first step takes from. */
  readonly backlog: DatasetDef<typeof FloatType>;
  /** The runner of every task of the step, and of the collected output's
   *  merges; each task's default when omitted. */
  readonly runner?: Runner;
}

/**
 * The loop `plan`: a step per shift, from the backlog. Each step works out
 * what every line can make in the shift (`capacity`, a unit per line), takes
 * what they can make off what is left (`made`, `remaining`), and returns the
 * day's units by its day (`by_day`), which the loop collects into a dict.
 *
 * @param parts - The datasets it runs over, and its tasks' runner
 * @returns The loop: its `state` is what is left, its `output` each day's units
 */
export function planLoop(parts: PlanLoopParts): LoopDef<typeof FloatType, typeof MadeType> {
  const { shifts, lines, backlog, runner } = parts;
  const on = runner === undefined ? {} : { runner };
  return e3.for('plan', { over: shifts, state: backlog, output: e3.output.dict(StringType, FloatType), ...on }, (step) => {
    const capacity = e3.streamTask('capacity', {
      inputs: [e3.forEach(lines), step.item],
      output: e3.output.dict(StringType, FloatType),
      ...on,
    }, ($, line, shift, emit) => {
      $(emit(line.name, line.rate.multiply(shift.hours)));
    });
    const made = e3.task('made', [capacity.output, step.state], madeOf, on);
    const remaining = e3.task('remaining', [step.state, made.output],
      East.function([FloatType, FloatType], FloatType, ($, left, units) => left.subtract(units)), on);
    const byDay = e3.task('by_day', [step.item, made.output],
      East.function([ShiftType, FloatType], MadeType, ($, shift, units) => new Map([[shift.day, units]])), on);
    return { state: remaining.output, output: byDay.output };
  });
}

/** The datasets a halving runs over, and the runner of its task. */
export interface HalvingLoopParts {
  /** The amount it starts from. */
  readonly start: DatasetDef<typeof IntegerType>;
  /** The most steps it runs. */
  readonly most: DatasetDef<typeof IntegerType>;
  /** The runner of its step's task; the task's default when omitted. Its
   *  condition runs where a loop's condition does, whatever this names. */
  readonly runner?: Runner;
}

/**
 * The loop `halving`: halves an amount while it is above ten, for at most
 * `most` steps.
 *
 * @param parts - The datasets it runs over, and its task's runner
 * @returns The loop: its `state` is the amount it ended at
 */
export function halvingLoop(parts: HalvingLoopParts): LoopDef<typeof IntegerType, undefined> {
  const { start, most, runner } = parts;
  return e3.while('halving', {
    state: start,
    condition: ($, amount, _round) => East.greater(amount, 10n),
    max: most,
  }, (step) => {
    const halved = e3.task('halved', [step.state], East.function([IntegerType], IntegerType, ($, amount) => amount.divide(2n)),
      runner === undefined ? {} : { runner });
    return { state: halved.output };
  });
}
