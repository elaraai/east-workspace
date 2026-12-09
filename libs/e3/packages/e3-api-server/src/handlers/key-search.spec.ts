/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  IntegerType,
  NullType,
  OptionType,
  StringType,
  StructType,
  VariantType,
  compareFor,
  none,
  printFor,
  some,
  toEastTypeValue,
  variant,
  type EastType,
} from '@elaraai/east';
import { compileKeySearch, type KeySearchQuery, type Located } from './key-search.js';

/** Evaluates a compiled KeySearch against a sorted in-memory key list. */
function runSearch(keyType: EastType, sortedKeys: readonly unknown[], query: KeySearchQuery, indexed = false) {
  const compiled = compileKeySearch(query, {
    keyType: toEastTypeValue(keyType),
    indexed,
    keysNoun: indexed ? 'index keys' : 'keys',
  });
  if ('type' in compiled) return compiled;
  const located: Located[] = compiled.bounds.map((pred) => {
    let lo = 0;
    let hi = sortedKeys.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (pred(sortedKeys[mid])) hi = mid;
      else lo = mid + 1;
    }
    return lo < sortedKeys.length
      ? { row: lo, key: sortedKeys[lo], hasKey: true }
      : { row: sortedKeys.length, key: undefined, hasKey: false };
  });
  return compiled.answer(located, sortedKeys.length);
}

