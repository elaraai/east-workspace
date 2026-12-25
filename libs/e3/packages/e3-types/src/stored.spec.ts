/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Reading a stored type as an earlier release wrote it: what it lacks is empty
 * wherever in the type it is, and every other difference is refused, by its
 * type and before its value is read.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ArrayType, BooleanType, DictType, IntegerType, NullType, OptionType, SetType, StringType, StructType, VariantType,
  decodeBeast2For, encodeBeast2For, equalFor, isValueOf, none, printFor, some, toEastTypeValue, variant,
  type EastType, type ValueTypeOf,
} from '@elaraai/east';
import { readStored, readsAsStored } from './stored.js';

/** Checks that a value of an earlier type reads as `expected`, of today's. */
function reads<Old extends EastType, Now extends EastType>(old: Old, value: ValueTypeOf<Old>, now: Now, expected: ValueTypeOf<Now>): void {
  assert.ok(readsAsStored(toEastTypeValue(old), toEastTypeValue(now)));
  const read = readStored(now)(encodeBeast2For(old)(value));
  assert.ok(isValueOf(read, now), 'a value of today\'s type, its fields in order');
  assert.ok(equalFor(now)(read, expected), `${printFor(now)(read)} is not ${printFor(now)(expected)}`);
  // It encodes as today's, and reads back as itself
  assert.ok(equalFor(now)(decodeBeast2For(now)(encodeBeast2For(now)(read)), expected));
}

/** Checks that a value of an earlier type is refused as `now`, with the
 *  decoder's own words. */
function refuses<Old extends EastType>(old: Old, value: ValueTypeOf<Old>, now: EastType): void {
  assert.ok(!readsAsStored(toEastTypeValue(old), toEastTypeValue(now)));
  const bytes = encodeBeast2For(old)(value);
  let words: unknown;
  try { decodeBeast2For(now)(bytes); } catch (error) { words = error; }
  assert.ok(words instanceof Error);
  assert.throws(() => readStored(now)(bytes), { message: words.message });
}

