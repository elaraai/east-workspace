/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A mutation's launch with a fault at each call it makes of the store (#1990,
 * C10).
 *
 * A launch that applies its delta has steps a launch of a program alone has
 * not: the collections the write may change are staged, the patch runs, and
 * what it wrote is stored beside the delta. Where the simulation draws its
 * faults, this makes one at every call in turn, so none of those steps is
 * missed: the call fails; it lands, and reports that it failed; a batch is
 * half written; or the process is gone, and calls nothing more.
 *
 * After each, the record is as it was, or as the write leaves it, and the
 * page's Save sent again, by another server, comes to the state a cluster
 * without faults came to: one hash, so the same bytes. Only one that its page
 * was told is not in, as its launch failed, is not taken again: made again, it
 * is the page's next.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import {
  ArrayType, DateTimeType, DictType, OptionType, PatchType, SortedMap, StringType, StructType, VariantType,
  compareFor, diffFor, encodeBeast2For, some, variant, type EastType, type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import type { MutationApply, MutationResult, MutationSpec, TaskExecuteOptions, TaskRunner } from '../execution/interfaces.js';
import { repoGc } from '../gc.js';
import { packageImport } from '../package-files.js';
import type { Heard } from '../record-pages.js';
import { recordAsked, recordMutate, type MutationOutcome } from '../records.js';
import type { LockHandle, LockService, StorageBackend } from '../storage/interfaces.js';
import { createTempDir, removeTempDir } from '../test-helpers.js';
import { workspaceDeploy } from '../workspace-files.js';
import { workspaceCreate } from '../workspaces.js';
import { verifyRecordInvariants } from './record-oracle.js';
import { AmbiguousWriteError, SimulatedCluster, SimulatedTransientError, assertReferentialIntegrity } from './sim-cluster.js';

// =============================================================================
// The records, and the writes made to them
// =============================================================================

const JobType = StructType({ press: StringType, start: OptionType(DateTimeType), end: OptionType(DateTimeType) });
type Job = ValueTypeOf<typeof JobType>;
const JobsType = DictType(StringType, JobType);
const ShiftKeyType = VariantType({ erp: StringType, own: StringType, plan: StringType });
type ShiftKey = ValueTypeOf<typeof ShiftKeyType>;
const ShiftsType = DictType(ShiftKeyType, JobType);

const jobs = e3.record('jobs', JobsType, {
  initial: new Map(),
  indexes: (index) => ({ by_press: index.on(['press']), press_load: index.summary({ key: 'press', from: 'start', to: 'end', tile: 'day' }) }),
  mutations: (mutation) => ({ patch: mutation.patch() }),
});
const shifts = e3.recordComposite('shifts', JobType, {
  sources: (source) => ({
    erp: source.load(StringType, ArrayType(StringType), () => {}),
    own: source.mutations(StringType),
    plan: source.mutations(StringType),
  }),
  initial: {},
  indexes: (index) => ({ by_press: index.on(['press']), press_load: index.summary({ key: 'press', from: 'start', to: 'end', tile: 'day' }) }),
  mutations: (mutation) => ({ patch: mutation.patch() }),
});

function jobOf(i: number): Job {
  const start = Date.UTC(2026, 0, 1 + (i % 28), i % 24);
  return { press: `P${i % 40}`, start: some(new Date(start)), end: some(new Date(start + (1 + (i % 40)) * 3_600_000)) };
}

const ROWS = 1_400;

/** A record under test: its rows, and the Saves made to them. */
interface Subject<K> {
  readonly name: 'jobs' | 'shifts';
  readonly keyType: EastType;
  /** The key numbered `i`: the even ones are there at the start. */
  readonly keyOf: (i: number) => K;
  /** A Save from some rows to others. */
  readonly patch: (from: SortedMap<K, Job>, to: SortedMap<K, Job>) => Uint8Array;
  readonly empty: () => SortedMap<K, Job>;
}

