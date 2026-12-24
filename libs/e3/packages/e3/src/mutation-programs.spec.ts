/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The three write forms and the one program each generates.
 *
 * What is asserted here is the DELTA — the program is only interesting for
 * what it emits — so every test runs the program as its unit does, an `edit`'s
 * two functions in turn, reads the `(key, op)` pairs off its emit, and sorts
 * them by the delta's key as the runner's RunSorter does. Three properties are
 * load-bearing and none is visible from the type: no key is emitted twice, but
 * for a total of a write that moves more of them than a program sums at once;
 * in the delta's canonical order every target's ops are one contiguous
 * ascending run, since variant cases compare by NAME; and an index entry whose
 * key MOVED is a delete plus an insert rather than an update, because
 * `{ik, k}` is the entry's identity.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ArrayType, DateTimeType, DictType, East, IntegerType, NullType, OptionType, PatchType, SetType, SortedMap, SortedSet, StringType, StructType, VariantType,
  compareFor, diffFor, equalFor, isVariant, parseFor, printFor, some, toEastTypeValue, variant, type EastType, type ValueTypeOf,
} from '@elaraai/east';
import { DELTA_CONFLICT, RecordSummaryOpType, editTypeOf, mutationDeltaType } from '@elaraai/e3-types';
import e3 from './index.js';
import { record } from './record.js';
import type { MutationBuilder, MutationDraft } from './record-builders.js';
import { buildMutationProgram, deltaTargets } from './record-programs.js';
import { at, compiledProgram, indexEntries } from './test-helpers.js';
import type { MutationDef, RecordDef, RecordIndexDef } from './types.js';

const RowType = StructType({ status: StringType, due: IntegerType, title: StringType });
const PlansType = DictType(StringType, RowType);
const StatusKeyType = StructType({ status: StringType, due: IntegerType });
const CountsType = DictType(StringType, IntegerType);
const FlagsType = SetType(StringType);

const plans = new SortedMap<string, { status: string; due: bigint; title: string }>([
  ['p1', { status: 'late', due: 3n, title: 'One' }],
  ['p2', { status: 'ok', due: 1n, title: 'Two' }],
], compareFor(StringType));
const counts = new SortedMap<string, bigint>([['a', 1n], ['b', 2n]], compareFor(StringType));
const flags = new SortedSet<string>(['x', 'y'], compareFor(StringType));

/** A record carrying `by_status` — one entry per row, with a covering title — and the mutations given. */
function indexedPlans<M extends Readonly<Record<string, MutationDraft>>>(mutations: (mutation: MutationBuilder<typeof PlansType>) => M) {
  return record('plans', PlansType, {
    initial: new Map(),
    indexes: (index) => ({
      by_status: index.key(
        East.function([StringType, RowType], StatusKeyType, ($, _k, v) => ({ status: v.status, due: v.due })),
        { value: East.function([StringType, RowType], StringType, ($, _k, v) => v.title) },
      ),
    }),
    mutations,
  });
}

/** A delta's key or op, as the variant it is: the target it is of, and what it carries. */
function partOf(part: unknown): variant {
  assert.ok(isVariant(part), 'a delta entry is a variant of its target');
  return part;
}

/** One entry a write's program emitted: the target it changes, its key there, and its op. */
interface Emitted {
  /** `primary`, an index's name, or the conflict. */
  readonly target: string;
  /** The key, as East prints it at the target's key type. */
  readonly key: string;
  /** The key's value. */
  readonly keyValue: unknown;
  /** The target's op — `insert`, `delete`, `update`, `add` — or a conflict's Null. */
  readonly op: unknown;
  /** What went stale, in words, for the conflict's entry. */
  readonly conflict?: string;
}

/** The delta a mutation's program writes for `state` and `args`: the `(key, op)` pairs it emits, sorted by the delta's
 *  key as the runner sorts them, none emitted twice. */
function emitted(rec: RecordDef, mut: MutationDef, state: ValueTypeOf<EastType>, args: ValueTypeOf<EastType>[]): Emitted[] {
  const out: [unknown, unknown][] = [];
  const run = compiledProgram(buildMutationProgram(rec, mut));
  run(state, ...args, (key: unknown, op: unknown) => {
    out.push([key, op]);
    return null;
  });
  const targets = deltaTargets(rec.type, Object.values(rec.indexes));
  const compare = compareFor(toEastTypeValue(mutationDeltaType(targets).key));
  out.sort(([a], [b]) => compare(a, b));
  for (let i = 1; i < out.length; i++) {
    assert.notEqual(compare(out[i - 1]![0], out[i]![0]), 0, 'no key is emitted twice');
  }
  const printers = new Map(targets.map((target) => [target.name, printFor(toEastTypeValue(target.keyType))]));
  printers.set(DELTA_CONFLICT, printFor(toEastTypeValue(StringType)));
  return out.map(([key, op]) => {
    const { type: target, value } = partOf(key);
    const print = printers.get(target);
    assert.ok(print !== undefined, `the delta's targets name '${target}'`);
    const conflict: string | undefined = target === DELTA_CONFLICT ? value : undefined;
    return { target, key: print(value), keyValue: value, op: partOf(op).value, ...(conflict !== undefined && { conflict }) };
  });
}

/** The conflict a delta names, if it names one: it sorts first. */
function conflictOf(out: Emitted[]): string | undefined {
  return out[0]?.conflict;
}

