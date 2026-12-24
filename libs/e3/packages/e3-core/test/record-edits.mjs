/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/*
 * The edits and the loads release 1.0.147 made to its records, each program of
 * which was one function that held every row it wrote, made again by a later e3
 * (#2100): the package that declares them, as whichever SDK it is given takes
 * it, and the writes, with how each was answered.
 * `generate-record-writes-fixture.mjs` runs it with the release and keeps the
 * answers; `src/record-edits-over-release.spec.ts` runs it with this build,
 * over the package the release exported and over its own, and holds both to
 * them.
 *
 * An answer is one line: what a caller is told, and of a write that committed a
 * digest of every manifest its record's state names, so of every byte of its
 * rows and its indexes, and one of what its commit says it changed, as East
 * prints it, but for a total it moves by nothing: a program may leave one out,
 * or not.
 *
 * - `lists`: every list of one, two and three writes of a row, by one body, of
 *   a row the record holds and of one it does not. `some` is one in seventeen of
 *   them, for a runner too slow to start to make them all.
 * - `edited_…`: edits of many rows of a record, across it and together, some of
 *   them written two and three times, over every kind of row and of index, each
 *   as a plain record and as a composite one's.
 * - `loaded`: both kinds of load, each made by its changes and by writing its
 *   source anew, a delivery naming rows to set, to delete, to set and delete
 *   again and to leave as they are.
 *
 * Every row is worked out from its number, so each run makes the same ones.
 */

import { createHash } from 'node:crypto';
import { choice, fillRecord, idOf, indexesOf, recordsOf } from './record-writes.mjs';

const digest = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);

/**
 * What a body does to a row, a letter each. `A` and `B` are rows of the list's own, and `H` the row the record holds, or
 * would: `A`, `B` and `H` set it so, `d` deletes it, and `u` and `v` update it by the patch from `H` to `A` and from `A`
 * to `B`, which fit what came before them or do not.
 */
const LETTERS = ['A', 'B', 'H', 'd', 'u', 'v'];
const LISTS = [1, 2, 3].flatMap((length) => Array.from({ length: LETTERS.length ** length }, (_, n) =>
  Array.from({ length }, (_letter, at) => LETTERS[Math.floor(n / LETTERS.length ** at) % LETTERS.length]).join('')));
/** The lists `some` makes. */
const SOME = LISTS.filter((_, n) => n % 17 === 0);

/** How many rows a source is loaded with to be written anew: more than e3 makes by its changes. */
const MANY = 4_200;

/** The records that are edited: `record-writes.mjs`'s, by names of their own. */
const editedOf = (east) => recordsOf(east).map((record) => ({ ...record, name: `edited_${record.name}` }));

/**
 * The records these writes are made to, in the order they are made.
 *
 * @param east - The East to name them with
 * @returns Their names
 */
export function editedRecords(east) {
  return ['lists', 'some', ...editedOf(east).map(({ name }) => name), 'loaded'];
}

/** What an edit is told to do, in order: `Array<Step>`, over its record's keys and rows. */
const stepsType = ({ ArrayType, PatchType, StructType, VariantType }, key, row) => ArrayType(VariantType({
  delete: key, set: StructType({ key, row }), update: StructType({ key, patch: PatchType(row) }),
}));

/**
 * The package of the records.
 *
 * @param sdk - The `east` to build it with, and the `e3` SDK, as their packages export them
 * @param options - What each mutation and each load takes beside its body, such as the runner it runs on: the indexes
 *   are the same whatever it is, so that a state is
 * @returns The package, for the SDK to export
 */
