/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The upgrade that carries kept function calls into the form in which a call's
 * runner may be `default`: it reads the form `function-call-index-inputs`
 * writes, and writes this release's. The contract suite
 * (`contract/repository-record.ts`) runs it over every backend, after the steps
 * before it; this holds the form it reads to the bytes a release stored, the
 * form it writes to the type this release reads, and what it carries to the
 * call as it was.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decodeBeast2For, equalFor, isTypeValueEqual, printFor, toEastTypeValue, variant } from '@elaraai/east';
import { FunctionCallJobType, decodeFunctionCallJob, encodeFunctionCallJob, type FunctionCallJob } from '@elaraai/e3-types';
import { InMemoryStorage } from '../storage/in-memory/InMemoryStorage.js';
import { FunctionCallJobWithDefaultRunnerType, functionCallDefaultRunner } from './function-call-default-runner.js';
import { FunctionCallJobWithIndexInputsType } from './function-call-index-inputs.js';

/** A call of `jobs_on` release 1.0.146 kept in workspace `dev`, which
 *  succeeded: of a value and a dataset, reading an index of a record it drafted
 *  and an input, on east-c with its standard library. Its lifetime ended in
 *  2025. */
const SUCCEEDED_1_0_146 = Buffer.from(
  'iUVhc3QNCgUAzgcwMQEACAIEbm9uZQEEc29tZQAFCAIEbm9uZQEEc29tZQMJAQJieQICCQUGcmVjb3JkAAhtdXRhdGlvbgAFcGxh' +
  'Y2UGAm9mBgdtZXNzYWdlAAkBCGV4aXRDb2RlBggCBG5vbmUBBHNvbWUGCQQHbWVzc2FnZQAIZmlsZW5hbWUCBGxpbmUJBmNvbHVt' +
  'bgkKCgkBC2RpYWdub3N0aWNzCwkBB21lc3NhZ2UACQEFdmFsdWUACQECbXMGCQIFYnl0ZXMGBWxpbWl0BggJCWNhbmNlbGxlZAUI' +
  'Y29uZmxpY3QHBmZhaWxlZAgHaW52YWxpZAwEbG9zdA0HcnVubmluZwEJc3VjY2VlZGVkDgl0aW1lZF9vdXQPCXRvb19sYXJnZRAJ' +
  'AgRuYW1lAAd2ZXJzaW9uAAgCBG5vbmUBBHNvbWUSCAEFZmllbGQAChQJAgRwYXRoFQRoYXNoAAgCB2RhdGFzZXQWBXZhbHVlAAoX' +
  'CQMEcGF0aBUFaW5kZXgCBGhhc2gAChkJAwZyZWNvcmQACG11dGF0aW9uAARhcmdzAgobCAIGZmFpbGVkAQl0aW1lZF9vdXQBCQUG' +
  'cmVjb3JkAAhtdXRhdGlvbgAFcGxhY2UGAm9mBgNob3cdCQECb2YGCAIFZHJhZnQeBGxhaWQfCAIEbm9uZQEEc29tZSAJAwl0aW1l' +
  'b3V0TXMGDm1heFJlc3VsdEJ5dGVzBgttYXhMb2dCeXRlcwYECRECaWQACGZ1bmN0aW9uAgZjYWxsZXICCXN0YXJ0ZWRBdAMHZW5k' +
  'ZWRBdAQFc3RhdGURB3BhY2thZ2UTBGFyZ3MYBmlucHV0cxoGZHJhZnRzHAhkcmFmdEVuZCEGbGltaXRzIglleHBpcmVzQXQDBnN0' +
  'ZG91dAAGc3RkZXJyAA9zdGRvdXRUcnVuY2F0ZWQjD3N0ZGVyclRydW5jYXRlZCMKAAkBB2NvbW1hbmQlCAIEbGF6eQEFd2hvbGUB' +
  'CQIJcGxhdGZvcm1zJQZkZWNvZGUnCAQGY3VzdG9tJgZlYXN0X2MoCWVhc3Rfbm9kZSgHZWFzdF9weSgJAgJieQICYXQDCAIEbm9u' +
  'ZQEEc29tZSoJAglzdWNjZWVkZWQGBmZhaWxlZAYLAAAJBQZyZWNvcmQABHBhdGgVBGJhc2UABmNvbW1pdAAJbXV0YXRpb25zLQou' +
  'CQkEY2FsbCQJd29ya3NwYWNlAA5mdW5jdGlvbk9iamVjdAAGcnVubmVyKQd2ZXJib3NlIwhkZWFkbGluZQMGY2FuY2VsKwRrZWVw' +
  'LAdkcmFmdGVkLwEAAaAHiwJTMTC0TDJJNkzVNUkyS9Y1TzFM1LVMNk7VNU0zSzRPski2TDFIZWTPyk8qjs/PY+RPTEl0SK1IzC3I' +
  'SdVLzs9tmPB37+M0xgXrQRSbgzGFgJGjICcxLy8zL53VUM9Az4CBidEhkULAwMDEwJaZV1BaUszAVlCUmZxazOCQRCEAGcrEwF6U' +
  'mpxflFLMwAIKHwZGjqTK+IKi1OJih2QKARY3U8PRjGCHshYkliRnMDqkUAgYGA6sZG8QaBBY8HLLwcdprDmJmSlcDAwMzCmpZQ5p' +
  'FAJGBkau1MTiEt1k3eISoFUMB3a27HucxtCwaztzw4QnB1ignsGMBgdDCoFDKoWAgRESxA5GFAIGBgA=',
  'base64',
);

