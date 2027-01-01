/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/* What a builtin hands its callbacks, in what order, and what it makes of their answers, is the same on every runner (#2177).
 *
 * The suites are made from the table of builtins, one for each that takes a callback, so a new one is in them without
 * anybody thinking of it. Each test calls its builtin over no, one or three rows. The callbacks write down every argument
 * they are handed, and the program gives that log back, with the answer or the error and with the collections as they are
 * after it. In the last tests of a suite each callback clears each collection, at its own first call and at its second. A
 * suite that never calls one of its callbacks holds nothing of it, so it fails as it is made, and so does a builtin that
 * takes a function in a form that no suite calls.
 *
 * What Node says of a program stands in the test, so every other runner is held to Node. The suites find where two
 * runners differ, and not what both get wrong: that is for the suites of the types. */

import {
  ArrayExpr, ArrayType, type BlockBuilder, type BooleanExpr, type CallableFunctionExpr, DictExpr, DictType, East, type EastType, type Expr,
  FloatType, type FunctionType, type IntegerExpr, IntegerType, OptionType, RefType, SetExpr, SetType, SortedMap, SortedSet, type StringExpr,
  StringType, VectorType, compareFor, none, ref, some,
} from "../src/index.js";
import { applyTypeParameters, type BuiltinName, Builtins } from "../src/builtins.js";
import { isDataType } from "../src/types.js";
import { assertEast as assert, describeEast as describe } from "./platforms.spec.js";

const Log = ArrayType(StringType);
type Program = CallableFunctionExpr<[], typeof Log>;
const before = compareFor(StringType);

const isCallback = (input: string | EastType): input is FunctionType => typeof input !== "string" && input.type === "Function";
/** Whether an input is a collection, which a callback can change. */
const isCollection = (input: string | EastType): boolean => typeof input !== "string" && ["Array", "Set", "Dict"].includes(input.type);

/** What every type parameter of a builtin is here. */
const parameter = (name: BuiltinName): EastType => /^(Vector|Matrix)/.test(name) ? FloatType : StringType;
/** A type of the builtins' table, with its type parameters put in. */
const typed = (name: BuiltinName, type: string | EastType): EastType =>
  applyTypeParameters(type, new Map(Builtins[name].type_parameters.map(p => [p, parameter(name)])), [], []);

/** A value of `type` with `n` entries. The second collection of a call shares two names with the first. A String or an
 *  Integer is the name or the index of a row, where `held`. Else it is of none, and the Integer is how many there are. */
function given(type: EastType, n: number, second: boolean, held: boolean): Expr {
  const names = (second ? ["d", "b", "a"] : ["c", "a", "b"]).slice(0, n);
  const floats = (size: number) => Float64Array.from({ length: size }, (_, i) => i + 0.5);
  switch (type.type) {
    case "String": return East.value(held ? "a" : "z");
    case "Integer": return East.value(BigInt(held ? n - 1 : n));
    case "Float": return East.value(0.5);
    case "Array": return type.value.type === "Integer" ? East.value(names.map((_, i) => BigInt(i * 9)), ArrayType(IntegerType)) : East.value(names, Log);
    case "Set": return East.value(new SortedSet(names, before), SetType(StringType));
    case "Dict": return East.value(new SortedMap(names.map((name, i) => [name, `v${i}`]), before), DictType(StringType, StringType));
    case "Ref": return East.value(ref("a"), RefType(StringType));
    case "Vector": return East.value(floats(n), VectorType(FloatType));
    case "Matrix": return East.value(floats(2 * n), VectorType(FloatType)).toMatrix(2n, BigInt(n));
    default: throw new Error(`no value of ${type.type}: a builtin takes one beside its callback, so add it here`);
  }
}

