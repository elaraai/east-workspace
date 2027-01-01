/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A patch of values that hold East functions (#2165), for each way a function
 * captures and each container one lies in: a difference drops no change and
 * finds none where there is none, in memory and read back from bytes, and one
 * made against another function conflicts. `patch.spec.ts` asks the laws of
 * random types, functions among them.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { compareFor, unchangedFor } from "../comparison.js";
import { some, none, variant } from "../containers/variant.js";
import { ref } from "../containers/ref.js";
import { SortedMap } from "../containers/sortedmap.js";
import { East } from "../expr/index.js";
import { decodeBeast2For, encodeBeast2For } from "../serialization/beast2/index.js";
import {
  ArrayType, DictType, FunctionType, IntegerType, OptionType, RecursiveType, RefType, StringType, StructType,
  type EastType, type ValueTypeOf,
} from "../types.js";
import { applyFor } from "./apply.js";
import { composeFor } from "./compose.js";
import { diffFor } from "./diff.js";
import { invertFor } from "./invert.js";
import { detectConflictsFor, mergeFor } from "./merge.js";
import { ConflictError } from "./types.js";
import { PatchType } from "./type_of_patch.js";
import { validatePatchFor } from "./validate.js";

const Rule = FunctionType([IntegerType], IntegerType);

/** Programs that make a function adding n, by each way that a function holds what it was made with. */
const MAKES = {
  "a value": East.function([IntegerType], Rule, (_$, n) => East.function([IntegerType], IntegerType, (_$, x) => x.add(n))),
  "a variable it changes": East.function([IntegerType], Rule, ($, n) => {
    const held = $.let(n);
    return East.function([IntegerType], IntegerType, ($, x) => {
      $.assign(held, held.add(0n));
      return x.add(held);
    });
  }),
  "a Ref": East.function([IntegerType], Rule, ($, n) => {
    const held = $.let(ref(0n), RefType(IntegerType));
    $(held.update(n));
    return East.function([IntegerType], IntegerType, (_$, x) => x.add(held.get()));
  }),
  "another function": East.function([IntegerType], Rule, ($, n) => {
    const inner = $.const(East.function([IntegerType], IntegerType, (_$, x) => x.add(n)));
    return East.function([IntegerType], IntegerType, (_$, x) => inner(x));
  }),
  "nothing, another program for each": East.function([IntegerType], Rule, ($, n) => {
    $.if(n.equal(1n), ($) => { $.return(East.function([IntegerType], IntegerType, (_$, x) => x.add(1n))); });
    $.if(n.equal(2n), ($) => { $.return(East.function([IntegerType], IntegerType, (_$, x) => x.add(2n))); });
    return East.function([IntegerType], IntegerType, (_$, x) => x.add(3n));
  }),
};

interface Box {
  readonly type: EastType;
  /** The container, holding a function. */
  readonly box: (rule: ValueTypeOf<typeof Rule>) => unknown;
  /** What a patch of it that takes the function out holds. */
  readonly removal?: (rule: ValueTypeOf<typeof Rule>) => unknown;
}

/** Each container that a function lies in. */
const BOXES: Record<string, Box> = {
  "a function": { type: Rule, box: (rule) => rule },
  "a struct": { type: StructType({ rule: Rule, name: StringType }), box: (rule) => ({ rule, name: "r" }) },
  "an array": { type: ArrayType(Rule), box: (rule) => [rule], removal: (rule) => [{ key: 0n, offset: 0n, operation: variant("delete", rule) }] },
  "a dict": {
    type: DictType(StringType, Rule),
    box: (rule) => new Map([["a", rule]]),
    removal: (rule) => new SortedMap([["a", variant("delete", rule)]], compareFor(StringType)),
  },
  "an option": { type: OptionType(Rule), box: (rule) => some(rule) },
  "a Ref": { type: RefType(Rule), box: (rule) => ref(rule) },
  "a recursive type": { type: RecursiveType((self) => StructType({ rule: Rule, next: OptionType(self) })), box: (rule) => ({ rule, next: none }) },
};

describe("a patch of values that hold functions", () => {
  for (const [captured, program] of Object.entries(MAKES)) {
    const make = East.compile(program, []);
    for (const [where, { type, box, removal }] of Object.entries(BOXES)) {
      test(`${where}, the function holding ${captured}`, () => {
        const value = (n: bigint) => box(make(n)) as ValueTypeOf<EastType>;
        const same = unchangedFor(type), diff = diffFor(type), apply = applyFor(type);
        const patchType = PatchType(type);
        const read = (v: ValueTypeOf<EastType>) => decodeBeast2For(type)(encodeBeast2For(type)(v));
        const sent = (p: ValueTypeOf<EastType>) => decodeBeast2For(patchType)(encodeBeast2For(patchType)(p));
        const one = value(1n), two = value(2n), three = value(3n);

        // Unchanged where it is: made again, and read back from its bytes
        for (const [a, b] of [[one, value(1n)], [one, read(one)], [read(one), one], [read(one), read(read(one))]] as const) {
          assert.equal(diff(a, b).type, "unchanged");
        }

        // Another is a change, whichever of the three were read back; its inverse puts it back
        const patch = diff(one, two);
        for (const [base, change] of [[one, patch], [read(one), patch], [one, sent(patch)]] as const) assert.ok(same(apply(base, change), two));
        assert.ok(same(apply(two, invertFor(type)(patch)), one));
        assert.ok(same(apply(one, composeFor(type)(patch, diff(two, three))), three));

        // Made against another function it conflicts, and so do two changes of one: of its parts, and of the whole
        const validate = validatePatchFor(type), conflicts = detectConflictsFor(type), merge = mergeFor(type);
        const whole = (before: ValueTypeOf<EastType>, after: ValueTypeOf<EastType>) => variant("replace", { before, after });
        for (const change of [diff, whole]) {
          const patch = change(one, two);
          assert.throws(() => apply(three, patch), ConflictError);
          assert.equal(validate(three, patch).length, 1);
          assert.equal(conflicts(patch, change(one, three)).length, 1);
          assert.throws(() => merge(patch, change(one, three)), ConflictError);

          // The same change made twice is one, as with a number
          const again = change(read(one), value(2n));
          assert.deepEqual(conflicts(patch, again), []);
          assert.ok(same(apply(one, merge(patch, again)), two));
        }

        // Taking a function out conflicts where the container holds another
        if (removal !== undefined) {
          const gone = variant("patch", removal(make(1n)));
          assert.deepEqual(validate(one, gone), []);
          assert.equal(Array.from(apply(one, gone)).length, 0);
          assert.equal(validate(three, gone).length, 1);
          assert.throws(() => apply(three, gone), ConflictError);
        }
      });
    }
  }
});
