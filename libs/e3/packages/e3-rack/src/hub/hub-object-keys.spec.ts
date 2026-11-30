/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A hub grants a rack that keeps what it fetched only sealed
 * (`sealed-objects`) its repository's object key with every lease: one key
 * for every session of a repository, another for another repository, kept in
 * the hub's home and in no log or status.
 */

import { afterEach, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { printFor } from '@elaraai/east';
import { repoInit } from '@elaraai/e3-core';
import { RackHub } from './hub.js';
import { REPO_KEYS_FILE } from '../paths.js';
import { HubStatusType } from '../protocol/control.js';
import { RACK_SEALED_OBJECTS } from '../protocol/rack-json.js';
import { readRackLeaseObjectKey, type RackLeaseEvent } from '../protocol/task-envelope.js';
import { call, cleanup, closeAll, fixture } from './hub.test-utils.js';

afterEach(closeAll);

const printStatus = printFor(HubStatusType);

it('grants a rack that keeps sealed objects one key for every session of a repository and another for another, keeps them across a restart, and prints them nowhere', async () => {
  const lines: string[] = [];
  const f = await fixture({ log: (line) => { lines.push(line); } });
  const elsewhere = await mkdtemp(join(tmpdir(), 'e3h-other-'));
  cleanup.push(() => rm(elsewhere, { recursive: true, force: true }));
  assert(repoInit(elsewhere).success);
  const first = await f.session();
  const second = await f.session();
  const other = await f.session(elsewhere);
  const keeps = await f.agent({ label: 'keeps', report: { features: [RACK_SEALED_OBJECTS] } });
  const older = await f.agent({ label: 'older' });
  const program = 'b'.repeat(64);

  /** The key the next lease a rack claims is granted with, of the session that leased it. */
  const keyOf = async (agent: typeof keeps, session: typeof first, argument: bigint): Promise<string | undefined> => {
    const created = await session.create(call(program, argument));
    const grant = await agent.claim(); assert(grant);
    assert.equal(grant.leaseId, created.leaseId);
    return (JSON.parse(grant.eventJson) as RackLeaseEvent).objectKey;
  };
  const one = await keyOf(keeps, first, 1n);
  assert(one !== undefined, 'a rack that keeps sealed objects is granted its repository\'s key');
  assert.equal(readRackLeaseObjectKey(one)?.byteLength, 32);
  assert.equal(await keyOf(keeps, second, 2n), one, 'another session of the same repository: the same key');
  const another = await keyOf(keeps, other, 3n);
  assert(another !== undefined);
  assert.notEqual(another, one, 'another repository: another key');
  assert.equal(await keyOf(older, first, 4n), undefined, 'a rack that does not name the feature is granted none');

  const file = join(f.home, REPO_KEYS_FILE);
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600);
  const printed = [...lines, printStatus(await f.status())].join('\n');
  const hex = (key: string) => Buffer.from(key, 'base64url').toString('hex');
  for (const key of [one, another]) {
    assert.equal(printed.includes(key) || printed.includes(hex(key)), false, 'no key in the hub\'s log or status');
  }

  // A hub that starts again keeps its repositories' keys
  await f.hub.stop();
  const again = new RackHub({ foreground: true, home: f.home });
  assert(await again.start()); cleanup.push(() => again.stop());
  const after = await f.session();
  const rejoined = await f.agent({ label: 'rejoined', report: { features: [RACK_SEALED_OBJECTS] } });
  assert.equal(await keyOf(rejoined, after, 5n), one, 'the same key after a restart');
});
