/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The re-reference of an object graph a caller roots without writing it
 * (`touchReachable`), where a read right after an object's touch falls in the
 * moment a local delete that raced the touch has the object aside.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { IntegerType, NullType, StringType, StructType, VariantType, compareFor, encodeBeast2For, variant } from '@elaraai/east';
import { ObjectNotFoundError } from './errors.js';
import { touchReachable } from './gc-graph.js';
import { LocalStorage } from './storage/local/index.js';
import type { StorageBackend } from './storage/interfaces.js';
import { createTestRepo, removeTestRepo } from './test-helpers.js';

/** A tree of one dataset, as gc finds a tree: every field a dataset ref. */
const TreeType = StructType({
  out: VariantType({ unassigned: NullType, null: NullType, value: StringType, tree: StringType }),
});

describe('touchReachable', () => {
  let testRepo: string;
  let storage: StorageBackend;

  beforeEach(() => {
    testRepo = createTestRepo();
    storage = new LocalStorage();
  });

  afterEach(() => {
    removeTestRepo(testRepo);
  });

  /**
   * `storage`, where each kind of read of `hash` — of its head, and whole —
   * finds nothing its first `misses` times, and every read of it is counted.
   */
  function missing(hash: string, misses: number): { storage: StorageBackend; reads: { head: number; whole: number } } {
    const reads = { head: 0, whole: 0 };
    const inner = storage;
    const objects = Object.create(inner.objects, {
      readRange: {
        value: (repo: string, read: string, offset: number, length: number): Promise<Uint8Array> =>
          read === hash && reads.head++ < misses ? Promise.reject(new ObjectNotFoundError(read)) : inner.objects.readRange(repo, read, offset, length),
      },
      read: {
        value: (repo: string, read: string): Promise<Uint8Array> =>
          read === hash && reads.whole++ < misses ? Promise.reject(new ObjectNotFoundError(read)) : inner.objects.read(repo, read),
      },
    }) as StorageBackend['objects'];
    return {
      storage: {
        upgrades: inner.upgrades,
        objects,
        refs: inner.refs,
        locks: inner.locks,
        logs: inner.logs,
        repos: inner.repos,
        datasets: inner.datasets,
        calls: inner.calls,
        loads: inner.loads,
        runStates: (repo) => inner.runStates(repo),
        validateRepository: (repo) => inner.validateRepository(repo),
      },
      reads,
    };
  }

  it('looks once more at an object that reads as gone right after its touch found it, as a delete that raced the touch leaves it', async () => {
    const value = await storage.objects.write(testRepo, encodeBeast2For(IntegerType)(5n));
    const tree = await storage.objects.write(testRepo, encodeBeast2For(TreeType)({ out: variant('value', value) }));
    const raced = missing(tree, 1);

    assert.strictEqual(await touchReachable(raced.storage, testRepo, [tree]), true, 'the graph is whole');
    assert.deepStrictEqual(raced.reads, { head: 2, whole: 2 }, 'each read that found nothing looked once more');
  });

  it('answers false for an object still gone when it looks once more', async () => {
    const value = await storage.objects.write(testRepo, encodeBeast2For(IntegerType)(5n));
    const gone = missing(value, Infinity);

    assert.strictEqual(await touchReachable(gone.storage, testRepo, [value]), false);
    assert.deepStrictEqual(gone.reads, { head: 2, whole: 0 }, 'it looked twice, and no more');
  });

  describe('given what a ref names already', () => {
    const writeTree = (value: string): Promise<string> => storage.objects.write(testRepo, encodeBeast2For(PairType)({ kept: variant('value', shared), own: variant('value', value) }));
    /** Two trees as a ref names one after the other, each with a value of its own beside one they share. */
    const PairType = StructType({ kept: TreeType.fields.out, own: TreeType.fields.out });
    let shared: string;
    let values: readonly [string, string];
    let trees: readonly [string, string];

    beforeEach(async () => {
      const write = (value: bigint): Promise<string> => storage.objects.write(testRepo, encodeBeast2For(IntegerType)(value));
      shared = await write(1n);
      values = [await write(2n), await write(3n)];
      trees = [await writeTree(values[0]), await writeTree(values[1])];
    });

    /** The objects a call touches, in order of their hashes. */
    async function touchedBy(call: () => Promise<boolean>): Promise<{ whole: boolean; touched: string[] }> {
      const { objects } = storage;
      const touch = objects.touch.bind(objects);
      const touched: string[] = [];
      objects.touch = (repo, hashes) => {
        touched.push(...hashes);
        return touch(repo, hashes);
      };
      try {
        return { whole: await call(), touched: touched.sort(compareFor(StringType)) };
      } finally {
        objects.touch = touch;
      }
    }
    const inOrder = (hashes: readonly string[]): string[] => [...hashes].sort(compareFor(StringType));

    it('touches what the roots add, and none of what the ref reaches', async () => {
      const [now, next] = trees;
      assert.deepStrictEqual(await touchedBy(() => touchReachable(storage, testRepo, [next], { held: [now] })),
        { whole: true, touched: inOrder([next, values[1]]) });
      assert.deepStrictEqual(await touchedBy(() => touchReachable(storage, testRepo, [next])),
        { whole: true, touched: inOrder([next, values[1], shared]) }, 'with nothing held, all of it');
    });

    it('touches nothing for a root the ref names', async () => {
      const [now] = trees;
      assert.deepStrictEqual(await touchedBy(() => touchReachable(storage, testRepo, [now, shared], { held: [now] })), { whole: true, touched: [] });
    });

    it('answers false for an object the roots add that is gone', async () => {
      const [now, next] = trees;
      await storage.repos.gcDeleteObjects(testRepo, [values[1]]);
      assert.strictEqual(await touchReachable(storage, testRepo, [next], { held: [now] }), false);
    });
  });
});