/** The delta's `(target, key)` / `(target, op-tag)` pairs, which is what the
 *  apply keys on — the payloads are asserted where they matter. */
function shape(out: Emitted[]): string[] {
  return out.map((entry) => `${entry.target}:${entry.key}=${partOf(entry.op).type}`);
}

describe('the mutation delta — targets and canonical order', () => {
  it('names the primary and every index, in the order their cases compare', () => {
    const rec = indexedPlans(() => ({}));
    assert.deepEqual(deltaTargets(rec.type, Object.values(rec.indexes)).map((t) => t.name),
      ['by_status', 'primary']);
  });

  it('writes every target\'s ops in one contiguous ascending run', () => {
    const rec = indexedPlans((mutation) => ({
      retitle: mutation.reduce(East.function([PlansType, StringType, StringType], PlansType, ($, state, id, title) => {
        const next = $.let(state.copy());
        const row = $.let(next.get(id));
        $(next.insertOrUpdate(id, { status: row.status, due: row.due, title }));
        return next;
      })),
    }));
    assert.deepEqual(shape(emitted(rec, rec.mutations.retitle, plans, ['p1', 'Renamed'])), [
      'by_status:(ik=(status="late", due=3), k="p1")=update',
      'primary:"p1"=update',
    ]);
  });
});

describe('the reduce form', () => {
  it('turns a whole-state replace into per-key ops', () => {
    const rec = record('counts', CountsType, {
      initial: new Map(),
      mutations: (mutation) => ({
        reset: mutation.reduce(East.function([CountsType], CountsType, ($) => {
          const next = $.let(new Map(), CountsType);
          $(next.insert('q', 42n));
          return next;
        })),
      }),
    });
    const reset = rec.mutations.reset;
    assert.deepEqual(shape(emitted(rec, reset, counts, [])),
      ['primary:"a"=delete', 'primary:"b"=delete', 'primary:"q"=insert']);
  });

  it('writes a Set record\'s delta too — the ops carry no value', () => {
    const rec = record('flags', FlagsType, {
      initial: new Set<string>(),
      mutations: (mutation) => ({
        raise: mutation.reduce(East.function([FlagsType, StringType], FlagsType, ($, state, flag) => {
          const next = $.let(state.copy());
          $(next.insert(flag));
          return next;
        })),
      }),
    });
    const raise = rec.mutations.raise;
    const out = emitted(rec, raise, flags, ['z']);
    assert.deepEqual(shape(out), ['primary:"z"=insert']);
    assert.equal(partOf(out[0]!.op).value, null);
  });
});

