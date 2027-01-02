/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The storage calls a record write makes (east-workspace#1573).
 *
 * A patch of ~1k entries to a Dict record of ~50k with an interval index runs
 * the program that maintains the index, and stores the new segments, the
 * manifests and the commit. Every call to the store is a round trip on a host
 * whose store is remote, so the write is held to a budget of calls, counted
 * through a backend that wraps the local one, and of rounds: the calls made
 * one after another, each waiting on the last, which the wrapper counts by
 * delaying every call. Before #1573 this write made 94 calls in 56 rounds.
 *
 * The calls are counted exactly, and every run holds the write to their
 * budget. The rounds are read off the clock: a call made late, on a machine
 * that is slow between two calls, starts a round of its own, so the same
 * write takes a round or two more on one run than on the next, and more on a
 * slower machine. The write is held to their budget where that is asked for,
 * `E3_WRITE_ROUNDS=1`: by hand, on a machine with nothing else to do.
 *
 * `E3_MEASURE=1` prints the calls the write made, by store and method, and by
 * round.
 *
 * A small write is held to what it reads and writes of the objects and the
 * record's ref. That it is a page's Save, or a sender's request, adds no call
 * to any store (#2143): the ref it reads and writes holds both.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { dirname, join } from 'node:path';
import {
  DateTimeType, DictType, East, IntegerType, OptionType, PatchType, SortedMap, StringType, StructType, compareFor, diffFor, encodeBeast2For, some,
  type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import { recordAsked, recordMutate, type RecordMutateOptions } from './records.js';
import { packageImport } from './package-files.js';
import { workspaceCreate } from './workspaces.js';
import { workspaceDeploy } from './workspace-files.js';
import { createTestRepo, removeTestRepo, createTempDir, removeTempDir } from './test-helpers.js';
import { LocalStorage } from './storage/local/index.js';
import { LocalTaskRunner } from './execution/LocalTaskRunner.js';
import type { StorageBackend } from './index.js';

const Entry = StructType({ owner: StringType, code: StringType, start: OptionType(DateTimeType), end: OptionType(DateTimeType) });
const EntriesType = DictType(StringType, Entry);
type Entries = ValueTypeOf<typeof EntriesType>;
type EntryRow = ValueTypeOf<typeof Entry>;
const keyOrder = compareFor(StringType);

/** The rows a deploy writes: ~50k entries, each an hour after the last. */
const ROWS = 50_000;
/** The rows a write inserts: a group of ~1k, whose keys sort together. */
const PATCHED = 1_000;
const HOUR = 3_600_000;

/** How long the wrapper holds each call, in ms: a remote store's round trip,
 *  and long beside the work between two calls, so that the work seldom parts
 *  one round into two. It still does: the same write took 26 rounds and 27 on
 *  one machine, and 29 on a slower one. At 25 ms it did so more often. */
const ROUND_TRIP_MS = 100;

/** Whether the write is held to its budget of rounds, which are read off the clock. */
const timed = process.env.E3_WRITE_ROUNDS === '1';

/** The most calls the write may make: 94 before #1573, 61 since, +1 for
 *  post-commit durable wake, 81 with the delta applied in its program's launch
 *  (#1990), 78 with the program and the patch one unit's steps (#2100), and 76
 *  with each manifest the patch wrote stored as it is (#2161). The runner leaves
 *  each segment it wrote as a file, and each is stored by a call of its own, 24
 *  of them side by side, where the process stored the same segments by a few
 *  calls of many. */
const CALL_BUDGET = 80;

/** The most rounds the write may take: 56 before #1573, 23 since, +1 for
 *  post-commit durable wake, +1 for strict L1->L2 lock acquisition order. With
 *  the program and the patch one unit's steps (#2100) it takes 20 to 22 on
 *  east-c and 22 to 24 on east-node, whose start parts calls that overlap on
 *  east-c. A patch unit that asked for each segment its re-cut came to one at a
 *  time took 32 on east-c. */
const ROUND_BUDGET = 27;

/** An entry, its key's `i`th in its group: eight hours long, an hour after the one before. */
function entry(i: number, group: string): [string, EntryRow] {
  const start = Date.UTC(2026, 0, 1) + i * HOUR;
  return [`${group}/${String(i).padStart(6, '0')}`, {
    owner: `o-${i % 120}`, code: ['a', 'b', 'c'][i % 3]!,
    start: some(new Date(start)), end: some(new Date(start + 8 * HOUR)),
  }];
}

/** The record: its interval index, and its patch door, which runs the program
 *  that maintains the index. */
const entries = e3.record('entries', EntriesType, {
  initial: () => new Map(Array.from({ length: ROWS }, (_, i) => entry(i, `g-${String(Math.floor(i / 1_000)).padStart(2, '0')}`))),
  indexes: (index) => ({ entries_by_time: index.interval({ from: 'start', to: 'end' }) }),
  mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** A record of one number, which a write adds to: as small a write as one is. */
const total = e3.record('total', IntegerType, {
  initial: 0n,
  mutations: (mutation) => ({
    add: mutation.reduce(East.function([IntegerType, IntegerType], IntegerType, (_$, held, more) => held.add(more))),
  }),
});

/** The calls that read, and those that write, objects and dataset refs. */
const READS: ReadonlySet<string> = new Set(['objects.read', 'objects.readRange', 'objects.stat', 'objects.exists', 'datasets.read', 'datasets.readVersioned']);
const WRITES: ReadonlySet<string> = new Set(['objects.write', 'objects.writeMany', 'objects.adoptFile', 'datasets.write', 'datasets.writeIf']);

/** The most a write of {@link total} may read and write: its ref, and the state,
 *  the task, the arguments, the commit and the new state, some of them read by
 *  their heads alone or stored in one call. */
const SMALL_READS = 5;
const SMALL_WRITES = 4;

/** One call to the store: which, when it started and when it settled, in ms. */
interface Call { readonly name: string; readonly at: number; settled: number }

/**
 * A backend that is `inner` as a remote store is: each call to its stores held
 * `delayMs` before it is made, as a round trip holds it, and kept in `calls`;
 * and its objects placed by a download, so a runner fetches the segments it
 * reads rather than having every segment linked in.
 */
function counted(inner: StorageBackend, calls: Call[], delayMs: () => number, recording: () => boolean): StorageBackend {
  const wrap = <T extends object>(store: T, name: string): T => new Proxy(store, {
    get(target, property, receiver) {
      if (name === 'objects' && property === 'placement') return 'download';
      const value = Reflect.get(target, property, receiver) as unknown;
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        if (!recording()) return (value as (...a: unknown[]) => unknown).apply(target, args);
        const call: Call = { name: `${name}.${String(property)}`, at: performance.now(), settled: 0 };
        calls.push(call);
        const made = new Promise((resolve) => setTimeout(resolve, delayMs())).then(() => (value as (...a: unknown[]) => unknown).apply(target, args));
        return made.finally(() => { call.settled = performance.now(); });
      };
    },
  });
  return {
    upgrades: inner.upgrades,
    objects: wrap(inner.objects, 'objects'),
    refs: wrap(inner.refs, 'refs'),
    locks: wrap(inner.locks, 'locks'),
    logs: wrap(inner.logs, 'logs'),
    repos: wrap(inner.repos, 'repos'),
    datasets: wrap(inner.datasets, 'datasets'),
    calls: wrap(inner.calls, 'calls'),
    loads: wrap(inner.loads, 'loads'),
    runStates: (repo) => wrap(inner.runStates(repo), 'runStates'),
    validateRepository: (repo) => inner.validateRepository(repo),
  };
}

/** The calls by round: a call starts a round when it started after every
 *  call of the round before had settled. */
function byRound(calls: readonly Call[]): Call[][] {
  const grouped: Call[][] = [];
  let open = -Infinity;
  for (const call of [...calls].sort((a, b) => a.at - b.at)) {
    if (call.at >= open) grouped.push([]);
    grouped[grouped.length - 1]!.push(call);
    open = Math.max(open, call.settled);
  }
  return grouped;
}

/** How many rounds the calls took ({@link byRound}). */
function rounds(calls: readonly Call[]): number {
  return byRound(calls).length;
}

describe('the storage calls a record write makes', () => {
  let repo: string;
  let tempDir: string;
  let storage: StorageBackend;
  let runner: LocalTaskRunner;

  before(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));
    runner = new LocalTaskRunner(repo);
    const zip = join(tempDir, 'entries.zip');
    await e3.export(e3.package('entries', '1.0.0', entries, total), zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, 'main');
    await workspaceDeploy(storage, repo, 'main', 'entries', '1.0.0', { runner });
  });

  after(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  /** Inserts the entries of group `group` through the patch door, through `on`. */
  async function insertGroup(on: StorageBackend, group: string, from: number): Promise<void> {
    const before: Entries = new SortedMap(undefined, keyOrder);
    const after: Entries = new SortedMap(Array.from({ length: PATCHED }, (_, i) => entry(from + i, group)), keyOrder);
    const outcome = await recordMutate(on, runner, repo, 'main', 'entries', 'patch',
      [encodeBeast2For(PatchType(EntriesType))(diffFor(EntriesType)(before, after))], { actor: 'cli:test' });
    assert.strictEqual(outcome.kind, 'committed', JSON.stringify(outcome));
  }

  /** The calls the write of a second group makes: made once, and read by each test here. */
  let measured: Promise<Call[]> | undefined;
  function measure(): Promise<Call[]> {
    measured ??= (async () => {
      const calls: Call[] = [];
      let measuring = false;
      // One backend instance across both writes so backend-scoped caches (keptObject)
      // reflect a running deployment rather than a cold process on the second write.
      const on = counted(storage, calls, () => (measuring ? ROUND_TRIP_MS : 0), () => measuring);
      // A first write, so what the store holds and the runner knows are a running deployment's
      await insertGroup(on, 'x-00', ROWS);
      measuring = true;
      const started = performance.now();
      await insertGroup(on, 'x-01', ROWS + PATCHED);
      const took = performance.now() - started;
      if (process.env.E3_MEASURE === '1') {
        const byName = new Map<string, number>();
        for (const call of calls) byName.set(call.name, (byName.get(call.name) ?? 0) + 1);
        console.log(`${calls.length} calls in ${rounds(calls)} rounds, ${Math.round(took)} ms at ${ROUND_TRIP_MS} ms a call`);
        for (const [name, count] of [...byName].sort((a, b) => b[1] - a[1])) console.log(`  ${String(count).padStart(4)} ${name}`);
        for (const [i, round] of byRound(calls).entries()) {
          const names = new Map<string, number>();
          for (const call of round) names.set(call.name, (names.get(call.name) ?? 0) + 1);
          console.log(`  round ${String(i + 1).padStart(3)}: ${[...names].map(([name, n]) => (n > 1 ? `${name}×${n}` : name)).join(', ')}`);
        }
      }
      return calls;
    })();
    return measured;
  }

  it('inserts ~1k entries into a record of ~50k with an interval index, in a budget of calls', async () => {
    const calls = await measure();
    assert.ok(calls.length <= CALL_BUDGET, `the write made ${calls.length} calls, over its budget of ${CALL_BUDGET}`);
  });

  it('and in a budget of rounds', { skip: timed ? false : 'the rounds are read off the clock: set E3_WRITE_ROUNDS=1' }, async () => {
    const calls = await measure();
    assert.ok(rounds(calls) <= ROUND_BUDGET, `the write took ${rounds(calls)} rounds, over its budget of ${ROUND_BUDGET}`);
  });

  it('makes the same calls for a small write that is a page\'s Save, and for one that names its sender, as for one with neither', async () => {
    const calls: Call[] = [];
    const on = counted(storage, calls, () => 0, () => true);
    const { heard: since } = await recordAsked(storage, repo, 'main', 'total', [], false);
    let sent = 0;
    let after: string | null = null;
    /** Every call a write makes, by store and method. */
    const asked = async (kind: 'neither' | 'a page' | 'a sender'): Promise<string[]> => {
      calls.length = 0;
      const n = BigInt(++sent);
      const options: Partial<RecordMutateOptions> = {
        ...(kind === 'a page' && { from: { page: 'p', first: n, last: n, since, mayBeCut: false } }),
        ...(kind === 'a sender' && { sender: { name: 'feed', after, key: `write ${sent}` } }),
      };
      const outcome = await recordMutate(on, runner, repo, 'main', 'total', 'add', [encodeBeast2For(IntegerType)(n)], { actor: 'cli:test', ...options });
      assert.ok(outcome.kind === 'committed', outcome.kind);
      if (kind === 'a sender') after = outcome.commitHash;
      return calls.map(({ name }) => name).sort();
    };
    // A first write, so what the process keeps of the package is kept
    await asked('neither');
    const plain = await asked('neither');
    const reads = plain.filter((name) => READS.has(name));
    const writes = plain.filter((name) => WRITES.has(name));
    assert.ok(reads.length <= SMALL_READS, `it read ${reads.join(', ')}, over its budget of ${SMALL_READS}`);
    assert.ok(writes.length <= SMALL_WRITES, `it wrote ${writes.join(', ')}, over its budget of ${SMALL_WRITES}`);
    for (const kind of ['a page', 'a sender', 'a page', 'a sender'] as const) assert.deepEqual(await asked(kind), plain, kind);
  });
});
