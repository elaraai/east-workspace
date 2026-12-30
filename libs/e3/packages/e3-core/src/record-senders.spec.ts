/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What the e3 skill's guide gives a program that sends a record one request
 * after another (`libs/e3/reference/from-code.md`), run word for word as it is
 * written there:
 *
 * - **the program's own lines**, over the sender it names: stopped before and
 *   after each thing it calls and started again, and two runs of it at once,
 *   whatever others write between, have each file taken once;
 * - **the mutation that asks it by itself**: of two requests that follow the
 *   same one it takes one, and one sent again late is not taken again.
 *
 * What the record does with a sender's requests is its contract
 * (`contract/record-senders.ts`), which every backend runs.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DictType, East, IntegerType, NullType, StringType, StructType, decodeBeast2For, encodeBeast2For, variant, type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import { RecordSenderError } from './errors.js';
import { packageImport } from './package-files.js';
import { RECORD_KEYS_REMEMBERED, recordMutate, recordSenders, type MutationOutcome } from './records.js';
import { InMemoryStorage } from './storage/in-memory/InMemoryStorage.js';
import { createTempDir, gated, removeTempDir } from './test-helpers.js';
import { workspaceGetDataset } from './trees.js';
import { InProcessUnitRunner } from './verify/sim-runner.js';
import { workspaceDeploy } from './workspace-files.js';
import { workspaceCreate } from './workspaces.js';

const GUIDE = new URL('../../../../reference/from-code.md', import.meta.url);

/** The code block of the guide that begins so. */
function guideBlock(beginning: string): string {
  const text = readFileSync(GUIDE, 'utf8').replaceAll('\r\n', '\n');
  const start = text.indexOf(`\`\`\`ts\n${beginning}`);
  assert.ok(start >= 0, `the guide has a block that begins "${beginning}"`);
  return text.slice(start + '```ts\n'.length, text.indexOf('\n```', start));
}

const REPO = 'guide';
const Files = DictType(StringType, IntegerType);
const encodeInteger = encodeBeast2For(IntegerType);
const encodeString = encodeBeast2For(StringType);

/** The record the program sends to: how often each file was taken. */
const stock = e3.record('stock', Files, {
  initial: new Map(),
  mutations: (mutation) => ({
    receive: mutation.edit(East.function([Files, StringType, e3.mutation.editType(Files)], NullType, ($, taken, file, edit) => {
      const times = $.let(taken.get(file, () => 0n));
      $(edit.set(file, times.add(1n)));
    })),
  }),
});

/** A file, as the program holds one. */
interface GivenFile {
  readonly hash: string;
  readonly args: Uint8Array[];
}
const file = (hash: string): GivenFile => ({ hash, args: [encodeString(hash)] });

/** What the lines name: the guide's, and nothing else. */
const NAMES = ['storage', 'runner', 'repo', 'ws', 'actor', 'done', 'files', 'refused', 'recordSenders', 'recordMutate'] as const;
type Program = (...given: unknown[]) => Promise<void>;
const AsyncFunction = (async () => {}).constructor as new (...source: string[]) => Program;

/** Passes each thing a run of the program calls, in order: a case stops it
 *  there, or has it stand still. */
type Gate = <T>(call: () => Promise<T>) => Promise<T>;

