/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/* The two analyses say the same of a program (#2177).
 *
 * A program is analysed by `analyzeIR` here and by `analyze_ir` in east-py, and
 * one that either refuses runs nowhere that analyses it. So each has to refuse
 * what the other does, in the same words. These are the rules that the builders
 * of one language hold by themselves, so that only the other's programs, or an
 * IR made by hand, meet them: what waits in a Function, a variable read outside
 * the body that makes it, a builtin with another number of types, a builtin
 * nobody has, and a value of a recursive type read without its unwrap.
 *
 * Under EXPORT_TEST_IR (`make test-export`) the cases are written to
 * `analysis/cases.beast2`, and east-py's
 * tests/conformance/test_analysis_cases.py holds its analysis to them. No case
 * is run. */

import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ArrayType, AsyncFunctionType, BooleanType, EastTypeType, FunctionType, IRType, IntegerType, NullType, OptionType, RecursiveType,
  StringType, StructType, VariantType, encodeBeast2For, none, some, toEastTypeValue, variant,
  type EastType, type IR, type ValueTypeOf,
} from "../src/index.js";
import { analyzeIR } from "../src/analyze.js";
import type { BuiltinName } from "../src/builtins.js";
import type { VariableIR } from "../src/ir.js";

/** A program, the host it is analysed against, and the words that both analyses' refusal begins with: `none` where both
 *  take it. The end is not held: the place, and a recursive type, which east-c prints short. */
const CaseType = StructType({
  name: StringType,
  ir: IRType,
  platform: ArrayType(StructType({ name: StringType, inputs: ArrayType(EastTypeType), output: EastTypeType, waits: BooleanType })),
  refused: OptionType(StringType),
});

// ─── The nodes ─────────────────────────────────────────────────────────────

/** Where every node stands. */
const loc_id = 7n;
const label = { name: "loop", loc_id };
const nothing: IR = variant("Value", { type: toEastTypeValue(NullType), loc_id, value: variant("Null", null) });
const one: IR = variant("Value", { type: toEastTypeValue(IntegerType), loc_id, value: variant("Integer", 1n) });
const yes: IR = variant("Value", { type: toEastTypeValue(BooleanType), loc_id, value: variant("Boolean", true) });

const named = (name: string, type: EastType): VariableIR =>
  variant("Variable", { type: toEastTypeValue(type), loc_id, name, mutable: false, captured: false });
const block = (type: EastType, ...statements: IR[]): IR => variant("Block", { type: toEastTypeValue(type), loc_id, statements });
const builtin = (output: EastType, name: string, types: EastType[], ...args: IR[]): IR =>
  variant("Builtin", { type: toEastTypeValue(output), loc_id, builtin: name as BuiltinName, type_parameters: types.map(type => toEastTypeValue(type)), arguments: args });

/** A Function of `parameters`, and an AsyncFunction of none. */
const plain = (output: EastType, body: IR, ...parameters: [string, EastType][]): IR => variant("Function", {
  type: toEastTypeValue(FunctionType(parameters.map(([, type]) => type), output)), loc_id, captures: [],
  parameters: parameters.map(([name, type]) => named(name, type)), body,
});
const waiting = (output: EastType, body: IR): IR =>
  variant("AsyncFunction", { type: toEastTypeValue(AsyncFunctionType([], output)), loc_id, captures: [], parameters: [], body });

/** A call of the host's `time_sleep`, which its own mark says waits, or does not. */
const sleep = (marked: boolean): IR =>
  variant("Platform", { type: toEastTypeValue(NullType), loc_id, name: "time_sleep", type_parameters: [], arguments: [one], async: marked, optional: false });
/** The host's `time_sleep`. */
const host = (waits: boolean) => [{ name: "time_sleep", inputs: [toEastTypeValue(IntegerType)], output: toEastTypeValue(NullType), waits }];

/** `x`, made here. */
const makesX: IR = variant("Let", { type: toEastTypeValue(NullType), loc_id, variable: named("x", IntegerType), value: one });
const ifElse = (body: IR, else_body: IR): IR => variant("IfElse", { type: toEastTypeValue(NullType), loc_id, ifs: [{ predicate: yes, body }], else_body });
const tryCatch = (try_body: IR, catch_body: IR, finally_body: IR): IR => variant("TryCatch", {
  type: toEastTypeValue(NullType), loc_id, try_body, catch_body, finally_body, message: named("message", StringType),
  stack: named("stack", ArrayType(StructType({ filename: StringType, line: IntegerType, column: IntegerType }))),
});
/** A Function that reads `x` after `statements`. */
const readsXAfter = (...statements: IR[]): IR => plain(IntegerType, block(IntegerType, ...statements, named("x", IntegerType)));

const Row = RecursiveType((self) => StructType({ n: IntegerType, next: ArrayType(self) }));
const Tree = RecursiveType((self) => VariantType({ leaf: IntegerType, node: ArrayType(self) }));
const unwrap = (type: EastType, value: IR): IR => variant("UnwrapRecursive", { type: toEastTypeValue(type), loc_id, value });
const fieldOf = (struct: IR): IR => plain(IntegerType, variant("GetField", { type: toEastTypeValue(IntegerType), loc_id, field: "n", struct }), ["row", Row]);
const matchOf = (of: IR): IR => plain(IntegerType, variant("Match", {
  type: toEastTypeValue(IntegerType), loc_id, variant: of,
  cases: [{ case: "leaf", variable: named("n", IntegerType), body: named("n", IntegerType) }, { case: "node", variable: named("rows", ArrayType(Tree)), body: one }],
}), ["tree", Tree]);

