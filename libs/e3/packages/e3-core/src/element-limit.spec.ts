/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A row longer than a row may be (`ELEMENT_MAX_BYTES`), and a change longer than
 * one, wherever e3 makes, keeps or gives out either (#2142).
 *
 * Whoever makes a longer row is refused by its key, and what was there stays as
 * it was. A change is no row: one of any length commits where the row it makes is
 * within the limit. A longer row stored before the limit stays, is copied beside
 * a change, and is made short or removed by one; whatever gives it out again as a
 * row is refused by its key.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  DictType, ELEMENT_MAX_BYTES, East, IntegerType, NullType, PatchType, SortedMap, StringType, StructType, VariantType,
  compareFor, diffFor, encodeBeast2For, equalFor, toEastTypeValue, variant, type EastType, type ValueTypeOf,
} from '@elaraai/east';
import e3, {
  type IndexBuilder, type MigrationBuilder, type MutationBuilder, type PackageDef, type RecordDef, type Runner, type SourceBuilder,
} from '@elaraai/e3';
import { indexCollectionType, type TreePath } from '@elaraai/e3-types';
import { datasetAdoptFile } from './dataset-adopt-file.js';
import { DatasetSegments } from './dataset-open.js';
import { functionCallUnkept } from './execution/functionCallUnkept.js';
import type { TaskRunner } from './execution/interfaces.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import { dataflowExecute } from './execution/local-orchestrator.js';
import { packageImport } from './package-files.js';
import { splicePrimaryManifest } from './record-composite.js';
import { SMALL_DELIVERY_MAX_ROWS, recordLoad, type RecordLoadOutcome } from './record-load.js';
import { plainState, writeRecordState } from './record-state.js';
import { verifyRecord } from './record-verify.js';
import { recordHistory, recordMutate, recordReindex, recordSystemCommit, resolveRecord, type MutationOutcome } from './records.js';
import { LocalStorage } from './storage/local/index.js';
import type { StorageBackend } from './storage/interfaces.js';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo, storeOfAnyLength, withEnv } from './test-helpers.js';
import { datasetWrite, workspaceGetDataset, workspaceSetDataset } from './trees.js';
import { InProcessUnitRunner } from './verify/sim-runner.js';
import { workspaceDeploy } from './workspace-files.js';
import { workspaceCreate } from './workspaces.js';

const MiB = 1024 * 1024;
/** The letters of a text whose row is longer than a row may be. */
const LONG = 66 * MiB;
/** The letters of a text whose row is within the limit, and whose replacing by as long a one is a change past it. */
const HALF = 40 * MiB;

const RowType = StructType({ note: StringType, text: StringType });
const RowsType = DictType(StringType, RowType);
type Row = ValueTypeOf<typeof RowType>;
type Rows = ValueTypeOf<typeof RowsType>;

/** What a row is to be: its note, and its text, one letter so many times over. What makes a long row is then a few bytes itself. */
const ItemType = StructType({ note: StringType, letter: StringType, length: IntegerType });
type Item = ValueTypeOf<typeof ItemType>;
/** A delivery of them, by their keys: one of no letters takes its row away. */
const DeliveryType = DictType(StringType, ItemType);

const EditType = e3.mutation.editType(RowsType);

const item = (letter: string, length: number, note = ''): Item => ({ note, letter, length: BigInt(length) });
const rowOf = ({ note, letter, length }: Item): Row => ({ note, text: letter.repeat(Number(length)) });
const rowsOf = (rows: Iterable<[string, Row]>): Rows => new SortedMap(rows, compareFor(StringType));
/** The rows beside the one a case is about, which is `b`. */
const FEW: readonly [string, Row][] = [['a', rowOf(item('a', 3))], ['c', rowOf(item('c', 3))]];

const sameRow = equalFor(RowType);
const field = (name: string) => variant('field', name);
const encodeText = encodeBeast2For(StringType);
const encodeItem = encodeBeast2For(ItemType);
const diffRows = diffFor(RowsType);
const encodePatch = encodeBeast2For(PatchType(RowsType));

