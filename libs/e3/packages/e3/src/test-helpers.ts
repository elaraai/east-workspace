/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Test helpers for the e3 SDK's specs: East values written as East prints
 * them and read by its parser, an assertion over decoded East values, the
 * seeded stream a spec draws its rows from, a generated program run as its
 * unit runs it, what every index's spec asks of its programs — the entries a
 * build emits, the delta a write emits, and that the one maintains what the
 * other rebuilds — and an exported package's zip read back: its entries, and
 * its task objects. The SDK's own modules never import this one; its specs do.
 */

import assert from 'node:assert/strict';
import * as path from 'node:path';
import yauzl from 'yauzl';
import {
  DateTimeType, DictType, East, SortedMap, StringType, StructType, compareFor, decodeBeast2For, encodeBeast2For, encodeBeast2PagedFor, equalFor,
  parseFor, printFor, printType, variant,
  type EastType, type EastTypeValue, type ValueTypeOf,
} from '@elaraai/east';
import { decodePackageObject, decodeTaskObject, type PackageObject, type TaskObject } from '@elaraai/e3-types';
import { export_ } from './export.js';
import { package_ } from './package.js';
import { buildMutationProgram, indexBuildProgram, type GeneratedBefore, type GeneratedProgram } from './record-programs.js';
import type { MutationDef, RecordDef, RecordIndexDef } from './types.js';

// A seeded stream of numbers in [0, 1) (mulberry32), the same rows on every
// run of a spec that draws them: East's own, which its fuzz generator draws from
export { randomStream as seededStream } from '@elaraai/east/internal';

/**
 * A value written as East prints one, read by East's parser.
 *
 * @param type - The value's type
 * @param text - The value, as East prints it
 * @returns The value
 * @throws {Error} When the text is no value of the type, naming the type and why
 */
export function parsed<T extends EastType>(type: T, text: string): ValueTypeOf<T> {
  const read = parseFor(type)(text);
  if (!read.success) throw new Error(`not a ${printType(type)}: ${read.error}`);
  return read.value;
}

/**
 * An instant written as East prints one, read by East's parser.
 *
 * @param text - The instant, as East prints it: `2026-10-05T00:00:00.000`
 * @returns The instant
 * @throws {Error} When the text is no instant East reads, saying why
 */
export function at(text: string): ValueTypeOf<typeof DateTimeType> {
  return parsed(DateTimeType, text);
}

/**
 * Asserts an East value equals the one expected, by its type, printing both
 * as East prints them when it does not.
 *
 * @param type - The values' type
 * @param actual - The value a spec read
 * @param expected - The value it expects
 * @param what - What the value is, for the failure's first line
 * @throws {AssertionError} When the two differ
 */
export function assertEast<T extends EastType>(type: T, actual: unknown, expected: ValueTypeOf<T>, what: string): void {
  if (equalFor(type)(actual as ValueTypeOf<T>, expected)) return;
  const print = printFor(type);
  assert.fail(`${what}:\n  got      ${print(actual as ValueTypeOf<T>)}\n  expected ${print(expected)}`);
}

/**
 * Reads a zip's entries, each file's bytes by its path: what a spec reads an
 * exported package back with.
 *
 * @param zipPath - The zip
 * @returns Each entry's bytes, by its path, a directory's entry left out
 */
export function readZip(zipPath: string): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err) return reject(err);
      if (!zipfile) return reject(new Error('No zipfile'));
      const entries = new Map<string, Buffer>();
      zipfile.readEntry();
      zipfile.on('entry', (entry: yauzl.Entry) => {
        if (entry.fileName.endsWith('/')) return zipfile.readEntry();
        zipfile.openReadStream(entry, (failed, stream) => {
          if (failed) return reject(failed);
          if (!stream) return reject(new Error('No read stream'));
          const chunks: Buffer[] = [];
          stream.on('data', (chunk: Buffer) => chunks.push(chunk));
          stream.on('end', () => {
            entries.set(entry.fileName, Buffer.concat(chunks));
            zipfile.readEntry();
          });
        });
      });
      zipfile.on('end', () => resolve(entries));
      zipfile.on('error', reject);
    });
  });
}

