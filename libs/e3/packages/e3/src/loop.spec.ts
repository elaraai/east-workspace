/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Loops — `e3.for` and `e3.while`: what each declares, what each refuses, and
 * the task objects an export writes of them.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  ArrayType, BooleanType, DictType, East, FloatType, FunctionType, IntegerType, StringType, StructType, decodeEastIR, equalFor, isTypeValueEqual,
  none, printFor, some, toEastTypeValue, variant, type EastType,
} from '@elaraai/east';
import { LoopBodyType, TaskInputType, decodeTaskObject, pathToString, type LoopBody, type TaskObject } from '@elaraai/e3-types';
import { export_ } from './export.js';
import { index } from './index-input.js';
import { input } from './input.js';
import { for_, while_ } from './loop.js';
import { output } from './output.js';
import { package_ } from './package.js';
import { record } from './record.js';
import { customTask, forEach, partition, streamTask, task } from './task.js';
import { exportedPackage } from './test-helpers.js';
import type { DatasetDef, LoopBodyDef, TaskDef } from './types.js';

/** Whether two East types are the same type. */
const sameType = (a: EastType, b: EastType): boolean => isTypeValueEqual(toEastTypeValue(a), toEastTypeValue(b));

/** A loop's body, as its task holds it. */
function loopOf(def: TaskDef): LoopBodyDef {
  assert.strictEqual(def.body.kind, 'loop');
  return (def.body as { readonly loop: LoopBodyDef }).loop;
}

// A plant's stock, by part, and what moves it
const StockType = DictType(StringType, FloatType);
const DeliveryType = StructType({ part: StringType, quantity: FloatType });
const ShiftType = StructType({ day: StringType, hours: FloatType });
const LineType = StructType({ rate: FloatType });
const RunKeyType = StructType({ day: StringType, line: StringType });
const RunType = StructType({ part: StringType, quantity: FloatType });
const RunsType = DictType(RunKeyType, RunType);
const CandidatesType = DictType(StringType, RunType);
const ScoresType = DictType(StringType, FloatType);

const receive = East.function([StockType, DeliveryType], StockType, ($, held, delivery) => {
  const next = $.let(held.copy());
  $(next.insert(delivery.part, held.get(delivery.part, ($, _part) => 0.0).add(delivery.quantity)));
  return next;
});

/** The loop of a plant's stock through its deliveries: the smallest loop. */
function stockLoop() {
  const deliveries = input('deliveries', ArrayType(DeliveryType));
  const opening = input('opening_stock', StockType);
  const stock = for_('stock', { over: deliveries, state: opening }, (step) => {
    const received = task('received', [step.state, step.item], receive);
    return { state: received.output };
  });
  return { deliveries, opening, stock };
}

/** The loop of a plant's plan, a shift at a time: a step that fans out, and a
 *  collected output. */
function planLoop() {
  const shifts = input('shifts', ArrayType(ShiftType));
  const opening = input('opening_stock', StockType);
  const lines = input('lines', DictType(StringType, LineType));
  const plan = for_('plan', { over: shifts, state: opening, output: output.dict(RunKeyType, RunType) }, (step) => {
    const candidates = task('candidates', [step.state, step.item, lines],
      East.function([StockType, ShiftType, DictType(StringType, LineType)], CandidatesType, ($, _held, _shift, _lines) => new Map()));
    const scored = streamTask('scored', {
      inputs: [forEach(candidates.output), step.state],
      output: output.dict(StringType, FloatType),
    }, ($, candidate, _held, emit) => {
      $(emit(candidate.key, candidate.value.quantity));
    });
    const runs = task('runs', [scored.output, step.item],
      East.function([ScoresType, ShiftType], RunsType, ($, _scores, _shift) => new Map()));
    const left = task('left', [step.state, runs.output],
      East.function([StockType, RunsType], StockType, ($, held, _runs) => held));
    return { state: left.output, output: runs.output };
  });
  return { shifts, opening, lines, plan };
}