describe('the edit form', () => {
  it('types the capability from the record: the documented bodies, verbatim, with no casts', () => {
    // Two documented record examples, written as an author would — so they
    // keep compiling. `edit` is typed from `e3.mutation.editType(PlansType)`,
    // so `edit.set` checks the key and the whole row; a body that leaves a
    // field out does not build.
    const PlanType = StructType({
      title: StringType, owner: StringType, status: StringType,
      due: DateTimeType, resources: SetType(StringType),
    });
    const PlansType = DictType(StringType, PlanType);
    const StatusKeyType = StructType({ status: StringType, due: DateTimeType });

    const plans = e3.record('plans', PlansType, {
      initial: new Map(),
      indexes: (index) => ({
        by_status: index.key(
          East.function([StringType, PlanType], StatusKeyType, ($, k, v) => ({ status: v.status, due: v.due })),
          { value: East.function([StringType, PlanType], StringType, ($, k, v) => v.title) },
        ),
        by_resource: index.keys(East.function([StringType, PlanType], SetType(StringType), ($, k, v) => v.resources)),
      }),
      mutations: (mutation) => ({
        // `edit` is typed from the record: edit.set(key, row), edit.delete(key),
        // edit.update(key, patch) — each checked against the record's key and row.
        reschedule: mutation.edit(East.function([PlansType, StringType, DateTimeType, e3.mutation.editType(PlansType)], NullType,
          ($, state, id, due, edit) => {
            const plan = $.let(state.get(id));       // one segment decoded, not the record
            $(edit.set(id, { title: plan.title, owner: plan.owner, status: plan.status, due, resources: plan.resources }));
          })),
        patch: mutation.patch(),
      }),
    });

    const pkg = e3.package('planning', '1.0.0', plans);
    assert.deepEqual(Object.keys(pkg.records.plans!.indexes).sort(), ['by_resource', 'by_status']);

    // And the body does what it says: the row moves in by_status, and
    // by_resource — whose entry neither moved nor carries a value — is untouched.
    const row = { title: 'Pour', owner: 'ana', status: 'late', due: new Date('2026-10-01T00:00:00Z'), resources: new Set(['crane']) };
    const state = new SortedMap([['p1', row]], compareFor(StringType));
    assert.deepEqual(shape(emitted(pkg.records.plans!, plans.mutations.reschedule, state, ['p1', new Date('2026-11-01T00:00:00Z')])), [
      'by_status:(ik=(status="late", due=2026-10-01T00:00:00.000), k="p1")=delete',
      'by_status:(ik=(status="late", due=2026-11-01T00:00:00.000), k="p1")=insert',
      'primary:"p1"=update',
    ]);
  });

  const EditCounts = editTypeOf(CountsType);
  /** The counts record declaring one edit body, `write`: the record, and the mutation as `e3.record` built it. */
  const writing = (fn: unknown) => {
    const rec = record('counts', CountsType, { initial: new Map(), mutations: (mutation) => ({ write: mutation.edit(fn as never) }) });
    return { rec, write: rec.mutations.write };
  };

  it('resolves a set against the record: an update where it is held, an insert where it is not', () => {
    const { rec, write: write } = writing(East.function([CountsType, EditCounts], NullType, ($, _state, edit) => {
      $(edit.set('a', 10n));
      $(edit.set('z', 10n));
    }));
    assert.deepEqual(shape(emitted(rec, write, counts, [])), ['primary:"a"=update', 'primary:"z"=insert']);
  });

  it('folds an update after a set into the set value', () => {
    const { rec, write: write } = writing(East.function([CountsType, EditCounts], NullType, ($, _state, edit) => {
      $(edit.set('a', 10n));
      $(edit.update('a', variant('replace', { before: 10n, after: 11n })));
    }));
    const out = emitted(rec, write, counts, []);
    assert.deepEqual(shape(out), ['primary:"a"=update']);
    assert.deepEqual(partOf(partOf(out[0]!.op).value).value, { before: 1n, after: 11n }, 'one op against the state, not two');
  });

  it('composes an update after an update', () => {
    const { rec, write: write } = writing(East.function([CountsType, EditCounts], NullType, ($, _state, edit) => {
      $(edit.update('b', variant('replace', { before: 2n, after: 5n })));
      $(edit.update('b', variant('replace', { before: 5n, after: 7n })));
    }));
    const out = emitted(rec, write, counts, []);
    assert.deepEqual(partOf(partOf(out[0]!.op).value).value, { before: 2n, after: 7n });
  });

  it('writes a conflict naming the key for a delete or update of one the record does not hold', () => {
    const deleted = writing(East.function([CountsType, EditCounts], NullType, ($, _s, edit) => {
      $(edit.delete('zz'));
    }));
    assert.equal(conflictOf(emitted(deleted.rec, deleted.write, counts, [])), 'delete of "zz", which the record does not hold');
    const updated = writing(East.function([CountsType, EditCounts], NullType, ($, _s, edit) => {
      $(edit.update('zz', variant('replace', { before: 1n, after: 2n })));
    }));
    assert.equal(conflictOf(emitted(updated.rec, updated.write, counts, [])), 'update of "zz", which the record does not hold');
  });

  it('writes nothing for a key the body created and deleted again', () => {
    // The record never held `zz`, so creating and removing it changed nothing:
    // folded into a delete, the pair would be refused as a stale write that no
    // resubmission could ever get past.
    const { rec, write: churn } = writing(East.function([CountsType, EditCounts], NullType, ($, _state, edit) => {
      $(edit.set('zz', 10n));
      $(edit.delete('zz'));
    }));
    assert.deepEqual(shape(emitted(rec, churn, counts, [])), []);
  });

  it('deletes a held key the body set before deleting it', () => {
    const { rec, write: drop } = writing(East.function([CountsType, EditCounts], NullType, ($, _state, edit) => {
      $(edit.set('a', 10n));
      $(edit.delete('a'));
    }));
    assert.deepEqual(shape(emitted(rec, drop, counts, [])), ['primary:"a"=delete']);
  });

  /** One of a body's writes, as an argument says it. */
  const StepType = VariantType({
    delete: StringType, set: StructType({ key: StringType, value: IntegerType }), update: StructType({ key: StringType, before: IntegerType, after: IntegerType }),
  });
  /** A mutation that makes the writes it is given, in order. */
  const stepping = () => writing(East.function([CountsType, ArrayType(StepType), EditCounts], NullType, ($, _state, steps, edit) => {
    $.for(steps, ($, step) => {
      $.match(step, {
        delete: ($, key) => { $(edit.delete(key)); },
        set: ($, { key, value }) => { $(edit.set(key, value)); },
        update: ($, { key, before, after }) => { $(edit.update(key, variant('replace', { before, after }))); },
      });
    });
  }));
  const deleted = (key: string) => variant('delete', key);
  const set = (key: string, value: bigint) => variant('set', { key, value });
  const updated = (key: string, before: bigint, after: bigint) => variant('update', { key, before, after });

  it('takes a set in place of what the body did with the row before, and a second delete as the first', () => {
    const { rec, write } = stepping();
    const of = (...steps: unknown[]): string[] => shape(emitted(rec, write, counts, [steps]));
    assert.deepEqual(of(deleted('a'), set('a', 5n)), ['primary:"a"=update']);
    assert.deepEqual(of(deleted('a'), set('a', 1n)), [], 'back to the row held');
    assert.deepEqual(of(deleted('zz'), set('zz', 5n)), ['primary:"zz"=insert']);
    assert.deepEqual(of(deleted('a'), deleted('a')), ['primary:"a"=delete']);
  });

  it('leaves nothing of a row the record does not hold, set and deleted again: what the body does with it next stands as if it were the first', () => {
    const { rec, write } = stepping();
    const of = (...steps: unknown[]) => emitted(rec, write, counts, [[set('zz', 5n), deleted('zz'), ...steps]]);
    assert.deepEqual(shape(of(set('zz', 7n))), ['primary:"zz"=insert']);
    assert.equal(conflictOf(of(deleted('zz'))), 'delete of "zz", which the record does not hold');
    assert.equal(conflictOf(of(updated('zz', 5n, 6n))), 'update of "zz", which the record does not hold');
  });

  it('fails a body that updates a row it deleted, whatever it does with the row after', () => {
    const { rec, write } = stepping();
    for (const after of [[], [set('a', 5n)], [deleted('a')]]) {
      assert.throws(() => emitted(rec, write, counts, [[deleted('a'), updated('a', 1n, 2n), ...after]]),
        /update of "a", which this mutation already deleted/);
    }
  });

  it('fails a body whose patch does not fit what it had made of the row, naming the row, whatever comes after', () => {
    const unfit = (key: string) => new RegExp(`update of "${key}", whose patch does not fit what this mutation had made of the row: `);
    // After a set
    const { rec, write } = stepping();
    assert.throws(() => emitted(rec, write, counts, [[set('b', 5n), updated('b', 6n, 7n)]]), unfit('b'));
    // After a set and an update of it: the two updates made one first would have lost what the second was made against
    assert.throws(() => emitted(rec, write, counts, [[set('b', 5n), updated('b', 5n, 7n), updated('b', 8n, 9n)]]), unfit('b'));
    // And a set after it does not undo it
    assert.throws(() => emitted(rec, write, counts, [[set('b', 5n), updated('b', 6n, 7n), set('b', 9n)]]), unfit('b'));
    // After an update: the same element inserted twice
    const TagsType = DictType(StringType, SetType(StringType));
    const tags = record('tags', TagsType, {
      initial: new Map(),
      mutations: (mutation) => ({
        tag: mutation.edit(East.function([TagsType, editTypeOf(TagsType)], NullType, ($, _state, edit) => {
          const late = $.const(variant('patch', new Map([['late', variant('insert', null)]])), PatchType(SetType(StringType)));
          $(edit.update('p1', late));
          $(edit.update('p1', late));
        })),
      }),
    });
    assert.throws(() => emitted(tags, tags.mutations.tag, new SortedMap([['p1', new Set<string>()]], compareFor(StringType)), []), unfit('p1'));
  });

  it('writes the first stale row as the conflict, and no other; and fails a body that must fail, whichever row is stale', () => {
    const { rec, write } = stepping();
    const of = (...steps: unknown[]) => emitted(rec, write, counts, [steps]);
    // Two stale rows, the later in key order written first, and a row that is not, after them
    const two = of(deleted('y'), deleted('A'), set('z', 1n));
    assert.deepEqual(two.map(({ conflict }) => conflict), ['delete of "A", which the record does not hold'], 'one conflict, and nothing after it');
    // A row before the stale one is written by then, and the conflict sorts first
    const [refusal, ...written] = of(set('a', 9n), deleted('y'));
    assert.equal(refusal!.conflict, 'delete of "y", which the record does not hold');
    assert.deepEqual(shape(written), ['primary:"a"=update']);
    const failing = [deleted('b'), updated('b', 2n, 3n)];
    for (const stale of ['A', 'y']) {
      assert.throws(() => of(deleted(stale), ...failing), /update of "b", which this mutation already deleted/, `a stale row at "${stale}"`);
    }
  });

  it('comes to what the writes come to one after another, however many there are of a row', () => {
    const { rec, write } = stepping();
    /** What the writes so far come to for a row: none, where the body made it and deleted it again. */
    type Pending = { kind: 'set'; value: bigint } | { kind: 'delete' } | { kind: 'update'; before: bigint; after: bigint };
    let state = 0x3b9aca07;
    const below = (n: number): number => {
      state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
      return Math.floor((state / 2 ** 32) * n);
    };
    const seen = { ops: 0, conflicts: 0, refused: 0 };
    for (let round = 0; round < 600; round++) {
      const pending = new SortedMap<string, Pending>(undefined, compareFor(StringType));
      const refused = new SortedSet<string>(undefined, compareFor(StringType));
      const steps = Array.from({ length: 1 + below(24) }, () => {
        const key = ['a', 'b', 'y', 'z'][below(4)]!;
        const was = pending.get(key);
        const what = below(6);
        if (what === 0) {
          if (was?.kind === 'set' && !counts.has(key)) pending.delete(key);
          else pending.set(key, { kind: 'delete' });
          return deleted(key);
        }
        if (what <= 2) {
          const value = BigInt(below(5));
          pending.set(key, { kind: 'set', value });
          return set(key, value);
        }
        // An update of the row as the body has left it, or as the record holds it
        const before = was?.kind === 'set' ? was.value : was?.kind === 'update' ? was.after : counts.get(key) ?? 0n;
        const after = before + 1n;
        if (was?.kind === 'delete') refused.add(key);
        else if (was?.kind === 'set') pending.set(key, { kind: 'set', value: after });
        else pending.set(key, { kind: 'update', before: was?.kind === 'update' ? was.before : before, after });
        return updated(key, before, after);
      });

      const run = (): string[] => emitted(rec, write, counts, [steps]).map(({ keyValue, op, conflict }) => {
        if (conflict !== undefined) return conflict;
        const { type, value } = partOf(op);
        const patch = type === 'update' ? partOf(value).value as { before: bigint; after: bigint } : undefined;
        return `${keyValue as string} ${type} ${patch === undefined ? value : `${patch.before} ${patch.after}`}`;
      });
      const [failing] = refused;
      if (failing !== undefined) {
        assert.throws(run, (err) => String(err).includes(`update of "${failing}", which this mutation already deleted`));
        seen.refused++;
        continue;
      }

      const expected: string[] = [];
      let conflict: string | undefined;
      for (const [key, left] of pending) {
        const held = counts.get(key);
        if (held === undefined && left.kind !== 'set') conflict = `${left.kind} of "${key}", which the record does not hold`;
        else if (left.kind === 'delete') expected.push(`${key} delete ${held}`);
        else if (left.kind === 'update') expected.push(`${key} update ${left.before} ${left.after}`);
        else if (held === undefined) expected.push(`${key} insert ${left.value}`);
        else if (held !== left.value) expected.push(`${key} update ${held} ${left.value}`);
        if (conflict !== undefined) break;
      }
      assert.deepEqual(run(), conflict === undefined ? expected : [conflict, ...expected]);
      if (conflict === undefined) seen.ops++; else seen.conflicts++;
    }
    assert.ok(seen.ops > 50 && seen.conflicts > 50 && seen.refused > 50, `each happens: ${JSON.stringify(seen)}`);
  });

  it('writes a row as it was when it was set, and each row once, in key order, whatever order they were set in', () => {
    const ListsType = DictType(StringType, ArrayType(IntegerType));
    const rec = record('lists', ListsType, {
      initial: new Map(),
      mutations: (mutation) => ({
        write: mutation.edit(East.function([ListsType, editTypeOf(ListsType)], NullType, ($, _state, edit) => {
          const row = $.let([1n], ArrayType(IntegerType));
          $(edit.set('z', row));
          $(row.pushLast(2n));
          $(edit.set('a', row));
          $(row.pushLast(3n));
        })),
      }),
    });
    const order: unknown[] = [];
    compiledProgram(buildMutationProgram(rec, rec.mutations.write))(new SortedMap([], compareFor(StringType)), (key: unknown, op: unknown) => {
      order.push([partOf(key).value, [...partOf(partOf(op).value).value as bigint[]]]);
      return null;
    });
    assert.deepEqual(order, [['a', [1n, 2n]], ['z', [1n]]]);
  });

  it('refuses, at definition time, a body that is not (state, …args, edit) => Null', () => {
    assert.throws(() => writing(East.function([CountsType, StringType], NullType, ($) => { void $; })),
      /LAST parameter must be the edit capability/);
    assert.throws(() => writing(East.function([CountsType, EditCounts], CountsType, ($, state) => state)), /returns Null/);
    assert.throws(
      () => record('n', IntegerType, { initial: 0n, mutations: (mutation) => ({ scalar: mutation.edit(East.function([IntegerType], NullType, ($) => { void $; }) as never) }) }),
      /needs a Dict or Set record/);
  });
});

