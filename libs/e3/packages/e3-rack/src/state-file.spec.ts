/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readStateFile, writeStateFile } from './state-file.js';

it('stages a hub state file at 0600 before it is renamed into place, whatever the umask, and leaves nothing staged', { skip: process.platform === 'win32' }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'e3-state-file-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'secret.beast2');
  const staged: number[] = [];
  const before = process.umask(0);
  try {
    // Written twice: a new file, and one replaced
    for (const value of [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5])]) {
      await writeStateFile(file, value, async (staging) => {
        assert.notEqual(staging, file);
        staged.push((await stat(staging)).mode & 0o777);
      });
      assert.deepEqual(new Uint8Array((await readStateFile(file))!), value);
    }
  } finally {
    process.umask(before);
  }
  assert.deepEqual(staged, [0o600, 0o600], 'private before it has its name, not only after');
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(await readdir(dir), ['secret.beast2']);
});