/** The Saves of a record of rows: a row set, or changed, to what an item says; its note alone changed; a row removed; and a client's patch. */
function saves(mutation: MutationBuilder<typeof RowsType>) {
  return {
    set: mutation.edit(East.function([RowsType, StringType, ItemType, EditType], NullType, ($, _rows, id, item, edit) => {
      $(edit.set(id, { note: item.note, text: item.letter.repeat(item.length) }));
    })),
    update: mutation.edit(East.function([RowsType, StringType, ItemType, EditType], NullType, ($, rows, id, item, edit) => {
      const next = $.let({ note: item.note, text: item.letter.repeat(item.length) }, RowType);
      $(edit.update(id, East.diff(rows.get(id), next)));
    })),
    annotate: mutation.edit(East.function([RowsType, StringType, StringType, EditType], NullType, ($, rows, id, note, edit) => {
      const row = $.let(rows.get(id));
      $(edit.set(id, { note, text: row.text }));
    })),
    remove: mutation.edit(East.function([RowsType, StringType, EditType], NullType, ($, _rows, id, edit) => { $(edit.delete(id)); })),
    patch: mutation.patch(),
  };
}

/** A `source.load` that sets each row it is delivered to what its item says, and takes away one of no letters. */
function feed(source: SourceBuilder<typeof RowType>, partition = false) {
  return source.load(StringType, DeliveryType, ($, delivery, _current, emit) => {
    $.for(delivery, ($, item, id) => {
      $.if(item.length.equal(0n), ($) => { $(emit.delete(id)); })
        .else(($) => { $(emit.set(id, { note: item.note, text: item.letter.repeat(item.length) })); });
    });
  }, partition ? { partition: {} } : {});
}

/** An index whose entries carry the row whole. */
function carrying(index: IndexBuilder<typeof RowsType>) {
  return {
    by_note: index.key(East.function([StringType, RowType], StringType, (_$, _id, row) => row.note),
      { value: East.function([StringType, RowType], RowType, (_$, _id, row) => row) }),
  };
}

/** Holds what was said to name a longer row by its key, in the words every runner says it in. */
function namesLonger(said: string, key: string): void {
  const [, named] = /beast2: the element at key (.+?) holds \d+ bytes, more than the 67108864 one may/.exec(said) ?? [];
  assert.equal(named, key, said.slice(0, 2_000));
}

/** Holds a write to have failed at a longer row, named by its key. */
function refused(outcome: MutationOutcome | RecordLoadOutcome, key: string): void {
  assert.ok(outcome.kind === 'failed', outcome.kind);
  namesLonger(outcome.stderr, key);
}

function committed(outcome: MutationOutcome | RecordLoadOutcome): void {
  assert.equal(outcome.kind, 'committed', outcome.kind === 'failed' ? outcome.stderr.slice(0, 2_000) : outcome.kind);
}

/** A repository, and what a case does with it. */
class Bench {
  readonly repo = createTestRepo();
  readonly tempDir = createTempDir();
  readonly storage: StorageBackend = new LocalStorage(dirname(this.repo));
  readonly runner: TaskRunner;

  constructor(runnerOf: (repo: string) => TaskRunner) {
    this.runner = runnerOf(this.repo);
  }

  close(): void {
    removeTestRepo(this.repo);
    removeTempDir(this.tempDir);
  }

  /** Takes a package in. */
  async take(pkg: PackageDef<Record<string, unknown>>): Promise<void> {
    const zip = join(this.tempDir, `${pkg.name}-${pkg.version}.zip`);
    await e3.export(pkg, zip);
    await packageImport(this.storage, this.repo, zip);
  }

  /** Deploys a package it has taken in to a workspace, made where there is none. */
  async deploy(ws: string, pkg: string, version = '1.0.0'): Promise<void> {
    if (!(await this.storage.refs.workspaceList(this.repo)).includes(ws)) await workspaceCreate(this.storage, this.repo, ws);
    await workspaceDeploy(this.storage, this.repo, ws, pkg, version, { runner: this.runner });
  }

  /** What a dataset holds, by its hash and its versions. */
  ref(ws: string, path: string): ReturnType<StorageBackend['datasets']['read']> {
    return this.storage.datasets.read(this.repo, ws, path);
  }

  /** Holds a write to leave a dataset as it was. */
  async leaves(ws: string, path: string, write: () => Promise<void>): Promise<void> {
    const held = await this.ref(ws, path);
    await write();
    assert.deepEqual(await this.ref(ws, path), held, `${path} is as it was`);
  }

  async rows<K = string>(ws: string, path: TreePath): Promise<Map<K, Row>> {
    return await workspaceGetDataset(this.storage, this.repo, ws, path) as Map<K, Row>;
  }