/** What a callback gives back: `text`, or a value of `type` that holds it, and nothing more once `last`, so that a walk down a tree ends. */
function answer($: BlockBuilder<EastType>, type: EastType, text: StringExpr, last: BooleanExpr, args: Expr[]): Expr | undefined {
  switch (type.type) {
    case "String": return text;
    case "Null": return East.value(null);
    case "Boolean": return East.value(true);
    case "Float": return East.value(1.5);
    case "Variant": return last.ifElse(() => East.value(none, OptionType(StringType)), () => East.value(some(text), OptionType(StringType)));
    case "Array": return last.ifElse(() => East.value([], Log), () => East.value([text], Log));
    case "Set": {
      const set = $.let(new SortedSet<string>([], before), SetType(StringType));
      $.if(last.not(), $ => $(set.insert(text)));
      return set;
    }
    case "Dict": {
      const dict = $.let(new SortedMap<string, string>([], before), DictType(StringType, StringType));
      $.if(last.not(), $ => $(dict.insert(text, text)));
      return dict;
    }
    case "Vector": return args[0];
    default: throw new Error(`no answer of ${type.type}: a callback gives one back, so add it here`);
  }
}

/** Takes every row out of a collection. */
function clear($: BlockBuilder<EastType>, rows: Expr | undefined): void {
  if (rows instanceof ArrayExpr || rows instanceof SetExpr || rows instanceof DictExpr) $(rows.clear());
}

/** The callback `by`, at its own call number `call`, clears the input `at`. */
type Clearing = { by: number, call: bigint, at: number };

/** A program that calls `name` over `n` rows, for a row that is `held` or for none of them. Its callbacks answer `same` for
 *  every row, or what they were given as text, and one of them clears an input if `clearing` says so. */
const program = (name: BuiltinName, n: number, same: boolean, held: boolean, clearing?: Clearing): Program => East.function([], Log, $ => {
  const { type_parameters, inputs, output } = Builtins[name];
  const log = $.let([], Log);
  const calls = $.let(ref(0n), RefType(IntegerType));
  const values = inputs.map((input, at) => isCallback(input) ? undefined : $.let(given(typed(name, input), n, at > 0, held && inputs.some(isCollection))));
  const callback = (type: EastType, at: number) => ($: BlockBuilder<EastType>, ...args: Expr[]) => {
    const text = $.let(args.reduce<StringExpr>((text, arg) => East.str`${text} ${East.print(arg)}`, East.value(`callback ${at}`)));
    $(log.pushLast(text));
    if (clearing?.by === at) {
      $(calls.update(calls.get().add(1n)));
      $.if(calls.get().equal(clearing.call), $ => clear($, values[clearing.at]));
    }
    return answer($, type, same ? East.value("k") : text, log.size().greaterEqual(5n), args);
  };
  const args = inputs.map((input, at) => isCallback(input) ? callback(typed(name, input.output), at) : values[at]);
  $.try($ => $(log.pushLast(East.print(East.builtin(name, type_parameters.map(() => parameter(name)), args, typed(name, output))))))
    .catch(($, message) => $(log.pushLast(message)));
  for (const value of values) if (value !== undefined) $(log.pushLast(East.print(value)));
  $.return(log);
});

for (const name of Object.keys(Builtins) as BuiltinName[]) {
  const { inputs } = Builtins[name];
  for (const [at, input] of inputs.entries()) {
    if (!isCallback(input) && !isDataType(typed(name, input))) throw new Error(`${name} takes a function in its input ${at}, which no suite calls: a suite calls an input that is a Function itself, so teach it this one`);
  }
  if (!inputs.some(isCallback)) continue;
  await describe(`Callbacks of ${name}`, test => {
    /** Holds a program to what Node says of it. */
    const check = (title: string, call: Program) => {
      const said = East.compile(call, [])();
      test(title, $ => $(assert.equal(call(), said)));
    };
    for (const n of [0, 1, 3]) {
      check(`${n} rows, one answer for all`, program(name, n, true, true));
      check(`${n} rows, an answer for each`, program(name, n, false, true));
    }
    for (const [by, input] of inputs.entries()) {
      if (!isCallback(input)) continue;
      // Over one row too: an index that is held is then just past the end of what is left, and over three further past it.
      for (const n of [1, 3]) {
        // A builtin may call this callback only for a row that is held, or for none, or where two answers are the same, or
        // where none are: the program is the one that calls it most.
        const { same, held, calls } = [true, false].flatMap(same => [true, false].map(held => {
          const said = East.compile(program(name, n, same, held), [])();
          return { same, held, calls: said.filter(line => line.startsWith(`callback ${by}`)).length };
        })).reduce((most, way) => way.calls > most.calls ? way : most);
        if (n === 3 && calls === 0) throw new Error(`${name} never calls its callback ${by}, so nothing holds it: give it a value that calls it`);
        for (const [at, rows] of inputs.entries()) {
          if (!isCollection(rows)) continue;
          for (const call of [1n, 2n]) {
            if (call <= calls) check(`${n} rows, input ${at} cleared by callback ${by} at its call ${call}`, program(name, n, same, held, { by, call, at }));
          }
        }
      }
    }
  });
}

