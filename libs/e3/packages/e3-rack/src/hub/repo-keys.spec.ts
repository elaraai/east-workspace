/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { afterEach, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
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

it('refuses a file it cannot read, naming the file and what removing it costs: empty, cut short, of another form, or holding a key that is not 32 bytes', async () => {
  const dir = await home();
  const file = join(dir, REPO_KEYS_FILE);
  await RepoKeys.open(dir).then((keys) => keys.keyFor('r-a'));
  const whole = (await readFile(file));
  const refused = async (why: RegExp) => {
    await assert.rejects(RepoKeys.open(dir), (error: Error) => {
      assert.ok(error.message.startsWith(file), error.message);
      assert.match(error.message, why);
      assert.match(error.message, /removing it/);
      assert.match(error.message, /kept sealed under the old ones can no longer be opened, and nothing else is lost/);
      return true;
    });
  };
  await writeFile(file, new Uint8Array(0));
  await refused(/cannot be read/);
  await writeFile(file, whole.subarray(0, whole.byteLength - 5));
  await refused(/cannot be read/);
  await writeStateFile(file, encodeBeast2For(StringType)('not the keys'));
  await refused(/cannot be read/);
  await writeStateFile(file, encodeBeast2For(RepoKeysFileType)(new Map([['r-a', new Uint8Array(31)]])));
  await refused(/a key of 31 bytes, where every key is 32/);
});

it('writes the file at 0600 whatever the umask, and leaves no staged file behind', { skip: process.platform === 'win32' }, async () => {
  const dir = await home();
  const before = process.umask(0);
  try {
    await (await RepoKeys.open(dir)).keyFor('r-a');
  } finally {
    process.umask(before);
  }
  assert.equal((await stat(join(dir, REPO_KEYS_FILE))).mode & 0o777, 0o600);
  assert.deepEqual((await readdir(dir)).filter((name) => name.endsWith('.partial')), []);
});