  /** Saves by one of a record's mutations. */
  save(ws: string, record: string, mutation: string, args: Uint8Array[], on: StorageBackend = this.storage): Promise<MutationOutcome> {
    return recordMutate(on, this.runner, this.repo, ws, record, mutation, args, { actor: 'test:limit' });
  }

  /** Loads a delivery into a record's source. */
  async load(ws: string, record: string, source: string, delivery: Iterable<[string, Item]>): Promise<{ outcome: RecordLoadOutcome; pieces: number }> {
    let pieces = 1;
    const hash = await datasetWrite(this.storage, this.repo, new SortedMap(delivery, compareFor(StringType)), DeliveryType);
    const outcome = await recordLoad(this.storage, this.runner, this.repo, ws, record, source, hash, {
      actor: 'test:limit',
      onPartitionProgress: (progress) => { if (progress.phase === 'partition') pieces = Math.max(pieces, progress.total); },
    });
    return { outcome, pieces };
  }

  /** Points a record at a state, as a restore does. */
  restore(ws: string, record: string, state: string): Promise<MutationOutcome> {
    return recordSystemCommit(this.storage, this.runner, this.repo, ws, record, { name: '$restore', target: { state, applied: [] }, actor: 'test:limit' });
  }

  /** Whether a record's last commit keeps the change it made. */
  async keepsChange(ws: string, record: string): Promise<boolean> {
    return (await recordHistory(this.storage, this.repo, ws, record))[0]!.commit.delta.type === 'some';
  }

  /** Holds a record's indexes to be those a build of its rows gives. */
  async verified(ws: string, record: string): Promise<void> {
    const report = await verifyRecord(this.storage, this.repo, ws, record, { tier: 'equivalence' });
    assert.deepEqual(report.issues.map((issue) => issue.message), [], `${ws} ${record}`);
  }
}

const TEXTS = [field('records'), field('texts')];
const STOCK = [field('records'), field('stock')];
const INPUT_ROWS = [field('inputs'), field('rows')];

/** Every operation that makes a row: a task that returns its rows and one that emits them, a function, and the writes of a plain record and of a composite one. */
function madeRows(): PackageDef<Record<string, unknown>> {
  const runner: Runner = { runtime: 'east-c', platforms: [] };
  const length = e3.input('length', IntegerType, variant('value', 1n));
  const rows = e3.input('rows', RowsType, variant('value', rowsOf(FEW)));
  const returned = e3.task('returned', [length], East.function([IntegerType], RowsType, ($, length) => {
    const letter = $.const('b');
    const rows = $.let(new Map(), RowsType);
    $(rows.insert('a', { note: '', text: letter }));
    $(rows.insert('b', { note: '', text: letter.repeat(length) }));
    return rows;
  }), { runner });
  const emitted = e3.streamTask('emitted', { inputs: [length], output: e3.output.dict(StringType, RowType), runner }, ($, length, emit) => {
    const letter = $.const('b');
    $(emit('b', { note: '', text: letter.repeat(length) }));
    $(emit('a', { note: '', text: letter }));
  });
  const answered = e3.function('answered', East.function([IntegerType], RowsType, ($, length) => {
    const letter = $.const('b');
    const rows = $.let(new Map(), RowsType);
    $(rows.insert('b', { note: '', text: letter.repeat(length) }));
    return rows;
  }), { runner });
  const texts = e3.record('texts', RowsType, { initial: rowsOf(FEW), indexes: (index) => ({ by_note: index.on(['note']) }), mutations: saves });
  const stock = e3.recordComposite('stock', RowType, {
    sources: (source) => ({
      feed: feed(source),
      own: source.mutations(StringType),
      snap: source.loadDiff(StringType, DeliveryType, ($, delivery, emit) => {
        $.for(delivery, ($, item, id) => { $(emit(id, { note: item.note, text: item.letter.repeat(item.length) })); });
      }),
    }),
    initial: { own: new Map() },
    indexes: (index) => ({ by_note: index.on(['note']) }),
  });
  return e3.package('made', '1.0.0', rows, returned, emitted, answered, texts, stock);
}

/** The forms of a Save that sets a row. */
const FORMS = ['set', 'update', 'patch'] as const;