/** A package a spec exported, read back from its zip. */
export interface ExportedPackage {
  /** The package object. */
  readonly pkg: PackageObject;
  /** Each of its tasks' objects, by the task's name. */
  readonly tasks: Map<string, TaskObject>;
  /** An object of the bundle, by its hash. */
  readonly object: (hash: string) => Uint8Array;
}

/**
 * Exports items as version 1.0.0 of a package to a zip in a directory, and
 * reads it back: its package object, each task's object, and a reader of the
 * bundle's objects.
 *
 * @param dir - The directory the zip is written to
 * @param name - The package's name, and the zip's
 * @param items - What the package holds
 * @returns The package as exported
 * @throws {AssertionError} From `object`, when the bundle holds no such object
 */
export async function exportedPackage(dir: string, name: string, ...items: Parameters<typeof package_>[2][]): Promise<ExportedPackage> {
  const zipPath = path.join(dir, `${name}.zip`);
  await export_(package_(name, '1.0.0', ...items), zipPath);
  const entries = await readZip(zipPath);
  const object = (hash: string): Uint8Array => {
    const bytes = entries.get(`objects/${hash.slice(0, 2)}/${hash.slice(2)}.beast2`);
    assert.ok(bytes, `missing object ${hash}`);
    return new Uint8Array(bytes);
  };
  const pkg = decodePackageObject(object(decodeBeast2For(StringType)(entries.get(`packages/${name}/1.0.0.beast2`)!)));
  const tasks = new Map<string, TaskObject>([...pkg.tasks].map(([task, hash]) => [task, decodeTaskObject(object(hash))]));
  return { pkg, tasks, object };
}

/**
 * The entries an index's build program emits for a record's rows: each entry's
 * key, `{ ik, k }`, and what it carries, in the order the program reads the
 * rows.
 *
 * @param recordType - The record's state type
 * @param def - The index, as its record builds it
 * @param rows - The record's rows
 * @returns Each entry and its value
 */
export function indexEntries(recordType: EastType, def: RecordIndexDef, rows: unknown): [unknown, unknown][] {
  const out: [unknown, unknown][] = [];
  const run = indexBuildProgram(recordType, def).compile([]) as (piece: unknown, emit: (entry: unknown, value: unknown) => null) => unknown;
  run(rows, (entry, value) => {
    out.push([entry, value]);
    return null;
  });
  return out;
}

/**
 * A generated program as its unit runs it, in this process: the functions
 * before it in turn, and then the program.
 *
 * @param generated - The program
 * @returns It, called with its inputs and the emit its output is given to
 */
export function compiledProgram({ program, before }: GeneratedProgram): (...inputsAndEmit: unknown[]) => unknown {
  const run = program.compile([]) as (...inputsAndEmit: unknown[]) => unknown;
  const steps = before.map(compiledBefore);
  return (...inputsAndEmit) => {
    const inputs = inputsAndEmit.slice(0, -1);
    const emitted = steps.reduce<unknown[]>((given, step) => [step(...given, ...inputs)], []);
    return run(...emitted, ...inputsAndEmit);
  };
}

/**
 * A function that runs before a program, called with what its unit gives it:
 * the Dict of what it emits. Each entry is written as it is emitted, so a value
 * changed afterwards is read as it was then, and put in the order of its keys.
 * A key emitted again is made one by the function's merge, the earlier first,
 * or refused, in the runner's words, where it has none. The runners' own are
 * held to the same in e3-core's specs.
 */
function compiledBefore({ program, merge }: GeneratedBefore): (...inputs: unknown[]) => SortedMap<unknown, unknown> {
  const run = program.compile([]) as (...inputsAndEmit: unknown[]) => unknown;
  const merged = merge?.compile([]) as ((key: unknown, earlier: unknown, later: unknown) => unknown) | undefined;
  const { inputs: parameters } = program.ir.value.type.value as { inputs: EastTypeValue[] };
  const { inputs: [keyType, valueType] } = parameters.at(-1)!.value as { inputs: [EastTypeValue, EastTypeValue] };
  const order = compareFor(keyType) as (a: unknown, b: unknown) => 1 | 0 | -1;
  const encode = encodeBeast2For(valueType) as (value: unknown) => Uint8Array;
  const decode = decodeBeast2For(valueType) as (bytes: Uint8Array) => unknown;
  return (...inputs) => {
    const written = new SortedMap<unknown, Uint8Array>(undefined, order);
    run(...inputs, (key: unknown, value: unknown) => {
      const bytes = encode(value);
      const held = written.get(key);
      if (held !== undefined && merged === undefined) {
        throw new Error(`beast2 v5: duplicate Dict key emitted: ${(printFor(keyType) as (key: unknown) => string)(key)} — Dict keys must be unique`);
      }
      written.set(key, held === undefined ? bytes : encode(merged!(key, decode(held), decode(bytes))));
      return null;
    });
    return new SortedMap([...written].map(([key, bytes]) => [key, decode(bytes)] as const), order);
  };
}

