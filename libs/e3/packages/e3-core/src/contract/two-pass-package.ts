/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { DictType, IntegerType, StringType, encodeBeast2For, none, some, toEastTypeValue, variant } from '@elaraai/east';
import {
  MutationObjectType, PackageObjectType, RecordObjectType, TASK_OBJECT_KIND, TWO_PASS_PROGRAM_KIND, TaskObjectType, encodeTwoPassProgram,
} from '@elaraai/e3-types';
import type { StorageBackend } from '../storage/interfaces.js';

/** A stored package whose programs are two functions each. */
export interface TwoPassPackage {
  /** The package object's hash. */
  readonly packageHash: string;
  /** Every object a program of it is: each program's own hash, its functions and its first's merge. */
  readonly programs: readonly string[];
}

/**
 * Stores a package that names a two-pass program everywhere a package may name
 * one — a task's, a mutation's, and a load's two — and its ref. Its functions
 * are bytes of a test's own: what keeps an object, or carries it, reads none.
 *
 * @param storage - Storage backend
 * @param repo - Repository identifier
 * @param name - The package's name; its version is 1.0.0
 * @returns The package, and what its programs are made of
 */
export async function storeTwoPassPackage(storage: StorageBackend, repo: string, name: string): Promise<TwoPassPackage> {
  const write = (bytes: Uint8Array): Promise<string> => storage.objects.write(repo, bytes);
  const func = (text: string): Promise<string> => write(new TextEncoder().encode(`${name}: ${text}`));
  const runner = variant('east_c', { platforms: [], decode: variant('lazy', null) });
  const type = toEastTypeValue(DictType(StringType, IntegerType));
  const programs: string[] = [];
  const program = async (of: string): Promise<string> => {
    const first = await func(`the first function of ${of}`);
    const merge = await func(`the merge of ${of}`);
    const second = await func(`the second function of ${of}`);
    const hash = await write(encodeTwoPassProgram({
      kind: TWO_PASS_PROGRAM_KIND, first: { program: first, merge: some(merge) }, second: { program: second, inputs: [0n] }, type,
    }));
    programs.push(hash, first, merge, second);
    return hash;
  };

  const task = await write(encodeBeast2For(TaskObjectType)({
    kind: TASK_OBJECT_KIND, body: variant('east', { program: await program('a task') }), runner, inputs: [],
    output: { path: [], kind: variant('dict', { merge: none }) }, role: variant('data', null), environment: none,
  }));
  const mutation = await write(encodeBeast2For(MutationObjectType)({
    bodyIr: await func('a mutation, as its author wrote it'), argTypes: [], runner, form: variant('edit', null), programIr: await program('a mutation'),
  }));
  const record = await write(encodeBeast2For(RecordObjectType)({
    path: 'records/counts', mutations: new Map([['set', mutation]]), indexes: new Map(), migrations: [],
    sources: new Map([['erp', {
      keyType: toEastTypeValue(StringType),
      kind: variant('load', {
        deliveryType: type, feed: none, bodyIr: await func('a load, as its author wrote it'),
        primaryIr: await program('a load, anew'), deltaIr: await program('a load, by its changes'), partition: none, runner,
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
