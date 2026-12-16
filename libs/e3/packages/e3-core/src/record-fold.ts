/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What a write adds to a summary index's totals (#1039), as East: the fold a
 * summary's arm of a delta is applied with, wherever it is applied.
 *
 * A summary keeps a total a key: how many rows touch the key's period, and the
 * milliseconds they cover. A write's delta says what to add to each, and the
 * fold gives the total a key holds after: inserted where the summary held
 * none, and gone once its count comes to zero, so the totals kept are the ones
 * a rebuild sums. It refuses a total no summary can hold, saying which and
 * what to do.
 *
 * It is one East function a key type, built here rather than carried by a
 * package: compiled, it folds in this process; as IR, a runner's `patch` unit
 * folds with it (a job's `fold`). So the two add alike and refuse in the same
 * words. Its words name the key, and whoever applies it names the summary
 * before them.
 *
 * Portable: it reaches nothing of Node.
 *
 * @packageDocumentation
 */

import {
  BooleanType,
  East,
  EastError,
  EastTypeValueType,
  IntegerType,
  OptionType,
  SourceMap,
  StringType,
  StructType,
  encodeBeast2For,
  encodeEastIR,
  fromEastTypeValue,
  none,
  printFor,
  some,
  withLocationCapture,
  with_source_map,
  type EastTypeValue,
  type option,
} from '@elaraai/east';
import { RecordSummaryTotalsType, type RecordSummaryTotals } from '@elaraai/e3-types';
import { hashMemo } from './memo.js';
import { computeHash } from './objects.js';

/** The largest and the smallest Integer: East's addition wraps past either. */
const INTEGER_MAX = (1n << 63n) - 1n;
const INTEGER_MIN = -(1n << 63n);

/** Where a sum past either is split to print it: both halves of two Integers,
 *  and the halves' sums, are Integers. */
const SPLIT = 10n ** 18n;

/** Why a summary cannot hold a total, and what to do about it. */
const FEWER_THAN_NO_ROWS = 'fewer than no rows: the summary disagrees with its record; rebuild it (e3 reindex)';
const LESS_THAN_NO_TIME = 'less than no time: the summary disagrees with its record; rebuild it (e3 reindex)';
const TIME_WITH_NO_ROW = 'time with no row: the summary disagrees with its record; rebuild it (e3 reindex)';
// This total agrees with its record: a rebuild sums the same, and refuses it too
const PAST_THE_LARGEST = 'past the largest Integer, which no total holds and a rebuild sums too: declare a finer tile, whose totals are smaller';

/**
 * Two Integers summed: the sum as East's addition gives it, and where the true
 * sum lies. `exact` is false where the addition wrapped, and `below` (none)
 * and `past` (the largest Integer) are of the true sum whether it did or not.
 */
const SumType = StructType({ value: IntegerType, exact: BooleanType, below: BooleanType, past: BooleanType });

/** The fold over a summary's keys, `(K, Option<Totals>, Totals) →
 *  Option<Totals>`, with no source locations: one program a key type,
 *  wherever it is built. */
function buildFold(keyType: EastTypeValue) {
  return with_source_map(new SourceMap(), () => withLocationCapture(false, () => {
    /** `(a, b) → a + b`, as {@link SumType} says it. */
    const sumOf = East.function([IntegerType, IntegerType], SumType, ($, a, b) => {
      const past = $.const(b.greaterThan(0n).and(() => a.greaterThan(East.value(INTEGER_MAX).subtract(b))));
      const under = $.const(b.lessThan(0n).and(() => a.lessThan(East.value(INTEGER_MIN).subtract(b))));
      const value = $.const(a.add(b));
      return {
        value,
        exact: past.or(() => under).not(),
        below: under.or(() => past.not().and(() => value.lessThan(0n))),
        past,
      };
    });
    /** `(a, b, exact) → the digits of a + b`, whether or not an Integer holds it. */
    const digitsOf = East.function([IntegerType, IntegerType, BooleanType], StringType, ($, a, b, exact) => {
      $.if(exact, ($) => {
        $.return(East.print(a.add(b)));
      });
      // Two Integers whose sum wraps have one sign, so the sum's halves have too
      const low = $.const(a.remainder(SPLIT).add(b.remainder(SPLIT)));
      const high = $.const(a.divide(SPLIT).add(b.divide(SPLIT)).add(low.divide(SPLIT)));
      const rest = $.const(low.remainder(SPLIT).abs().add(SPLIT));
      return East.str`${East.print(high)}${East.print(rest).substring(1n, 19n)}`;
    });
    return East.function(
      [fromEastTypeValue(keyType), OptionType(RecordSummaryTotalsType), RecordSummaryTotalsType], OptionType(RecordSummaryTotalsType),
      ($, key, held, change) => {
        const sum = $.const(sumOf);
        const digits = $.const(digitsOf);
        const before = $.const(held.match({
          some: (_$, totals) => totals,
          none: (_$) => East.value({ count: 0n, ms: 0n }, RecordSummaryTotalsType),
        }));
        const count = $.const(sum(before.count, change.count));
        const ms = $.const(sum(before.ms, change.ms));

        // Why the summary cannot hold the total; empty when it can
        const why = $.let('', StringType);
        $.if(count.below, ($) => {
          $.assign(why, FEWER_THAN_NO_ROWS);
        }).elseIf(ms.below, ($) => {
          $.assign(why, LESS_THAN_NO_TIME);
        }).elseIf(count.past.or(() => ms.past), ($) => {
          $.assign(why, PAST_THE_LARGEST);
        }).elseIf(count.value.equals(0n).and(() => ms.value.notEquals(0n)), ($) => {
          $.assign(why, TIME_WITH_NO_ROW);
        });
        $.if(why.notEquals(''), ($) => {
          $.error(East.str`the total under ${East.print(key)} would be ${digits(before.count, change.count, count.exact)} rows covering ${digits(before.ms, change.ms, ms.exact)} ms — ${why}`);
        });

        $.if(count.value.equals(0n), ($) => {
          $.return(none);
        });
        return some({ count: count.value, ms: ms.value });
      },
    ).toIR();
  }));
}

/** Whether an Integer holds a number. */
const isInteger = (n: bigint): boolean => n >= INTEGER_MIN && n <= INTEGER_MAX;

/**
 * Whether Integers hold what a write adds to a total.
 *
 * @remarks
 * What a program emits always is: but a composite summary's `merged` takes the
 * sum of its sources' changes, which the routing adds without a bound, and no
 * file of a `patch` unit's operations can say one past an Integer.
 *
 * @param change - What is added
 * @returns Whether it is a change a runner can be given
 */
export function isIntegerChange(change: RecordSummaryTotals): boolean {
  return isInteger(change.count) && isInteger(change.ms);
}

/** A summary's fold over one key type. */
export interface SummaryFold {
  /** The function's IR, as a `patch` unit's job names it (its `fold`). It is
   *  given only changes Integers hold ({@link isIntegerChange}). */
  readonly ir: Uint8Array;
  /**
   * The function, compiled here. It takes a change of any size, and refuses
   * one that leaves a total past an Integer by the total's own digits.
   *
   * @param key - The key
   * @param held - The total the summary holds under it, if it holds one
   * @param change - What the write adds to it
   * @returns The total it holds after, or `none` once its count is zero
   * @throws {EastError} When the summary cannot hold the total: its message
   *   names the key, the total and what to do
   */
  readonly fold: (key: unknown, held: option<RecordSummaryTotals>, change: RecordSummaryTotals) => option<RecordSummaryTotals>;
}

/**
 * The compiled fold, for a change of any size: East's Integers wrap, so one
 * they do not hold is added here, and the fold is given the sum.
 *
 * @param keyType - The summary's key type
 * @param compiled - The fold, compiled
 * @returns The fold
 */
function ofAnySize(keyType: EastTypeValue, compiled: SummaryFold['fold']): SummaryFold['fold'] {
  const printKey = printFor(fromEastTypeValue(keyType));
  return (key, held, change) => {
    if (isIntegerChange(change)) return compiled(key, held, change);
    const before = held.type === 'some' ? held.value : { count: 0n, ms: 0n };
    const sum = { count: before.count + change.count, ms: before.ms + change.ms };
    if (isIntegerChange(sum)) return compiled(key, none, sum);
    const why = sum.count < 0n ? FEWER_THAN_NO_ROWS : sum.ms < 0n ? LESS_THAN_NO_TIME : PAST_THE_LARGEST;
    throw new EastError(`the total under ${printKey(key)} would be ${sum.count} rows covering ${sum.ms} ms — ${why}`);
  };
}

/** How many key types' folds are kept, the least recently used going first. */
const FOLDS_KEPT = 64;
const folds = hashMemo<SummaryFold>(FOLDS_KEPT);
const encodeType = encodeBeast2For(EastTypeValueType);

/**
 * The fold a summary's changes are applied with, for its key type. Built the
 * first time a key type is asked for, its IR and its compiled function each as
 * it is first read, and kept.
 *
 * @param keyType - The summary's key type, `{ik, k: Null}`, as its manifest
 *   names it
 * @returns The fold
 *
 * @example
 * ```ts
 * const { fold } = summaryFold(segmentKeyTypeOf(manifest.type)!);
 * fold(key, some({ count: 3n, ms: 10_800_000n }), { count: -3n, ms: -10_800_000n }); // none: the key goes
 * ```
 */
export function summaryFold(keyType: EastTypeValue): SummaryFold {
  const named = computeHash(encodeType(keyType));
  const kept = folds.get(named);
  if (kept !== undefined) return kept;
  const built = buildFold(keyType);
  let ir: Uint8Array | undefined;
  let compiled: SummaryFold['fold'] | undefined;
  const fold: SummaryFold = {
    get ir() {
      return ir ??= encodeEastIR(built);
    },
    get fold() {
      return compiled ??= ofAnySize(keyType, built.compile([]) as SummaryFold['fold']);
    },
  };
  folds.set(named, fold);
  return fold;
}