describe('readStored', () => {
  const Now = StructType({
    path: StringType,
    note: OptionType(StringType),
    steps: ArrayType(StringType),
    tags: SetType(StringType),
    parts: DictType(StringType, IntegerType),
  });

  it('decodes an object of today\'s type as its decoder does', () => {
    const value: ValueTypeOf<typeof Now> = { path: 'a', note: some('n'), steps: ['x'], tags: new Set(['t']), parts: new Map([['p', 1n]]) };
    assert.ok(equalFor(Now)(readStored(Now)(encodeBeast2For(Now)(value)), value));
  });

  it('gives a struct what it lacks, empty: an Option, an Array, a Set and a Dict, wherever the field is', () => {
    const empty: ValueTypeOf<typeof Now> = { path: 'a', note: none, steps: [], tags: new Set(), parts: new Map() };
    reads(StructType({ path: StringType }), { path: 'a' }, Now, empty);
    reads(StructType({ path: StringType, steps: ArrayType(StringType) }), { path: 'a', steps: ['x'] }, Now, { ...empty, steps: ['x'] });
    // A field lacked before one it has: the fields come out in today's order
    reads(StructType({ parts: DictType(StringType, IntegerType) }), { parts: new Map([['p', 1n]]) },
      StructType({ note: OptionType(StringType), parts: DictType(StringType, IntegerType) }), { note: none, parts: new Map([['p', 1n]]) });
  });

  it('gives it in a struct held anywhere: in a struct, a case, an Array\'s elements, a Dict\'s values', () => {
    const Old = StructType({ name: StringType });
    const New = StructType({ name: StringType, note: OptionType(StringType) });
    const [a, b] = [{ name: 'a' }, { name: 'b' }];
    const [newA, newB] = [{ name: 'a', note: none }, { name: 'b', note: none }];
    reads(StructType({ held: Old }), { held: a }, StructType({ held: New }), { held: newA });
    reads(VariantType({ one: Old, two: NullType }), variant('one', a), VariantType({ one: New, two: NullType }), variant('one', newA));
    reads(VariantType({ one: Old, two: NullType }), variant('two', null), VariantType({ one: New, two: NullType }), variant('two', null));
    reads(OptionType(Old), some(a), OptionType(New), some(newA));
    reads(OptionType(Old), none, OptionType(New), none);
    reads(ArrayType(Old), [a, b], ArrayType(New), [newA, newB]);
    reads(DictType(StringType, Old), new Map([['y', b], ['x', a]]), DictType(StringType, New), new Map([['x', newA], ['y', newB]]));
    // And as deep as a stored type goes
    const deep = <T extends EastType>(row: T) => StructType({ sources: DictType(StringType, StructType({ kind: VariantType({ load: StructType({ steps: ArrayType(row) }), none: NullType }) })) });
    reads(deep(Old), { sources: new Map([['s', { kind: variant('load', { steps: [a] }) }]]) },
      deep(New), { sources: new Map([['s', { kind: variant('load', { steps: [newA] }) }]]) });
  });

  it('reads a variant that has gained cases', () => {
    reads(VariantType({ b: NullType }), variant('b', null), VariantType({ a: StringType, b: NullType, c: IntegerType }), variant('b', null));
  });

  it('refuses a field it lacks that has no empty value', () => {
    for (const type of [StringType, IntegerType, BooleanType, NullType, StructType({ a: StringType }), VariantType({ a: NullType, b: NullType })]) {
      refuses(StructType({ path: StringType }), { path: 'a' }, StructType({ path: StringType, more: type }));
    }
    // An Option is exactly one: a variant that only has its cases is none
    refuses(StructType({ path: StringType }), { path: 'a' },
      StructType({ path: StringType, more: VariantType({ none: NullType, other: NullType, some: StringType }) }));
  });

  it('refuses a field or a case today\'s type does not have, a type that changed, and another order of its fields', () => {
    refuses(StructType({ path: StringType, gone: StringType }), { path: 'a', gone: 'g' }, StructType({ path: StringType }));
    refuses(StructType({ path: StringType, was: StringType }), { path: 'a', was: 'g' }, StructType({ path: StringType, now: OptionType(StringType) }));
    refuses(VariantType({ a: NullType, gone: NullType }), variant('a', null), VariantType({ a: NullType }));
    refuses(StructType({ path: StringType, n: IntegerType }), { path: 'a', n: 1n }, StructType({ path: StringType, n: StringType }));
    refuses(StructType({ b: StringType, a: StringType }), { b: 'b', a: 'a' }, StructType({ a: StringType, b: StringType }));
    refuses(ArrayType(StringType), ['a'], SetType(StringType));
  });

  it('refuses an object of another type by its type, reading nothing of its value', () => {
    // Ten million Nulls take no bytes of their own, and as many places to hold
    const bytes = encodeBeast2For(ArrayType(NullType))(new Array<null>(10_000_000).fill(null));
    assert.ok(bytes.byteLength < 100, `${bytes.byteLength} bytes`);
    const held = process.memoryUsage().heapUsed;
    assert.throws(() => readStored(Now)(bytes));
    assert.ok(process.memoryUsage().heapUsed - held < 16 * 1024 * 1024, 'none of its elements was made');
  });

  it('refuses bytes that are no value: not beast2, or cut short', () => {
    assert.throws(() => readStored(Now)(new TextEncoder().encode('not beast2')));
    const old = encodeBeast2For(StructType({ path: StringType }))({ path: 'a'.repeat(64) });
    assert.throws(() => readStored(Now)(old.slice(0, old.byteLength - 32)));
  });

  it('gives each object it reads empties of its own', () => {
    const bytes = encodeBeast2For(StructType({ path: StringType }))({ path: 'a' });
    const [one, two] = [readStored(Now)(bytes), readStored(Now)(bytes)];
    (one.steps as string[]).push('x');
    assert.equal(two.steps.length, 0);
  });
});
