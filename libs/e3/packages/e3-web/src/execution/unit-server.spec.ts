/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A patch unit on a unit server: a browser's unit worker runs it over the
 * files it is sent, as east-node's `exec` runs one over a directory, and says
 * how it ended in the same words. What a patch writes, byte for byte, and each
 * of its refusals are east's own specs' and the runner corpus's; this holds
 * the server's part: the files it answers with, and what it writes to the
 * unit's stderr.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  Beast2ManifestWriter, ConflictError, DictType, IntegerType, SortedMap, StringType, UnitOutcomeType, UnitResultType, UnitType,
  applyFor, compareFor, decodeBeast2For, decodeCollectionManifest, dictPatchOpsType, diffFor, encodeBeast2For, equalFor, none, printFor, variant,
  type Unit, type UnitOutcome, type ValueTypeOf,
} from '@elaraai/east';
import type { UnitFile, WorkerMessage } from './protocol.js';
import { STANDARD_PLATFORMS, UnitServer } from './unit-server.js';

const TableType = DictType(IntegerType, StringType);
const OpsType = DictType(IntegerType, dictPatchOpsType(StringType));
type Table = ValueTypeOf<typeof TableType>;
/** A patch's ops by key, in key order: what {@link OpsType} holds. */
type Ops = SortedMap<bigint, unknown>;

const equalOutcome = equalFor(UnitOutcomeType);
const printOutcome = printFor(UnitOutcomeType);

/** Holds an outcome to the one expected, showing it otherwise. */
function assertOutcome(actual: UnitOutcome, expected: UnitOutcome): void {
  assert.ok(equalOutcome(actual, expected), `${printOutcome(actual)}, expected ${printOutcome(expected)}`);
}

/** A table of `rows` rows at every second key, so a key between two is free. */
function tableOf(rows: number): Table {
  return new SortedMap(Array.from({ length: rows }, (_, i) => [BigInt(2 * i), `row-${2 * i}`] as [bigint, string]), compareFor(IntegerType));
}

/** A table's manifest directory as the Writer writes it: its manifest, and
 *  each segment by its hash. */
function written(table: Table): { manifest: Uint8Array; segments: Map<string, Uint8Array> } {
  const segments = new Map<string, Uint8Array>();
  let manifest: Uint8Array | undefined;
  const writer = new Beast2ManifestWriter(TableType, {
    object: (hash, bytes) => { segments.set(hash, bytes.slice()); },
    manifest: (bytes) => { manifest = bytes.slice(); },
  });
  for (const pair of table) writer.add(pair);
  writer.finish();
  assert.ok(manifest !== undefined, 'the Writer wrote a manifest');
  // The header object is no segment: a patch's base is staged without it.
  segments.delete(decodeCollectionManifest(manifest).header);
  return { manifest, segments };
}

/** The files of a patch unit of one job: its base's manifest and segments,
 *  and its ops. */
function staged(table: Table, ops: Ops): UnitFile[] {
  const { manifest, segments } = written(table);
  return [
    ['base.beast2', manifest],
    ...[...segments].map(([hash, bytes]): UnitFile => [`base.beast2.segments/${hash}.beast2`, bytes]),
    ['ops.beast2', encodeBeast2For(OpsType)(ops as never)],
  ];
}

/** A patch unit of one job over the staged files. */
function patchUnit(platforms: string[] = []): Unit {
  return {
    work: variant('patch', { jobs: [{ base: 'base.beast2', ops: variant('file', 'ops.beast2'), fold: none, output: 'out.beast2' }] }),
    platforms,
    threads: 1n,
    fetch: false,
    result: 'result.beast2',
  };
}

/** `applyFor` of a table and ops. */
function applied(table: Table, ops: Ops): Table {
  return applyFor(TableType)(table, variant('patch', ops));
}

/** The message of the conflict `applyFor` raises for a table and ops. */
function conflictOf(table: Table, ops: Ops): string {
  try {
    applied(table, ops);
  } catch (err) {
    if (err instanceof ConflictError) return err.message;
    throw err;
  }
  throw new Error('the ops apply');
}

/** Sends a unit server a unit and its files, as a host does, and gathers what
 *  it answers. */