describe('e3.for', () => {
  it('is a task whose output is the state its last step leaves, over the first state and the collection', () => {
    const { deliveries, opening, stock } = stockLoop();

    assert.strictEqual(stock.kind, 'loop');
    assert.strictEqual(stock.name, 'stock');
    assert.strictEqual(stock.task.name, 'stock');
    assert.strictEqual(stock.state, stock.task.output);
    assert.strictEqual(pathToString(stock.state.path), '.tasks.stock.output');
    assert.ok(sameType(stock.state.type, StockType));
    assert.strictEqual(stock.output, undefined);
    assert.strictEqual(stock.collect, undefined);
    assert.deepStrictEqual(stock.task.inputs, [opening, deliveries]);

    const loop = loopOf(stock.task);
    assert.deepStrictEqual({ state: loop.state, over: loop.over, max: loop.max, condition: loop.condition, next: loop.next, part: loop.part },
      { state: 0, over: 1, max: null, condition: null, next: 0, part: null });
    assert.deepStrictEqual(loop.tasks.map(({ name, inputs }) => ({ name, inputs })),
      [{ name: 'received', inputs: [{ kind: 'state' }, { kind: 'item' }] }]);
  });

  it('hands the body the step\'s state, its item as e3.forEach unwraps one, and its index', () => {
    const shifts = input('shifts_by_day', DictType(StringType, ShiftType));
    const opening = input('opening_stock', StockType);
    let seen: { state: EastType; item: EastType; index: EastType } | undefined;
    for_('by_day', { over: shifts, state: opening }, (step) => {
      seen = { state: step.state.type, item: step.item.type, index: step.index.type };
      assert.deepStrictEqual([step.state.step, step.item.step, step.index.step],
        [{ loop: 'by_day', slot: 'state' }, { loop: 'by_day', slot: 'item' }, { loop: 'by_day', slot: 'index' }]);
      const next = task('next', [step.state, step.item, step.index],
        East.function([StockType, StructType({ key: StringType, value: ShiftType }), IntegerType], StockType, ($, held, _entry, _at) => held));
      return { state: next.output };
    });
    assert.ok(seen !== undefined);
    assert.ok(sameType(seen.state, StockType));
    assert.ok(sameType(seen.item, StructType({ key: StringType, value: ShiftType })), 'a Dict\'s item is its { key, value } entry');
    assert.ok(sameType(seen.index, IntegerType));
  });

  it('orders a step\'s tasks each after the tasks it reads, and says where each input comes from', () => {
    const { shifts, opening, lines, plan } = planLoop();

    assert.deepStrictEqual(plan.task.inputs, [opening, shifts, lines]);
    const loop = loopOf(plan.task);
    assert.deepStrictEqual(loop.tasks.map(({ name, inputs }) => ({ name, inputs })), [
      { name: 'candidates', inputs: [{ kind: 'state' }, { kind: 'item' }, { kind: 'input', at: 2 }] },
      { name: 'scored', inputs: [{ kind: 'task', at: 0 }, { kind: 'state' }] },
      { name: 'runs', inputs: [{ kind: 'task', at: 1 }, { kind: 'item' }] },
      { name: 'left', inputs: [{ kind: 'state' }, { kind: 'task', at: 2 }] },
    ]);
    assert.strictEqual(loop.next, 3, 'the next state is `left`\'s output');
    assert.strictEqual(loop.part, 2, 'the step\'s part is `runs`\'s output');
  });

  it('given an output kind, has a second task that collects every step\'s output, reading what the loop reads and its state', () => {
    const { shifts, opening, lines, plan } = planLoop();

    assert.ok(plan.output !== undefined && plan.collect !== undefined);
    assert.strictEqual(plan.collect.name, 'plan_output');
    assert.strictEqual(plan.output, plan.collect.output);
    assert.strictEqual(pathToString(plan.output.path), '.tasks.plan_output.output');
    assert.ok(sameType(plan.output.type, RunsType));
    assert.deepStrictEqual(plan.collect.inputs, [opening, shifts, lines, plan.state]);
    assert.strictEqual(plan.collect.outputKind?.kind, 'dict');
    assert.deepStrictEqual(plan.collect.body, { kind: 'collect', loop: plan.task });
    assert.deepStrictEqual(plan.collect.runner, { runtime: 'east-node', platforms: ['@elaraai/east-node-std'] });
  });

  it('leaves a task that reads nothing of the step outside it: an ordinary task of the package, whose output the loop reads', () => {
    const shifts = input('shifts', ArrayType(ShiftType));
    const opening = input('opening_stock', StockType);
    const lines = input('lines', DictType(StringType, LineType));
    let routes: TaskDef | undefined;
    const plan = for_('plan', { over: shifts, state: opening }, (step) => {
      // Declared in the body, and no part of the step
      routes = task('routes', [lines], East.function([DictType(StringType, LineType)], ArrayType(StringType), ($, all) => all.keys().toArray()));
      const left = task('left', [step.state, routes.output], East.function([StockType, ArrayType(StringType)], StockType, ($, held, _routes) => held));
      return { state: left.output };
    });

    assert.ok(routes !== undefined);
    assert.deepStrictEqual(plan.task.inputs, [opening, shifts, routes.output]);
    const loop = loopOf(plan.task);
    assert.deepStrictEqual(loop.tasks.map(({ name, inputs }) => ({ name, inputs })),
      [{ name: 'left', inputs: [{ kind: 'state' }, { kind: 'input', at: 2 }] }]);

    const pkg = package_('plan-pkg', '1.0.0', plan);
    const tasks = pkg.contents.flatMap((item) => (item.kind === 'task' ? [item.name] : []));
    assert.deepStrictEqual(tasks.sort(), ['plan', 'routes'], 'the step\'s task is no task of the package');
  });

  it('holds each input a step reads from outside once, the first state and the collection read whole among them', () => {
    const shifts = input('shifts', ArrayType(ShiftType));
    const opening = input('opening_stock', StockType);
    const lines = input('lines', DictType(StringType, LineType));
    const plan = for_('plan', { over: shifts, state: opening }, (step) => {
      // Reads the whole horizon, the opening stock and the lines, beside the step's own
      const ahead = task('ahead', [step.index, shifts, opening, lines],
        East.function([IntegerType, ArrayType(ShiftType), StockType, DictType(StringType, LineType)], FloatType, ($, _at, _shifts, _opening, _lines) => 0.0));
      // Its work split over the lines, which the loop holds once
      const spread = streamTask('spread', { inputs: [partition(lines), ahead.output], output: output.dict(StringType, FloatType) },
        ($, some, _ahead, emit) => { $.for(some, ($, line, named) => { $(emit(named, line.rate)); }); });
      const left = task('left', [step.state, spread.output], East.function([StockType, ScoresType], StockType, ($, held, _rates) => held));
      return { state: left.output };
    });

    assert.deepStrictEqual(plan.task.inputs, [opening, shifts, lines]);
    assert.deepStrictEqual(loopOf(plan.task).tasks.map(({ name, inputs }) => ({ name, inputs })), [
      { name: 'ahead', inputs: [{ kind: 'index' }, { kind: 'input', at: 1 }, { kind: 'input', at: 0 }, { kind: 'input', at: 2 }] },
      { name: 'spread', inputs: [{ kind: 'input', at: 2 }, { kind: 'task', at: 0 }] },
      { name: 'left', inputs: [{ kind: 'state' }, { kind: 'task', at: 1 }] },
    ]);
  });

  it('takes an index of a record a step task reads as an input of the loop', () => {
    const JobType = StructType({ line: StringType, part: StringType });
    const jobs = record('jobs', DictType(StringType, JobType), {
      initial: new Map(),
      indexes: (ix) => ({ jobs_by_line: ix.on(['line']) }),
    });
    const byLine = index(jobs.indexes.jobs_by_line);
    const shifts = input('shifts', ArrayType(ShiftType));
    const opening = input('opening_stock', StockType);
    const plan = for_('plan', { over: shifts, state: opening }, (step) => {
      const left = task('left', [step.state, byLine], East.function([StockType, byLine.type], StockType, ($, held, _jobs) => held));
      return { state: left.output };
    });

    assert.deepStrictEqual(plan.task.inputs, [opening, shifts, byLine]);
    assert.deepStrictEqual(loopOf(plan.task).tasks[0]!.inputs, [{ kind: 'state' }, { kind: 'input', at: 2 }]);
    // The package collects the index's record through the loop
    const pkg = package_('index-pkg', '1.0.0', plan.state);
    assert.ok(Object.hasOwn(pkg.records, 'jobs'));
  });

  describe('refuses, naming the loop', () => {
    const shifts = input('shifts', ArrayType(ShiftType));
    const opening = input('opening_stock', StockType);
    const lines = input('lines', DictType(StringType, LineType));
    const keep = East.function([StockType, ShiftType], StockType, ($, held, _shift) => held);

    it('a collection that is none, and a state or a collection that is no dataset', () => {
      const count = input('count', IntegerType);
      assert.throws(() => for_('plan', { over: count as never, state: opening }, (step) => ({ state: step.state })),
        /^Error: e3\.for 'plan': it runs a step per item of 'count', which must be a collection \(Array, Set or Dict\), got Integer$/);
      assert.throws(() => for_('plan', { over: partition(shifts) as never, state: opening }, (step) => ({ state: step.state })),
        /^Error: e3\.for 'plan': over is a dataset — an input, a record, or a task's output, and was given e3\.partition: pass the dataset itself$/);
      assert.throws(() => for_('plan', { over: shifts, state: undefined as never }, (step) => ({ state: step.state })),
        /^Error: e3\.for 'plan': state is a dataset — an input, a record, or a task's output$/);
    });

    it('a body that returns no state, or a state of another type', () => {
      assert.throws(() => for_('plan', { over: shifts, state: opening }, (() => ({})) as never),
        /^Error: e3\.for 'plan': its body returns the dataset that is the next state — return \{ state: <a task's output> \}$/);
      assert.throws(() => for_('plan', { over: shifts, state: opening }, (step) => {
        const total = task('total', [step.state], East.function([StockType], FloatType, ($, _held) => 0.0));
        return { state: total.output as never };
      }), /^Error: e3\.for 'plan': the state its body returns is \.Float, and the state it was given, 'opening_stock', is \.Dict.* — the next step is given what this one returns, so they are one type$/);
    });

    it('a state that is the state the step was given, or that reads nothing of the step', () => {
      assert.throws(() => for_('plan', { over: shifts, state: opening }, (step) => ({ state: step.state })),
        /^Error: e3\.for 'plan': the state its body returns is the state the step was given, so nothing is carried from step to step — return a task's output, or run the items with e3\.forEach$/);
      assert.throws(() => for_('plan', { over: shifts, state: opening }, (_step) => {
        const fixed = task('fixed', [opening], East.function([StockType], StockType, ($, held) => held));
        return { state: fixed.output };
      }), /^Error: e3\.for 'plan': the state its body returns, 'output', reads nothing of the step, so every step would return it and the loop would not move — return the output of a task that reads step\.state, step\.item or step\.index$/);
    });

    it('an output with no output kind, an output kind with no output, and an output of another type', () => {
      assert.throws(() => for_('plan', { over: shifts, state: opening }, ((step: { state: never; item: never }) => {
        const left = task('left', [step.state, step.item], keep);
        return { state: left.output, output: left.output };
      }) as never), /^Error: e3\.for 'plan': its body returns an output, and the loop names no output kind to collect it into — give it output: e3\.output\.array, set, dict or fold$/);
      assert.throws(() => for_('plan', { over: shifts, state: opening, output: output.array(FloatType) }, ((step: { state: never; item: never }) => {
        const left = task('left', [step.state, step.item], keep);
        return { state: left.output };
      }) as never), /^Error: e3\.for 'plan': it collects an output, so its body returns the step's — return \{ state, output: <a task's output> \}$/);
      assert.throws(() => for_('plan', { over: shifts, state: opening, output: output.array(FloatType) }, (step) => {
        const left = task('left', [step.state, step.item], keep);
        return { state: left.output, output: left.output as never };
      }), /^Error: e3\.for 'plan': the output its body returns is \.Dict.*, and its output kind collects \.Array \.Float — each step returns a part of that type, and the parts combine as the kind says$/);
      assert.throws(() => for_('plan', { over: shifts, state: opening, output: { kind: 'value' } as never }, (step) => ({ state: step.state }) as never),
        /^Error: e3\.for 'plan': output is an output kind — e3\.output\.array, set, dict or fold$/);
    });

    it('an output that reads nothing of the step, or is one of the step\'s own datasets', () => {
      assert.throws(() => for_('plan', { over: shifts, state: opening, output: output.dict(StringType, LineType) }, (step) => {
        const left = task('left', [step.state, step.item], keep);
        const fixed = task('fixed', [lines], East.function([DictType(StringType, LineType)], DictType(StringType, LineType), ($, all) => all));
        return { state: left.output, output: fixed.output };
      }), /^Error: e3\.for 'plan': the output its body returns, 'output', reads nothing of the step, so every step would add the same part — return the output of a task that reads step\.state, step\.item or step\.index$/);
      assert.throws(() => for_('plan', { over: shifts, state: opening, output: output.dict(StringType, FloatType) }, (step) => {
        const left = task('left', [step.state, step.item], keep);
        return { state: left.output, output: step.state };
      }), /^Error: e3\.for 'plan': the output its body returns is the step's own state, which no task made — return a task's output$/);
    });

    it('two step tasks of one name, and a step task named with a dot or a leading dollar', () => {
      assert.throws(() => for_('plan', { over: shifts, state: opening }, (step) => {
        const first = task('left', [step.state, step.item], keep);
        const second = task('left', [first.output, step.item], keep);
        return { state: second.output };
      }), /^Error: e3\.for 'plan': two tasks of its step are named 'left' — a step's tasks are named apart, as a package's are$/);
      for (const [named, with_] of [['a.b', 'a \'.\''], ['$left', 'a leading \'$\'']] as const) {
        assert.throws(() => for_('plan', { over: shifts, state: opening }, (step) => {
          const left = task(named, [step.state, step.item], keep);
          return { state: left.output };
        }), (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.strictEqual(err.message, `e3.for 'plan': its step task '${named}' is named with ${with_} — a step task is named 'plan.<task>', so its own name holds neither`);
          return true;
        });
      }
    });

    it('a loop inside a step, and a ui task inside a step', () => {
      assert.throws(() => for_('plan', { over: shifts, state: opening }, (step) => {
        const inner = for_('inner', { over: shifts, state: step.state }, (each) => {
          const left = task('left', [each.state, each.item], keep);
          return { state: left.output };
        });
        return { state: inner.state };
      }), /^Error: e3\.for 'plan': its step holds the loop 'inner' — a loop inside a step is not supported: run the inner loop's steps inside one task, or make its state part of this loop's$/);
      assert.throws(() => for_('plan', { over: shifts, state: opening }, (step) => {
        const role = variant('ui', { paths: [], functions: [], records: [], pages: [] });
        const view = task('view', [step.state], East.function([StockType], StockType, ($, held) => held), { role });
        return { state: view.output };
      }), /^Error: e3\.for 'plan': its step holds the ui task 'view' — a step's tasks are data tasks: read the loop's state or its output in a ui task outside it$/);
    });

    it('a step\'s dataset another loop\'s body was handed, whatever the other loop is named', () => {
      for (const other of ['stock', 'plan']) {
        // What the other loop's body was handed, kept past it
        const handed: { state?: DatasetDef<typeof StockType> } = {};
        for_(other, { over: shifts, state: opening }, (step) => {
          handed.state = step.state;
          const left = task('left', [step.state, step.item], keep);
          return { state: left.output };
        });
        assert.throws(() => for_('plan', { over: shifts, state: opening }, (step) => {
          const left = task('left', [handed.state!, step.item], keep);
          return { state: left.output };
        }), other === 'plan'
          ? /^Error: e3\.for 'plan': task 'left' reads the step's state of another loop named 'plan' — a step's datasets are read inside the body they were handed to$/
          : /^Error: e3\.for 'plan': task 'left' reads the step's state of loop 'stock' — a step's datasets are read inside the body they were handed to$/);
      }
    });

    it('the custom runtime for its collected output\'s merges', () => {
      assert.throws(() => for_('plan', { over: shifts, state: opening, output: output.array(StringType), runner: { runtime: 'custom', command: ['run'] } }, (step) => {
        const left = task('left', [step.state, step.item], keep);
        const days = task('days', [left.output, step.item], East.function([StockType, ShiftType], ArrayType(StringType), ($, _held, shift) => [shift.day]));
        return { state: left.output, output: days.output };
      }), /^Error: e3\.for 'plan': the custom runtime runs only a program that returns its output, and a collected output's parts are merged — use a stock runtime \(east-node, east-py, east-c\)$/);
    });
  });

  it('lets a step hold a custom task, and a stream task whose work splits over the state', () => {
    const shifts = input('shifts', ArrayType(ShiftType));
    const opening = input('opening_stock', StockType);
    const plan = for_('plan', { over: shifts, state: opening }, (step) => {
      const counted = streamTask('counted', { inputs: [partition(step.state)], output: output.dict(StringType, FloatType) }, ($, held, emit) => {
        $.for(held, ($, quantity, part) => { $(emit(part, quantity)); });
      });
      const copied = customTask('copied', [counted.output], StockType, (_$, inputs, out) => East.str`cp ${inputs.get(0n)} ${out}`);
      return { state: copied.output };
    });
    assert.deepStrictEqual(loopOf(plan.task).tasks.map(({ name, inputs }) => ({ name, inputs })), [
      { name: 'counted', inputs: [{ kind: 'state' }] },
      { name: 'copied', inputs: [{ kind: 'task', at: 0 }] },
    ]);
  });
});

describe('e3.while', () => {
  const tolerance = 1e-6;
  const SolutionType = StructType({ residual: FloatType, value: FloatType });

  it('is a loop bounded by an Integer dataset, whose condition is a task of the state and the index', () => {
    const initial = input('initial', SolutionType);
    const maxRounds = input('max_rounds', IntegerType, variant('value', 200n));
    const balance = while_('balance', {
      state: initial,
      condition: ($, solution, _round) => solution.residual.greater(tolerance),
      max: maxRounds,
    }, (step) => {
      const improved = task('improved', [step.state, step.index],
        East.function([SolutionType, IntegerType], SolutionType, ($, solution, _round) => solution));
      return { state: improved.output };
    });

    assert.deepStrictEqual(balance.task.inputs, [initial, maxRounds]);
    const loop = loopOf(balance.task);
    assert.deepStrictEqual({ state: loop.state, over: loop.over, max: loop.max, next: loop.next, part: loop.part },
      { state: 0, over: null, max: 1, next: 0, part: null });
    assert.deepStrictEqual(loop.tasks.map(({ name, inputs }) => ({ name, inputs })),
      [{ name: 'improved', inputs: [{ kind: 'state' }, { kind: 'index' }] }]);

    const condition = loop.condition;
    assert.ok(condition !== null);
    assert.strictEqual(condition.name, '$condition');
    assert.deepStrictEqual(condition.inputs, [{ kind: 'state' }, { kind: 'index' }]);
    assert.deepStrictEqual(condition.task.runner, { runtime: 'east-c', platforms: [] });
    assert.ok(sameType(condition.task.output.type, BooleanType));
    // The condition, compiled as written
    assert.strictEqual(condition.task.body.kind, 'east');
    const check = (condition.task.body as { readonly program: { compile(platform: []): (solution: unknown, round: bigint) => boolean } }).program.compile([]);
    assert.strictEqual(check({ residual: 1.0, value: 0.0 }, 0n), true);
    assert.strictEqual(check({ residual: 0.0, value: 0.0 }, 0n), false);
  });

  it('collects an output as e3.for does', () => {
    const initial = input('initial', SolutionType);
    const maxRounds = input('max_rounds', IntegerType);
    const balance = while_('balance', {
      state: initial,
      condition: ($, solution, _round) => solution.residual.greater(tolerance),
      max: maxRounds,
      output: output.array(FloatType),
      runner: { runtime: 'east-c', platforms: ['east-c-std'] },
    }, (step) => {
      const improved = task('improved', [step.state], East.function([SolutionType], SolutionType, ($, solution) => solution));
      const residuals = task('residuals', [improved.output], East.function([SolutionType], ArrayType(FloatType), ($, solution) => [solution.residual]));
      return { state: improved.output, output: residuals.output };
    });

    assert.ok(balance.output !== undefined && balance.collect !== undefined);
    assert.ok(sameType(balance.output.type, ArrayType(FloatType)));
    assert.deepStrictEqual(balance.collect.runner, { runtime: 'east-c', platforms: ['east-c-std'] });
    assert.strictEqual(loopOf(balance.task).part, 1);
  });

  it('refuses a bound that is no Integer dataset, a condition that is no function, and one that calls a platform function', () => {
    const initial = input('initial', SolutionType);
    const maxRounds = input('max_rounds', IntegerType);
    const body = (step: { state: never }) => {
      const improved = task('improved', [step.state], East.function([SolutionType], SolutionType, ($, solution) => solution));
      return { state: improved.output };
    };
    assert.throws(() => while_('balance', { state: initial, condition: ($, s) => s.residual.greater(0.0), max: initial as never }, body as never),
      /^Error: e3\.while 'balance': max is the most steps it runs, an Integer dataset, and 'initial' is \.Struct/);
    assert.throws(() => while_('balance', { state: initial, condition: ($, s) => s.residual.greater(0.0), max: undefined as never }, body as never),
      /^Error: e3\.while 'balance': max is a dataset — an input, a record, or a task's output$/);
    assert.throws(() => while_('balance', { state: initial, condition: undefined as never, max: maxRounds }, body as never),
      /^Error: e3\.while 'balance': condition says whether a step runs, from the state and the step's index — \(\$, state, index\) => Boolean$/);
    assert.throws(() => while_('balance', {
      state: initial,
      condition: ($, _solution, round) => East.less(round, East.platform('time_now', [], IntegerType)()),
      max: maxRounds,
    }, body as never), /^Error: e3\.while 'balance': its condition must not call platform functions \(found 'time_now'\) — a condition is a function of the state and the step's index alone/);
  });
});

describe('e3.package with a loop', () => {
  it('takes the loop, or either of its datasets, and collects both of its tasks and what they read', () => {
    for (const pick of ['loop', 'state', 'output'] as const) {
      const { shifts, opening, lines, plan } = planLoop();
      const pkg = package_('plan-pkg', '1.0.0', pick === 'loop' ? plan : pick === 'state' ? plan.state : plan.output!);
      const tasks = pkg.contents.flatMap((item) => (item.kind === 'task' ? [item.name] : [])).sort();
      assert.deepStrictEqual(tasks, pick === 'state' ? ['plan'] : ['plan', 'plan_output'], pick);
      for (const dataset of [shifts, opening, lines, plan.state]) assert.ok(pkg.contents.includes(dataset), `${pick}: ${dataset.name}`);
    }
  });

  it('refuses a dataset of a loop\'s step read outside the loop\'s body, naming the task and the loop', () => {
    const shifts = input('shifts', ArrayType(ShiftType));
    const opening = input('opening_stock', StockType);
    let inside: TaskDef | undefined;
    for_('plan', { over: shifts, state: opening }, (step) => {
      const left = task('left', [step.state, step.item], East.function([StockType, ShiftType], StockType, ($, held, _shift) => held));
      inside = left;
      return { state: left.output };
    });
    assert.ok(inside !== undefined);
    const outsideTask = task('audit', [inside.output], East.function([StockType], FloatType, ($, _held) => 0.0));

    assert.throws(() => package_('leak-pkg', '1.0.0', outsideTask),
      /^Error: e3\.package 'leak-pkg': task 'left' reads the step's state of loop 'plan' outside the loop's body — a step's datasets, and what its tasks make, are read inside the body: outside it, read the loop's state or its output$/);
  });

  it('refuses a task named as the task that collects a loop\'s output is', () => {
    const { opening, plan } = planLoop();
    const clash = task('plan_output', [opening], East.function([StockType], FloatType, ($, _held) => 0.0));
    assert.throws(() => package_('clash-pkg', '1.0.0', plan, clash),
      /^Error: e3\.package 'clash-pkg': task 'plan_output' is named as the task that collects the output of loop 'plan' is — rename the task, or the loop$/);
  });
});

describe('e3.export of a loop', () => {
  let tempDir: string;
  before(() => { tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'e3-loop-export-')); });
  after(() => { fs.rmSync(tempDir, { recursive: true, force: true }); });

  /** A package exported, its tasks decoded, and its objects by hash. */
  const exported = (name: string, ...items: Parameters<typeof package_>[2][]) => exportedPackage(tempDir, name, ...items);

  /** A loop's body, as its task object holds it. */
  function loopBodyOf(taskObject: TaskObject): LoopBody {
    assert.strictEqual(taskObject.body.type, 'loop');
    return taskObject.body.value as LoopBody;
  }

  const equalInputs = equalFor(TaskInputType);
  const printInput = printFor(TaskInputType);

  it('writes the loop as one task object over its inputs, on no runner of its own, and each step task as a task object of its own', async () => {
    const { shifts, opening, lines, plan } = planLoop();
    const { pkg, tasks, object } = await exported('plan-pkg', plan);

    assert.deepStrictEqual([...pkg.tasks.keys()].sort(), ['plan', 'plan_output'], 'a step task is no task of the package');
    const loopObject = tasks.get('plan')!;
    assert.deepStrictEqual(loopObject.runner, variant('custom', { command: [] }));
    assert.deepStrictEqual(loopObject.inputs.map((each) => pathToString(each.path)),
      [opening, shifts, lines].map((each) => pathToString(each.path)));
    assert.deepStrictEqual(loopObject.output, { path: plan.state.path, kind: variant('value', null) });

    const loop = loopBodyOf(loopObject);
    assert.ok(equalFor(LoopBodyType)(loop, {
      state: 0n,
      over: some(1n),
      max: none,
      condition: none,
      tasks: [
        { name: 'candidates', task: loop.tasks[0]!.task, inputs: [variant('state', null), variant('item', null), variant('input', 2n)] },
        { name: 'scored', task: loop.tasks[1]!.task, inputs: [variant('task', 0n), variant('state', null)] },
        { name: 'runs', task: loop.tasks[2]!.task, inputs: [variant('task', 1n), variant('item', null)] },
        { name: 'left', task: loop.tasks[3]!.task, inputs: [variant('state', null), variant('task', 2n)] },
      ],
      next: 3n,
      part: some(2n),
    }), printFor(LoopBodyType)(loop));

    // A step task names no dataset: only how its work splits over an input
    const scored = decodeTaskObject(object(loop.tasks[1]!.task));
    const expected = [
      { path: [], index: none, source: none, partition: some(variant('each', null)) },
      { path: [], index: none, source: none, partition: none },
    ];
    assert.strictEqual(scored.inputs.length, expected.length);
    scored.inputs.forEach((each, at) => assert.ok(equalInputs(each, expected[at]!), printInput(each)));
    assert.deepStrictEqual(scored.output.path, []);
    assert.strictEqual(scored.output.kind.type, 'dict');
    assert.strictEqual(scored.body.type, 'east');
    // Its program is the body it was declared with
    const candidates = decodeTaskObject(object(loop.tasks[0]!.task));
    assert.strictEqual(candidates.body.type, 'east');
    assert.strictEqual(typeof decodeEastIR(object((candidates.body.value as { program: string }).program)).compile, 'function');
    assert.deepStrictEqual(candidates.runner, variant('east_node', { platforms: ['@elaraai/east-node-std'], decode: variant('lazy', null) }));

    // The package's tree holds the loop's two datasets, and nothing of its step
    assert.deepStrictEqual([...pkg.data.refs.keys()].sort(), ['inputs/lines', 'inputs/opening_stock', 'inputs/shifts', 'tasks/plan/output', 'tasks/plan_output/output']);
  });

  it('writes the task that collects a loop\'s steps: the loop it collects, the output\'s type, and what its parts merge with', async () => {
    const shifts = input('shifts', ArrayType(ShiftType));
    const opening = input('opening_stock', StockType);
    const plan = for_('plan', {
      over: shifts,
      state: opening,
      output: output.dict(StringType, FloatType, { merge: ($, _part, a, b) => a.add(b) }),
    }, (step) => {
      const left = task('left', [step.state, step.item], East.function([StockType, ShiftType], StockType, ($, held, _shift) => held));
      return { state: left.output, output: left.output };
    });
    const { pkg, tasks, object } = await exported('collect-pkg', plan);

    const collect = tasks.get('plan_output')!;
    assert.strictEqual(collect.body.type, 'collect');
    const body = collect.body.value as { loop: string; type: unknown };
    assert.strictEqual(body.loop, pkg.tasks.get('plan'), 'it names the loop\'s task object');
    assert.ok(isTypeValueEqual(body.type as never, toEastTypeValue(StockType)));
    assert.deepStrictEqual(collect.inputs.map((each) => pathToString(each.path)),
      [opening, shifts, plan.state].map((each) => pathToString(each.path)));
    assert.deepStrictEqual(collect.output.path, plan.output!.path);
    assert.strictEqual(collect.output.kind.type, 'dict');
    const merge = (collect.output.kind.value as { merge: { type: string; value: string } }).merge;
    assert.strictEqual(merge.type, 'some');
    assert.strictEqual(decodeEastIR(object(merge.value)).compile([])('a', 1.5, 2.0), 3.5);
    assert.deepStrictEqual(collect.runner, variant('east_node', { platforms: ['@elaraai/east-node-std'], decode: variant('lazy', null) }));
  });

  it('writes a while loop\'s bound and its condition, a task object of its own on east-c', async () => {
    const SolutionType = StructType({ residual: FloatType, value: FloatType });
    const initial = input('initial', SolutionType);
    const maxRounds = input('max_rounds', IntegerType, variant('value', 200n));
    const balance = while_('balance', {
      state: initial,
      condition: ($, solution, round) => solution.residual.greater(0.5).and(($) => East.less(round, 10n)),
      max: maxRounds,
    }, (step) => {
      const improved = task('improved', [step.state], East.function([SolutionType], SolutionType, ($, solution) => solution));
      return { state: improved.output };
    });
    const { tasks, object } = await exported('while-pkg', balance);

    const loop = loopBodyOf(tasks.get('balance')!);
    assert.deepStrictEqual([loop.state, loop.over, loop.max], [0n, none, some(1n)]);
    assert.strictEqual(loop.condition.type, 'some');
    const condition = loop.condition.value as { name: string; task: string; inputs: unknown[] };
    assert.strictEqual(condition.name, '$condition');
    const conditionObject = decodeTaskObject(object(condition.task));
    assert.deepStrictEqual(conditionObject.runner, variant('east_c', { platforms: [], decode: variant('lazy', null) }));
    assert.strictEqual(conditionObject.body.type, 'east');
    const check = decodeEastIR(object((conditionObject.body.value as { program: string }).program)).compile([]);
    assert.strictEqual(check({ residual: 1.0, value: 0.0 }, 3n), true);
    assert.strictEqual(check({ residual: 1.0, value: 0.0 }, 10n), false);
    assert.strictEqual(check({ residual: 0.1, value: 0.0 }, 0n), false);
  });

  it('refuses a while loop whose condition reaches a platform function through a function it imports', async () => {
    const SolutionType = StructType({ residual: FloatType, value: FloatType });
    const initial = input('initial', SolutionType);
    const maxRounds = input('max_rounds', IntegerType, variant('value', 200n));
    // A function another package exports, which reads the clock
    const now = East.platform('time_now', [], IntegerType);
    const manifest = East.exportFunctions('clock', '1.0.0', { rounds: East.function([], IntegerType, (_$) => now()) }, { providers: { time_now: 'east-node-std' } });
    const rounds = East.importFunction('clock', 'rounds', FunctionType([], IntegerType));
    // Where the loop is declared the import is unresolved, and is let through
    const balance = while_('balance', {
      state: initial,
      condition: ($, _solution, round) => East.less(round, rounds()),
      max: maxRounds,
    }, (step) => {
      const improved = task('improved', [step.state], East.function([SolutionType], SolutionType, ($, solution) => solution));
      return { state: improved.output };
    });
    // The export embeds the function, and checks the condition again
    await assert.rejects(export_(package_('clocked', '1.0.0', balance), path.join(tempDir, 'clocked.zip'), { functions: [manifest] }),
      /^Error: e3\.while 'balance': its condition must not call platform functions \(found 'time_now'\) — a condition is a function of the state and the step's index alone/);
  });

  it('writes the same task objects each time it exports a loop', async () => {
    const { plan } = planLoop();
    const first = await exported('same-a', plan);
    const second = await exported('same-b', plan);
    assert.deepStrictEqual([...first.pkg.tasks], [...second.pkg.tasks]);
  });
});
