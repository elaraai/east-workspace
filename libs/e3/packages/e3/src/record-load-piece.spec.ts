/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A partitioned `source.load` held to its piece (#2058): the program of a load
 * whose delivery says what its body does, over every way its pieces may be
 * cut. Each run gives the rows a plain model of the body gives, or is refused,
 * at the keys outside the rows it was given and at no others.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ArrayType, DictType, IntegerType, NullType, SetType, SortedMap, SortedSet, StringType, StructType, VariantType,
  compareFor, equalFor, printFor, variant,
  type EastType, type ValueTypeOf,
} from '@elaraai/east';
import e3 from './index.js';
import { sourceLoadPrimaryProgram } from './record-programs.js';
import { compiledProgram } from './test-helpers.js';
import type { RecordDef, RecordSourceLoadDef } from './types.js';

const RowType = StructType({ note: StringType, hours: IntegerType });
type Row = ValueTypeOf<typeof RowType>;

/** The body: each delivered row's steps in turn, a read's answer written under the row's own key. */
const WhatType = VariantType({ get: NullType, has: NullType, set: NullType, delete: NullType });
type What = ValueTypeOf<typeof WhatType>;
const WHATS: readonly What[] = [variant('get', null), variant('has', null), variant('set', null), variant('delete', null)];
interface Step { readonly what: What; readonly key: unknown; readonly hours: bigint }

/** A key's type and keys, and what its rows are cut by. */
interface Keys {
  readonly name: string;
  readonly type: EastType;
  readonly by: readonly string[];
  readonly keys: readonly unknown[];
  readonly cutType: EastType;
  readonly cut: (key: never) => unknown;
}
const SiteKey = StructType({ site: StringType, id: IntegerType });
const ZoneKey = StructType({ site: StringType, place: StructType({ zone: IntegerType, shelf: StringType }), id: IntegerType });
const KEYS: readonly Keys[] = [
  { name: 'the key itself', type: StringType, by: [], keys: ['a', 'b', 'c', 'd', 'e', 'f'], cutType: StringType, cut: (key) => key },
  {
    name: 'a field', type: SiteKey, by: ['site'], cutType: StringType, cut: (key: ValueTypeOf<typeof SiteKey>) => key.site,
    keys: ['n', 'o', 's', 'w'].flatMap((site) => [{ site, id: 1n }, { site, id: 2n }]),
  },
  {
    name: 'a field, and a field within one', type: ZoneKey, by: ['site', 'place.zone'], cutType: StructType({ site: StringType, zone: IntegerType }),
    cut: (key: ValueTypeOf<typeof ZoneKey>) => ({ site: key.site, zone: key.place.zone }),
    keys: ['n', 's'].flatMap((site) => [1n, 2n].flatMap((zone) => [{ site, place: { zone, shelf: 'x' }, id: 1n }, { site, place: { zone, shelf: 'y' }, id: 0n }])),
  },
];

/** A record whose one source is loaded as its delivery says, and the source's program. */
function loadOf({ type, by }: Keys) {
  const DeliveryType = DictType(type, ArrayType(StructType({ what: WhatType, key: type, hours: IntegerType })));
  const jobs = e3.recordComposite('jobs', RowType, {
    sources: (source) => ({
      erp: source.load(type, DeliveryType, ($, delivery, current, emit) => {
        $.for(delivery, ($, steps, id) => {
          $.for(steps, ($, step) => {
            $.match(step.what, {
              get: ($) => {
                const hours = $.const(current.get(step.key as never).match({ some: (_$, row) => row.hours, none: () => -1n }));
                $(emit.set(id as never, { note: 'read', hours }));
              },
              has: ($) => { $(emit.set(id as never, { note: current.has(step.key as never).ifElse(() => 'held', () => 'not held'), hours: step.hours })); },
              set: ($) => { $(emit.set(step.key as never, { note: 'set', hours: step.hours })); },
              delete: ($) => { $(emit.delete(step.key as never)); },
            });
          });
        });
      }, { partition: { by: [...by] } }),
    }),
  }) as unknown as RecordDef;
  const source = jobs.sources!['erp'] as RecordSourceLoadDef;
  const program = compiledProgram(sourceLoadPrimaryProgram(jobs, source)) as (delivery: unknown, rows: unknown, emit: (key: { value: unknown }, row: Row) => null) => null;
  return { program, compositeKey: (jobs.type as DictType).key as EastType };
}

/** What a piece is run on: a delivery's rows and the source's, by the source's own key. */
interface Piece { readonly delivery: SortedMap<unknown, readonly Step[]>; readonly rows: SortedMap<unknown, Row> }

/** The rows the body gives, of a model that looks nothing up outside the piece it is handed. */
function modelled(order: (a: unknown, b: unknown) => number, { delivery, rows }: Piece): SortedMap<unknown, Row> {
  const next = new SortedMap<unknown, Row>([...rows], order);
  for (const [id, steps] of delivery) {
    for (const { what, key, hours } of steps) {
      if (what.type === 'get') next.set(id, { note: 'read', hours: rows.get(key)?.hours ?? -1n });
      else if (what.type === 'has') next.set(id, { note: rows.has(key) ? 'held' : 'not held', hours });
      else if (what.type === 'set') next.set(key, { note: 'set', hours });
      else next.delete(key);
    }
  }
  return next;
}