async function serve(unit: Unit, files: UnitFile[]): Promise<{ outcome: UnitOutcome; files: Map<string, Uint8Array>; stderr: string; stdout: string }> {
  const messages: WorkerMessage[] = [];
  const server = new UnitServer({ postMessage: (message) => { messages.push(message); } }, { platforms: STANDARD_PLATFORMS });
  await server.receive({ kind: 'start', port: null });
  await server.receive({ kind: 'run', id: 7, unit: encodeBeast2For(UnitType)(unit), files });
  assert.deepEqual(messages[0], { kind: 'ready', lifeline: null });
  const done = messages.at(-1);
  assert.ok(done !== undefined && done.kind === 'done' && done.id === 7, `the unit is answered done: ${done?.kind}`);
  const logs = messages.slice(1, -1);
  assert.ok(logs.every((message) => message.kind === 'log' && message.id === 7), 'between them, only what its console wrote');
  const text = (stream: 'stdout' | 'stderr'): string =>
    logs.map((message) => message.kind === 'log' && message.stream === stream ? message.text : '').join('');
  return { outcome: decodeBeast2For(UnitResultType)(done.result).outcome, files: new Map(done.files), stderr: text('stderr'), stdout: text('stdout') };
}

describe('a patch unit on a unit server', () => {
  it('answers the Writer\'s manifest of the result, and beside it only the segments the patch made', async () => {
    const table = tableOf(20_000);
    const ops: Ops = new SortedMap<bigint, unknown>([
      [10n, variant('delete', 'row-10')],
      [20_001n, variant('insert', 'a new row')],
      [30_000n, variant('update', diffFor(StringType)('row-30000', 'changed'))],
    ], compareFor(IntegerType));
    const base = written(table);
    assert.ok(base.segments.size > 8, `the base spans segments: ${base.segments.size}`);
    const expected = written(applied(table, ops));

    const answer = await serve(patchUnit(), staged(table, ops));
    assertOutcome(answer.outcome, variant('ok', null));
    assert.equal(answer.stderr, '', 'a unit that ended ok writes nothing to its stderr');
    assert.deepEqual(answer.files.get('out.beast2'), expected.manifest, 'the manifest is the Writer\'s of the result');
    const made = [...expected.segments.keys()].filter((hash) => !base.segments.has(hash)).sort();
    assert.ok(made.length > 0 && made.length <= 6, `three ops change few segments: ${made.length}`);
    const prefix = 'out.beast2.segments/';
    const wrote = [...answer.files.keys()].filter((path) => path.startsWith(prefix)).map((path) => path.slice(prefix.length, -'.beast2'.length)).sort();
    assert.deepEqual(wrote, made, 'beside it, the segments the patch made and no other');
    for (const hash of made) assert.deepEqual(answer.files.get(`${prefix}${hash}.beast2`), expected.segments.get(hash), `segment ${hash}`);
    assert.deepEqual([...answer.files.keys()].filter((path) => path !== 'out.beast2' && !path.startsWith(prefix)), [], 'and no other file');
  });

  it('answers ops its base refuses as a conflict, written to the unit\'s stderr as east-node\'s exec writes it, and no manifest', async () => {
    const table = tableOf(20_000);
    const ops: Ops = new SortedMap<bigint, unknown>([
      [3n, variant('insert', 'a new row')],
      [30_000n, variant('insert', 'held already')],
    ], compareFor(IntegerType));
    const message = conflictOf(table, ops);

    const answer = await serve(patchUnit(), staged(table, ops));
    assertOutcome(answer.outcome, variant('conflict', { job: 0n, message, locations: [] }));
    assert.equal(answer.stderr, `Conflict: job 0: ${message}\n`);
    assert.equal(answer.stdout, '');
    assert.ok(!answer.files.has('out.beast2'), 'no manifest is written');
  });

  it('answers a patch unit it refuses as a failure, written to the unit\'s stderr after `Error: `', async () => {
    const table = tableOf(600);
    const ops: Ops = new SortedMap<bigint, unknown>([[3n, variant('insert', 'a new row')]], compareFor(IntegerType));
    const message = 'exec: patch: a patch calls no platform function, and its unit names platforms';

    const answer = await serve(patchUnit(['@elaraai/east-node-std']), staged(table, ops));
    assertOutcome(answer.outcome, variant('failed', { message, locations: [] }));
    assert.equal(answer.stderr, `Error: ${message}\n`);
    assert.ok(!answer.files.has('out.beast2'), 'no manifest is written');
  });
});