// ─── The cases ─────────────────────────────────────────────────────────────

const WAITS = "waits, and stands in a Function's body, where nothing may wait: write an East.asyncFunction, and a for loop in place of a callback,";
const SLEEP_WAITS = `Platform function 'time_sleep' ${WAITS}`;
const NO_X = "Variable x not in scope: a variable ends with the block that makes it, so make it before that block,";

const cases: ValueTypeOf<typeof CaseType>[] = [];
const say = (name: string, ir: IR, refused?: string, platform: ReturnType<typeof host> = []): void => {
  cases.push({ name, ir: ir as ValueTypeOf<typeof IRType>, platform, refused: refused === undefined ? none : some(refused) });
};

// What waits: in a Function's own body nothing does, by the node's own mark or by what the host's function is.
say("a call marked as waiting, in a Function", plain(NullType, sleep(true)), SLEEP_WAITS, host(false));
say("a call of a host's function that waits, in a Function", plain(NullType, sleep(false)), SLEEP_WAITS, host(true));
say("the same, in a Function made in an AsyncFunction", waiting(FunctionType([], NullType), plain(NullType, sleep(false))), SLEEP_WAITS, host(true));
say("a call of an AsyncFunction, in a Function",
  plain(NullType, variant("CallAsync", { type: toEastTypeValue(NullType), loc_id, function: named("f", AsyncFunctionType([], NullType)), arguments: [] }), ["f", AsyncFunctionType([], NullType)]),
  `A call of an AsyncFunction ${WAITS}`);
say("a call that does not wait, in a Function", plain(NullType, sleep(false)), undefined, host(false));
say("a call that waits, in an AsyncFunction", waiting(NullType, sleep(true)), undefined, host(true));
say("the same, in an AsyncFunction made in a Function", plain(AsyncFunctionType([], NullType), waiting(NullType, sleep(true))), undefined, host(true));

// A variable is read in the body that makes it, and in the bodies inside it.
say("a variable made in an if, read after it", readsXAfter(ifElse(makesX, nothing)), NO_X);
say("a variable made in an else, read after it", readsXAfter(ifElse(nothing, makesX)), NO_X);
say("a variable made in a while, read after it", readsXAfter(variant("While", { type: variant("Null", null), loc_id, predicate: yes, label, body: makesX })), NO_X);
say("a variable made in a try, read after it", readsXAfter(tryCatch(makesX, nothing, nothing)), NO_X);
say("a variable made in a catch, read after it", readsXAfter(tryCatch(nothing, makesX, nothing)), NO_X);
say("a variable made in a finally, read after it", readsXAfter(tryCatch(nothing, nothing, makesX)), NO_X);
say("a variable made in a block, read after it", readsXAfter(block(NullType, makesX, nothing)), NO_X);
say("a variable made in another function, read after it", readsXAfter(readsXAfter(makesX)), NO_X);
say("a variable made before an if, read in it and after it", readsXAfter(makesX, ifElse(block(NullType, named("x", IntegerType), nothing), nothing)));

// A builtin takes the types it declares, and is one the runner has.
say("a type too many", plain(StringType, builtin(StringType, "StringConcat", [IntegerType], named("s", StringType), named("s", StringType)), ["s", StringType]),
  "Builtin function 'StringConcat' takes 0 type parameters, got 1");
say("a type too few", plain(IntegerType, builtin(IntegerType, "ArraySize", [], named("xs", ArrayType(IntegerType))), ["xs", ArrayType(IntegerType)]),
  "Builtin function 'ArraySize' takes 1 type parameter, got 0");
say("a type too many, and no arguments", plain(StringType, builtin(StringType, "StringConcat", [IntegerType])),
  "Builtin function 'StringConcat' takes 0 type parameters, got 1");
say("a builtin nobody has", plain(IntegerType, builtin(IntegerType, "NoSuchBuiltin", [])),
  "This runner has no builtin 'NoSuchBuiltin': export the package again with the release that runs it");

// A value of a recursive type is unwrapped before it is read.
say("a field of a row not unwrapped", fieldOf(named("row", Row)), "GetField expects Struct type, got .Recursive ");
say("a match on a tree not unwrapped", matchOf(named("tree", Tree)), "Match expects Variant type, got .Recursive ");
say("a field of a row, unwrapped", fieldOf(unwrap(Row.node, named("row", Row))));
say("a match on a tree, unwrapped", matchOf(unwrap(Tree.node, named("tree", Tree))));

// ─── What TypeScript's analysis says ───────────────────────────────────────

describe("the analysis refuses what east-py's does, in the same words (#2177)", () => {
  for (const { name, ir, platform, refused } of cases) {
    test(name, () => {
      const analyse = () => analyzeIR(ir as IR, platform.map(({ waits, ...fn }) => ({ ...fn, type: waits ? "async" : "sync" })));
      if (refused.type === "none") assert.doesNotThrow(analyse);
      else assert.throws(analyse, (error: Error) => { assert.equal(error.message.slice(0, refused.value.length), refused.value); return true; });
    });
  }
});

after(() => {
  if (!process.env.EXPORT_TEST_IR) return;
  const dir = join(process.env.EXPORT_TEST_IR, "analysis");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "cases.beast2"), encodeBeast2For(ArrayType(CaseType))(cases));
});