const MACHINES: readonly (readonly [name: string, runnerOf: (repo: string) => TaskRunner])[] = [
  ['on a machine', (repo) => new LocalTaskRunner(repo)],
  ['with files in memory', (repo) => new InProcessUnitRunner({ repo })],
];

for (const [name, runnerOf] of MACHINES) {
  describe(`a longer row and a longer change, made ${name}`, () => {
    const ws = 'main';
    let bench: Bench;
    before(async () => {
      bench = new Bench(runnerOf);
      await bench.take(madeRows());
      await bench.deploy(ws, 'made');
    });
    after(() => bench.close());

    /** Sets row `b` by one form of Save. */
    async function set(form: typeof FORMS[number], to: Item, on?: StorageBackend): Promise<MutationOutcome> {
      if (form !== 'patch') return bench.save(ws, 'texts', form, [encodeText('b'), encodeItem(to)], on);
      const held = await bench.rows(ws, TEXTS);
      return bench.save(ws, 'texts', 'patch', [encodePatch(diffRows(held, rowsOf([...held, ['b', rowOf(to)]])))], on);
    }

    it('refuses a task that returns or emits a longer row, by its key, its output as it was', async () => {
      const length = [field('inputs'), field('length')];
      for (const task of ['returned', 'emitted']) {
        const run = async () => {
          const { tasks } = await dataflowExecute(bench.storage, bench.repo, ws, { runner: bench.runner, filter: task });
          return tasks.find((ran) => ran.name === task)!;
        };
        await workspaceSetDataset(bench.storage, bench.repo, ws, length, 1n, IntegerType);
        const short = await run();
        assert.equal(short.state, 'success', `${task}: ${short.error}`);
        const output = (await bench.storage.datasets.list(bench.repo, ws)).find((path) => path.includes(task))!;
        await workspaceSetDataset(bench.storage, bench.repo, ws, length, BigInt(LONG), IntegerType);
        await bench.leaves(ws, output, async () => {
          const long = await run();
          assert.equal(long.state, 'failed', `${task}: ${long.error}`);
          namesLonger(long.error ?? '', '"b"');
        });
      }
    });

    it('refuses a dataset set with a longer row, by its key, the dataset as it was', async () => {
      const longer = rowsOf([...FEW, ['b', rowOf(item('b', LONG))]]);
      await bench.leaves(ws, 'inputs/rows', async () => {
        await assert.rejects(workspaceSetDataset(bench.storage, bench.repo, ws, INPUT_ROWS, longer, RowsType), (err: Error) => {
          namesLonger(err.message, '"b"');
          return true;
        });
      });
    });

    it('refuses a function\'s result with a longer row, by its key', async () => {
      const call = (length: number) => functionCallUnkept(bench.storage, bench.runner, bench.repo, ws, 'answered',
        { args: [variant('value', encodeBeast2For(IntegerType)(BigInt(length)))], drafts: [] },
        { limits: { timeoutMs: 600_000, maxResultBytes: 64 * MiB, maxLogBytes: 64 * 1024 } });
      const short = await call(HALF);
      assert.equal(short.outcome.type, 'success', short.stderr);
      const long = await call(LONG);
      assert.equal(long.outcome.type, 'failed', long.stderr);
      namesLonger(long.stderr, '"b"');
    });

    it('refuses a Save that makes a longer row, by its key, whatever its form, and the record is as it was', async () => {
      committed(await set('set', item('b', 1)));
      for (const form of FORMS) await bench.leaves(ws, 'records/texts', async () => refused(await set(form, item('b', LONG)), '"b"'));
    });

    it('refuses a load that makes a longer row, by its key, and the record is as it was', async () => {
      for (const source of ['feed', 'snap']) {
        await bench.leaves(ws, 'records/stock', async () => {
          refused((await bench.load(ws, 'stock', source, [['a', item('a', 1)], ['b', item('b', LONG)]])).outcome, `.${source} "b"`);
        });
      }
    });

    it('commits a Save whose change is longer than a row may be, and keeps the change: whatever its form, alone and after a lost race', async () => {
      assert.ok(HALF < ELEMENT_MAX_BYTES && 2 * HALF > ELEMENT_MAX_BYTES, 'each row is within the limit, and a change from one to the other is past it');
      committed(await set('set', item('v', HALF)));
      const letters = [...'defghi'];
      for (const form of FORMS) {
        for (const lost of [false, true]) {
          const letter = letters.shift()!;
          let writes = 0;
          // Another writer's Save of a row beside it lands just before this one's first write
          const datasets = Object.create(bench.storage.datasets, {
            writeIf: {
              value: async (...args: Parameters<StorageBackend['datasets']['writeIf']>) => {
                if (++writes === 1 && lost) committed(await bench.save(ws, 'texts', 'set', [encodeText('c'), encodeItem(item(letter, 5))]));
                return bench.storage.datasets.writeIf(...args);
              },
            },
          }) as StorageBackend['datasets'];
          const said = `${form}${lost ? ', after a lost race' : ''}`;
          committed(await set(form, item(letter, HALF), Object.create(bench.storage, { datasets: { value: datasets } }) as StorageBackend));
          assert.equal(writes, lost ? 2 : 1, said);
          assert.equal(await bench.keepsChange(ws, 'texts'), true, `${said}: its commit keeps the change`);
          const rows = await bench.rows(ws, TEXTS);
          assert.ok(sameRow(rows.get('b')!, rowOf(item(letter, HALF))), `${said}: the row is what the Save made it`);
          if (lost) assert.ok(sameRow(rows.get('c')!, rowOf(item(letter, 5))), `${said}: and the other writer's is what it made`);
        }
      }
      await bench.verified(ws, 'texts');
    });

    it('commits a Save whose change another process made: the cache answers its program, and a launch of its own applies what that emitted', async () => {
      for (const letter of ['v', 'w', 'v']) committed(await set('set', item(letter, HALF)));
      let launches = 0;
      const counted = new Proxy(bench.runner, {
        get(target, key): unknown {
          if (key === 'executeMutation') launches++;
          const member: unknown = Reflect.get(target, key, target);
          return typeof member === 'function' ? (member as (...args: unknown[]) => unknown).bind(target) : member;
        },
      });
      committed(await recordMutate(new LocalStorage(dirname(bench.repo)), counted, bench.repo, ws, 'texts', 'set',
        [encodeText('b'), encodeItem(item('w', HALF))], { actor: 'test:limit' }));
      assert.equal(launches, 2, 'its program\'s, and the one that applies the change');
      assert.equal(await bench.keepsChange(ws, 'texts'), true);
      assert.ok(sameRow((await bench.rows(ws, TEXTS)).get('b')!, rowOf(item('w', HALF))));
      await bench.verified(ws, 'texts');
    });

    it('commits a load whose change is longer than a row may be, and a source.load\'s commit keeps the change', async () => {
      for (const source of ['feed', 'snap']) {
        for (const letter of ['v', 'w']) {
          committed((await bench.load(ws, 'stock', source, [['a', item('a', 1)], ['b', item(letter, HALF)]])).outcome);
          assert.equal(await bench.keepsChange(ws, 'stock'), source === 'feed', source);
          const [, row] = [...await bench.rows<{ type: string; value: string }>(ws, STOCK)].find(([key]) => key.type === source && key.value === 'b')!;
          assert.ok(sameRow(row, rowOf(item(letter, HALF))), source);
        }
      }
      await bench.verified(ws, 'stock');
    });
  });
}

