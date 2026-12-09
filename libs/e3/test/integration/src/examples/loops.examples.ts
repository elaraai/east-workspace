/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { East, ArrayType, DictType, FloatType, IntegerType, StringType, StructType, variant } from '@elaraai/east';
import e3 from '@elaraai/e3';
import { example } from './example.js';

// ---
// e3.for — a step per item of a collection, each reading the state the step before it left
// ---

export const forLoop = example({
  keywords: ['e3', 'for', 'loop', 'fold', 'state', 'step', 'sequential', 'carry', 'rolling', 'collection'],
  description: "Run a step per item of a collection with e3.for, each step reading the state the step before it left: the loop's state is what its last step leaves; a longer collection runs only the new steps",
  fn: () => {
    const StockType = DictType(StringType, FloatType);
    const DeliveryType = StructType({ part: StringType, quantity: FloatType });
    const deliveries = e3.input('deliveries', ArrayType(DeliveryType), variant('value', [
      { part: 'bolt', quantity: 400 }, { part: 'nut', quantity: 250 }, { part: 'bolt', quantity: 100 },
    ]));
    const opening = e3.input('opening_stock', StockType, variant('value', new Map([['bolt', 20], ['nut', 5]])));
    // The body is called once, here: step.state and step.item stand for the
    // step's values, and the tasks it defines run once per step.
    const stock = e3.for('stock', { over: deliveries, state: opening }, (step) => {
      const received = e3.task('received', [step.state, step.item],
        East.function([StockType, DeliveryType], StockType, ($, held, delivery) => {
          const next = $.let(held.copy());
          $(next.insertOrUpdate(delivery.part, delivery.quantity, ($, existing, added) => existing.add(added)));
          return next;
        }));
      return { state: received.output };
    });
    // stock.state is a dataset like any task's output: .tasks.stock.output
    const lines = e3.task('stocked_parts', [stock.state], East.function([StockType], IntegerType, ($, held) => held.size()));
    return e3.package('stock', '1.0.0', lines);
  },
});

export const forLoopFanOut = example({
  keywords: ['e3', 'for', 'loop', 'forEach', 'streamTask', 'parallel', 'fan-out', 'step', 'output', 'collect', 'dict', 'horizon', 'plan'],
  description: "A loop whose step fans out: inside each step an e3.forEach stream task runs a unit per line in parallel, and the loop's output kind collects every step's output in step order beside its final state",
  fn: () => {
    const ShiftType = StructType({ day: StringType, hours: FloatType });
    const LineType = StructType({ rate: FloatType });
    const shifts = e3.input('shifts', ArrayType(ShiftType), variant('value', [
      { day: 'mon', hours: 8 }, { day: 'tue', hours: 8 }, { day: 'wed', hours: 4 },
    ]));
    const lines = e3.input('lines', DictType(StringType, LineType), variant('value', new Map([
      ['press', { rate: 40 }], ['lathe', { rate: 25 }],
    ])));
    const backlog = e3.input('backlog', FloatType, variant('value', 1200));
    const plan = e3.for('plan', {
      over: shifts,
      state: backlog,
      // What each step returns as its output is collected by this kind
      output: e3.output.dict(StringType, FloatType),
    }, (step) => {
      // A unit per line, in parallel: what each line can make in the shift
      const capacity = e3.streamTask('capacity', {
        inputs: [e3.forEach(lines), step.item],
        output: e3.output.dict(StringType, FloatType),
      }, ($, line, shift, emit) => {
        $(emit(line.key, line.value.rate.multiply(shift.hours)));
      });
      // No more than the backlog the step was given
      const made = e3.task('made', [capacity.output, step.state],
        East.function([DictType(StringType, FloatType), FloatType], FloatType, ($, byLine, left) => {
          const total = $.let(0.0);
          $.for(byLine, ($, units) => { $.assign(total, total.add(units)); });
          return East.less(total, left).ifElse(() => total, () => left);
        }));
      const remaining = e3.task('remaining', [step.state, made.output],
        East.function([FloatType, FloatType], FloatType, ($, left, units) => left.subtract(units)));
      const byDay = e3.task('by_day', [step.item, made.output],
        East.function([ShiftType, FloatType], DictType(StringType, FloatType), ($, shift, units) => new Map([[shift.day, units]])));
      return { state: remaining.output, output: byDay.output };
    });
    // plan.state: the backlog after the last shift (.tasks.plan.output)
    // plan.output: what each day made (.tasks.plan_output.output)
    return e3.package('plan', '1.0.0', plan);
  },
});

export const forLoopSharedTask = example({
  keywords: ['e3', 'for', 'loop', 'invariant', 'once', 'hoist', 'setup', 'shared', 'step.index'],
  description: "A task the loop's body defines that reads nothing of the step runs once, as an ordinary task of the package, and every step reads its output; step.index gives a step its position",
  fn: () => {
    const rounds = e3.input('rounds', ArrayType(FloatType), variant('value', [1, 2, 3]));
    const rates = e3.input('rates', DictType(StringType, FloatType), variant('value', new Map([['press', 40], ['lathe', 25]])));
    const start = e3.input('start', FloatType, variant('value', 0));
    const total = e3.for('total', { over: rounds, state: start }, (step) => {
      // Reads nothing of the step: prepared once, before the first step
      const best = e3.task('best_rate', [rates], East.function([DictType(StringType, FloatType)], FloatType, ($, all) => {
        const most = $.let(0.0);
        $.for(all, ($, rate) => { $.if(East.greater(rate, most), ($) => { $.assign(most, rate); }); });
        return most;
      }));
      const next = e3.task('next', [step.state, step.item, step.index, best.output],
        East.function([FloatType, FloatType, IntegerType, FloatType], FloatType, ($, held, hours, at, rate) =>
          held.add(hours.multiply(rate)).add(at.toFloat())));
      return { state: next.output };
    });
    return e3.package('rounds', '1.0.0', total);
  },
});

// ---
// e3.while — steps while a condition over the state holds, up to a bound
// ---

export const whileLoop = example({
  keywords: ['e3', 'while', 'loop', 'condition', 'converge', 'until', 'max', 'bound', 'iterate', 'fixed point'],
  description: "Run steps while a condition over the state holds with e3.while: the condition is checked before every step, the first too, and max, an Integer dataset, bounds the steps",
  fn: () => {
    const SolutionType = StructType({ value: FloatType, residual: FloatType });
    const initial = e3.input('initial', SolutionType, variant('value', { value: 0, residual: 100 }));
    const maxRounds = e3.input('max_rounds', IntegerType, variant('value', 50n));
    const balance = e3.while('balance', {
      state: initial,
      // A pure function of the state and the step's index: false ends the loop
      condition: ($, solution, _round) => East.greater(solution.residual, 0.01),
      max: maxRounds,
    }, (step) => {
      const improved = e3.task('improved', [step.state],
        East.function([SolutionType], SolutionType, ($, solution) => ({
          value: solution.value.add(solution.residual.divide(2.0)),
          residual: solution.residual.divide(2.0),
        })));
      return { state: improved.output };
    });
    return e3.package('balance', '1.0.0', balance);
  },
});
