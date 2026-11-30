/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { afterEach, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StringType, decodeBeast2For, encodeBeast2For } from '@elaraai/east';
import { REPO_KEYS_FILE } from '../paths.js';
import { readStateFile, writeStateFile } from '../state-file.js';
import { RACK_OBJECT_KEY_BYTES } from '../protocol/task-envelope.js';
import { RepoKeys, RepoKeysFileType } from './repo-keys.js';

const homes: string[] = [];
afterEach(async () => { for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true }); });

async function home(): Promise<string> {
  const made = await mkdtemp(join(tmpdir(), 'e3-repo-keys-'));
  homes.push(made);
  return made;
}

it('makes a repository\'s key the first time it is asked for, writes it to the hub\'s home at 0600 before answering, and answers the same key after', async () => {
  const dir = await home();
  const keys = await RepoKeys.open(dir);
  const key = await keys.keyFor('r-0123456789abcdef');
  assert.equal(key.byteLength, RACK_OBJECT_KEY_BYTES);
  const file = join(dir, REPO_KEYS_FILE);
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600);
  const written = decodeBeast2For(RepoKeysFileType)((await readStateFile(file))!);
  assert.deepEqual(new Uint8Array(written.get('r-0123456789abcdef')!), key, 'in the file once answered');
  assert.deepEqual(await keys.keyFor('r-0123456789abcdef'), key);
  // A copy each time: what a caller does with one changes no other
  key.fill(0);
  assert.notDeepEqual(await keys.keyFor('r-0123456789abcdef'), key);
});

it('makes one key for asks at once, another for each repository, and reads the same keys after a restart', async () => {
  const dir = await home();
  const keys = await RepoKeys.open(dir);
  const asked = await Promise.all(Array.from({ length: 8 }, () => keys.keyFor('r-a')));
  for (const key of asked) assert.deepEqual(key, asked[0]);
  const other = await keys.keyFor('r-b');
  assert.notDeepEqual(other, asked[0], 'another repository has another key');
  const again = await RepoKeys.open(dir);
  assert.deepEqual(await again.keyFor('r-a'), asked[0]);
  assert.deepEqual(await again.keyFor('r-b'), other);
  await assert.rejects(keys.keyFor(''), /alias/);
});

it('refuses a file in no form it reads, as the hub\'s other state is refused', async () => {
  const dir = await home();
  await writeStateFile(join(dir, REPO_KEYS_FILE), encodeBeast2For(StringType)('not the keys'));
  await assert.rejects(RepoKeys.open(dir));
});