/** One entry of a write's delta: the target it changes — `primary`, or an index's name — its key there, and its op. */
export interface WrittenChange {
  readonly target: string;
  readonly key: unknown;
  readonly op: variant<string, unknown>;
}

/**
 * The delta a record's write emits for the record going from one state to
 * another, the patch between them East's own diff: each entry's target, its
 * key there and its op.
 *
 * @param rec - The record, as its package assembles it
 * @param patch - Its `patch` mutation
 * @param before - The state the record holds
 * @param after - The state the write leaves
 * @returns The delta's entries, in the order the program emits them
 */
export function writtenDelta(rec: RecordDef, patch: MutationDef, before: unknown, after: unknown): WrittenChange[] {
  const state: EastType = rec.type;
  const diff = East.compile(East.patchesFor(state).diff, []) as (a: unknown, b: unknown) => unknown;
  const run = compiledProgram(buildMutationProgram(rec, patch));
  const changes: WrittenChange[] = [];
  run(before, diff(before, after), (key: variant<string, unknown>, op: variant<string, variant<string, unknown>>) => {
    changes.push({ target: key.type, key: key.value, op: op.value });
    return null;
  });
  return changes;
}

/**
 * Holds each of a record's indexes of entries, as a write of `before` to
 * `after` maintains it, to what a rebuild of `after` emits, and that the write
 * changes each: byte for byte, as e3 stores a collection, each entry's bytes
 * its own — a rebuild hands every entry of a row the one value, and a write's
 * updates hand each its own copy, which a whole-value encoding would tell
 * apart.
 *
 * @param rec - The record, a Dict, as its package assembles it
 * @param patch - Its `patch` mutation
 * @param indexes - Its indexes of entries: every kind but a summary
 * @param before - The state the record holds
 * @param after - The state the write leaves
 * @throws {AssertionError} When an index is left unchanged, or as maintained differs from its rebuild, naming it
 */
export function assertMaintainedIsRebuilt(rec: RecordDef, patch: MutationDef, indexes: readonly RecordIndexDef[], before: unknown, after: unknown): void {
  const state: EastType = rec.type;
  if (state.type !== 'Dict') throw new Error(`an index is over a Dict record, and '${rec.name}' holds ${printType(state)}`);
  const changes = writtenDelta(rec, patch, before, after);
  for (const index of indexes) {
    const rowKey: EastType = state.key;
    const keyType: EastType = StructType({ ik: index.keyType, k: rowKey });
    const collection: EastType = DictType(keyType, index.valueType);
    const order = compareFor(keyType) as (a: unknown, b: unknown) => 1 | 0 | -1;
    const entries = (rows: unknown): SortedMap<unknown, unknown> => new SortedMap<unknown, unknown>(indexEntries(rec.type, index, rows), order);
    const held = entries(before);
    const rebuilt = entries(after);
    const ops = new SortedMap<unknown, unknown>(changes.filter((change) => change.target === index.name).map((change) => [change.key, change.op]), order);
    assert.ok(ops.size > 0, `${index.name}: the write changes it`);
    const apply = East.compile(East.patchesFor(collection).apply, []) as (value: unknown, patch: unknown) => unknown;
    const maintained = apply(held, variant('patch', ops));
    const encode = encodeBeast2PagedFor(collection) as (value: unknown) => Uint8Array;
    assert.deepEqual(encode(maintained), encode(rebuilt), `${index.name}: maintained is rebuilt, byte for byte`);
  }
}
