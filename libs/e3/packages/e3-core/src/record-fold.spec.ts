/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A summary's fold, in East, held to the same sums done in integers of any
 * size: the total it gives, the key it lets go, and each refusal's words, with
 * the true sum's digits where an Integer does not hold it. Every pair of the
 * Integers where East's addition, its division or its printing turns is tried,
 * and then a fixed stream of others.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DateTimeType, EastError, IntegerType, NullType, OptionType, StringType, StructType, VariantType,
  decodeEastIR, equalFor, none, printFor, some, toEastTypeValue, variant, type EastType, type option,
} from '@elaraai/east';
import { RecordSummaryTotalsType, type RecordSummaryTotals } from '@elaraai/e3-types';
import { summaryFold } from './record-fold.js';

const KeyType = StructType({ ik: StructType({ tile: IntegerType, key: StringType }), k: NullType });
const key = { ik: { tile: 5n, key: 'P-1007' }, k: null };
const MAX = (1n << 63n) - 1n;
const MIN = -(1n << 63n);
const sameTotal = equalFor(OptionType(RecordSummaryTotalsType));
const printTotal = printFor(OptionType(RecordSummaryTotalsType));

/** A fold's answer: the total, or the words it refused in. */
type Answer = { total: option<RecordSummaryTotals>; refused?: undefined } | { refused: string };

/** What the fold is to answer, worked out in integers that never wrap. */
function expected(held: RecordSummaryTotals | undefined, change: RecordSummaryTotals): Answer {
  const count = (held?.count ?? 0n) + change.count;
  const ms = (held?.ms ?? 0n) + change.ms;
  const disagrees = 'the summary disagrees with its record; rebuild it (e3 reindex)';
  const refusal = (why: string): Answer => ({ refused: `the total under ${printFor(KeyType)(key)} would be ${count} rows covering ${ms} ms — ${why}` });
  if (count < 0n) return refusal(`fewer than no rows: ${disagrees}`);
  if (ms < 0n) return refusal(`less than no time: ${disagrees}`);
  if (count > MAX || ms > MAX) {
    return refusal('past the largest Integer, which no total holds and a rebuild sums too: declare a finer tile, whose totals are smaller');
  }
  if (count !== 0n) return { total: some({ count, ms }) };
  return ms === 0n ? { total: none } : refusal(`time with no row: ${disagrees}`);
}

/** What a compiled fold answers. */
function answered(fold: ReturnType<typeof summaryFold>['fold'], held: RecordSummaryTotals | undefined, change: RecordSummaryTotals): Answer {
  try {
    return { total: fold(key, held === undefined ? none : some(held), change) };
  } catch (err) {
    assert.ok(err instanceof EastError, `an EastError, not ${String(err)}`);
    return { refused: err.eastMessage };
  }
}