/** A one-shot started as a call, which release 1.0.146 kept in workspace
 *  `dev`: running a command of its own, verbose, and asked to stop. Its
 *  lifetime ended in 2025. */
const RUNNING_1_0_146 = Buffer.from(
  'iUVhc3QNCgUAzgcwMQEACAIEbm9uZQEEc29tZQAFCAIEbm9uZQEEc29tZQMJAQJieQICCQUGcmVjb3JkAAhtdXRhdGlvbgAFcGxh' +
  'Y2UGAm9mBgdtZXNzYWdlAAkBCGV4aXRDb2RlBggCBG5vbmUBBHNvbWUGCQQHbWVzc2FnZQAIZmlsZW5hbWUCBGxpbmUJBmNvbHVt' +
  'bgkKCgkBC2RpYWdub3N0aWNzCwkBB21lc3NhZ2UACQEFdmFsdWUACQECbXMGCQIFYnl0ZXMGBWxpbWl0BggJCWNhbmNlbGxlZAUI' +
  'Y29uZmxpY3QHBmZhaWxlZAgHaW52YWxpZAwEbG9zdA0HcnVubmluZwEJc3VjY2VlZGVkDgl0aW1lZF9vdXQPCXRvb19sYXJnZRAJ' +
  'AgRuYW1lAAd2ZXJzaW9uAAgCBG5vbmUBBHNvbWUSCAEFZmllbGQAChQJAgRwYXRoFQRoYXNoAAgCB2RhdGFzZXQWBXZhbHVlAAoX' +
  'CQMEcGF0aBUFaW5kZXgCBGhhc2gAChkJAwZyZWNvcmQACG11dGF0aW9uAARhcmdzAgobCAIGZmFpbGVkAQl0aW1lZF9vdXQBCQUG' +
  'cmVjb3JkAAhtdXRhdGlvbgAFcGxhY2UGAm9mBgNob3cdCQECb2YGCAIFZHJhZnQeBGxhaWQfCAIEbm9uZQEEc29tZSAJAwl0aW1l' +
  'b3V0TXMGDm1heFJlc3VsdEJ5dGVzBgttYXhMb2dCeXRlcwYECRECaWQACGZ1bmN0aW9uAgZjYWxsZXICCXN0YXJ0ZWRBdAMHZW5k' +
  'ZWRBdAQFc3RhdGURB3BhY2thZ2UTBGFyZ3MYBmlucHV0cxoGZHJhZnRzHAhkcmFmdEVuZCEGbGltaXRzIglleHBpcmVzQXQDBnN0' +
  'ZG91dAAGc3RkZXJyAA9zdGRvdXRUcnVuY2F0ZWQjD3N0ZGVyclRydW5jYXRlZCMKAAkBB2NvbW1hbmQlCAIEbGF6eQEFd2hvbGUB' +
  'CQIJcGxhdGZvcm1zJQZkZWNvZGUnCAQGY3VzdG9tJgZlYXN0X2MoCWVhc3Rfbm9kZSgHZWFzdF9weSgJAgJieQICYXQDCAIEbm9u' +
  'ZQEEc29tZSoJAglzdWNjZWVkZWQGBmZhaWxlZAYLAAAJBQZyZWNvcmQABHBhdGgVBGJhc2UABmNvbW1pdAAJbXV0YXRpb25zLQou' +
  'CQkEY2FsbCQJd29ya3NwYWNlAA5mdW5jdGlvbk9iamVjdAAGcnVubmVyKQd2ZXJib3NlIwhkZWFkbGluZQMGY2FuY2VsKwRrZWVw' +
  'LAdkcmFmdGVkLwEAAY0CkAFTMTC0TDJJNkzVNU02T9E1TzVK0rVIMUnTNUs0T7JItkwxSDVMY2BomPB37+M0BlYGBkZGh0QKAQMY' +
  'NMz3bBBoEDjQd/7/c6ANDAzMKallDmkUAqAxTKVlzEWleazF+TllqQyMDeuP7XucxsgomF6UmJzqkFqRmFuQk6qXnJ97YT7IUw27' +
  'tjM3THhygIWBAQA=',
  'base64',
);