describe('the patch form', () => {
  const rec = record('counts', CountsType, {
    initial: new Map(),
    mutations: (mutation) => ({
      patch: mutation.patch(),
    }),
  });
  const patch = rec.mutations.patch;

  it('takes one argument, the state\'s patch type, and is named patch', () => {
    assert.equal(patch.name, 'patch');
    assert.equal(patch.form, 'patch');
    assert.equal(patch.argTypes.length, 1);
    assert.equal(patch.body, undefined, 'there is no author body to ship');
  });

  it('carries a patch arm through as the primary ops', () => {
    const ops = new SortedMap<string, unknown>([['c', variant('insert', 3n)]], compareFor(StringType));
    assert.deepEqual(shape(emitted(rec, patch, counts, [variant('patch', ops)])), ['primary:"c"=insert']);
  });

  it('turns a replace arm into the ops that differ, after checking its before', () => {
    const after = new SortedMap<string, bigint>([['a', 1n], ['c', 3n]], compareFor(StringType));
    assert.deepEqual(shape(emitted(rec, patch, counts, [variant('replace', { before: counts, after })])),
      ['primary:"b"=delete', 'primary:"c"=insert']);
    assert.equal(conflictOf(emitted(rec, patch, counts, [variant('replace', {
      before: new SortedMap<string, bigint>([['a', 99n]], compareFor(StringType)),
      after,
    })])), 'the patch replaces a state the record no longer holds');
  });
});