describe('the guide to a program that sends a record one request after another', () => {
  const storage = new InMemoryStorage();
  const runner = new InProcessUnitRunner({ repo: REPO });
  let dir: string;
  let program: Program;
  let workspaces = 0;

  /** The repository, with packages of the records in it. */
  before(async () => {
    dir = createTempDir();
    await storage.repos.create(REPO);
    const zip = join(dir, 'stock.zip');
    await e3.export(e3.package('stock', '1.0.0', stock), zip);
    await packageImport(storage, REPO, zip);
    program = new AsyncFunction(...NAMES, guideBlock('// `done` is the program\'s own list'));
  });
  after(() => removeTempDir(dir));

  /** A workspace of its own that holds a package's record. */
  async function workspace(name: string): Promise<string> {
    const ws = `ws-${++workspaces}`;
    await workspaceCreate(storage, REPO, ws);
    await workspaceDeploy(storage, REPO, ws, name, '1.0.0', { runner });
    return ws;
  }

  /** How often each file was taken. */
  async function taken(ws: string): Promise<Record<string, bigint>> {
    const files = await workspaceGetDataset(storage, REPO, ws, [variant('field', 'records'), variant('field', 'stock')]) as ValueTypeOf<typeof Files>;
    return Object.fromEntries([...files].filter(([name]) => name !== 'theirs'));
  }

  /** Others write to the record, so it remembers no request before theirs. */
  async function others(ws: string): Promise<void> {
    for (let i = 0; i < RECORD_KEYS_REMEMBERED; i++) {
      const theirs = await recordMutate(storage, runner, REPO, ws, 'stock', 'receive', file('theirs').args, { actor: 'other', idempotencyKey: `theirs-${i}` });
      assert.equal(theirs.kind, 'committed');
    }
  }

  /** One run of the lines, over the program's list. */
  function run(ws: string, list: Set<string>, files: readonly GivenFile[], gate: Gate = (call) => call()): Promise<void> {
    const done = {
      add: (hash: string) => gate(() => Promise.resolve(list.add(hash))),
      has: (hash: string) => gate(() => Promise.resolve(list.has(hash))),
    };
    const refused = (given: GivenFile, said: MutationOutcome): void => assert.fail(`${given.hash} was refused: ${said.kind}`);
    return program(storage, runner, REPO, ws, 'feed', done, files, refused,
      (...args: Parameters<typeof recordSenders>) => gate(() => recordSenders(...args)),
      (...args: Parameters<typeof recordMutate>) => gate(() => recordMutate(...args)));
  }

  const FILES = ['first', 'second', 'third'].map(file);
  const once = (files: readonly GivenFile[]): Record<string, bigint> => Object.fromEntries(files.map(({ hash }) => [hash, 1n]));

  for (const [between, write] of [['nothing', () => Promise.resolve()], ['sixteen others', others]] as const) {
    it(`has each file taken once wherever the program stops, started again after ${between} with a new file before the others, and those in another order`, async () => {
      class Stopped extends Error {}
      let calls = 0;
      const whole = await workspace('stock');
      await run(whole, new Set(), FILES, (call) => {
        calls++;
        return call();
      });
      assert.deepEqual(await taken(whole), once(FILES));
      assert.ok(calls > 3 * FILES.length, `${calls} calls`);

      const next = [file('new'), ...[...FILES].reverse()];
      for (let stop = 1; stop <= calls; stop++) {
        for (const when of ['before', 'after'] as const) {
          const at = `stopped ${when} call ${stop} of ${calls}`;
          const ws = await workspace('stock');
          const list = new Set<string>();
          let nth = 0;
          await assert.rejects(run(ws, list, FILES, async (call) => {
            const here = ++nth === stop;
            if (here && when === 'before') throw new Stopped();
            const answer = await call();
            if (here) throw new Stopped();
            return answer;
          }), Stopped, at);
          await write(ws);
          await run(ws, list, next);
          assert.deepEqual(await taken(ws), once(next), at);
          assert.deepEqual([...list].sort(), next.map(({ hash }) => hash).sort(), `${at}, and each is written down`);
        }
      }
    });
  }

  const [first, second] = FILES as [GivenFile, GivenFile, GivenFile];
  for (const [quick, meanwhile, sent] of [
    ['gives the other file, and then the one the slow one is at, sixteen others writing between', [first, 'others', second], 'done'],
    ['gives the other file, and then the one the slow one is at, sixteen others writing after it', [first, second, 'others'], 'refused'],
    ['gives the one the slow one is at, and then the other file, sixteen others writing between', [second, 'others', first], 'refused'],
  ] as const) {
    it(`has each file taken once by two runs at once, the slow one standing still before each thing it calls while the quick one ${quick}`, async () => {
      const ends: ('done' | 'refused')[] = [];
      for (let stand = 1, stood = true; stood; stand++) {
        const ws = await workspace('stock');
        const list = new Set<string>();
        const [standing, goOn] = [gated<void>(), gated<void>()];
        let calls = 0;
        const slow = run(ws, list, [second, first], async (call) => {
          if (++calls === stand) {
            standing.open();
            await goOn.opened;
          }
          return call();
        }).then(() => 'done' as const, (err: unknown) => {
          assert.ok(err instanceof RecordSenderError, String(err));
          return 'refused' as const;
        });
        // Past its last call it stands still nowhere, and is done
        stood = await Promise.race([standing.opened.then(() => true), slow.then(() => false)]);
        for (const step of meanwhile) await (step === 'others' ? others(ws) : run(ws, list, [step]));
        goOn.open();
        ends.push(await slow);
        assert.deepEqual(await taken(ws), once([first, second]), `it stood before call ${stand}`);
        await run(ws, list, FILES);
        assert.deepEqual(await taken(ws), once(FILES), `it stood before call ${stand}, and the next run goes on`);
      }
      assert.equal(ends[2], sent, 'its third call sends the file: the record remembers still that it took it, or refuses it');
      assert.equal(ends.length, 10, 'nine calls of the slow run, and none');
    });
  }

  it('gives a mutation that asks by itself: it takes one of two requests that follow the same one, and one sent again late fails', async () => {
    const declare = new Function('e3', 'East', 'StructType', 'DictType', 'IntegerType', 'StringType',
      `${guideBlock('const StockType =')}\nreturn stock;`) as (...given: unknown[]) => Parameters<typeof e3.package>[2];
    const zip = join(dir, 'asking.zip');
    await e3.export(e3.package('asking', '1.0.0', declare(e3, East, StructType, DictType, IntegerType, StringType)), zip);
    await packageImport(storage, REPO, zip);
    const ws = await workspace('asking');

    const send = async (program: string, after: string, key: string): Promise<MutationOutcome['kind']> => {
      const said = await recordMutate(storage, runner, REPO, ws, 'stock', 'receive',
        [encodeString(program), encodeString(after), encodeString(key), encodeInteger(1n)], { actor: program, idempotencyKey: key });
      if (said.kind === 'failed') assert.match(said.stderr, new RegExp(`${key} does not follow the last request of ${program}`));
      return said.kind;
    };
    const total = async (): Promise<bigint> => {
      const ref = await storage.datasets.read(REPO, ws, 'records/stock');
      assert.ok(ref?.type === 'value');
      return decodeBeast2For(StructType({ total: IntegerType, last: DictType(StringType, StringType) }))(await storage.objects.read(REPO, ref.value.hash)).total;
    };

    assert.equal(await send('feed', '', 'a'), 'committed');
    assert.deepEqual((await Promise.all([send('feed', 'a', 'b'), send('feed', 'a', 'c')])).sort(), ['committed', 'failed']);
    assert.equal(await total(), 2n);
    assert.equal(await send('feed', '', 'a'), 'committed', 'sent again at once, it is answered with its commit');
    assert.equal(await total(), 2n);
    for (let i = 0; i < RECORD_KEYS_REMEMBERED; i++) assert.equal(await send('other', i === 0 ? '' : `other ${i - 1}`, `other ${i}`), 'committed');
    assert.equal(await send('feed', '', 'a'), 'failed');
    assert.equal(await total(), 2n + BigInt(RECORD_KEYS_REMEMBERED));
  });
});
