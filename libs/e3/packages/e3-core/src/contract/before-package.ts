/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { DictType, IntegerType, StringType, encodeBeast2For, none, some, toEastTypeValue, variant } from '@elaraai/east';
import { MutationObjectType, PackageObjectType, RecordObjectType, TASK_OBJECT_KIND, TaskObjectType, type Before } from '@elaraai/e3-types';
import type { StorageBackend } from '../storage/interfaces.js';

/** A stored package whose programs functions run before. */
export interface BeforePackage {
  /** The package object's hash. */
  readonly packageHash: string;
  /** Every object its programs are: each program, and the functions that run before it with their merges. */
  readonly programs: readonly string[];
}

/**
 * Stores a package that names functions to run before a program everywhere a
 * package may — in a task, a mutation, and a load, before each of its two — and
 * its ref. Its functions are bytes of a test's own: what keeps an object, or
 * carries it, reads none.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - The package's name; its version is 1.0.0
 * @returns The package, and what its programs are made of
 */
export async function storeBeforePackage(storage: StorageBackend, repo: string, name: string): Promise<BeforePackage> {
  const write = (bytes: Uint8Array): Promise<string> => storage.objects.write(repo, bytes);
  const func = (text: string): Promise<string> => write(new TextEncoder().encode(`${name}: ${text}`));
  const runner = variant('east_c', { platforms: [], decode: variant('lazy', null) });
  const type = toEastTypeValue(DictType(StringType, IntegerType));
  const programs: string[] = [];
  /** A program, and two functions that run before it, the first of them with a merge. */
  const program = async (of: string): Promise<{ program: string; before: Before }> => {
    const first = await func(`the first function before ${of}`);
    const merge = await func(`its merge, before ${of}`);
    const second = await func(`the second function before ${of}`);
    const last = await func(of);
    programs.push(first, merge, second, last);
    return { program: last, before: [{ program: first, merge: some(merge) }, { program: second, merge: none }] };
  };

  const task = await write(encodeBeast2For(TaskObjectType)({
    kind: TASK_OBJECT_KIND, body: variant('east', await program("a task's program")), runner, inputs: [],
    output: { path: [], kind: variant('dict', { merge: none }) }, role: variant('data', null), environment: none,
  }));
  const written = await program("a mutation's program");
  const mutation = await write(encodeBeast2For(MutationObjectType)({
    bodyIr: await func('a mutation, as its author wrote it'), argTypes: [], runner, form: variant('edit', null),
    programIr: written.program, before: written.before,
  }));
  const primary = await program("a load's program, anew");
  const delta = await program("a load's program, by its changes");
  const record = await write(encodeBeast2For(RecordObjectType)({
    path: 'records/counts', mutations: new Map([['set', mutation]]), indexes: new Map(), migrations: [],
    sources: new Map([['erp', {
      keyType: toEastTypeValue(StringType),
      kind: variant('load', {
        deliveryType: type, feed: none, bodyIr: await func('a load, as its author wrote it'),
        primaryIr: primary.program, primaryBefore: primary.before, deltaIr: delta.program, deltaBefore: delta.before, partition: none, runner,
      }),
    }]]),
  }));
  const packageHash = await write(encodeBeast2For(PackageObjectType)({
    tasks: new Map([['count', task]]), data: { structure: variant('struct', new Map()), refs: new Map() },
    functions: new Map(), records: new Map([['counts', record]]), sources: new Map(),
  }));
  await storage.refs.packageWrite(repo, name, '1.0.0', packageHash);
  return { packageHash, programs };
}