describe('index maintenance inside the delta', () => {
  const EditPlans = editTypeOf(PlansType);

  it('moves an entry as a delete plus an insert when its index key changes', () => {
    const rec = indexedPlans((mutation) => ({
      move: mutation.edit(East.function([PlansType, EditPlans], NullType, ($, state, edit) => {
        const row = $.let(state.get('p1'));
        $(edit.set('p1', { status: 'ok', due: row.due, title: row.title }));
      })),
    }));
    assert.deepEqual(shape(emitted(rec, rec.mutations.move, plans, [])), [
      'by_status:(ik=(status="late", due=3), k="p1")=delete',
      'by_status:(ik=(status="ok", due=3), k="p1")=insert',
      'primary:"p1"=update',
    ]);
  });

  it('updates an entry in place when only the covering projection changes', () => {
    const rec = indexedPlans((mutation) => ({
      retitle: mutation.edit(East.function([PlansType, EditPlans], NullType, ($, state, edit) => {
        const row = $.let(state.get('p2'));
        $(edit.set('p2', { status: row.status, due: row.due, title: 'Renamed' }));
      })),
    }));
    assert.deepEqual(shape(emitted(rec, rec.mutations.retitle, plans, [])), [
      'by_status:(ik=(status="ok", due=1), k="p2")=update',
      'primary:"p2"=update',
    ]);
  });

  it('writes a stale update as a conflict naming the key', () => {
    // An indexed record applies the patch itself, to learn where the row's
    // entries move. A row that no longer matches the patch is a stale write
    // here exactly as it is where the engine applies an unindexed record's
    // patch: a caller re-reads and resubmits a conflict, but gives up on a
    // failed program.
    const stale = new SortedMap<string, unknown>([['p1', variant('update', variant('patch', {
      status: variant('unchanged', null),
      due: variant('unchanged', null),
      title: variant('replace', { before: 'Not the title', after: 'Renamed' }),
    }))]], compareFor(StringType));
    const rec = indexedPlans((mutation) => ({ patch: mutation.patch() }));
    assert.equal(conflictOf(emitted(rec, rec.mutations.patch, plans, [variant('patch', stale)])),
      'update of "p1", whose row no longer matches the patch');
  });

  it('leaves the index alone when neither its key nor its projection moved', () => {
    const rec2 = record('plans', PlansType, {
      initial: new Map(),
      indexes: (index) => ({
        by_status: index.key(East.function([StringType, RowType], StatusKeyType, ($, _k, v) => ({ status: v.status, due: v.due }))),
      }),
      mutations: (mutation) => ({
        retitle: mutation.edit(East.function([PlansType, editTypeOf(PlansType)], NullType, ($, state, edit) => {
          const row = $.let(state.get('p2'));
          $(edit.set('p2', { status: row.status, due: row.due, title: 'Renamed' }));
        })),
      }),
    });
    assert.deepEqual(shape(emitted(rec2, rec2.mutations.retitle, plans, [])), ['primary:"p2"=update']);
  });

  it('carries a multi-valued index\'s entries one per element of the returned set', () => {
    const TagRowType = StructType({ tags: SetType(StringType) });
    const TaggedType = DictType(StringType, TagRowType);
    const rec2 = record('tagged', TaggedType, {
      initial: new Map(),
      indexes: (index) => ({
        by_tag: index.keys(East.function([StringType, TagRowType], SetType(StringType), ($, _k, v) => v.tags)),
      }),
      mutations: (mutation) => ({
        retag: mutation.edit(East.function([TaggedType, editTypeOf(TaggedType)], NullType, ($, _s, edit) => {
          $(edit.set('t1', { tags: new Set(['b', 'c']) }));
        })),
      }),
    });
    const retag = rec2.mutations.retag;
    const state = new SortedMap<string, { tags: Set<string> }>([
      ['t1', { tags: new Set(['a', 'b']) }],
    ], compareFor(StringType));
    assert.deepEqual(shape(emitted(rec2, retag, state, [])), [
      'by_tag:(ik="a", k="t1")=delete',
      'by_tag:(ik="c", k="t1")=insert',
      'primary:"t1"=update',
    ]);
  });
});

