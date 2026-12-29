/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * What a deploy reads of its package. One an SDK too old for this release
 * exported is refused, whichever of the package's objects does not read, before
 * the deploy changes the workspace, and the workspace stays as it was. And the
 * package is the one the workspace comes to name.
 */

import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import {
  ArrayType, DictType, East, IntegerType, StringType, StructType, VariantType, encodeBeast2For, equalFor, none, some, variant, type EastType, type ValueTypeOf,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import {
  DatasetRefType, EnvironmentSpecType, FunctionObjectType, MigrationObjectType, MutationObjectType, PackageObjectType, RecordObjectType,
  TaskObjectType, decodeFunctionObject, decodeMigrationObject, decodeMutationObject, decodeRecordObject, decodeTaskObject,
  type DatasetRef, type PackageObject,
} from '@elaraai/e3-types';
import { join } from 'node:path';
import { packageImport } from './package-files.js';
import { packageRead } from './packages.js';
import { InMemoryStorage } from './storage/in-memory/InMemoryStorage.js';
import { createTempDir, removeTempDir } from './test-helpers.js';
import { recordDescribe, recordHistory } from './records.js';
import { workspaceDeploy, workspaceGetPackage } from './workspaces.js';

const Row = StructType({ title: StringType });
const Rows = DictType(StringType, Row);

/** A package that holds one of every object a deploy reads: a task, a loop
 *  whose step is two tasks and its condition one, a function, and a record's
 *  mutation and migration. */
const pkg = e3.package('every', '1.0.0',
  e3.task('count', [e3.input('n', IntegerType, variant('value', 1n))], East.function([IntegerType], IntegerType, ($, n) => n)),
  e3.function('double', East.function([IntegerType], IntegerType, ($, n) => n.multiply(2n))),
  e3.record('rows', Rows, {
    initial: new Map(),
    mutations: (mutation) => ({ clear: mutation.reduce(East.function([Rows], Rows, ($, _rows) => $.const(new Map(), Rows))) }),
    migrations: (migration) => [migration.rows('retitle', East.function([StringType, Row], Row, ($, _id, row) => row))],
  }));

describe('a deploy\'s reads of its package', () => {
  let storage: InMemoryStorage;
  let whole: PackageObject;
  const repo = 'repo';

  before(async () => {
    const dir = createTempDir();
    try {
      storage = new InMemoryStorage();
      await storage.repos.create(repo);
      await e3.export(pkg, join(dir, 'every.zip'));
      await packageImport(storage, repo, join(dir, 'every.zip'));
      whole = await packageRead(storage, repo, pkg.name, pkg.version);
      await workspaceDeploy(storage, repo, 'main', pkg.name, pkg.version);
    } finally {
      removeTempDir(dir);
    }
  });

  const read = (hash: string): Promise<Uint8Array> => storage.objects.read(repo, hash);
  const write = <T extends EastType>(type: T, value: ValueTypeOf<T>): Promise<string> => storage.objects.write(repo, encodeBeast2For(type)(value));

  /** Deploys the package `changed` over the workspace, and checks it is
   *  refused with `words` and leaves the workspace what it held. */
  async function refused(changed: PackageObject, words: RegExp): Promise<void> {
    await storage.refs.packageWrite(repo, pkg.name, '2.0.0', await write(PackageObjectType, changed));
    const held = async () => ({
      package: await workspaceGetPackage(storage, repo, 'main'),
      history: (await recordHistory(storage, repo, 'main', 'rows')).map(({ hash }) => hash),
      refs: [...await storage.datasets.readAll(repo, 'main')],
      record: (await recordDescribe(storage, repo, 'main', 'rows'))?.name,
    });
    const before = await held();
    for (const plan of [true, false]) await assert.rejects(workspaceDeploy(storage, repo, 'main', pkg.name, '2.0.0', { plan }), words);
    assert.deepEqual(await held(), before);
  }
  /** The package with its record's object changed. */
  async function withRecord(change: (record: ReturnType<typeof decodeRecordObject>) => Partial<ReturnType<typeof decodeRecordObject>>): Promise<PackageObject> {
    const record = decodeRecordObject(await read(whole.records.get('rows')!));
    return { ...whole, records: new Map([['rows', await write(RecordObjectType, { ...record, ...change(record) })]]) };
  }

  it('refuses a task, a task of a loop\'s step, its condition\'s, and the loop a task collects', async () => {
    const task = decodeTaskObject(await read(whole.tasks.get('count')!));
    const { output: _output, ...fields } = TaskObjectType.fields;
    const unread = await write(StructType(fields), task);
    const words = /the task object does not decode: the package was exported by an older e3 SDK — re-export it with the current one/;
    const loop = (step: string, condition: string) => write(TaskObjectType, {
      ...task,
      body: variant('loop', {
        state: 0n, over: none, max: some(0n), condition: some({ name: '$condition', task: condition, inputs: [] }),
        tasks: [{ name: 'step', task: step, inputs: [] }], next: 0n, part: none,
      }),
      runner: variant('custom', { command: [] }),
    });
    const reads = whole.tasks.get('count')!;
    for (const [named, hash] of [
      ['a task', unread], ['a step\'s task', await loop(unread, reads)], ['a condition\'s', await loop(reads, unread)],
      ['a step\'s task of a loop in a loop', await loop(await loop(unread, reads), reads)],
      ['the loop a task collects', await write(TaskObjectType, { ...task, body: variant('collect', { loop: unread, type: variant('Integer', null) }) })],
    ] as const) {
      await refused({ ...whole, tasks: new Map([[named, hash]]) }, words);
    }
  });

  it('refuses a function, and the environment a task or a function names', async () => {
    const fn = decodeFunctionObject(await read(whole.functions.get('double')!));
    const { bodyIr: _bodyIr, ...fields } = FunctionObjectType.fields;
    await refused({ ...whole, functions: new Map([['double', await write(StructType(fields), fn)]]) },
      /the function object does not decode: the package was exported by an older e3 SDK/);

    const environment = some(await write(
      VariantType({ ...EnvironmentSpecType.cases, tools: StructType({ files: ArrayType(StringType) }) }), variant('tools', { files: ['bin/solver'] })));
    const words = /the environment [0-9a-f]{64} was exported by an older e3 SDK — re-export its package with the current one/;
    await refused({ ...whole, functions: new Map([['double', await write(FunctionObjectType, { ...fn, environment })]]) }, words);
    const task = decodeTaskObject(await read(whole.tasks.get('count')!));
    await refused({ ...whole, tasks: new Map([['count', await write(TaskObjectType, { ...task, environment })]]) }, words);
  });

  it('refuses a record, and a mutation, an index and a migration it names', async () => {
    const record = decodeRecordObject(await read(whole.records.get('rows')!));
    const older = await write(StructType({ ...RecordObjectType.fields, migrations: ArrayType(StringType) }), { ...record, migrations: [] });
    await refused({ ...whole, records: new Map([['rows', older]]) }, /the record object does not decode: the package was exported by an older e3 SDK/);

    const { runner: _mutationRunner, ...mutationFields } = MutationObjectType.fields;
    const mutation = await write(StructType(mutationFields), decodeMutationObject(await read(record.mutations.get('clear')!)));
    await refused(await withRecord(() => ({ mutations: new Map([['clear', mutation]]) })),
      /the mutation object does not decode: the package was exported by an older e3 SDK/);

    const { runner: _migrationRunner, ...migrationFields } = MigrationObjectType.fields;
    const migration = await write(StructType(migrationFields), decodeMigrationObject(await read(record.migrations[0]!.migration)));
    await refused(await withRecord(() => ({ migrations: [{ name: 'retitle', migration }] })),
      /the migration object does not decode: the package was exported by an older e3 SDK/);

    const index = await write(StructType({ keyIr: StringType }), { keyIr: 'a'.repeat(64) });
    await refused(await withRecord(() => ({ indexes: new Map([['by_title', index]]) })),
      /the index object does not decode: the package was exported by an older e3 SDK/);
  });

  it('gives the workspace the values of the package it names, whatever is imported under its version meanwhile', async () => {
    /** The package giving its input a value. */
    const giving = async (n: bigint): Promise<{ given: DatasetRef; hash: string }> => {
      const given: DatasetRef = variant('value', { hash: await write(IntegerType, n), versions: new Map() });
      const refs = new Map(whole.data.refs).set('inputs/n', given);
      return { given, hash: await write(PackageObjectType, { ...whole, data: { ...whole.data, refs } }) };
    };
    const first = await giving(1n);
    const second = await giving(2n);
    await storage.refs.packageWrite(repo, pkg.name, '3.0.0', first.hash);
    const importedAgain = Object.create(storage, {
      refs: {
        value: Object.create(storage.refs, {
          packageResolve: {
            value: async (...named: Parameters<typeof storage.refs.packageResolve>) => {
              const hash = await storage.refs.packageResolve(...named);
              await storage.refs.packageWrite(repo, pkg.name, '3.0.0', second.hash);
              return hash;
            },
          },
        }) as typeof storage.refs,
      },
    }) as InMemoryStorage;

    await workspaceDeploy(importedAgain, repo, 'imported-again', pkg.name, '3.0.0');
    assert.equal((await workspaceGetPackage(storage, repo, 'imported-again')).hash, first.hash);
    const held = await storage.datasets.read(repo, 'imported-again', 'inputs/n');
    assert.ok(held !== null && equalFor(DatasetRefType)(held, first.given));
  });
});