/** A stream of choices, the same every run. */
function choices(seed: number) {
  let state = seed;
  const below = (n: number): number => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return Math.floor((state / 2 ** 32) * n);
  };
  return { below, one: <T>(of: readonly T[]): T => of[below(of.length)]! };
}

describe('a partitioned source.load held to its piece', () => {
  for (const keys of KEYS) {
    const order = compareFor(keys.type) as (a: unknown, b: unknown) => number;
    const cutOrder = compareFor(keys.cutType) as (a: unknown, b: unknown) => number;
    const cutOf = keys.cut as (key: unknown) => unknown;
    const rowsType = DictType(keys.type, RowType);
    const same = equalFor(rowsType) as (a: unknown, b: unknown) => boolean;
    const print = printFor(rowsType) as (rows: unknown) => string;

    /** Whether a key is outside the rows a piece is given. */
    const outside = ({ delivery, rows }: Piece, key: unknown): boolean => {
      const held = new SortedSet([...delivery.keys(), ...rows.keys()].map(cutOf), cutOrder);
      const cuts = [...held];
      return cuts.length === 0 || cutOrder(cutOf(key), cuts[0]) < 0 || cutOrder(cutOf(key), cuts.at(-1)) > 0;
    };

    it(`cut by ${keys.name}: the rows of a run whole, or a refusal, however it is cut`, () => {
      const { program, compositeKey } = loadOf(keys);
      const run = ({ delivery, rows }: Piece): SortedMap<unknown, Row> => {
        const given = new SortedMap([...rows].map(([key, row]) => [variant('erp', key), row] as const), compareFor(compositeKey) as (a: unknown, b: unknown) => number);
        const out = new SortedMap<unknown, Row>([], order);
        program(delivery, given, (key, row) => { out.set(key.value, row); return null; });
        return out;
      };
      const { below, one } = choices(2058);
      const seen = { whole: 0, pieces: 0, refused: 0 };
      for (let round = 0; round < 400; round++) {
        const some_ = (n: number): unknown[] => keys.keys.filter(() => below(6) < n);
        const rows = new SortedMap<unknown, Row>(some_(below(7)).map((key) => [key, { note: 'old', hours: BigInt(below(9)) }]), order);
        const delivery = new SortedMap<unknown, readonly Step[]>(some_(below(7)).map((id) => [id,
          Array.from({ length: 1 + below(2) }, () => ({ what: one(WHATS), key: below(3) > 0 ? id : one(keys.keys), hours: BigInt(below(9)) }))]), order);
        const whole: Piece = { delivery, rows };
        const right = modelled(order, whole);
        const cuts = [...new SortedSet([...delivery.keys(), ...rows.keys()].map(cutOf), cutOrder)];

        // Every way to cut it: each group after the first starts a piece, or does not.
        for (let mask = 0; mask < 2 ** Math.max(0, cuts.length - 1); mask++) {
          const starts = cuts.filter((_, i) => i > 0 && (mask >> (i - 1)) % 2 === 1);
          const pieceOf = (key: unknown): number => starts.filter((start) => cutOrder(start, cutOf(key)) <= 0).length;
          const pieces: Piece[] = Array.from({ length: starts.length + 1 }, (_, n) => ({
            delivery: new SortedMap([...delivery].filter(([key]) => pieceOf(key) === n), order),
            rows: new SortedMap([...rows].filter(([key]) => pieceOf(key) === n), order),
          }));
          const told = (): string => `round ${round}, ${pieces.length} pieces from ${print(rows)}`;
          const merged = new SortedMap<unknown, Row>([], order);
          let refused = false;
          for (const piece of pieces) {
            const reached = [...piece.delivery].flatMap(([id, steps]) => steps.flatMap((step) => (step.what.type === 'get' || step.what.type === 'has' ? [step.key, id] : [step.key])));
            const beyond = reached.filter((key) => outside(piece, key));
            let given: SortedMap<unknown, Row>;
            try {
              given = run(piece);
            } catch (err) {
              assert.ok(beyond.length > 0, `${told()}: refused with no key outside: ${String(err)}`);
              assert.ok(String(err).includes(`of ${(printFor(keys.type) as (key: unknown) => string)(beyond[0])} is outside`), `${told()}: ${String(err)}`);
              assert.match(String(err), /e3\.recordComposite 'jobs': source\.load 'erp': (current\.get|current\.has|emit\.set|emit\.delete) of .*`partition`/);
              refused = true;
              continue;
            }
            assert.equal(beyond.length, 0, `${told()}: not refused`);
            for (const [key, row] of given) merged.set(key, row);
          }
          if (refused) { seen.refused++; continue; }
          assert.ok(same(merged, right), `${told()}: ${print(merged)}, and whole ${print(right)}`);
          if (pieces.length === 1) seen.whole++; else seen.pieces++;
        }
      }
      assert.ok(seen.whole > 50 && seen.pieces > 500 && seen.refused > 500, `runs that mean something: ${seen.whole} whole, ${seen.pieces} in pieces, ${seen.refused} refused`);
    });
  }

  it('reaches every key of a group it is given a row of, whole and in pieces', () => {
    const keys = KEYS[1]!;
    const { program, compositeKey } = loadOf(keys);
    // The last site's other row, past every row given, and the first's, before them.
    const delivery = new SortedMap<unknown, readonly Step[]>([
      [{ site: 'n', id: 2n }, [{ what: variant('set', null), key: { site: 'n', id: 1n }, hours: 1n }]],
      [{ site: 's', id: 1n }, [{ what: variant('get', null), key: { site: 's', id: 2n }, hours: 0n }, { what: variant('delete', null), key: { site: 's', id: 9n }, hours: 0n }]],
    ], compareFor(SiteKey) as (a: unknown, b: unknown) => number);
    const out: string[] = [];
    program(delivery, new SortedMap([], compareFor(compositeKey) as (a: unknown, b: unknown) => number), (key, row) => { out.push(`${printFor(SiteKey)(key.value as never)} ${printFor(RowType)(row)}`); return null; });
    assert.deepEqual(out, ['(site="n", id=1) (note="set", hours=1)', '(site="s", id=1) (note="read", hours=-1)']);
  });

  it('refuses every key of a load given no row', () => {
    const DeliveryType = SetType(StringType);
    const jobs = e3.recordComposite('jobs', RowType, {
      sources: (source) => ({ erp: source.load(StringType, DeliveryType, ($, _delivery, _current, emit) => { $(emit.set('a', { note: '', hours: 0n })); }, { partition: {} }) }),
    }) as unknown as RecordDef;
    const program = compiledProgram(sourceLoadPrimaryProgram(jobs, jobs.sources!['erp'] as RecordSourceLoadDef));
    const noRows = new SortedMap([], compareFor((jobs.type as DictType).key));
    const delivered = (...ids: string[]): SortedSet<string> => new SortedSet(ids, compareFor(StringType));
    assert.throws(() => program(delivered(), noRows, () => null), /source\.load 'erp': emit\.set of "a" is outside the rows it was given \(none\)/);
    assert.equal(program(delivered('a'), noRows, () => null), null);
  });
});