describe('a longer row in a dataset set from a file', () => {
  it('is refused by its key, the dataset as it was', async () => {
    const bench = new Bench((repo) => new LocalTaskRunner(repo));
    try {
      await bench.take(madeRows());
      await bench.deploy('main', 'made');
      // Encoded whole, it is one segment, which is read; the row is what is refused
      const file = join(bench.tempDir, 'rows.beast2');
      writeFileSync(file, encodeBeast2For(RowsType)(rowsOf([...FEW, ['b', rowOf(item('b', LONG))]])));
      await bench.leaves('main', 'inputs/rows', async () => {
        await assert.rejects(datasetAdoptFile(bench.storage, bench.repo, 'main', INPUT_ROWS, file, { runner: bench.runner }), (err: Error) => {
          namesLonger(err.message, '"b"');
          return true;
        });
      });
    } finally {
      bench.close();
    }
  });
});

describe('a load in pieces whose changes are longer than a row may be', () => {
  /** Splits a load into a piece for each segment of its larger input. */
  const IN_PIECES = { E3_TEST_PIECE_BYTES: '64' };
  // As many rows as a load takes by its changes however few its source holds
  const ids = Array.from({ length: Number(SMALL_DELIVERY_MAX_ROWS) }, (_, i) => `j${10_000 + i}`);
  let bench: Bench;
  before(async () => {
    bench = new Bench((repo) => new LocalTaskRunner(repo));
    // Each piece's changes begin with an index's and end with the rows', so with an index the pieces' keys overlap
    for (const indexed of [false, true]) {
      const pkg = indexed ? 'pieces_indexed' : 'pieces';
      await bench.take(e3.package(pkg, '1.0.0', e3.recordComposite('split', RowType, {
        sources: (source) => ({ feed: feed(source, true), own: source.mutations(StringType) }),
        initial: { own: new Map() },
        ...(indexed && { indexes: (index) => ({ by_note: index.on(['note']) }) }),
      }) as RecordDef));
      await bench.deploy(pkg, pkg);
    }
  });
  after(() => bench.close());

  for (const ws of ['pieces', 'pieces_indexed']) {
    it(`commits, each long change the last of its piece, the first, a middle and the last one, ${ws === 'pieces' ? 'with no index' : 'with an index, whose entries make the pieces overlap'}`, async () => {
      const { storage, repo } = bench;
      /** A delivery of every row, `long` those of `HALF` letters. */
      const delivery = (long: ReadonlyMap<string, string>): [string, Item][] =>
        ids.map((id) => [id, long.has(id) ? item(long.get(id)!, HALF) : item('s', 1)]);
      /** The places of the last row of each of a delivery's segments, which a piece ends with. */
      const endsOf = async (of: ReadonlyMap<string, string>): Promise<number[]> => {
        const hash = await datasetWrite(storage, repo, new SortedMap(delivery(of), compareFor(StringType)), DeliveryType);
        let end = -1;
        return (await DatasetSegments.open(storage, repo, hash)).counts.map((count) => end += count);
      };
      const ends = await endsOf(new Map());
      assert.ok(ends.length >= 3, `${ends.length} segments`);
      const places = [ends[0]!, ends[Math.floor(ends.length / 2)]!, ends.at(-1)!].map((at) => ids[at]!);

      const held = new Map(places.map((id) => [id, 'v']));
      assert.deepEqual(await endsOf(held), ends, 'a segment is cut by its keys, so each long row stays the last of one');
      const load = async (): Promise<void> => {
        const { outcome, pieces } = await withEnv(IN_PIECES, () => bench.load(ws, 'split', 'feed', delivery(held)));
        committed(outcome);
        assert.ok(pieces >= 3, `${pieces} pieces`);
        assert.equal(await bench.keepsChange(ws, 'split'), true, 'it was made by its changes');
      };
      await load();
      for (const id of places) {
        held.set(id, 'w');
        await load();
      }
      // And the three at once
      for (const id of places) held.set(id, 'x');
      await load();

      const rows = new Map([...await bench.rows<{ value: string }>(ws, [field('records'), field('split')])].map(([key, row]) => [key.value, row]));
      assert.equal(rows.size, ids.length);
      for (const id of places) assert.ok(sameRow(rows.get(id)!, rowOf(item('x', HALF))), id);
      await bench.verified(ws, 'split');
    });
  }
});

