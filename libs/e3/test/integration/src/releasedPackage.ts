/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The small package of a project of a published release, for
 * `released-runtime-compat.spec.ts`: on its own east-node and its own east-c, a
 * task of each output an author can ask for, a loop, a function, a program that
 * fails, and a call of the project's own platform function.
 *
 * The spec copies this file, as built, into each project it installs and runs
 * it there as a process of its own, so what it imports is the project's SDK,
 * which exports the package as a project of that release does. It uses only what
 * the first release after 1.0.147 has. It writes the package to the file given
 * as `argv[2]`.
 */

import { ArrayType, East, IntegerType, StringType, variant } from '@elaraai/east';
import e3, { type Runner } from '@elaraai/e3';

const IntegersType = ArrayType(IntegerType);
/** What the tasks read, which the spec sets; `many` is more than one sorted run holds. */
const rows = e3.input('rows', IntegersType);
const many = e3.input('many', IntegersType);
const few = e3.input('few', IntegersType, variant('value', [1n, 2n, 3n]));
const start = e3.input('start', IntegerType, variant('value', 100n));

const double = East.platform('project.double', [IntegerType], IntegerType);
const added = e3.output.dict(IntegerType, IntegerType, { merge: (_$, _key, a, b) => a.add(b) });

const items = (['node', 'c'] as const).flatMap((name) => {
  const runner: Runner = name === 'node'
    ? { runtime: 'east-node', platforms: ['@elaraai/east-node-std'] }
    : { runtime: 'east-c', platforms: ['east-c-std'] };
  return [
    e3.task(`${name}_value`, [rows], East.function([IntegersType], IntegerType, ($, rows) => rows.size()), { runner: { ...runner, decode: 'whole' } }),
    e3.streamTask(`${name}_array`, { inputs: [rows], output: e3.output.array(IntegerType), runner }, ($, rows, emit) => {
      $.for(rows, ($, row) => {
        $(emit(row));
      });
    }),
    e3.streamTask(`${name}_set`, { inputs: [many], output: e3.output.set(IntegerType), runner }, ($, many, emit) => {
      $.for(many, ($, row) => {
        $(emit(row));
      });
    }),
    e3.streamTask(`${name}_dict`, { inputs: [rows], output: added, runner }, ($, rows, emit) => {
      $.for(rows, ($, row) => {
        $(emit(row.remainder(100n), row));
      });
    }),
    e3.streamTask(`${name}_empty`, { inputs: [few], output: added, runner }, ($, few, emit) => {
      $.for(few, ($, row) => {
        $.if(East.greater(row, 3n), ($) => {
          $(emit(row, row));
        });
      });
    }),
    // Its pieces' folds are folded together
    e3.streamTask(`${name}_fold`, {
      inputs: [e3.partition(rows)], output: e3.output.fold(IntegerType, { zero: 0n, combine: (_$, a, b) => a.add(b) }), runner,
    }, ($, rows, emit) => {
      $.for(rows, ($, row) => {
        $(emit(row));
      });
    }),
    // Every piece's keys are spread over all of them, so its pieces' outputs merge over key ranges
    e3.streamTask(`${name}_split`, { inputs: [e3.partition(rows)], output: added, runner }, ($, rows, emit) => {
      $.for(rows, ($, row) => {
        $(emit(row, 1n));
        $(emit(row.add(10_000n), 2n));
        $(emit(row.add(20_000n), 3n));
        $(emit(row.divide(2n), 10n));
      });
    }),
    e3.for(`${name}_loop`, { over: few, state: start }, (step) => ({
      state: e3.task('added', [step.state, step.item], East.function([IntegerType, IntegerType], IntegerType, ($, state, item) => state.add(item)), { runner }).output,
    })),
    e3.task(`${name}_fails`, [few], East.function([IntegersType], IntegerType, ($, few) => {
      $.error(East.str`there is no stock for ${few.size()}`);
      return few.size();
    }), { runner }),
    e3.function(`${name}_call`, East.function([IntegersType, StringType], ArrayType(StringType), ($, rows, unit) => rows.map(($, row) => East.str`${row} ${unit}`)), { runner }),
  ];
});
const own = e3.task('node_own', [start], East.function([IntegerType], IntegerType, ($, n) => double(n)),
  { runner: { runtime: 'east-node', platforms: [{ custom: 'project' }] } });

await e3.export(e3.package('small', '1.0.0', ...items, own), process.argv[2]!);