describe('compileKeySearch: Variant keys (composite records)', () => {
  const CompositeKey = VariantType({
    erp: StringType,
    flag: NullType,
    opt: OptionType(StringType),
    own: StringType,
    pos: StructType({ bay: IntegerType, slot: StringType }),
    seq: IntegerType,
  });

  const keys = [
    variant('erp', 'ORD-001'),
    variant('erp', 'ORD-002'),
    variant('erp', 'PO-010'),
    variant('flag', null),
    variant('opt', none),
    variant('opt', some('ORD-050')),
    variant('opt', some('ORD-051')),
    variant('opt', some('ZZ-1')),
    variant('own', 'ORD-100'),
    variant('own', 'ORD-101'),
    variant('own', 'TASK-1'),
    variant('pos', { bay: 1n, slot: 'A1' }),
    variant('pos', { bay: 1n, slot: 'A2' }),
    variant('pos', { bay: 1n, slot: 'B1' }),
    variant('pos', { bay: 2n, slot: 'A1' }),
    variant('seq', 10n),
    variant('seq', 20n),
  ].sort(compareFor(CompositeKey));

  const printKey = printFor(CompositeKey);
  const printStr = printFor(StringType);

  test('matches exact Variant keys across String, Null, Option, Struct, and Integer cases', () => {
    const erpHit = runSearch(CompositeKey, keys, { key: printKey(variant('erp', 'ORD-002')) });
    assert.deepEqual(erpHit, { found: true, row: 1, count: 1 });

    const flagHit = runSearch(CompositeKey, keys, { key: printKey(variant('flag', null)) });
    assert.deepEqual(flagHit, { found: true, row: 3, count: 1 });

    const seqHit = runSearch(CompositeKey, keys, { key: printKey(variant('seq', 20n)) });
    assert.deepEqual(seqHit, { found: true, row: 16, count: 1 });

    const miss = runSearch(CompositeKey, keys, { key: printKey(variant('erp', 'ORD-999')) });
    assert.deepEqual(miss, { found: false, row: 2, count: 0 });
  });

  test('matches whole Variant case via fields: [caseName] and String/Option<String> prefix inside a case', () => {
    const allErp = runSearch(CompositeKey, keys, { fields: [printStr('erp')] });
    assert.deepEqual(allErp, { found: true, row: 0, count: 3 });

    const erpOrd = runSearch(CompositeKey, keys, { fields: [printStr('erp')], prefix: 'ORD-' });
    assert.deepEqual(erpOrd, { found: true, row: 0, count: 2 });

    const ownOrd = runSearch(CompositeKey, keys, { fields: [printStr('own')], prefix: 'ORD-' });
    assert.deepEqual(ownOrd, { found: true, row: 8, count: 2 });

    // Option<String> case prefix skips `none` and matches only `some("ORD-...")`.
    const optOrd = runSearch(CompositeKey, keys, { fields: [printStr('opt')], prefix: 'ORD-' });
    assert.deepEqual(optOrd, { found: true, row: 5, count: 2 });

    // Empty prefix on Option<String> matches all `some(...)` entries, excluding `none`.
    const optSome = runSearch(CompositeKey, keys, { fields: [printStr('opt')], prefix: '' });
    assert.deepEqual(optSome, { found: true, row: 5, count: 3 });
  });

  test('matches leading fields + prefix inside a Struct-payload Variant case', () => {
    const bay1 = runSearch(CompositeKey, keys, { fields: [printStr('pos'), '1'] });
    assert.deepEqual(bay1, { found: true, row: 11, count: 3 });

    const bay1A = runSearch(CompositeKey, keys, { fields: [printStr('pos'), '1'], prefix: 'A' });
    assert.deepEqual(bay1A, { found: true, row: 11, count: 2 });

    const bay2 = runSearch(CompositeKey, keys, { fields: [printStr('pos'), '2'], prefix: 'A' });
    assert.deepEqual(bay2, { found: true, row: 14, count: 1 });
  });

  test('supports from/to range queries over Variant keys', () => {
    const res = runSearch(CompositeKey, keys, {
      from: [printKey(variant('erp', 'ORD-002'))],
      to: [printKey(variant('own', 'ORD-101'))],
    });
    assert.deepEqual(res, { found: true, row: 1, count: 8 });
  });

  test('refuses unknown Variant cases, prefix on non-String cases, and bare prefix on multi-case Variants', () => {
    const unknown = runSearch(CompositeKey, keys, { fields: [printStr('ghost')] });
    assert.ok('type' in unknown && unknown.type === 'key_parse_error');

    const badPrefix = runSearch(CompositeKey, keys, { fields: [printStr('seq')], prefix: '1' });
    assert.ok('type' in badPrefix && badPrefix.type === 'bad_request');

    const extraField = runSearch(CompositeKey, keys, { fields: [printStr('erp'), printStr('x')] });
    assert.ok('type' in extraField && extraField.type === 'bad_request');

    const barePrefix = runSearch(CompositeKey, keys, { prefix: 'ORD' });
    assert.ok('type' in barePrefix && barePrefix.type === 'bad_request');
  });

  test('supports bare prefix on a single-String-case Variant and refuses bare prefix on a single-Integer-case Variant', () => {
    const SingleStr = VariantType({ own: StringType });
    const singleKeys = [
      variant('own', 'ORD-1'),
      variant('own', 'ORD-2'),
      variant('own', 'TASK-1'),
    ].sort(compareFor(SingleStr));
    assert.deepEqual(runSearch(SingleStr, singleKeys, { prefix: 'ORD-' }), { found: true, row: 0, count: 2 });
    assert.deepEqual(runSearch(SingleStr, singleKeys, { prefix: '' }), { found: true, row: 0, count: 3 });

    const SingleInt = VariantType({ seq: IntegerType });
    const intKeys = [variant('seq', 1n), variant('seq', 2n)].sort(compareFor(SingleInt));
    const bad = runSearch(SingleInt, intKeys, { prefix: '1' });
    assert.ok('type' in bad && bad.type === 'bad_request');
  });

  test('works over indexed `{ ik, k }` collections whose `ik` is a Variant', () => {
    const EntryKey = StructType({ ik: CompositeKey, k: StringType });
    const indexedKeys = [
      { ik: variant('erp', 'ORD-1'), k: 'r1' },
      { ik: variant('erp', 'ORD-1'), k: 'r2' },
      { ik: variant('erp', 'PO-1'), k: 'r3' },
      { ik: variant('own', 'ORD-2'), k: 'r4' },
    ].sort(compareFor(EntryKey));
    const hit = runSearch(EntryKey, indexedKeys, { fields: [printStr('erp')], prefix: 'ORD' }, true);
    assert.deepEqual(hit, { found: true, row: 0, count: 2 });
  });
});
