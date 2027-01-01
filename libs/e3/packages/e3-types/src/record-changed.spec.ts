/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ArrayType, BooleanType, DictType, East, FloatType, FunctionType, IntegerType, OptionType, StringType, StructType,
  equalFor, none, some, type EastType, type ValueTypeOf,
} from '@elaraai/east';
import { differs, whereChanged } from './record-changed.js';

const Rule = FunctionType([IntegerType], IntegerType);
const Row = StructType({ owner: StringType, rate: FloatType });
const Priced = StructType({ owner: StringType, rules: DictType(StringType, OptionType(Rule)) });

/** A function that adds `n`, which it captured. */
const adds = East.compile(
  East.function([IntegerType], Rule, (_$, n) => East.function([IntegerType], IntegerType, (_$, x) => x.add(n))), [],
);

/** What the two questions answer of two values, and how many patches the second made to answer. */
const Answer = StructType({ differs: BooleanType, changed: BooleanType, patches: IntegerType });

/** Asks both of two values of a type. */
function asked(type: EastType, was: ValueTypeOf<EastType>, is: ValueTypeOf<EastType>): ValueTypeOf<typeof Answer> {
  const of = East.patchesFor(type);
  return East.compile(East.function([type, type], Answer, ($, a, b) => {
    const diffOf = $.const(of.diff);
    const apply = $.const(of.apply);
    const patches = $.let(0n);
    const changed = $.let(false);
    const diff = $.const(East.function([type, type], of.patchType, ($, x, y) => {
      $.assign(patches, patches.add(1n));
      return diffOf(x, y);
    }));
    whereChanged($, diff, a, b, ($, patch) => {
      // The patch handed on is the one that makes `is` of `was`
      $.assign(changed, differs(apply(a, patch), b).not());
    });
    return { differs: differs(a, b), changed, patches };
  }), [])(was, is);
}

describe('whether a value of a record changed', () => {
  const same = equalFor(Answer);

  it('compares values of a type that holds no function, and makes a patch only where they differ', () => {
    const row = { owner: 'o', rate: NaN };
    assert.ok(same(asked(Row, row, { owner: 'o', rate: NaN }), { differs: false, changed: false, patches: 0n }));
    assert.ok(same(asked(Row, row, { owner: 'o', rate: 1.5 }), { differs: true, changed: true, patches: 1n }));
  });

  it('tells another function from the same one made again, wherever it lies, with one patch', () => {
    const priced = (n: bigint): ValueTypeOf<typeof Priced> => {
      const rules: ValueTypeOf<typeof Priced>['rules'] = new Map();
      return { owner: 'o', rules: rules.set('a', none).set('b', some(adds(n))) };
    };
    assert.ok(same(asked(Rule, adds(1n), adds(1n)), { differs: false, changed: false, patches: 1n }));
    assert.ok(same(asked(Rule, adds(1n), adds(2n)), { differs: true, changed: true, patches: 1n }));
    assert.ok(same(asked(Priced, priced(1n), priced(1n)), { differs: false, changed: false, patches: 1n }));
    assert.ok(same(asked(Priced, priced(1n), priced(2n)), { differs: true, changed: true, patches: 1n }));
    assert.ok(same(asked(ArrayType(Rule), [adds(1n)], [adds(1n), adds(1n)]), { differs: true, changed: true, patches: 1n }));
  });

  it('tells another value beside a function that stays', () => {
    const rules = new Map([['a', some(adds(1n))]]);
    assert.ok(same(asked(Priced, { owner: 'o', rules }, { owner: 'p', rules }), { differs: true, changed: true, patches: 1n }));
  });
});