await describe("Callbacks and what they give", test => {
  test("firstMap with a callback that gives only some finds none over no rows", $ => {
    const array = $.let(East.value([], ArrayType(IntegerType)).firstMap(($, x) => some(x)));
    $(assert.equal(array, none));
    $(assert.equal(array.match({ none: _$ => 0n, some: (_$, x) => x }), 0n));
    const set = $.let(East.value(new Set<bigint>(), SetType(IntegerType)).firstMap(($, x) => some(x)));
    $(assert.equal(set, none));
    const dict = $.let(East.value(new Map<string, bigint>(), DictType(StringType, IntegerType)).firstMap(($, v) => some(v)));
    $(assert.equal(dict, none));
  });

  test("firstMap with a callback that gives only some finds the first row's", $ => {
    const array = $.let(East.value([3n, 4n]).firstMap(($, x) => some(x)));
    $(assert.equal(array, some(3n)));
    $(assert.equal(array.match({ none: _$ => 0n, some: (_$, x) => x }), 3n));
    $(assert.equal(East.print(array), ".some 3"));
    $(assert.equal(East.value(new Set([3n, 4n])).firstMap(($, x) => some(x)), some(3n)));
    $(assert.equal(East.value(new Map([["a", 3n], ["b", 4n]])).firstMap(($, v) => some(v)), some(3n)));
  });

  // The dict a callback gives is walked through too. What settles a key that two of them have may replace a value in it,
  // and not add to it or take from it.
  type Counts = DictExpr<StringType, IntegerType>;
  type Settle = ($: (statement: Expr) => void, a: IntegerExpr, b: IntegerExpr, key: StringExpr) => IntegerExpr;
  const flattenings: [string, (given: Counts, settle: Settle) => Counts][] = [
    ["an array", (given, settle) => East.value([1n, 2n]).flattenToDict(_$ => given, settle)],
    ["a set", (given, settle) => East.value(new Set([1n, 2n])).flattenToDict(_$ => given, settle)],
    ["a dict", (given, settle) => East.value(new Map([[1n, 1n], [2n, 2n]])).flattenToDict(_$ => given, settle)],
  ];
  for (const [rows, flatten] of flattenings) {
    test(`flattenToDict over ${rows} holds the dict its callback gives while it is walked through`, $ => {
      const shared = $.let(new Map([["a", 1n], ["b", 2n]]), DictType(StringType, IntegerType));
      $(assert.throws(flatten(shared, ($, a) => { $(shared.delete("b")); return a; }), /Cannot modify Dict during iteration/));
      $(assert.equal(shared.size(), 2n));
      const replaced = $.let(flatten(shared, ($, a, _b, key) => { $(shared.update(key, 9n)); return a; }));
      $(assert.equal(replaced, new Map([["a", 1n], ["b", 2n]])));
      $(assert.equal(shared, new Map([["a", 9n], ["b", 9n]])));
      $(shared.delete("b"));
      $(assert.equal(shared, new Map([["a", 9n]])));
    });
  }
});