const idOf = (i: number): string => `j-${String(i).padStart(5, '0')}`;
const plain: Subject<string> = {
  name: 'jobs',
  keyType: StringType,
  keyOf: idOf,
  patch: (from, to) => encodeBeast2For(PatchType(JobsType))(diffFor(JobsType)(from, to)),
  empty: () => new SortedMap(undefined, compareFor(StringType)),
};
const composite: Subject<ShiftKey> = {
  name: 'shifts',
  keyType: ShiftKeyType,
  // Two sources' rows, in one Save as often as not
  keyOf: (i) => variant(i % 4 < 2 ? 'own' : 'plan', idOf(i)),
  patch: (from, to) => encodeBeast2For(PatchType(ShiftsType))(diffFor(ShiftsType)(from, to)),
  empty: () => new SortedMap(undefined, compareFor(ShiftKeyType)),
};

/** The rows a record starts with. */
function startOf<K>(subject: Subject<K>): SortedMap<K, Job> {
  const rows = subject.empty();
  for (let i = 0; i < ROWS; i++) rows.set(subject.keyOf(2 * i), jobOf(i));
  return rows;
}

/** The rows after the Save numbered `n`: one changed, one new and one gone, in
 *  places of their own, so no Save is one made before. */
function afterSave<K>(subject: Subject<K>, rows: SortedMap<K, Job>, n: number): SortedMap<K, Job> {
  const next = new SortedMap(rows, compareFor(subject.keyType) as (a: K, b: K) => -1 | 0 | 1);
  next.set(subject.keyOf(2 * n), { ...jobOf(n), press: `P${(n + 7) % 40}` });
  next.set(subject.keyOf(2 * n + ROWS + 1), jobOf(n + 3));
  next.delete(subject.keyOf(2 * (ROWS - 1 - n)));
  return next;
}

// =============================================================================
// The faults
// =============================================================================

/** What a fault does to the call it is made at. */
type How =
  /** It fails, and nothing of it is done. */
  | 'fails'
  /** It is done, and reports that it failed: a timeout. */
  | 'lands'
  /** A batch of which the first half is written. */
  | 'halves'
  /** The process is gone: the call is never answered, and none follows it. */
  | 'crashes';

const WRITES = /write|touch|adopt|append|flush/i;
const never = (): Promise<never> => new Promise(() => {});

/**
 * A server's store, with one fault in it.
 *
 * @param storage - The store
 * @param how - What the fault does
 * @param at - Which call it is made at, of those it can be made at
 * @returns The store; the call the fault was made at, once it has been; a
 *   promise kept as the process goes; and what lets go of the locks it held,
 *   as its machine does, or a lease that lapses: the store in memory does
 *   neither for a lock that is shared
 */
function faulted(storage: StorageBackend, how: How, at: number): {
  storage: StorageBackend; hit: () => string | null; crashed: Promise<'crashed'>; letGo: () => Promise<void>;
} {
  const held: LockHandle[] = [];
  let seen = 0;
  let hit: string | null = null;
  let crash: (why: 'crashed') => void = () => {};
  const crashed = new Promise<'crashed'>((resolve) => { crash = resolve; });
  const takes = (method: string, args: readonly unknown[]): boolean => {
    if (how === 'halves') return method === 'writeMany' && (args[1] as readonly unknown[]).length >= 2;
    return how !== 'lands' || WRITES.test(method);
  };
  const wrap = <T extends object>(name: string, store: T): T => new Proxy(store, {
    get(target, key) {
      const member: unknown = Reflect.get(target, key, target);
      if (typeof member !== 'function' || typeof key !== 'string') return member;
      const call = (args: unknown[]): Promise<unknown> => (member as (...args: unknown[]) => Promise<unknown>).apply(target, args);
      return async (...args: unknown[]): Promise<unknown> => {
        if (hit !== null && how === 'crashes') return never();
        if (hit !== null || !takes(key, args) || seen++ !== at) return call(args);
        hit = `${name}.${key}`;
        switch (how) {
          case 'fails':
            throw new SimulatedTransientError(hit);
          case 'lands':
            await call(args);
            throw new AmbiguousWriteError(hit);
          case 'halves': {
            const [repo, objects] = args as [string, readonly Uint8Array[]];
            await call([repo, objects.slice(0, objects.length >> 1)]);
            throw new SimulatedTransientError(hit);
          }
          case 'crashes':
            crash('crashed');
            return never();
        }
      };
    },
  });
  const acquire: LockService['acquire'] = async (...args) => {
    const handle = await storage.locks.acquire(...args);
    if (handle !== null) held.push(handle);
    return handle;
  };
  const view = Object.create(storage, {
    locks: { value: Object.create(storage.locks, { acquire: { value: acquire } }) },
    objects: { value: wrap('objects', storage.objects) },
    refs: { value: wrap('refs', storage.refs) },
    logs: { value: wrap('logs', storage.logs) },
    datasets: { value: wrap('datasets', storage.datasets) },
  }) as StorageBackend;
  return { storage: view, hit: () => hit, crashed, letGo: async () => { for (const lock of held) await lock.release(); } };
}