export function editsPackage({ east, e3 }, options = {}) {
  const { ArrayType, DictType, East, NullType, StringType, StructType, VariantType } = east;
  const indexes = indexesOf(east);
  /** A mutation that does what it is told, in order. */
  const told = (state, key, row, edit) => East.function([state, stepsType(east, key, row), edit], NullType, ($, _state, steps, emit) => {
    $.for(steps, ($, step) => {
      $.match(step, {
        delete: ($, at) => { $(emit.delete(at)); },
        set: ($, to) => { $(emit.set(to.key, to.row)); },
        update: ($, by) => { $(emit.update(by.key, by.patch)); },
      });
    });
  });
  const plain = ({ name, kind, row }) => {
    const type = DictType(StringType, row);
    return e3.record(name, type, {
      initial: new Map(),
      indexes: indexes[kind](StringType, row),
      mutations: (mutation) => ({ edit: mutation.edit(told(type, StringType, row, e3.mutation.editType(type)), options) }),
    });
  };
  const composite = ({ name, kind, row, key }) => e3.recordComposite(name, row, {
    sources: (source) => ({ erp: source.load(StringType, row, () => {}), own: source.mutations(StringType), plan: source.mutations(StringType) }),
    indexes: indexes[kind](key, row),
    mutations: (mutation, { state, edit }) => ({
      edit: mutation.edit(told(state, VariantType({ own: StringType, plan: StringType }), row, edit), options),
    }),
  });
  const [jobs] = recordsOf(east);
  const loaded = e3.recordComposite('loaded', jobs.row, {
    sources: (source) => ({
      // Does to each row what its delivery says, in order: `keep` sets it to the row held
      erp: source.load(StringType, DictType(StringType, ArrayType(VariantType({ delete: NullType, keep: NullType, set: jobs.row }))),
        ($, delivery, current, emit) => {
          $.for(delivery, ($, steps, id) => {
            $.for(steps, ($, step) => {
              $.match(step, {
                delete: ($) => { $(emit.delete(id)); },
                keep: ($) => {
                  $.match(current.get(id), {
                    some: ($, row) => { $(emit.set(id, row)); },
                    none: () => {},
                  });
                },
                set: ($, row) => { $(emit.set(id, row)); },
              });
            });
          });
        }, options),
      snap: source.loadDiff(StringType, ArrayType(StructType({ id: StringType, row: jobs.row })), ($, listed, emit) => {
        $.for(listed, ($, { id, row }) => { $(emit(id, row)); });
      }, options),
    }),
    indexes: indexes.jobs(VariantType({ erp: StringType, snap: StringType }), jobs.row),
  });
  return e3.package('record_edits', '1.0.0',
    plain({ ...jobs, name: 'lists' }), plain({ ...jobs, name: 'some' }),
    ...editedOf(east).map((record) => (typeof record.filled === 'number' ? plain(record) : composite(record))), loaded);
}

/**
 * Fills one of the records, makes its writes, and says how each was answered.
 *
 * @param name - One of {@link editedRecords}'s, deployed in the workspace and empty
 * @param e3 - The e3 to write it with, as `record-writes.mjs`'s `writeRecord` takes it, its `core` with what makes and
 *   reads a load beside
 * @returns Each write's answer, by what it is
 */