describe("a summary's fold", () => {
  const { fold, ir } = summaryFold(toEastTypeValue(KeyType));
  const folds = { 'compiled here': fold, 'from its IR': decodeEastIR(ir).compile([]) as typeof fold };

  for (const [which, run] of Object.entries(folds)) {
    const check = (held: RecordSummaryTotals | undefined, change: RecordSummaryTotals): void => {
      const want = expected(held, change);
      const got = answered(run, held, change);
      assert.equal(got.refused, want.refused);
      if ('total' in want && 'total' in got) assert.ok(sameTotal(got.total, want.total), `${printTotal(got.total)}, not ${printTotal(want.total)}`);
    };

    it(`gives every edge its total or its refusal, ${which}`, () => {
      const split = 10n ** 18n;
      const edges = [
        0n, 1n, -1n, 2n, -3n, 999n, split - 1n, split, split + 1n, -split, -split - 1n, 5n * split, 8n * split + 7n, MAX - split, MAX - 1n, MAX, MIN, MIN + 1n, MIN + split,
      ];
      let refusals = 0;
      for (const a of edges) {
        for (const b of edges) {
          // The sum as the count, and as the time, the other ordinary; held and new
          check({ count: a, ms: 10n }, { count: b, ms: 5n });
          check({ count: 3n, ms: a }, { count: 1n, ms: b });
          check({ count: a, ms: b }, { count: b, ms: a });
          check(undefined, { count: a, ms: b });
          if (expected({ count: a, ms: 10n }, { count: b, ms: 5n }).refused !== undefined) refusals++;
        }
      }
      assert.ok(refusals > edges.length, `sums refused among them: ${refusals}`);
    });

    it(`and a fixed stream of others theirs, ${which}`, () => {
      // xorshift64: a fixed stream, so a failure reproduces exactly
      let state = 0x9e3779b97f4a7c15n;
      const next = (): bigint => {
        state ^= BigInt.asUintN(64, state << 13n);
        state ^= state >> 7n;
        state ^= BigInt.asUintN(64, state << 17n);
        return state;
      };
      // Of every size, from a few bits to all of them, and either sign
      const integer = (): bigint => BigInt.asIntN(64, next()) >> (next() % 64n);
      for (let i = 0; i < 5_000; i++) check({ count: integer(), ms: integer() }, { count: integer(), ms: integer() });
      // A total given back whole: the key goes
      for (let i = 0; i < 500; i++) {
        const held = { count: integer(), ms: integer() };
        if (held.count > 0n && held.ms >= 0n) check(held, { count: -held.count, ms: -held.ms });
      }
    });
  }

  it('gives a change no Integer holds its total or its refusal too, as the sum of several sources\' changes may be', () => {
    const past = 1n << 64n;
    const wide = [MAX + 1n, MIN - 1n, 2n * MAX, 2n * MIN, past - 1n, past, past + 5n, -past - 5n, 3n * MAX, 16n * MAX, 16n * MIN];
    let refusals = 0;
    for (const change of wide) {
      for (const held of [undefined, { count: 1n, ms: 7n }, { count: MAX, ms: MAX }, { count: 4n, ms: 0n }, { count: -3n, ms: -9n }]) {
        for (const each of [{ count: 2n, ms: change }, { count: change, ms: 2n }, { count: change, ms: change }, { count: -1n, ms: change }]) {
          const want = expected(held, each);
          const got = answered(fold, held, each);
          assert.equal(got.refused, want.refused);
          if ('total' in want && 'total' in got) assert.ok(sameTotal(got.total, want.total), `${printTotal(got.total)}, not ${printTotal(want.total)}`);
          if (want.refused !== undefined) refusals++;
        }
      }
    }
    assert.ok(refusals > 200, `changes refused among them: ${refusals}`);
  });

  it('is built once a key type, and prints the key as East prints it, whatever its type', () => {
    assert.ok(Object.is(summaryFold(toEastTypeValue(KeyType)), summaryFold(toEastTypeValue(StructType({ ik: StructType({ tile: IntegerType, key: StringType }), k: NullType })))));
    const keys: [EastType, unknown][] = [
      [StringType, 'a "quoted" key\n'],
      [StructType({ ik: StructType({ on: StructType({}), tile: DateTimeType }), k: NullType }), { ik: { on: {}, tile: new Date('2026-12-14T00:00:00Z') }, k: null }],
      [VariantType({ part: OptionType(IntegerType) }), variant('part', some(-4n))],
    ];
    for (const [type, value] of keys) {
      assert.throws(() => summaryFold(toEastTypeValue(type)).fold(value, none, { count: -1n, ms: 0n }), (err) => {
        assert.ok(err instanceof EastError);
        assert.equal(err.eastMessage,
          `the total under ${printFor(type)(value as never)} would be -1 rows covering 0 ms — fewer than no rows: the summary disagrees with its record; rebuild it (e3 reindex)`);
        assert.deepEqual(err.location, [], 'it is no line of a package');
        return true;
      });
    }
  });
});
