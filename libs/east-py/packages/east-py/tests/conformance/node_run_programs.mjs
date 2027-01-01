/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under the Business Source License 1.1. See LICENSE.md for details.
 */

/*
 * The east-node leg of test_three_way_sweep.py's runs (#2177): runs the programs python built on Node, for the sweep to
 * hold what each gives there to what it gives on east-c.
 *
 * Usage: node node_run_programs.mjs <east-node's command> <programs.json> <results.json>
 *
 * programs.json gives each program by its name: `ir`, the file of its IR as JSON, and for an example `example`, the
 * exported record whose inputs it takes. A program without one is a compliance suite. results.json gives by the same
 * name what the program gave: an example's `answer`, its beast2 bytes in hex; a suite's `passed` and `failed`, as counts,
 * and `failing`, the names; or the `error` it was refused or stopped with.
 */

import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const [command, programsPath, resultsPath] = process.argv.slice(2);
if (!command || !programsPath || !resultsPath) {
  console.error("usage: node node_run_programs.mjs <east-node's command> <programs.json> <results.json>");
  process.exit(2);
}

// the command's own East
const east = await import(pathToFileURL(createRequire(realpathSync(command)).resolve('@elaraai/east')).href);
const {
  ArrayType, AsyncEastIR, AsyncFunctionType, DictType, East, EastIR, EastTypeType, FloatType, FunctionType, IRType, IntegerType, MatrixType, NullType,
  RefType, SetType, StringType, StructType, VectorType, decodeBeast2For, encodeBeast2For, fromJSONFor,
} = east;

/** The value a file holds as JSON. */
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** A compiled program, and what calls it: a promise, where the program is an async function. */
const compile = (ir, platform) => (ir.type === 'AsyncFunction' ? new AsyncEastIR(ir) : new EastIR(ir)).compile(platform);

// ── a compliance suite: test_compliance.py's `run_one`, on Node ─────────────

/** The Frozen suite's capability, `_freeze_platform` there. */
const freezing = Object.entries({
  freezeArray: ArrayType(IntegerType),
  freezeSet: SetType(StringType),
  freezeDict: DictType(StringType, StructType({ id: IntegerType, xs: ArrayType(FloatType) })),
  freezeRef: RefType(IntegerType),
  freezeVector: VectorType(FloatType),
  freezeMatrix: MatrixType(IntegerType),
  freezeFunction: FunctionType([], IntegerType),
}).map(([name, type]) => East.platform(name, [type], type).implement((x) => decodeBeast2For(type, { frozen: true })(encodeBeast2For(type)(x))));

const Body = AsyncFunctionType([], NullType);

async function runSuite(ir) {
  const report = { passed: 0, failed: 0, failing: [] };
  // What the test under way failed with: a test that called testFail has failed, whatever caught the error it raised.
  let failure;
  const platform = [
    East.platform('testPass', [], NullType).implement(() => null),
    East.platform('testFail', [StringType], NullType).implement((message) => {
      failure ??= message;
      throw new Error(message);
    }),
    East.asyncPlatform('test', [StringType, Body], NullType).implement(async (name, body) => {
      failure = undefined;
      try {
        await body();
      } catch (error) {
        failure ??= error;
      }
      if (failure === undefined) report.passed++;
      else {
        report.failed++;
        report.failing.push(name);
      }
      return null;
    }),
    East.asyncPlatform('describe', [StringType, Body], NullType).implement(async (_name, body) => {
      await body();
      return null;
    }),
    ...freezing,
  ];
  await compile(ir, platform)();
  return report;
}

// ── an exported example ─────────────────────────────────────────────────────

const typeOf = fromJSONFor(EastTypeType);

async function runExample(ir, { inputs, input_types, output_type }) {
  const values = inputs.map((value, i) => fromJSONFor(typeOf(input_types[i]))(value));
  const answer = await compile(ir, [])(...values);
  return { answer: Buffer.from(encodeBeast2For(typeOf(output_type))(answer)).toString('hex') };
}

const decodeIR = fromJSONFor(IRType);
const results = {};
for (const [name, { ir, example }] of Object.entries(json(programsPath))) {
  try {
    const program = decodeIR(json(ir));
    results[name] = example === undefined ? await runSuite(program) : await runExample(program, json(example));
  } catch (error) {
    results[name] = { error: String(error) };
  }
}
writeFileSync(resultsPath, JSON.stringify(results));