export async function answersOf(name, e3) {
  const { east, core, storage, runner, repo, ws } = e3;
  const { ArrayType, DictType, NullType, SortedMap, StringType, StructType, VariantType, compareFor, diffFor, encodeBeast2For, printFor, variant } = east;
  const answers = {};

  /** Everything a record's state names of its rows and its indexes, but for the objects its indexes were built under. */
  const ofState = async (hash) => {
    const { primary, sources, indexes } = await core.readRecordState(storage, repo, hash);
    const named = (held) => [...held].map(([source, manifest]) => `${source} ${manifest}`).sort();
    return digest([primary, ...named(sources), ...[...indexes].flatMap(([index, held]) =>
      [...named(held.sources), held.merged.type === 'some' ? held.merged.value : ''].map((line) => `${index} ${line}`)).sort()].join('\n'));
  };
  /** What a commit says it changed, but for the totals it moves by nothing. */
  const ofDelta = async (hash) => {
    const { type, value } = await core.datasetRead(storage, repo, hash);
    const nothing = ({ value: op }) => op?.type === 'add' && op.value.count === 0n && op.value.ms === 0n;
    return digest(printFor(type)(new SortedMap([...value].filter(([, op]) => !nothing(op)), compareFor(type.value.key))));
  };
  const answered = async (what, answer) => {
    if (what in answers) throw new Error(`${name}: ${what} is made twice`);
    if (answer.kind === 'committed') {
      const [{ commit }] = await core.recordHistory(storage, repo, ws, name, { limit: 1 });
      answers[what] = `committed ${await ofState(answer.stateHash)} ${commit.delta.type === 'some' ? await ofDelta(commit.delta.value) : 'anew'}`;
    } else {
      // Of a program that failed, what its runner says is the error
      answers[what] = `${answer.kind} ${answer.detail ?? answer.message ?? /^Error: (.*)$/m.exec(answer.stderr)?.[1] ?? answer.stderr}`;
    }
  };
  const edit = async (what, key, row, steps) => {
    const args = [encodeBeast2For(stepsType(east, key, row))(steps)];
    await answered(what, await core.recordMutate(storage, runner, repo, ws, name, 'edit', args, { actor: 'cli:test', maxAttempts: 1 }));
  };

  if (name === 'lists' || name === 'some') {
    const lists = name === 'lists' ? LISTS : SOME;
    const [{ row, make }] = recordsOf(east);
    // A row for each list, of the even numbers, held; and one of the odd numbers after it, which is not
    await fillRecord({ name, row, key: StringType, make, filled: lists.length }, e3);
    for (const [holds, odd] of [['a row held', 0], ['a row not held', 1]]) {
      for (const [n, list] of lists.entries()) {
        const key = idOf(2 * n + odd);
        const [H, A, B] = [0, 1, 2].map((version) => make(2 * n, version));
        const step = {
          A: variant('set', { key, row: A }), B: variant('set', { key, row: B }), H: variant('set', { key, row: H }), d: variant('delete', key),
          u: variant('update', { key, patch: diffFor(row)(H, A) }), v: variant('update', { key, patch: diffFor(row)(A, B) }),
        };
        await edit(`${holds}: ${list}`, StringType, row, [...list].map((letter) => step[letter]));
      }
    }
    return answers;
  }

  if (name !== 'loaded') {
    const record = editedOf(east).find((each) => each.name === name);
    const { row, make, filled } = record;
    const composite = typeof filled !== 'number';
    const key = composite ? VariantType({ own: StringType, plan: StringType }) : StringType;
    const rows = composite ? filled.own : filled;
    const { held } = await fillRecord(record, e3);
    /** Writes to the rows numbered: each once, then one in three of them again, and one in three of those. */
    const writesTo = (numbers, version) => {
      const steps = [];
      let left = numbers;
      for (let round = 0; left.length > 0 && round < 3; round++) {
        for (const i of left) {
          const at = !composite ? idOf(i) : variant(choice(i, 60, version, 5) === 0 ? 'plan' : 'own', idOf(i));
          const was = held.get(at);
          const next = make(i, version + round);
          const what = was === undefined ? 1 : choice(i, 61 + round, version, 5);
          if (what === 0) { steps.push(variant('delete', at)); held.delete(at); continue; }
          if (what <= 2) steps.push(variant('set', { key: at, row: next }));
          else steps.push(variant('update', { key: at, patch: diffFor(row)(was, next) }));
          held.set(at, next);
        }
        left = left.filter((i) => choice(i, 70 + round, version, 3) === 0);
      }
      return steps;
    };
    // Across the record, a row in four and some it does not hold, in an order that is not theirs
    const across = Array.from({ length: rows / 4 }, (_, n) => (n * 7_919) % (rows / 4)).map((n) => 8 * n + (n % 5 === 0 ? 1 : 0));
    await edit('rows across it', key, row, writesTo(across, 1));
    await edit('rows together', key, row, writesTo(Array.from({ length: 600 }, (_, n) => rows + 599 - n), 4));
    await edit('a row', key, row, writesTo([10], 7));
    return answers;
  }

  const [{ row, make }] = recordsOf(east);
  const load = async (what, source, type, delivery) => {
    const hash = await core.datasetWrite(storage, repo, delivery, type);
    await answered(what, await core.recordLoad(storage, runner, repo, ws, name, source, hash, { actor: 'cli:test' }));
  };
  const deliveryType = DictType(StringType, ArrayType(VariantType({ delete: NullType, keep: NullType, set: row })));
  const deliveryOf = (numbers, stepsOf) => new SortedMap(numbers.map((i) => [idOf(i), stepsOf(i)]), compareFor(StringType));
  const set = (i, version) => variant('set', make(i, version));
  const [gone, keep] = [variant('delete', null), variant('keep', null)];
  /** What a delivery says of a row, one of the seven ways it can say it. */
  const said = (i, version) => [
    [set(i, version)], [gone], [keep], [set(i, version + 1), set(i, version)], [set(i, version), gone], [gone, set(i, version)], [gone, keep],
  ][choice(i, 80, version, 7)];
  await load('erp, every row of it', 'erp', deliveryType, deliveryOf(Array.from({ length: MANY + 600 }, (_, n) => 2 * n), (i) => [set(i, 0)]));
  await load('erp, some of its rows and some new', 'erp', deliveryType, deliveryOf(Array.from({ length: 160 }, (_, n) => 61 * n), (i) => said(i, 1)));
  await load('erp, most of its rows', 'erp', deliveryType, deliveryOf(Array.from({ length: MANY }, (_, n) => 2 * n + (n % 9 === 0 ? 1 : 0)), (i) => said(i, 3)));

  const listType = ArrayType(StructType({ id: StringType, row }));
  const listOf = (numbers, versionOf) => numbers.map((i) => ({ id: idOf(i), row: make(i, versionOf(i)) }));
  const shuffled = (count) => Array.from({ length: count }, (_, n) => (n * 7_919) % count);
  await load('snap, some rows', 'snap', listType, listOf(shuffled(1_500), () => 0));
  await load('snap, some of them changed, some gone and some new', 'snap', listType,
    listOf(shuffled(1_600).filter((i) => choice(i, 81, 0, 9) !== 0), (i) => (choice(i, 82, 0, 6) === 0 ? 1 : 0)));
  await load('snap, more than are made by their changes', 'snap', listType, listOf(shuffled(MANY), (i) => (choice(i, 83, 0, 4) === 0 ? 2 : 0)));
  return answers;
}