describe('a longer row that was stored before the limit', () => {
  const FeedsKeyType = VariantType({ feed: StringType, own: StringType });
  const FedKeyType = VariantType({ feed: StringType });
  let bench: Bench;

  /** A record of rows: with an index that carries them, or a migration that gives each back. */
  const kept = ({ indexed = false, migrated = false }: { indexed?: boolean; migrated?: boolean } = {}) => e3.record('kept', RowsType, {
    initial: rowsOf(FEW),
    mutations: saves,
    ...(indexed && { indexes: carrying }),
    ...(migrated && { migrations: (migration: MigrationBuilder) => [again(migration, StringType)] }),
  }) as RecordDef;

  /** A step that changes each row's note, and gives its text back. */
  function again(migration: MigrationBuilder, key: EastType) {
    return migration.rows('annotate', East.function([key, RowType], RowType, (_$, _id, row) => ({ note: 'migrated', text: row.text })));
  }

  /** A record a load feeds, alone or beside rows of its own. */
  const fed = (own: boolean, migrated = false): RecordDef => own
    ? e3.recordComposite('fed', RowType, {
      sources: (source) => ({ feed: feed(source), own: source.mutations(StringType) }),
      initial: { own: new Map() },
      ...(migrated && { migrations: (migration) => [again(migration, FeedsKeyType)] }),
    }) as RecordDef
    : e3.recordComposite('fed', RowType, {
      sources: (source) => ({ feed: feed(source) }),
      ...(migrated && { migrations: (migration) => [again(migration, FedKeyType)] }),
    }) as RecordDef;

  before(async () => {
    bench = new Bench((repo) => new LocalTaskRunner(repo));
    await bench.take(e3.package('kept', '1.0.0', kept()));
    await bench.take(e3.package('kept', '2.0.0', kept({ indexed: true })));
    await bench.take(e3.package('kept', '3.0.0', kept({ migrated: true })));
    for (const own of [true, false]) {
      await bench.take(e3.package(own ? 'fed_and_own' : 'fed', '1.0.0', fed(own)));
      await bench.take(e3.package(own ? 'fed_and_own' : 'fed', '2.0.0', fed(own, true)));
    }
  });
  after(() => bench.close());

  /** The rows, the longer one among them. */
  const STORED: readonly [string, Row][] = [FEW[0]!, ['b', rowOf(item('b', LONG))], FEW[1]!];
  const KEPT = [field('records'), field('kept')];

  /** Points `kept` at the rows, as an e3 from before the limit left them. */
  async function holdKept(ws: string): Promise<void> {
    committed(await bench.restore(ws, 'kept', await storeOfAnyLength(bench.storage, bench.repo, RowsType, STORED)));
  }

  /** Points `fed` at the rows, in its source `feed`. */
  async function holdFed(ws: string, own: boolean): Promise<void> {
    const type = DictType(own ? FeedsKeyType : FedKeyType, RowType);
    const sources = new Map([['feed', await storeOfAnyLength(bench.storage, bench.repo, type, STORED.map(([id, row]) => [variant('feed', id), row]))]]);
    if (own) sources.set('own', await storeOfAnyLength(bench.storage, bench.repo, type, []));
    const primary = await splicePrimaryManifest(bench.storage, bench.repo, sources, toEastTypeValue(type));
    committed(await bench.restore(ws, 'fed', await writeRecordState(bench.storage, bench.repo, { kind: 'composite', primary, sources, indexes: new Map() })));
  }

  const setRow = (ws: string, id: string, to: Item) => bench.save(ws, 'kept', 'set', [encodeText(id), encodeItem(to)]);
  const removeRow = (ws: string, id: string) => bench.save(ws, 'kept', 'remove', [encodeText(id)]);

  it('stays as it is beside a Save, and one that shortens it and one that removes it commit; one that gives it back is refused by its key', async () => {
    const ws = 'saves';
    await bench.deploy(ws, 'kept');
    await holdKept(ws);
    for (const id of ['a', 'c', 'bb']) {
      committed(await setRow(ws, id, item('n', 9)));
      const rows = await bench.rows(ws, KEPT);
      assert.ok(sameRow(rows.get(id)!, rowOf(item('n', 9))), id);
      assert.ok(sameRow(rows.get('b')!, STORED[1]![1]), `the row beside ${id} is as it was`);
    }
    await bench.leaves(ws, 'records/kept', async () => refused(await bench.save(ws, 'kept', 'annotate', [encodeText('b'), encodeText('seen')]), '"b"'));

    committed(await setRow(ws, 'b', item('n', 9)));
    assert.ok(sameRow((await bench.rows(ws, KEPT)).get('b')!, rowOf(item('n', 9))));

    await holdKept(ws);
    committed(await removeRow(ws, 'b'));
    assert.deepEqual([...(await bench.rows(ws, KEPT)).keys()], ['a', 'c']);
  });

  it('stays as it is beside a small source.load, and one that shortens it and one that removes it commit; one that writes the source anew is refused by its key', async () => {
    const ws = 'loads';
    await bench.deploy(ws, 'fed_and_own');
    await holdFed(ws, true);
    const load = async (delivery: Iterable<[string, Item]>): Promise<RecordLoadOutcome> => (await bench.load(ws, 'fed', 'feed', delivery)).outcome;
    const rowAt = async (id: string): Promise<Row | undefined> =>
      new Map([...await bench.rows<{ value: string }>(ws, [field('records'), field('fed')])].map(([key, row]) => [key.value, row])).get(id);

    committed(await load([['a', item('n', 9)]]));
    assert.ok(sameRow((await rowAt('b'))!, STORED[1]![1]), 'the row beside it is as it was');

    // More rows than a small delivery holds, and more than a quarter of the source's
    const many = Array.from({ length: 4_200 }, (_, i): [string, Item] => [`m${10_000 + i}`, item('m', 1)]);
    await bench.leaves(ws, 'records/fed', async () => refused(await load(many), '.feed "b"'));

    committed(await load([['b', item('n', 9)]]));
    assert.ok(sameRow((await rowAt('b'))!, rowOf(item('n', 9))));
    committed(await load(many));

    await holdFed(ws, true);
    committed(await load([['b', item('', 0)]]));
    assert.equal(await rowAt('b'), undefined);
  });

  it('is refused by its key where an index that carries it is built, by a deploy, a rollback to before the index and a reindex, and the record is as it was', async () => {
    const deployed = 'deployed';
    await bench.deploy(deployed, 'kept');
    await holdKept(deployed);
    await bench.leaves(deployed, 'records/kept', async () => {
      await assert.rejects(bench.deploy(deployed, 'kept', '2.0.0'), (err: Error) => {
        namesLonger(err.message, '(ik="", k="b")');
        return true;
      });
    });

    const rolled = 'rolled';
    await bench.deploy(rolled, 'kept');
    await holdKept(rolled);
    const commit = (await recordHistory(bench.storage, bench.repo, rolled, 'kept'))[0]!.hash;
    committed(await removeRow(rolled, 'b'));
    await bench.deploy(rolled, 'kept', '2.0.0');
    await bench.leaves(rolled, 'records/kept', async () => {
      refused(await recordSystemCommit(bench.storage, bench.runner, bench.repo, rolled, 'kept',
        { name: '$rollback', target: { commit }, actor: 'test:limit' }), '(ik="", k="b")');
    });

    // An index of it that an e3 from before the limit built stands, until it is built again
    const { indexes } = (await resolveRecord(bench.storage, bench.repo, rolled, 'kept'))!;
    const manifest = await storeOfAnyLength(bench.storage, bench.repo, indexCollectionType(StringType, StringType, RowType),
      STORED.map(([k, row]) => [{ ik: row.note, k }, row]));
    const primary = await storeOfAnyLength(bench.storage, bench.repo, RowsType, STORED);
    committed(await bench.restore(rolled, 'kept',
      await writeRecordState(bench.storage, bench.repo, plainState(primary, [['by_note', { manifest, index: indexes.get('by_note')! }]]))));
    await bench.leaves(rolled, 'records/kept', async () => {
      refused(await recordReindex(bench.storage, bench.runner, bench.repo, rolled, 'kept', { actor: 'test:limit' }), '(ik="", k="b")');
    });
    committed(await setRow(rolled, 'a', item('n', 9)));
  });

  it('is refused by its key where a Save makes a row whose index entry alone is too long', async () => {
    // A key of one letter, no note, and a text whose length is four bytes long
    const longest = item('b', ELEMENT_MAX_BYTES - (2 + 1 + 4));
    const ws = 'entries';
    await bench.deploy(ws, 'kept');
    committed(await setRow(ws, 'b', longest));
    await bench.leaves(ws, 'records/kept', async () => refused(await setRow(ws, 'b', { ...longest, length: longest.length + 1n }), '"b"'));
    committed(await setRow(ws, 'b', item('b', 1)));
    await bench.deploy(ws, 'kept', '2.0.0');
    await bench.leaves(ws, 'records/kept', async () => refused(await setRow(ws, 'b', longest), '(ik="", k="b")'));
  });

  it('is refused by its key where a migration gives it back, in a plain record, in one of one source and in one of several, and the record is as it was', async () => {
    for (const [pkg, version, record, key, hold] of [
      ['kept', '3.0.0', 'kept', '"b"', holdKept],
      ['fed', '2.0.0', 'fed', '.feed "b"', (at: string) => holdFed(at, false)],
      ['fed_and_own', '2.0.0', 'fed', '.feed "b"', (at: string) => holdFed(at, true)],
    ] as const) {
      const ws = `migrated_${pkg}`;
      await bench.deploy(ws, pkg);
      await hold(ws);
      await bench.leaves(ws, `records/${record}`, async () => {
        await assert.rejects(bench.deploy(ws, pkg, version), (err: Error) => {
          namesLonger(err.message, key);
          return true;
        });
      });
    }
  });
});