describe('an index declared by its fields, and a write that leaves some of them as they were (#2100)', () => {
  const EventRow = StructType({
    status: StringType, team: StringType, press: StringType, tags: SetType(StringType), start: OptionType(DateTimeType), end: DateTimeType, note: StringType,
  });
  const EventsType = DictType(StringType, EventRow);
  type Event = ValueTypeOf<typeof EventRow>;
  const rec = record('events', EventsType, {
    initial: new Map(),
    indexes: (index) => ({
      by_status: index.on(['status']),
      by_tag: index.on(['tags', 'team']),
      running: index.interval({ on: ['team'], from: 'start', to: 'end' }),
      // Declared by one field twice: the field its events end at leads it, and one is both ends of an event
      ending: index.interval({ on: ['end'], from: 'start', to: 'end' }),
      ended: index.interval({ from: 'end', to: 'end' }),
      press_months: index.summary({ on: ['status'], key: 'press', from: 'start', to: 'end', tile: 'month' }),
      months: index.totals({ on: ['team'], from: 'start', to: 'end', tile: 'month' }),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
  });
  /** The fields each index of entries is declared by. */
  const reads: Readonly<Record<string, readonly string[]>> = {
    by_status: ['status'], by_tag: ['tags', 'team'], running: ['team', 'start', 'end'], ending: ['start', 'end'], ended: ['end'],
  };

  const held: Event = {
    status: 'late', team: 'red', press: 'P-1', tags: new Set(['a', 'b']), start: some(at('2026-09-30T06:00:00.000')), end: at('2026-10-02T06:00:00.000'), note: 'was',
  };
  const moved: Event = {
    status: 'ok', team: 'blue', press: 'P-2', tags: new Set(['b', 'c']), start: some(at('2026-08-30T06:00:00.000')), end: at('2026-10-09T06:00:00.000'), note: 'is',
  };
  const fields = Object.keys(EventRow.fields) as (keyof Event)[];
  /** A row for every choice of fields: its key, the fields a write moves, and the row it leaves. */
  const rows = Array.from({ length: 2 ** fields.length }, (_, choice) => {
    const moves = fields.filter((_, place) => (choice >> place) % 2 === 1);
    const left: Event = { ...held, ...Object.fromEntries(moves.map((field) => [field, moved[field]])) };
    return { key: `e${choice.toString(2).padStart(fields.length, '0')}`, moves, left };
  });
  const state = (rowOf: (row: (typeof rows)[number]) => Event) => new SortedMap(rows.map((row) => [row.key, rowOf(row)] as const), compareFor(StringType));
  const before = state(() => held);
  const after = state(({ left }) => left);

  /** What a write changes of an index: each entry it deletes or inserts, or each total's `add`. */
  const written = (out: Emitted[], index: RecordIndexDef): string[] => out
    .filter(({ target }) => target === index.name)
    .map(({ key, op }) => `${key} ${index.summary === undefined ? partOf(op).type : printFor(RecordSummaryOpType)(op as never)}`)
    .sort();
  /** The same, as the index's build gives it: what it files of the rows before the write, and after it. */
  const rebuilt = (index: RecordIndexDef): string[] => {
    const print = printFor(toEastTypeValue(StructType({ ik: index.keyType, k: index.summary === undefined ? StringType : NullType })));
    const [was, is] = [before, after].map((of) => indexEntries(rec.type, index, of).map(([entry, value]) => [print(entry), value] as const));
    if (index.summary === undefined) {
      const [gone, come] = [new Set(was!.map(([key]) => key)), new Set(is!.map(([key]) => key))];
      return [...[...gone].filter((key) => !come.has(key)).map((key) => `${key} delete`), ...[...come].filter((key) => !gone.has(key)).map((key) => `${key} insert`)].sort();
    }
    const sums = new Map<string, { count: bigint; ms: bigint }>();
    for (const [sign, given] of [[-1n, was!], [1n, is!]] as const) {
      for (const [key, value] of given) {
        const { count, ms } = value as { count: bigint; ms: bigint };
        const sum = sums.get(key) ?? { count: 0n, ms: 0n };
        sums.set(key, { count: sum.count + sign * count, ms: sum.ms + sign * ms });
      }
    }
    return [...sums].filter(([, { count, ms }]) => count !== 0n || ms !== 0n).map(([key, sum]) => `${key} ${printFor(RecordSummaryOpType)(variant('add', sum))}`).sort();
  };

  /** Holds every index, as a write of the rows by these patches leaves it, to its rebuild. */
  const assertRebuilt = (patchOf: (row: (typeof rows)[number]) => unknown): Emitted[] => {
    const ops = new SortedMap<string, unknown>(rows.map((row) => [row.key, variant('update', patchOf(row))] as const), compareFor(StringType));
    const out = emitted(rec, rec.mutations.patch, before, [variant('patch', ops)]);
    assert.equal(conflictOf(out), undefined);
    for (const index of Object.values<RecordIndexDef>(rec.indexes)) {
      const expected = rebuilt(index);
      assert.ok(expected.length > 0, `the write changes ${index.name}`);
      assert.deepEqual(written(out, index), expected, index.name);
    }
    return out;
  };

  it('changes each index as its rebuild does, whichever fields a row\'s patch changes, and nothing of one that reads none of them', () => {
    const diff = diffFor(EventRow);
    const out = assertRebuilt(({ left }) => diff(held, left));
    for (const [name, fields] of Object.entries(reads)) {
      const changed = new Set(out.filter(({ target }) => target === name).map(({ keyValue }) => (keyValue as { k: string }).k));
      assert.deepEqual([...changed].sort(), rows.filter(({ moves }) => moves.some((field) => fields.includes(field))).map(({ key }) => key).sort(), name);
    }
  });

  it('takes a row replaced, or a field replaced, as a change of it, however little it changes', () => {
    assertRebuilt(({ left }) => variant('replace', { before: held, after: left }));
    assertRebuilt(({ moves }) => variant('patch', Object.fromEntries(fields.map((field) =>
      [field, moves.includes(field) ? variant('replace', { before: held[field], after: moved[field] }) : variant('unchanged', null)]))));
    // Every field of every row, most of them by what they already were
    assertRebuilt(({ left }) => variant('patch', Object.fromEntries(fields.map((field) => [field, variant('replace', { before: held[field], after: left[field] })]))));
  });
});

describe('a write that moves more of a summary\'s totals than a program sums at once (#2100)', () => {
  const ShiftRow = StructType({ press: StringType, start: DateTimeType, end: DateTimeType });
  const ShiftsType = DictType(StringType, ShiftRow);
  const PressesType = ArrayType(StringType);
  const rec = record('shifts', ShiftsType, {
    initial: new Map(),
    indexes: (index) => ({ press_months: index.summary({ key: 'press', from: 'start', to: 'end', tile: 'month' }) }),
    mutations: (mutation) => ({
      // A shift of eight months on each press named, in the order they are named
      add: mutation.edit(East.function([ShiftsType, PressesType, editTypeOf(ShiftsType)], NullType, ($, _state, presses, edit) => {
        const start = $.const(new Date('2026-01-15T00:00:00.000Z'), DateTimeType);
        const end = $.const(new Date('2026-08-15T00:00:00.000Z'), DateTimeType);
        $.for(presses, ($, press, n) => { $(edit.set(East.str`s${n.add(100_000n)}`, { press, start, end })); });
      })),
    }),
  });
  /** The most totals a program sums at once, the months a shift covers, and a quarter more presses than fill the table between them. */
  const [HELD, MONTHS, PRESSES] = [16_384, 8, 2_560];
  const add = compiledProgram(buildMutationProgram(rec, rec.mutations.add));

  /** How many times a write of so many shifts on each press gives a total, each total coming to that many shifts. */
  function given(shifts: number): number {
    const sums = new SortedMap<unknown, bigint>(undefined, compareFor(toEastTypeValue(mutationDeltaType(deltaTargets(rec.type, Object.values(rec.indexes))).key)));
    let times = 0;
    const presses = Array.from({ length: PRESSES * shifts }, (_, n) => `p${Math.floor(n / shifts)}`);
    add(new SortedMap([], compareFor(StringType)), presses, (key: unknown, op: unknown) => {
      if (partOf(key).type !== 'press_months') return null;
      times++;
      sums.set(key, (sums.get(key) ?? 0n) + (partOf(partOf(op).value).value as { count: bigint }).count);
      return null;
    });
    assert.equal(sums.size, PRESSES * MONTHS);
    assert.ok([...sums.values()].every((count) => count === BigInt(shifts)), 'each total is every shift of its press');
    return times;
  }

  it('gives what each row moves as it comes, once a full table has made fewer than four moves one, and a table\'s worth at a time where it has made four', () => {
    // The table is full at the first shift of the press after those that hold as many totals as it does
    const summed = 3 * HELD + MONTHS;
    assert.equal(given(3), HELD + MONTHS + (PRESSES * MONTHS * 3 - summed));
    // The same program, run again, knows nothing of that write: each total once, but for those of the shift that filled the table
    assert.equal(given(4), PRESSES * MONTHS + MONTHS);
  });
});

describe('a series and a summary index inside the delta (#1433)', () => {
  const JobRow = StructType({ press: StringType, start: DateTimeType, end: DateTimeType });
  const JobsType = DictType(StringType, JobRow);
  const instant = (text: string) => {
    const read = parseFor(DateTimeType)(text);
    if (!read.success) throw new Error(`'${text}' is not an instant East reads`);
    return read.value;
  };
  const HOUR = 3_600_000n;

  it('moves an event that changes its level as a delete at the old level and an insert at the new, and the summary by what each month lost and gained', () => {
    const rec = record('jobs', JobsType, {
      initial: new Map(),
      indexes: (index) => ({
        jobs_by_press_week: index.flatSeries({ key: 'press', from: 'start', to: 'end', tile: 'week' }),
        jobs_by_press_month: index.summary({ key: 'press', from: 'start', to: 'end', tile: 'month' }),
      }),
      mutations: (mutation) => ({
        stretch: mutation.edit(East.function([JobsType, editTypeOf(JobsType)], NullType, ($, _state, edit) => {
          $(edit.set('W-1', { press: 'P-1', start: instant('2026-10-07T06:00:00.000'), end: instant('2026-11-16T06:00:00.000') }));
        })),
      }),
    });
    const stretch = rec.mutations.stretch;
    const { jobs_by_press_month: summary, jobs_by_press_week: series } = rec.indexes;
    // Eight hours on Wednesday 30 September, in the week of the 28th; then moved to 7 October and stretched to forty days.
    const state = new SortedMap([['W-1', { press: 'P-1', start: instant('2026-09-30T06:00:00.000'), end: instant('2026-09-30T14:00:00.000') }]],
      compareFor(StringType));
    const out = emitted(rec, stretch, state, []);
    const of = (target: string) => out.filter((entry) => entry.target === target)
      .map((entry) => ({ key: entry.keyValue, op: partOf(entry.op) }));

    // The series: its week entry deleted, a quarter entry inserted — forty days is past a month's 28, within a quarter's 90.
    const SeriesEntry = StructType({ ik: series.keyType, k: StringType });
    const moved = of(series.name);
    assert.deepEqual(moved.map(({ op }) => op.type).sort(), ['delete', 'insert'], 'one entry out, one in');
    const expected: Record<string, ValueTypeOf<typeof SeriesEntry>> = {
      delete: { ik: { on: {}, key: 'P-1', level: variant('week', null), tile: instant('2026-09-28T00:00:00.000') }, k: 'W-1' },
      insert: { ik: { on: {}, key: 'P-1', level: variant('quarter', null), tile: instant('2026-10-01T00:00:00.000') }, k: 'W-1' },
    };
    for (const { key, op } of moved) {
      assert.ok(equalFor(SeriesEntry)(key as never, expected[op.type]!), `the series' ${op.type}: ${printFor(SeriesEntry)(key as never)}`);
    }

    // The summary: September loses the job and its eight hours; October and November gain it, and the hours of each it covers.
    const SummaryEntry = StructType({ ik: summary.keyType, k: NullType });
    const totals = of(summary.name);
    const months: Array<[string, bigint, bigint]> = [
      ['2026-09-01T00:00:00.000', -1n, -8n * HOUR], ['2026-10-01T00:00:00.000', 1n, 594n * HOUR], ['2026-11-01T00:00:00.000', 1n, 366n * HOUR],
    ];
    assert.equal(totals.length, months.length, 'one change a month');
    totals.forEach(({ key, op }, i) => {
      const [month, count, ms] = months[i]!;
      assert.ok(equalFor(SummaryEntry)(key as never, { ik: { on: {}, key: 'P-1', tile: instant(month) }, k: null }), `the ${month} total`);
      assert.ok(equalFor(RecordSummaryOpType)(op as never, variant('add', { count, ms })), `${month}: ${printFor(RecordSummaryOpType)(op as never)}`);
    });
  });
});
