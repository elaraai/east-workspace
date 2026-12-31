/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The contract of a program that sends a record one request after another, and
 * says its name (`RecordMutateOptions.sender`), over any backend:
 *
 * - a request that follows the last the record took from the program is taken,
 *   and one that does not is refused, whatever others wrote since; the last
 *   sixteen requests with a key are answered as they are without a name;
 * - so is each after everything a record goes through: a load, a reindex, a
 *   compaction with a gc, a migration, a rollback, a deploy that keeps it,
 *   resets it, or drops it for another to declare it again, in a copy, and in
 *   a bundle;
 * - of two sendings at once one is taken, and one whose answer is lost is taken
 *   once.
 *
 * Each request adds one to what the record holds of an item, so one applied
 * twice shows.
 */

import { after, before, describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DictType, East, IntegerType, NullType, PatchType, SortedMap, StringType, StructType, VariantType, compareFor, encodeBeast2For, variant, type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import { nameProblem } from '@elaraai/e3-types';
import { RecordSenderError } from '../errors.js';
import { repoGc } from '../gc.js';
import { packageImport } from '../package-files.js';
import { recordLoad } from '../record-load.js';
import {
  RECORD_KEYS_REMEMBERED, recordCompact, recordMutate, recordReindex, recordSenders, recordSystemCommit, type MutationOutcome, type RecordMutateOptions,
} from '../records.js';
import { storeCollection } from '../store-collection.js';
import type { StorageBackend } from '../storage/interfaces.js';
import { workspaceGetDataset } from '../trees.js';
import { InProcessUnitRunner } from '../verify/sim-runner.js';
import { workspaceBundleExport, workspaceBundleImport } from '../workspace-bundle.js';
import { workspaceDeploy } from '../workspace-files.js';
import { workspaceCopy, workspaceCreate } from '../workspaces.js';
import { MALFORMED_NAMES } from './malformed.js';
import { writingRefs } from './other-writers.js';
import type { BackendSetup } from './setup.js';

const PKG = 'senders-pkg';
/** The program's name. */
const FEED = 'stock-feed';

const Row = StructType({ qty: IntegerType });
const Rows = DictType(StringType, Row);
const Key = VariantType({ erp: StringType, own: StringType, plan: StringType });
const Stock = DictType(Key, Row);

const encodeInteger = encodeBeast2For(IntegerType);
const encodeString = encodeBeast2For(StringType);
const encodePatch = encodeBeast2For(PatchType(Stock));
const byKey = compareFor(Key);
const byName = compareFor(StringType);

/** The package's versions: 1.1.0 is 1.0.0 beside an input, 2.0.0 migrates its
 *  record, and 3.0.0 declares none. */
const VERSIONS = ['1.0.0', '1.1.0', '2.0.0', '3.0.0'] as const;

/** A record of three sources, one of them loaded: `receive` adds to what `own`
 *  holds of an item, and `patch` adds a row to `own` or to `plan`. */
const stock = (migrated: boolean) => e3.recordComposite('stock', Row, {
  sources: (source) => ({
    erp: source.load(StringType, Rows, ($, rows, _held, emit) => {
      $.for(rows, ($, row, item) => { $(emit.set(item, row)); });
    }),
    own: source.mutations(StringType),
    plan: source.mutations(StringType),
  }),
  initial: { own: new Map(), plan: new Map() },
  indexes: (index) => ({ by_qty: index.on(['qty']) }),
  mutations: (mutation, { state, edit }) => ({
    receive: mutation.edit(East.function([state, StringType, IntegerType, edit], NullType, ($, held, item, qty, emit) => {
      const had = $.let(held.get(variant('own', item), () => ({ qty: 0n })));
      $(emit.set(variant('own', item), { qty: had.qty.add(qty) }));
    })),
    patch: mutation.patch(),
  }),
  ...(migrated && {
    migrations: (migration) => [migration.rows('as_it_was', East.function([Key, Row], Row, (_$, _key, row) => row))],
  }),
});

/** A record that holds no state yet. */
const empty = e3.record('empty', IntegerType, {});
const note = e3.input('note', StringType, variant('value', 'one'));

/** A workspace that holds the record, and what runs its programs. */
interface Stocked {
  readonly storage: StorageBackend;
  readonly repo: string;
  readonly ws: string;
  readonly runner: InProcessUnitRunner;
}

/** Sends `receive`: one more of an item. */
const receive = ({ storage, repo, ws, runner }: Stocked, item: string, options: Partial<RecordMutateOptions> = {}): Promise<MutationOutcome> =>
  recordMutate(storage, runner, repo, ws, 'stock', 'receive', [encodeString(item), encodeInteger(1n)], { actor: 'contract', ...options });

/** Sends `patch`: a row for an item, in a source. */
const patch = (
  { storage, repo, ws, runner }: Stocked, source: 'own' | 'plan', item: string, options: Partial<RecordMutateOptions> = {},
): Promise<MutationOutcome> => recordMutate(storage, runner, repo, ws, 'stock', 'patch',
  [encodePatch(variant('patch', new SortedMap([[variant(source, item), variant('insert', { qty: 1n })]], byKey)))], { actor: 'contract', ...options });

/** What a request of the program says beside what it adds: its key, and that it
 *  follows a commit. */
const following = (after: string | null, key: string, name = FEED): Pick<RecordMutateOptions, 'idempotencyKey' | 'sender'> =>
  ({ idempotencyKey: key, sender: { name, after } });

/** Sends the program's request for an item, whose key is the item. */
const sends = (stocked: Stocked, item: string, after: string | null): Promise<MutationOutcome> => receive(stocked, item, following(after, item));

/** The commit a request is answered with, which is committed. */
async function committed(sending: Promise<MutationOutcome>): Promise<string> {
  const outcome = await sending;
  assert.ok(outcome.kind === 'committed', JSON.stringify(outcome));
  return outcome.commitHash;
}

/** Asserts a request of the program is refused as one that does not follow the
 *  last the record took from it. */
const refused = (sending: Promise<MutationOutcome>, after: string | null, last: { commit: string; key: string } | null): Promise<void> =>
  assert.rejects(sending, new RecordSenderError('stock', FEED, after, last));

/** Others write to the record, each with a key: as many as a record remembers,
 *  so it remembers none of the requests before. */
async function others(stocked: Stocked, count = RECORD_KEYS_REMEMBERED): Promise<void> {
  for (let i = 0; i < count; i++) await committed(receive(stocked, 'theirs', { idempotencyKey: `theirs-${i}` }));
}

/** How many of an item the record holds: how often its request was applied. */
async function applied({ storage, repo, ws }: Stocked, item: string, source: 'own' | 'plan' = 'own'): Promise<bigint> {
  const rows = await workspaceGetDataset(storage, repo, ws, [variant('field', 'records'), variant('field', 'stock')]) as ValueTypeOf<typeof Stock>;
  return rows.get(variant(source, item))?.qty ?? 0n;
}

/** What the record says of the programs that send to it. */
const sendersOf = ({ storage, repo, ws }: Stocked): ReturnType<typeof recordSenders> => recordSenders(storage, repo, ws, 'stock');

/** The record's ref, and its revision, which every write of it changes. */
const refOf = ({ storage, repo, ws }: Stocked) => storage.datasets.readVersioned(repo, ws, 'records/stock');

/** The workspace as a writer sees it that `other` beats to its first write of
 *  the record: it has read the record and run its program by then. */
function beatenBy(stocked: Stocked, other: () => Promise<unknown>): Stocked {
  let beaten = false;
  return {
    ...stocked,
    storage: writingRefs(stocked.storage, async (...write) => {
      if (!beaten) {
        beaten = true;
        await other();
      }
      return stocked.storage.datasets.writeIf(...write);
    }),
  };
}

/** What a record goes through between a request of the program and the next
 *  sending of it. */
interface Between {
  readonly name: string;
  /** Takes the workspace through it, `before` being the commit before the
   *  request's; and gives the workspace the record is asked in from then on. */
  readonly through: (stocked: Stocked, before: string, backend: () => Promise<Omit<Stocked, 'ws'>>) => Promise<Stocked>;
  /** Whether the record holds what the request added, and what it is; it does
   *  unless said. */
  readonly holds?: 'neither' | 'the last request alone';
}

/** A deploy of a version of the package. */
const deploys = ({ storage, repo, ws, runner }: Stocked, version: typeof VERSIONS[number], options: Parameters<typeof workspaceDeploy>[5] = {}): Promise<void> =>
  workspaceDeploy(storage, repo, ws, PKG, version, { runner, ...options });

/** A load of `erp`, of so many rows. */
async function loads({ storage, repo, ws, runner }: Stocked, count: number, qty: bigint): Promise<void> {
  const rows = new SortedMap(Array.from({ length: count }, (_, i): [string, { qty: bigint }] => [`item ${i}`, { qty }]), byName);
  const load = await recordLoad(storage, runner, repo, ws, 'stock', 'erp', await storeCollection(storage, repo, Rows, [{ elements: rows }]),
    { actor: 'contract', manual: true });
  assert.equal(load.kind, 'committed', JSON.stringify(load));
}

const BETWEEN: readonly Between[] = [
  { name: 'nothing', through: (stocked) => Promise.resolve(stocked) },
  {
    name: 'a load that changes a row, and one that writes its source anew',
    through: async (stocked) => {
      await loads(stocked, 1, 1n);
      // So many rows, beside the one, are not worked out as changes of them
      await loads(stocked, 5_000, 2n);
      return stocked;
    },
  },
  {
    name: 'a reindex',
    through: async (stocked) => {
      const { storage, repo, ws, runner } = stocked;
      await committed(recordReindex(storage, runner, repo, ws, 'stock', { actor: 'contract' }));
      return stocked;
    },
  },
  {
    name: 'a compaction with a gc',
    through: async (stocked) => {
      const { storage, repo, ws } = stocked;
      await committed(recordCompact(storage, repo, ws, 'stock', { actor: 'contract' }));
      await repoGc(storage, repo, { minAge: 0 });
      return stocked;
    },
  },
  {
    name: 'a rollback to the commit before it',
    through: async (stocked, before) => {
      const { storage, repo, ws, runner } = stocked;
      await committed(recordSystemCommit(storage, runner, repo, ws, 'stock', { name: '$rollback', target: { commit: before }, actor: 'contract' }));
      return stocked;
    },
    holds: 'the last request alone',
  },
  {
    name: 'a deploy that keeps the record',
    through: async (stocked) => {
      await deploys(stocked, '1.1.0');
      return stocked;
    },
  },
  {
    name: 'a deploy that migrates the record',
    through: async (stocked) => {
      await deploys(stocked, '2.0.0');
      return stocked;
    },
  },
  {
    name: 'a deploy that resets the record',
    through: async (stocked) => {
      // 1.0.0 is older than a record that 2.0.0 has migrated, and cannot keep it
      await deploys(stocked, '2.0.0');
      await deploys(stocked, '1.0.0', { schema: 'reset' });
      return stocked;
    },
    holds: 'neither',
  },
  {
    name: 'a deploy that drops the record, and one that declares it again',
    through: async (stocked) => {
      await deploys(stocked, '3.0.0', { allowDropRecords: true });
      await deploys(stocked, '1.0.0');
      return stocked;
    },
    holds: 'neither',
  },
  {
    name: 'a copy of the workspace, asked in the copy',
    through: async (stocked) => {
      const { storage, repo, ws } = stocked;
      await workspaceCopy(storage, repo, ws, `${ws}-copy`);
      return { ...stocked, ws: `${ws}-copy` };
    },
  },
  {
    name: 'a bundle of the workspace, asked in the workspace another store makes of it',
    through: async (stocked, _before, backend) => {
      const pieces: Uint8Array[] = [];
      await workspaceBundleExport(stocked.storage, stocked.repo, stocked.ws, new WritableStream<Uint8Array>({
        write: (piece) => {
          pieces.push(piece.slice());
        },
      }));
      const made = await backend();
      await workspaceBundleImport(made.storage, made.repo, 'made', pieces);
      return { ...made, ws: 'made' };
    },
  },
];

/**
 * Registers the contract suite of a program that sends a record one request
 * after another.
 *
 * @param setup - Makes a fresh backend and a repository in it for each call
 */
export function recordSenderTests(setup: BackendSetup): void {
  describe('a program that sends a record one request after another', () => {
    let dir: string;
    const zips: string[] = [];

    before(async () => {
      dir = mkdtempSync(join(tmpdir(), 'e3-contract-'));
      for (const version of VERSIONS) {
        const zip = join(dir, `${PKG}-${version}.zip`);
        const members = version === '3.0.0' ? [note] : [stock(version === '2.0.0'), empty, ...(version === '1.1.0' ? [note] : [])];
        await e3.export(e3.package(PKG, version, ...members), zip);
        zips.push(zip);
      }
    });

    after(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    const backend = async (t: TestContext): Promise<Omit<Stocked, 'ws'>> => {
      const { storage, repo } = await setup(t);
      return { storage, repo, runner: new InProcessUnitRunner({ repo }) };
    };

    /** A fresh backend that holds every version, and what makes a workspace in
     *  it with 1.0.0 deployed. */
    const lab = async (t: TestContext): Promise<() => Promise<Stocked>> => {
      const made = await backend(t);
      for (const zip of zips) await packageImport(made.storage, made.repo, zip);
      let count = 0;
      return async () => {
        const stocked = { ...made, ws: `stocked-${++count}` };
        await workspaceCreate(stocked.storage, stocked.repo, stocked.ws);
        await deploys(stocked, '1.0.0');
        return stocked;
      };
    };

    it('has each request taken that follows its last, refused that does not, and answered while it is among the record\'s last sixteen', async (t) => {
      const stocked = await (await lab(t))();
      assert.deepEqual(await sendersOf(stocked), new Map(), 'the record has taken none');
      const a = await committed(sends(stocked, 'a', null));
      assert.deepEqual(await sendersOf(stocked), new Map([[FEED, { commit: a, key: 'a' }]]));

      await refused(sends(stocked, 'first', null), null, { commit: a, key: 'a' });
      const never = '0'.repeat(64);
      await refused(sends(stocked, 'after another', never), never, { commit: a, key: 'a' });
      const b = await committed(sends(stocked, 'b', a));
      await refused(sends(stocked, 'after the one before', a), a, { commit: b, key: 'b' });

      // Fifteen others beside it: it is the oldest the record remembers
      await others(stocked, RECORD_KEYS_REMEMBERED - 1);
      assert.equal(await committed(sends(stocked, 'b', a)), b);
      assert.deepEqual(await sendersOf(stocked), new Map([[FEED, { commit: b, key: 'b' }]]), 'an answer changes nothing');
      await committed(receive(stocked, 'theirs', { idempotencyKey: 'the sixteenth' }));
      await refused(sends(stocked, 'b', a), a, { commit: b, key: 'b' });
      await refused(sends(stocked, 'a', null), null, { commit: b, key: 'b' });

      // Those with no key, and those of a program of another name, are others too
      await committed(receive(stocked, 'theirs'));
      const theirs = await committed(receive(stocked, 'theirs', following(null, 'a key', 'another feed')));
      const c = await committed(sends(stocked, 'c', b));
      assert.deepEqual(await sendersOf(stocked), new Map([[FEED, { commit: c, key: 'c' }], ['another feed', { commit: theirs, key: 'a key' }]]));
      for (const item of ['a', 'b', 'c']) assert.equal(await applied(stocked, item), 1n, item);
      for (const item of ['first', 'after another', 'after the one before']) assert.equal(await applied(stocked, item), 0n, item);
    });

    it('may have sent by its keys alone before: what it landed so is answered while the record remembers it, and its first request by its name follows none', async (t) => {
      const stocked = await (await lab(t))();
      const landed = await committed(receive(stocked, 'a', { idempotencyKey: 'a' }));
      assert.equal(await committed(sends(stocked, 'a', null)), landed);
      assert.deepEqual(await sendersOf(stocked), new Map(), 'an answer names no sender');
      const b = await committed(sends(stocked, 'b', null));
      assert.deepEqual(await sendersOf(stocked), new Map([[FEED, { commit: b, key: 'b' }]]));
      assert.equal(await applied(stocked, 'a'), 1n);
    });

    for (const { name, through, holds } of BETWEEN) {
      it(`has each request applied once after ${name}`, async (t) => {
        const workspace = await lab(t);
        const anew = holds === 'neither';

        // A request that landed
        const first = await workspace();
        const a = await committed(sends(first, 'a', null));
        const b = await committed(sends(first, 'b', a));
        const landed = await through(first, a, () => backend(t));
        const last = anew ? null : { commit: b, key: 'b' };
        const holding = { a: anew ? 0n : 1n, b: holds === undefined ? 1n : 0n };
        assert.deepEqual(await sendersOf(landed), new Map(last === null ? [] : [[FEED, last]]));
        if (anew) await refused(sends(landed, 'b', a), a, null);
        else await committed(sends(landed, 'b', a));
        assert.deepEqual({ a: await applied(landed, 'a'), b: await applied(landed, 'b') }, holding);

        await others(landed);
        await refused(sends(landed, 'b', a), a, last);
        await refused(sends(landed, 'another', a), a, last);
        assert.deepEqual({ a: await applied(landed, 'a'), b: await applied(landed, 'b') }, holding);
        const c = await committed(sends(landed, 'c', last?.commit ?? null));
        assert.deepEqual(await sendersOf(landed), new Map([[FEED, { commit: c, key: 'c' }]]));
        assert.deepEqual({ c: await applied(landed, 'c'), another: await applied(landed, 'another') }, { c: 1n, another: 0n });

        // One that never landed: it follows the last still, but where the record was begun anew
        const second = await workspace();
        const sent = await committed(sends(second, 'a', null));
        const unsent = await through(second, sent, () => backend(t));
        await others(unsent);
        if (anew) await refused(sends(unsent, 'b', sent), sent, null);
        else await committed(sends(unsent, 'b', sent));
        assert.equal(await applied(unsent, 'b'), anew ? 0n : 1n);
      });
    }

    /** The two ways a write goes on after another beat it: `receive` runs its
     *  program again, and `patch` is laid over what the other wrote. */
    const ways = [
      ['its program is run again', (stocked: Stocked, item: string, after: string) => sends(stocked, item, after)],
      ['its patch is laid again', (stocked: Stocked, item: string, after: string) => patch(stocked, 'own', item, following(after, item))],
    ] as const;
    for (const [way, send] of ways) {
      it(`has a request sent twice at once applied once, where ${way}: the one that comes second is answered with its commit, or refused once sixteen others have come between`, async (t) => {
        const workspace = await lab(t);
        for (const between of [0, RECORD_KEYS_REMEMBERED]) {
          const stocked = await workspace();
          const a = await committed(sends(stocked, 'a', null));
          let landed = '';
          const slow = send(beatenBy(stocked, async () => {
            landed = await committed(send(stocked, 'b', a));
            await others(stocked, between);
          }), 'b', a);
          await Promise.allSettled([slow]);
          if (between === 0) assert.equal(await committed(slow), landed);
          else await refused(slow, a, { commit: landed, key: 'b' });
          assert.equal(await applied(stocked, 'b'), 1n, `${between} others`);
        }
      });

      it(`has one of two requests taken that follow the same one, where ${way}`, async (t) => {
        const stocked = await (await lab(t))();
        const a = await committed(sends(stocked, 'a', null));
        let next = '';
        // Another run's, which writes to a source of its own
        const slow = send(beatenBy(stocked, async () => {
          next = await committed(patch(stocked, 'plan', 'c', following(a, 'c')));
        }), 'b', a);
        await Promise.allSettled([slow]);
        await refused(slow, a, { commit: next, key: 'c' });
        assert.equal(await applied(stocked, 'b'), 0n);
        assert.equal(await applied(stocked, 'c', 'plan'), 1n);
        await committed(send(stocked, 'b', next));
        assert.equal(await applied(stocked, 'b'), 1n, 'and is taken once it follows it');
      });
    }

    it('has a request applied once whose write landed with its answer lost: it is answered with its commit, or as its write ended once sixteen others have come between', async (t) => {
      const workspace = await lab(t);
      const reset = new Error('the connection was reset');
      for (const between of [0, RECORD_KEYS_REMEMBERED]) {
        const stocked = await workspace();
        const a = await committed(sends(stocked, 'a', null));
        const lost: Stocked = {
          ...stocked,
          storage: writingRefs(stocked.storage, async (...write) => {
            await stocked.storage.datasets.writeIf(...write);
            await others(stocked, between);
            throw reset;
          }),
        };
        const sending = sends(lost, 'b', a);
        if (between === 0) await committed(sending);
        else await assert.rejects(sending, reset);
        const last = (await sendersOf(stocked)).get(FEED);
        assert.equal(last?.key, 'b', 'the record names it');
        if (between > 0) await refused(sends(stocked, 'b', a), a, last);
        assert.equal(await applied(stocked, 'b'), 1n, `${between} others`);
      }
    });

    it('is told that a request is invalid with no key, or under a name that cannot be a file\'s, and nothing is written', async (t) => {
      const stocked = await (await lab(t))();
      const before = await refOf(stocked);
      assert.deepEqual(await receive(stocked, 'a', { sender: { name: FEED, after: null } }),
        { kind: 'invalid', message: `a request that names its sender goes with an idempotency key, and this one of '${FEED}' has none` });
      for (const name of [...MALFORMED_NAMES.sender, 'a "feed"']) {
        assert.deepEqual(await receive(stocked, 'a', following(null, 'a', name)),
          { kind: 'invalid', message: `the sender name ${JSON.stringify(name)} ${nameProblem('sender', name)}` });
      }
      assert.deepEqual(await refOf(stocked), before);
    });

    it('is told which slot of the record does not read, and a request of another program is still taken', async (t) => {
      const stocked = await (await lab(t))();
      const a = await committed(sends(stocked, 'a', null));
      await committed(receive(stocked, 'theirs', following(null, 'their key', 'another feed')));
      const held = await refOf(stocked);
      assert.ok(held?.ref.type === 'value');
      const versions = new Map([...held.ref.value.versions, ['$sender.another feed', 'not a request']]);
      await stocked.storage.datasets.write(stocked.repo, stocked.ws, 'records/stock', variant('value', { hash: held.ref.value.hash, versions }));

      const unread = /^the reserved slot '\$sender\.another feed' does not read: /;
      await assert.rejects(receive(stocked, 'theirs', following(null, 'their next', 'another feed')), { message: unread });
      await assert.rejects(sendersOf(stocked), { message: unread });
      await committed(sends(stocked, 'b', a));
      assert.equal(await applied(stocked, 'b'), 1n);
    });

    it('finds none in a record that holds no state yet, and no record of a name the package declares none by', async (t) => {
      const { storage, repo, ws } = await (await lab(t))();
      assert.deepEqual(await recordSenders(storage, repo, ws, 'empty'), new Map());
      await assert.rejects(recordSenders(storage, repo, ws, 'missing'), { message: 'record \'missing\' not found' });
    });
  });
}