describe('a source.load\'s partition, as it is declared', () => {
  const load = (delivery: EastType, key: EastType, partition: { by?: string[] } | undefined) => () => e3.recordComposite('jobs', RowType, {
    sources: (source) => ({ erp: source.load(key, delivery, () => {}, partition === undefined ? {} : { partition }) }),
  });
  const Other = StructType({ site: StringType, line: StringType });

  it('takes a delivery cut as its source is, and any with no partition', () => {
    for (const declared of [
      load(DictType(StringType, RowType), StringType, {}), load(SetType(StringType), StringType, { by: [] }),
      load(DictType(Other, RowType), SiteKey, { by: ['site'] }), load(DictType(ZoneKey, RowType), ZoneKey, { by: ['site', 'place.zone'] }),
      load(DictType(IntegerType, RowType), StringType, undefined), load(ArrayType(RowType), StringType, undefined),
    ]) assert.doesNotThrow(declared);
  });

  it('refuses a delivery and a source with no common key, with `by` and without', () => {
    const none = /^Error: e3\.recordComposite 'jobs': source\.load 'erp': `partition` cuts the delivery and the source at the same keys, and they have no common key — the delivery is cut by \((.*)\) and the source by \((.*)\): /;
    for (const [delivery, key, by, cuts] of [
      [DictType(IntegerType, RowType), StringType, undefined, ['.Integer', '.String']],
      [SetType(IntegerType), StringType, [], ['.Integer', '.String']],
      [DictType(Other, RowType), SiteKey, undefined, undefined],
      [DictType(StructType({ site: IntegerType, id: IntegerType }), RowType), SiteKey, ['site'], ['.Integer', '.String']],
    ] as const) {
      const declared = load(delivery, key, by === undefined ? {} : { by: [...by] });
      assert.throws(declared, none);
      if (cuts !== undefined) assert.throws(declared, (err) => { assert.deepEqual(none.exec(String(err))!.slice(1), cuts); return true; });
    }
  });

  it('refuses a `by` that does not lead both keys, naming which', () => {
    assert.throws(load(DictType(SiteKey, RowType), SiteKey, { by: ['id'] }), /source\.load 'erp': the delivery: `by` \(id\) must name leading key fields in order — the key's fields are \(site, id\)/);
    assert.throws(load(DictType(StringType, RowType), SiteKey, { by: ['site'] }), /the delivery has a String key, which has no fields for `by` to name/);
    assert.throws(load(DictType(SiteKey, RowType), StringType, { by: ['site'] }), /the source has a String key, which has no fields for `by` to name/);
    assert.throws(load(DictType(ZoneKey, RowType), ZoneKey, { by: ['site', 'place.shelf'] }), /`by` path 'place\.shelf' reads 'shelf', which is not the first field of \(zone, shelf\)/);
  });
});