const decodeEarlier = decodeBeast2For(FunctionCallJobWithIndexInputsType);

describe('function-call-default-runner', () => {
  it('writes this release\'s form', () => {
    assert.ok(isTypeValueEqual(toEastTypeValue(FunctionCallJobWithDefaultRunnerType), toEastTypeValue(FunctionCallJobType)),
      'the kept call\'s type changed: its form is the next upgrade\'s to carry, from this one\'s frozen form');
  });

  it('carries the calls an earlier release kept into this release\'s form, each on the runner it named, though their lifetimes have ended, and leaves a call of this form as it is', async () => {
    const storage = new InMemoryStorage();
    const kept = [SUCCEEDED_1_0_146, RUNNING_1_0_146].map((bytes) => ({ bytes, earlier: decodeEarlier(bytes) }));
    assert.deepEqual(kept.map(({ earlier }) => [earlier.call.state.type, earlier.runner.type]), [['succeeded', 'east_c'], ['running', 'custom']],
      'the calls as that release stored them');
    const stored = async (id: string) => {
      const found = (await storage.calls.readStored('repo')).find((call) => call.id === id);
      assert.ok(found !== undefined && found.workspace === 'dev', 'the store holds the call');
      return found;
    };
    for (const { bytes, earlier } of kept) {
      await storage.calls.create('repo', earlier);
      await (await stored(earlier.call.id)).replace(bytes);
      assert.throws(() => decodeFunctionCallJob(bytes), 'this release reads no call in the earlier form');
      await assert.rejects(storage.calls.get('repo', 'dev', earlier.call.id), 'before the upgrade, the call does not read');
    }
    // A call this release filed, whose function's author named no runner
    const [{ earlier: filed }] = kept as [(typeof kept)[number]];
    const current: FunctionCallJob = { ...filed, runner: variant('default', null), call: { ...filed.call, id: '019b4c1e-7e9f-7a4d-8f6b-8c9d0e1f2a3b' } };
    await storage.calls.create('repo', current);
    const currentBytes = encodeFunctionCallJob(current);
    await (await stored(current.call.id)).replace(currentBytes);

    assert.equal(await functionCallDefaultRunner.apply(storage, 'repo', null, Date.now() + 60_000), null, 'a part with time to spare does the step whole');
    const same = equalFor(FunctionCallJobType);
    const print = printFor(FunctionCallJobType);
    for (const { earlier } of kept) {
      const rewritten = await (await stored(earlier.call.id)).read();
      assert.ok(rewritten !== null, 'the store holds the call still');
      const read = decodeFunctionCallJob(rewritten);
      assert.ok(same(read, earlier), `the ${earlier.call.state.type} call is stored in this release's form, as it was: ${print(read)}`);
    }
    assert.deepEqual(await (await stored(current.call.id)).read(), currentBytes, 'a call in this release\'s form is left as it is');
  });
});