// =============================================================================
// The sweep
// =============================================================================

describe('a mutation\'s launch, with a fault at each call it makes of the store', () => {
  let tempDir: string;
  let zip: string;

  before(async () => {
    tempDir = createTempDir();
    zip = join(tempDir, 'faults.zip');
    await e3.export(e3.package('faults', '1.0.0', jobs, shifts), zip);
  });
  after(() => {
    removeTempDir(tempDir);
  });

  /** A cluster holding a record of the subject's first rows, a page's Save 1,
   *  and what the page had heard of the record before that. */
  async function clusterOf<K>(subject: Subject<K>, rows: SortedMap<K, Job>): Promise<{ cluster: SimulatedCluster; since: Heard }> {
    const cluster = new SimulatedCluster({ seed: 1990 });
    await cluster.init();
    await packageImport(cluster.storage, cluster.repo, zip);
    await workspaceCreate(cluster.storage, cluster.repo, 'ws');
    await workspaceDeploy(cluster.storage, cluster.repo, 'ws', 'faults', '1.0.0', { runner: cluster.createInstance().runner });
    const { heard: since } = await recordAsked(cluster.storage, cluster.repo, 'ws', subject.name, [], false);
    const seeded = await write(cluster, subject, subject.patch(subject.empty(), rows), 1n, since);
    assert.equal(seeded.kind, 'committed');
    return { cluster, since };
  }

  /** Makes the page's Save numbered `n`, by a server of its own unless given one. */
  function write<K>(
    cluster: SimulatedCluster, subject: Subject<K>, patch: Uint8Array, n: bigint, since: Heard,
    by: { storage: StorageBackend; runner: TaskRunner } = cluster.createInstance(),
  ): Promise<MutationOutcome> {
    return recordMutate(by.storage, by.runner, cluster.repo, 'ws', subject.name, 'patch', [patch],
      { actor: 'faults', from: { page: 'p', first: n, last: n, since, mayBeCut: false }, limits: { timeoutMs: 20_000, maxLogBytes: 4_096 } });
  }

  async function stateOf<K>(cluster: SimulatedCluster, subject: Subject<K>): Promise<string> {
    const ref = await cluster.rawStorage.datasets.read(cluster.repo, 'ws', `records/${subject.name}`);
    assert.ok(ref?.type === 'value');
    return ref.value.hash;
  }

  /** The executions recorded as running. */
  async function running(cluster: SimulatedCluster): Promise<number> {
    const { refs } = cluster.rawStorage;
    const tasks = new Set((await refs.executionList(cluster.repo)).map(({ taskHash }) => taskHash));
    const each = await Promise.all([...tasks].map((taskHash) => refs.executionListRunning(cluster.repo, taskHash)));
    return each.flat().length;
  }

  /**
   * Makes Save after Save, the fault one call later in each, until one is made
   * with no call left for it.
   *
   * @returns The calls it was made at, in order
   */
  async function sweep<K>(subject: Subject<K>, how: How): Promise<string[]> {
    let rows = startOf(subject);
    const { cluster, since } = await clusterOf(subject, rows);
    const { cluster: control, since: sinceControl } = await clusterOf(subject, rows);
    assert.equal(await stateOf(cluster, subject), await stateOf(control, subject));
    const hits: string[] = [];
    for (let at = 0, n = 2n; ; at++, n++) {
      const next = afterSave(subject, rows, at);
      const patch = subject.patch(rows, next);
      const was = await stateOf(cluster, subject);
      const server = cluster.createInstance();
      const fault = faulted(server.storage, how, at);
      const applies: MutationApply[] = [];
      const runner = Object.create(server.runner, {
        executeMutation: {
          value: async (on: StorageBackend, spec: MutationSpec, options?: TaskExecuteOptions): Promise<MutationResult> => {
            const result = await server.runner.executeMutation(on, spec, options);
            applies.push(result.apply);
            return result;
          },
        },
      }) as TaskRunner;
      const outcome = await Promise.race([
        write(cluster, subject, patch, n, since, { storage: fault.storage, runner }).catch((err: unknown) => err as Error),
        fault.crashed,
      ]);
      const hit = fault.hit();
      const told = outcome instanceof Error || outcome === 'crashed' ? null : outcome;
      const committed = told?.kind === 'committed' ? told.stateHash : null;
      const wanted = await write(control, subject, patch, BigInt(at) + 2n, sinceControl);
      assert.ok(wanted.kind === 'committed');
      const at_ = `a Save whose call ${at}, ${hit ?? 'none'}, ${how}`;

      if (hit === null) {
        assert.equal(committed, wanted.stateHash, 'a Save with no fault commits');
        assert.deepEqual(applies.map(({ kind }) => kind), ['applied'], 'and its launch applied it');
        rows = next;
        break;
      }
      hits.push(hit);
      const now = await stateOf(cluster, subject);
      if (committed !== null) assert.equal(now, committed, `${at_}: what it answered is what the record holds`);
      // Only the ref's own write can land and report that it failed
      else if (!hit.startsWith('datasets.write')) assert.equal(now, was, `${at_}: the record is as it was`);
      assert.ok([was, wanted.stateHash].includes(now), `${at_}: the record is as it was, or as the write leaves it`);
      if (outcome === 'crashed') {
        server.runner.kill();
        await fault.letGo();
      } else assert.equal(await running(cluster), 0, `${at_}: no execution is left recorded as running`);

      if (told !== null && committed === null) {
        assert.equal((await write(cluster, subject, patch, n, since)).kind, 'not_saved', `${at_}: its page was told it is not in, and it never will be`);
        n++;
      }
      const again = await write(cluster, subject, patch, n, since);
      assert.ok(again.kind === 'committed', `${at_}: made again, it commits: ${again.kind}`);
      assert.equal(again.stateHash, wanted.stateHash, `${at_}: to the same bytes`);
      assert.equal(await stateOf(cluster, subject), wanted.stateHash);
      assert.equal(await running(cluster), 0, `${at_}: and what a crash left running is settled`);
      rows = next;
    }
    const verifier = cluster.createInstance();
    await repoGc(cluster.storage, cluster.repo, { minAge: 0 });
    await assertReferentialIntegrity(cluster.storage, cluster.repo);
    await verifyRecordInvariants(cluster.storage, verifier.runner, cluster.repo, 'ws', subject.name, rows, subject.keyType, JobType);
    return hits;
  }

  for (const [record, run] of [
    ['a plain record', (how: How) => sweep(plain, how)],
    ['a composite record', (how: How) => sweep(composite, how)],
  ] as const) {
    for (const [how, name] of [
      ['fails', 'a call that fails'],
      ['lands', 'a write that lands, and reports that it failed'],
      ['halves', 'a batch half written'],
      ['crashes', 'a server gone part way'],
    ] as const) {
      it(`leaves ${record} whole, and its write to be made again, after ${name}`, async (t) => {
        const hits = await run(how);
        const counts = new Map<string, number>();
        for (const hit of hits) counts.set(hit, (counts.get(hit) ?? 0) + 1);
        t.diagnostic(`${hits.length} faults: ${[...counts].map(([hit, count]) => `${hit} ${count}`).join(', ')}`);
        // The patch's own segments and manifests are among what is written
        assert.ok((counts.get('objects.writeMany') ?? 0) >= 2, 'it was made at the batches a launch stores');
      });
    }
  }
});
