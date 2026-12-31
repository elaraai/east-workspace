/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Tests for LocalLockService - workspace locking mechanism
 */

import { describe, it, beforeEach, afterEach, mock, type TestContext } from 'node:test';
import assert from 'node:assert';
import { spawn } from 'child_process';
import { once } from 'events';
import * as fs from 'fs/promises';
import { syncBuiltinESMExports } from 'module';
import * as path from 'path';
import * as os from 'os';
import { fileURLToPath } from 'url';
import { variant, encodeBeast2For, none } from '@elaraai/east';
import { LockStateType, type LockState } from '@elaraai/e3-types';
import {
  LocalLockService,
  acquireWorkspaceLock,
  getWorkspaceLockHolder,
  isLockHolderAlive,
  removeStaleLocks,
  workspaceLockPath,
  EMPTY_LOCK_GRACE_MS,
  type WorkspaceLockHandle,
} from './LocalLockService.js';
import { LocalDatasetRefStore } from './LocalDatasetRefStore.js';
import { InvalidNameError, WorkspaceLockError } from '../../errors.js';

/** The file of a lock whose holder died with it: no process has the pid. */
const DEAD_LOCK = encodeBeast2For(LockStateType)({
  operation: variant('dataflow', null),
  holder: variant('process', { pid: 99999999n, bootId: 'fake-boot-id', startTime: 0n, command: 'fake command' }),
  acquiredAt: new Date(0),
  expiresAt: none,
});

/**
 * Another process on a repository. It asks for a lock, looks at it, sweeps it
 * or writes a ref as it is told, and says what came of that. Where the message
 * names steps (`until`), it says instead which of them it has come to, and
 * waits there until it is told to go on: a step is a call on a file and the
 * file's name, met before the call is made, or once it has read for a
 * `readFile`. It waits inside `fs/promises`, so nothing of e3 knows of it.
 */
const OTHER_PROCESS = `
import { syncBuiltinESMExports } from 'node:module';
import { basename } from 'node:path';
import { variant } from '@elaraai/east';
const files = process.getBuiltinModule('node:fs/promises');
let until = [];
let goOn;
for (const [call, at] of [['link', 1], ['readFile', 0], ['rename', 1], ['unlink', 0]]) {
  const real = files[call];
  files[call] = async (...args) => {
    const step = call + ' ' + basename(String(args[at]));
    if (!until.includes(step)) return real(...args);
    until = [];
    const read = call === 'readFile' ? await real(...args) : undefined;
    await new Promise((resolve) => { goOn = resolve; process.send(step); });
    return read ?? real(...args);
  };
}
syncBuiltinESMExports();
const { acquireWorkspaceLock, getWorkspaceLockState, removeStaleLocks } = await import(process.env.LOCKS_URL);
const { LocalDatasetRefStore } = await import(process.env.REFS_URL);
const { REPO, RESOURCE } = process.env;
let lock;
const does = {
  go: () => { goOn(); },
  ask: async () => {
    try {
      lock = await acquireWorkspaceLock(REPO, RESOURCE, variant('dataflow', null));
      return 'has it';
    } catch (err) {
      if (err.name !== 'WorkspaceLockError') throw err;
      return 'refused';
    }
  },
  release: async () => { await lock.release(); return 'released'; },
  look: async () => (await getWorkspaceLockState(REPO, RESOURCE)) === null ? 'nobody has it' : 'somebody has it',
  sweep: async () => { await removeStaleLocks(REPO, (resource) => resource === RESOURCE); return 'swept'; },
  write: async ({ ws, dataset, hash, revision }) => {
    try {
      await new LocalDatasetRefStore().writeIf(REPO, ws, dataset, variant('value', { hash, versions: new Map() }), revision);
      return 'written';
    } catch (err) {
      if (err.name !== 'DatasetRefConflictError') throw err;
      return 'conflict';
    }
  },
};
process.on('message', async (told) => {
  until = told.until ?? [];
  const came = await does[told.does](told);
  if (came !== undefined) process.send(came);
});
process.send('ready');
`;

/** What another process is told to do, and the steps it is to wait at. */
type Told = { until?: readonly string[] } & (
  | { does: 'go' | 'ask' | 'release' | 'look' | 'sweep' }
  | { does: 'write'; ws: string; dataset: string; hash: string; revision: string }
);

/** Starts another process on a repository ({@link OTHER_PROCESS}), which ends
 *  with the test unless it is ended before. */
async function startOther(t: TestContext, repo: string, resource: string): Promise<{
  /** Tells it what to do, and gives what it says: what came of it, or the step it waits at. */
  tell(told: Told): Promise<string>;
  /** Ends it, whatever it is doing, and waits until it has exited. */
  end(): Promise<void>;
}> {
  const child = spawn(process.execPath, ['--input-type=module', '-e', OTHER_PROCESS], {
    cwd: fileURLToPath(new URL('../../../../', import.meta.url)), // the package's root, from which its bare import resolves
    env: {
      ...process.env, REPO: repo, RESOURCE: resource,
      LOCKS_URL: new URL('./LocalLockService.js', import.meta.url).href,
      REFS_URL: new URL('./LocalDatasetRefStore.js', import.meta.url).href,
    },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  let stderr = '';
  child.stderr!.on('data', (data) => { stderr += String(data); });
  const exited = once(child, 'close');
  const said = (): Promise<string> => Promise.race([
    once(child, 'message').then(([message]) => String(message)),
    exited.then(() => assert.fail(`the other process ended: ${stderr}`)),
  ]);
  const end = async (): Promise<void> => {
    child.kill('SIGKILL');
    await exited;
  };
  t.after(end);
  assert.strictEqual(await said(), 'ready');
  return {
    tell: (told) => {
      const answer = said();
      child.send(told);
      return answer;
    },
    end,
  };
}

describe('LocalLockService', () => {
  let testDir: string;
  let repoPath: string;

  beforeEach(async () => {
    testDir = await fs.mkdtemp(path.join(os.tmpdir(), 'e3-lock-test-'));
    repoPath = path.join(testDir, 'repo');
    await fs.mkdir(path.join(repoPath, 'workspaces'), { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(testDir, { recursive: true, force: true });
  });

  describe('workspaceLockPath', () => {
    it('keeps a resource\'s exclusive lock in its own directory under locks/', () => {
      const lockPath = workspaceLockPath('/repo', 'myws');
      // workspaceLockPath uses path.join (OS separator); normalize before
      // comparing so the assertion holds on Windows too.
      assert.strictEqual(lockPath.replace(/\\/g, '/'), '/repo/locks/myws/exclusive.beast2');
    });

    it('refuses a resource that is no one path segment', () => {
      assert.throws(() => workspaceLockPath('/repo', '../elsewhere'), InvalidNameError);
      assert.throws(() => workspaceLockPath('/repo', '..'), InvalidNameError);
    });
  });

  describe('acquireWorkspaceLock', () => {
    it('acquires lock on unlocked workspace', async () => {
      const lock = await acquireWorkspaceLock(repoPath, 'test-ws', variant('dataflow', null));
      assert.strictEqual(lock.workspace, 'test-ws');
      assert.strictEqual(lock.lockPath, workspaceLockPath(repoPath, 'test-ws'));
      await lock.release();
    });

    it('creates lock file with metadata', async () => {
      const lock = await acquireWorkspaceLock(repoPath, 'test-ws', variant('dataflow', null));

      // Use getWorkspaceLockHolder to read the metadata (it handles beast2 format)
      const holder = await getWorkspaceLockHolder(repoPath, 'test-ws');
      assert.ok(holder);
      assert.strictEqual(holder!.pid, process.pid);
      assert.ok(holder!.bootId);
      assert.ok(holder!.acquiredAt);
      assert.ok(holder!.command);
      assert.strictEqual(holder!.operation, 'dataflow');

      await lock.release();
    });

    it('removes the lock file, and its resource\'s directory, on release', async () => {
      const lock = await acquireWorkspaceLock(repoPath, 'test-ws', variant('dataflow', null));
      const lockPath = workspaceLockPath(repoPath, 'test-ws');

      // Lock file should exist
      await fs.access(lockPath);

      await lock.release();

      // Lock file should be gone, and the directory with it
      await assert.rejects(fs.access(lockPath), { code: 'ENOENT' });
      await assert.rejects(fs.access(path.dirname(lockPath)), { code: 'ENOENT' });
    });

    it('makes its resource\'s directory again when a release removes it while it is made', async () => {
      // A recursive mkdir that finds the directory there checks it with a
      // stat, and fails ENOENT when a release removes the directory between
      // the two. Each acquirer below meets that once.
      const fsPromises = process.getBuiltinModule('node:fs/promises');
      const mkdir = fsPromises.mkdir;
      const raced = new Set<string>();
      const mocked = mock.method(fsPromises, 'mkdir', async (dir: string, options: { recursive: true }) => {
        if (!raced.has(dir)) {
          raced.add(dir);
          throw Object.assign(new Error(`ENOENT: no such file or directory, mkdir '${dir}'`), { code: 'ENOENT', syscall: 'mkdir', path: dir });
        }
        return mkdir(dir, options);
      });
      syncBuiltinESMExports();
      try {
        const exclusive = await acquireWorkspaceLock(repoPath, 'ws-remade', variant('deployment', null));
        await exclusive.release();
        const shared = await acquireWorkspaceLock(repoPath, 'ws-remade-shared', variant('dataset_write', null), { mode: 'shared' });
        await shared.release();
      } finally {
        mocked.mock.restore();
        syncBuiltinESMExports();
      }
      assert.strictEqual(raced.size, 2);
    });

    it('waits out a release removing its resource\'s directory, which Windows refuses to make or write in meanwhile', async () => {
      // While a release removes a resource's directory, Windows refuses to
      // make it, or anything in it, until it is gone: EPERM, at the mkdir or
      // at a file's open, more often while another acquirer lists it. The
      // race is narrow, so the refusal is made here: the exclusive acquirer
      // meets it at its file's write, the shared one at the making.
      const fsPromises = process.getBuiltinModule('node:fs/promises');
      const { mkdir, writeFile } = fsPromises;
      const met: string[] = [];
      const refuse = (syscall: string, target: string) => {
        met.push(syscall);
        return Object.assign(new Error(`EPERM: operation not permitted, ${syscall} '${target}'`), { code: 'EPERM', syscall, path: target });
      };
      const mockedMkdir = mock.method(fsPromises, 'mkdir', async (dir: string, options: { recursive: true }) => {
        if (path.basename(dir) === 'ws-removing-shared' && !met.includes('mkdir')) throw refuse('mkdir', dir);
        return mkdir(dir, options);
      });
      const mockedWriteFile = mock.method(fsPromises, 'writeFile', async (file: string, data: Uint8Array) => {
        if (path.basename(path.dirname(file)) === 'ws-removing' && !met.includes('open')) throw refuse('open', file);
        return writeFile(file, data);
      });
      syncBuiltinESMExports();
      try {
        const exclusive = await acquireWorkspaceLock(repoPath, 'ws-removing', variant('deployment', null));
        await exclusive.release();
        const shared = await acquireWorkspaceLock(repoPath, 'ws-removing-shared', variant('dataset_write', null), { mode: 'shared' });
        await shared.release();
      } finally {
        mockedMkdir.mock.restore();
        mockedWriteFile.mock.restore();
        syncBuiltinESMExports();
      }
      assert.deepStrictEqual(met, ['open', 'mkdir']);
    });

    it('makes its resource\'s directory again when macOS reports a create in it, just removed, as EINVAL', async () => {
      // A release removes the directory once its last lock has gone; a create
      // in it a moment later fails ENOENT on Linux and EINVAL on macOS, as a
      // probe on GitHub's macOS runners found for two shared acquirers side by
      // side. The exclusive and the shared acquirer below each meet it once.
      const fsPromises = process.getBuiltinModule('node:fs/promises');
      const writeFile = fsPromises.writeFile;
      const raced = new Set<string>();
      const mocked = mock.method(fsPromises, 'writeFile', async (file: string, data: Uint8Array | string) => {
        const dir = path.dirname(file);
        if ((path.basename(dir) === 'ws-gone' || path.basename(dir) === 'ws-gone-shared') && !raced.has(dir)) {
          raced.add(dir);
          throw Object.assign(new Error(`EINVAL: invalid argument, open '${file}'`), { code: 'EINVAL', syscall: 'open', path: file });
        }
        return writeFile(file, data);
      });
      syncBuiltinESMExports();
      try {
        const exclusive = await acquireWorkspaceLock(repoPath, 'ws-gone', variant('deployment', null));
        await exclusive.release();
        const shared = await acquireWorkspaceLock(repoPath, 'ws-gone-shared', variant('dataset_write', null), { mode: 'shared' });
        await shared.release();
      } finally {
        mocked.mock.restore();
        syncBuiltinESMExports();
      }
      assert.strictEqual(raced.size, 2);
    });

    it('still fails a create refused every time, once its waits are spent', async () => {
      // A permission error looks the same as a removal in progress, so it
      // surfaces after the waits, never hangs.
      const fsPromises = process.getBuiltinModule('node:fs/promises');
      const writeFile = fsPromises.writeFile;
      let creates = 0;
      const mocked = mock.method(fsPromises, 'writeFile', async (file: string, data: Uint8Array | string) => {
        if (path.basename(path.dirname(file)) === 'ws-denied') {
          creates++;
          throw Object.assign(new Error(`EPERM: operation not permitted, open '${file}'`), { code: 'EPERM', syscall: 'open', path: file });
        }
        return writeFile(file, data);
      });
      syncBuiltinESMExports();
      try {
        await assert.rejects(acquireWorkspaceLock(repoPath, 'ws-denied', variant('deployment', null)), { code: 'EPERM' });
      } finally {
        mocked.mock.restore();
        syncBuiltinESMExports();
      }
      assert.strictEqual(creates, 25);
    });

    it('leaves a refused rename to its own retries, never waiting it out again', async () => {
      // A shared lock is written whole by a rename once its .partial is in the
      // directory, which then cannot be removed: only the making and the create
      // are waited out, so the rename's retries are not multiplied.
      const fsPromises = process.getBuiltinModule('node:fs/promises');
      const rename = fsPromises.rename;
      let renames = 0;
      const mocked = mock.method(fsPromises, 'rename', async (from: string, to: string) => {
        if (path.basename(path.dirname(to)) === 'ws-rename-refused') {
          renames++;
          throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}' -> '${to}'`), { code: 'EPERM', syscall: 'rename', path: from, dest: to });
        }
        return rename(from, to);
      });
      syncBuiltinESMExports();
      try {
        await assert.rejects(
          acquireWorkspaceLock(repoPath, 'ws-rename-refused', variant('dataset_write', null), { mode: 'shared' }),
          { code: 'EPERM', syscall: 'rename' },
        );
      } finally {
        mocked.mock.restore();
        syncBuiltinESMExports();
      }
      assert.strictEqual(renames, 25);
    });

    it('counts only its own resource\'s shared holders, not those of a resource its name begins', async () => {
      const shared = await acquireWorkspaceLock(repoPath, 'a.b', variant('dataflow', null), { mode: 'shared' });
      try {
        const exclusive = await acquireWorkspaceLock(repoPath, 'a', variant('deployment', null));
        await exclusive.release();
      } finally {
        await shared.release();
      }
    });

    it('refuses a resource that is no one path segment', async () => {
      await assert.rejects(acquireWorkspaceLock(repoPath, '../elsewhere', variant('dataflow', null)), InvalidNameError);
    });

    it('release is idempotent', async () => {
      const lock = await acquireWorkspaceLock(repoPath, 'test-ws', variant('dataflow', null));
      await lock.release();
      await lock.release(); // Should not throw
      await lock.release(); // Should not throw
    });

    it('throws WorkspaceLockError when already locked', async () => {
      const lock1 = await acquireWorkspaceLock(repoPath, 'test-ws', variant('dataflow', null));

      try {
        await assert.rejects(
          acquireWorkspaceLock(repoPath, 'test-ws', variant('dataflow', null)),
          (err: Error) => {
            assert.ok(err instanceof WorkspaceLockError);
            assert.strictEqual((err as WorkspaceLockError).workspace, 'test-ws');
            // Should have holder info since we wrote metadata
            const holder = (err as WorkspaceLockError).holder;
            assert.ok(holder);
            assert.strictEqual(holder!.pid, process.pid);
            return true;
          }
        );
      } finally {
        await lock1.release();
      }
    });

    it('allows acquiring lock after release', async () => {
      const lock1 = await acquireWorkspaceLock(repoPath, 'test-ws', variant('dataflow', null));
      await lock1.release();

      const lock2 = await acquireWorkspaceLock(repoPath, 'test-ws', variant('dataflow', null));
      assert.ok(lock2);
      await lock2.release();
    });

    it('allows different workspaces to be locked independently', async () => {
      const lock1 = await acquireWorkspaceLock(repoPath, 'ws1', variant('dataflow', null));
      const lock2 = await acquireWorkspaceLock(repoPath, 'ws2', variant('dataflow', null));

      assert.strictEqual(lock1.workspace, 'ws1');
      assert.strictEqual(lock2.workspace, 'ws2');

      await lock1.release();
      await lock2.release();
    });
  });

  describe('LocalLockService.acquire', () => {
    it('gives null for a lock another holder has, and throws any other error as it is', async () => {
      const service = new LocalLockService();
      const held = await service.acquire(repoPath, 'svc-held', variant('dataflow', null));
      assert.ok(held !== null);
      try {
        assert.strictEqual(await service.acquire(repoPath, 'svc-held', variant('dataflow', null)), null, 'held elsewhere');
      } finally {
        await held.release();
      }
      // A filesystem error is no holder: it is thrown, never reported as the
      // lock being held elsewhere, which once named "a garbage collection or an
      // upgrade" for a create macOS refused.
      const fsPromises = process.getBuiltinModule('node:fs/promises');
      const writeFile = fsPromises.writeFile;
      const mocked = mock.method(fsPromises, 'writeFile', async (file: string, data: Uint8Array | string) => {
        if (path.basename(path.dirname(file)) === 'svc-full') {
          throw Object.assign(new Error(`ENOSPC: no space left on device, open '${file}'`), { code: 'ENOSPC', syscall: 'open', path: file });
        }
        return writeFile(file, data);
      });
      syncBuiltinESMExports();
      try {
        await assert.rejects(service.acquire(repoPath, 'svc-full', variant('dataflow', null), { mode: 'shared' }), { code: 'ENOSPC' });
      } finally {
        mocked.mock.restore();
        syncBuiltinESMExports();
      }
      await assert.rejects(service.acquire(repoPath, '../elsewhere', variant('dataflow', null)), InvalidNameError);
    });
  });

  describe('getWorkspaceLockHolder', () => {
    it('returns null for unlocked workspace', async () => {
      const holder = await getWorkspaceLockHolder(repoPath, 'test-ws');
      assert.strictEqual(holder, null);
    });

    it('returns holder info for locked workspace', async () => {
      const lock = await acquireWorkspaceLock(repoPath, 'test-ws', variant('dataflow', null));

      const holder = await getWorkspaceLockHolder(repoPath, 'test-ws');
      assert.ok(holder);
      assert.strictEqual(holder!.pid, process.pid);
      assert.ok(holder!.acquiredAt);

      await lock.release();
    });

    it('returns null after lock is released', async () => {
      const lock = await acquireWorkspaceLock(repoPath, 'test-ws', variant('dataflow', null));
      await lock.release();

      const holder = await getWorkspaceLockHolder(repoPath, 'test-ws');
      assert.strictEqual(holder, null);
    });

    it('cleans up stale lock with dead PID', async () => {
      // Write a fake lock file in beast2 format with a non-existent PID
      const lockPath = workspaceLockPath(repoPath, 'test-ws');
      await fs.mkdir(path.dirname(lockPath), { recursive: true });

      const fakeLockState: LockState = {
        operation: variant('dataflow', null),
        holder: variant('process', {
          pid: 99999999n, // Very unlikely to exist
          bootId: 'fake-boot-id',
          startTime: 0n,
          command: 'fake command',
        }),
        acquiredAt: new Date(),
        expiresAt: none,
      };
      await fs.writeFile(lockPath, encodeBeast2For(LockStateType)(fakeLockState));

      // Who looks is told that nobody holds it
      assert.strictEqual(await getWorkspaceLockHolder(repoPath, 'test-ws'), null);

      // Who asks for it has it, and its release leaves nothing
      const lock = await acquireWorkspaceLock(repoPath, 'test-ws', variant('dataflow', null));
      assert.strictEqual((await getWorkspaceLockHolder(repoPath, 'test-ws'))?.pid, process.pid);
      await lock.release();
      await assert.rejects(fs.access(path.dirname(lockPath)), { code: 'ENOENT' });
    });

    it('takes a cloud function\'s holder for alive, which its lease bounds instead', async () => {
      assert.strictEqual(await isLockHolderAlive(variant('lambda', { requestId: 'r-1', functionName: 'e3-dataflow' })), true);
    });
  });

  // The next holder's file has the name of the one that was found dead, so
  // whoever is slow to remove that one could remove another's lock (#2154).
  describe('a lock whose holder has died', () => {
    const LOCK = 'exclusive.beast2';
    const TURN = `${LOCK}.stale`;
    /** Where a process waits that has found the lock dead and has not removed
     *  it: before its turn, or at the removal if it takes none; and in its
     *  turn, once it has looked again. */
    const BEFORE_ITS_TURN = [`link ${TURN}`, `unlink ${LOCK}`];
    const IN_ITS_TURN = [`unlink ${LOCK}`];

    /** The locks this process has taken, the latest last. */
    let taken: WorkspaceLockHandle[];
    beforeEach(() => { taken = []; });

    /** Asks for the lock once, from this process, as the other one is told to. */
    const ask = async (): Promise<string> => {
      try {
        taken.push(await acquireWorkspaceLock(repoPath, 'test-ws', variant('deployment', null)));
        return 'has it';
      } catch (err) {
        if (!(err instanceof WorkspaceLockError)) throw err;
        return 'refused';
      }
    };

    /** Leaves a file as a process does that died a while ago: the lock's own,
     *  a turn beside it, or a share's. */
    const leave = async (bytes: Uint8Array, name = LOCK, resource = 'test-ws'): Promise<void> => {
      const file = path.join(path.dirname(workspaceLockPath(repoPath, resource)), name);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, bytes);
      const old = new Date(Date.now() - EMPTY_LOCK_GRACE_MS - 5_000);
      await fs.utimes(file, old, old);
    };

    /** The files there are of a resource's locks. */
    const left = async (resource = 'test-ws'): Promise<string[]> => (await fs.readdir(path.join(repoPath, 'locks', resource))).sort();

    for (const [who, does] of [['asks', 'ask'], ['sweeps', 'sweep']] as const) {
      it(`is told by its bytes from the next one, whose holder can have died too once it is read: by one that ${who}`, async (t) => {
        await leave(DEAD_LOCK);
        const other = await startOther(t, repoPath, 'test-ws');
        const second = await startOther(t, repoPath, 'test-ws');
        assert.ok(BEFORE_ITS_TURN.includes(await other.tell({ does, until: BEFORE_ITS_TURN })));
        assert.strictEqual(await second.tell({ does: 'ask' }), 'has it', 'the second clears the dead lock');

        // In its turn it reads the second's file. The second lets go and ends,
        // and this process has the lock, before it asks whether the second lives.
        assert.strictEqual(await other.tell({ does: 'go', until: [`readFile ${LOCK}`] }), `readFile ${LOCK}`);
        await second.tell({ does: 'release' });
        await second.end();
        assert.strictEqual(await ask(), 'has it');

        const theirs = await other.tell({ does: 'go' });
        assert.deepStrictEqual([theirs, await ask()], [does === 'ask' ? 'refused' : 'swept', 'refused']);
        assert.strictEqual((await getWorkspaceLockHolder(repoPath, 'test-ws'))?.pid, process.pid);
      });
    }

    it('is told by its age from the next one, where neither file holds anything', async (t) => {
      await leave(new Uint8Array());
      const other = await startOther(t, repoPath, 'test-ws');
      assert.ok(BEFORE_ITS_TURN.includes(await other.tell({ does: 'ask', until: BEFORE_ITS_TURN })));

      // This process clears it and makes its own, as on a volume without hard
      // links: first the file, and then what it holds. In between the other goes
      // on, and the file it finds is young, however long it takes to look.
      const fsPromises = process.getBuiltinModule('node:fs/promises');
      const open = fsPromises.open;
      let theirs: string | undefined;
      const mockedLink = mock.method(fsPromises, 'link', async (from: string, to: string) => {
        throw Object.assign(new Error(`ENOSYS: function not implemented, link '${from}' -> '${to}'`), { code: 'ENOSYS', syscall: 'link', path: from, dest: to });
      });
      const mockedOpen = mock.method(fsPromises, 'open', async (file: string, flags: string) => {
        const made = await open(file, flags);
        if (path.basename(file) === LOCK) {
          const young = new Date(Date.now() + 60_000);
          await made.utimes(young, young);
          theirs = await other.tell({ does: 'go' });
        }
        return made;
      });
      syncBuiltinESMExports();
      try {
        assert.deepStrictEqual([await ask(), theirs], ['has it', 'refused']);
      } finally {
        mockedLink.mock.restore();
        mockedOpen.mock.restore();
        syncBuiltinESMExports();
      }
      assert.strictEqual((await getWorkspaceLockHolder(repoPath, 'test-ws'))?.pid, process.pid);
    });

    // Each says what this process is told as the other waits, then the other as
    // it goes on, then this one again
    for (const [found, does, bytes, before, within] of [
      ['two ask for it', 'ask', DEAD_LOCK, ['has it', 'refused', 'refused'], ['refused', 'has it', 'refused']],
      ['one asks for it and one sweeps', 'sweep', DEAD_LOCK, ['has it', 'swept', 'refused'], ['refused', 'swept', 'has it']],
      ['two ask for it, its file holding nothing', 'ask', new Uint8Array(), ['has it', 'refused', 'refused'], ['refused', 'has it', 'refused']],
    ] as const) {
      for (const [where, until, told] of [['before its turn', BEFORE_ITS_TURN, before], ['in its turn', IN_ITS_TURN, within]] as const) {
        it(`is had by one at a time where ${found}, the other held ${where}`, async (t) => {
          await leave(bytes);
          const other = await startOther(t, repoPath, 'test-ws');
          const step = await other.tell({ does, until });
          assert.ok(until.includes(step), step);
          const first = await ask();
          const theirs = await other.tell({ does: 'go' });
          assert.deepStrictEqual([first, theirs, await ask()], told);
        });
      }
    }

    it('is had by one at a time where one asks for it and one looks, which removes nothing', async (t) => {
      await leave(DEAD_LOCK);
      const other = await startOther(t, repoPath, 'test-ws');
      const looked = await other.tell({ does: 'look', until: IN_ITS_TURN });
      const first = await ask();
      const theirs = looked === IN_ITS_TURN[0] ? await other.tell({ does: 'go' }) : looked;
      assert.deepStrictEqual([looked, first, theirs, await ask()], ['nobody has it', 'has it', 'nobody has it', 'refused']);
    });

    it('is had by one at a time where nobody died with it: its holder let go and ended once the other had read its file', async (t) => {
      const holder = await startOther(t, repoPath, 'test-ws');
      const other = await startOther(t, repoPath, 'test-ws');
      assert.strictEqual(await holder.tell({ does: 'ask' }), 'has it');
      assert.strictEqual(await other.tell({ does: 'ask', until: [`readFile ${LOCK}`] }), `readFile ${LOCK}`);
      await holder.tell({ does: 'release' });
      await holder.end();
      const first = await ask();
      const theirs = await other.tell({ does: 'go' });
      assert.deepStrictEqual([first, theirs, await ask()], ['has it', 'refused', 'refused']);
    });

    it('is had by one at a time where it is a write\'s turn: of two that write a ref over the same revision, one is told of the conflict', async (t) => {
      const refs = new LocalDatasetRefStore();
      await refs.write(repoPath, 'main', 'inputs/x', variant('value', { hash: '0'.repeat(64), versions: new Map() }));
      const { revision } = (await refs.readVersioned(repoPath, 'main', 'inputs/x'))!;
      const turn = 'main~data~inputs~2fx';
      await leave(DEAD_LOCK, LOCK, turn);
      const other = await startOther(t, repoPath, turn);
      const second = await startOther(t, repoPath, turn);
      const write = { does: 'write', ws: 'main', dataset: 'inputs/x', revision } as const;
      assert.ok(BEFORE_ITS_TURN.includes(await other.tell({ ...write, hash: 'a'.repeat(64), until: BEFORE_ITS_TURN })));
      // The second is in the write's turn, and has not written, as the other
      // decides whether that turn is a dead one's to remove
      assert.strictEqual(await second.tell({ ...write, hash: 'b'.repeat(64), until: ['rename x.beast2'] }), 'rename x.beast2');
      const decided = await other.tell({ does: 'go', until: [`unlink ${TURN}`] });
      const seconds = await second.tell({ does: 'go' });
      const theirs = decided === `unlink ${TURN}` ? await other.tell({ does: 'go' }) : decided;
      assert.deepStrictEqual([seconds, theirs], ['written', 'conflict']);
      const ref = await refs.read(repoPath, 'main', 'inputs/x');
      assert.strictEqual(ref?.type === 'value' ? ref.value.hash : null, 'b'.repeat(64));
    });

    for (const [over, turns] of [['a dead turn', [TURN]], ['a dead turn, and a dead one\'s to remove that', [TURN, `${TURN}.stale`]]] as const) {
      it(`is had by one of several that ask once, over ${over}`, async () => {
        await leave(DEAD_LOCK);
        for (const turn of turns) await leave(DEAD_LOCK, turn);
        const said = await Promise.all(Array.from({ length: 8 }, ask));
        assert.strictEqual(said.filter((came) => came === 'has it').length, 1, said.join(', '));
        assert.deepStrictEqual(await left(), [LOCK]);
        await taken[0]!.release();
        await assert.rejects(left(), { code: 'ENOENT' });
      });
    }

    it('is refused beside one that is removing it, naming nobody, and given to one that shares', async (t) => {
      await leave(DEAD_LOCK);
      const other = await startOther(t, repoPath, 'test-ws');
      assert.ok(IN_ITS_TURN.includes(await other.tell({ does: 'ask', until: IN_ITS_TURN })));
      // Its turn names it, so however long that has lasted it is not a dead one's
      const long = new Date(Date.now() - EMPTY_LOCK_GRACE_MS - 5_000);
      await fs.utimes(path.join(path.dirname(workspaceLockPath(repoPath, 'test-ws')), TURN), long, long);
      await assert.rejects(acquireWorkspaceLock(repoPath, 'test-ws', variant('deployment', null)), (err: Error) => {
        assert.ok(err instanceof WorkspaceLockError);
        assert.strictEqual(err.holder, undefined, 'the one that died holds nothing');
        return true;
      });
      const shared = await acquireWorkspaceLock(repoPath, 'test-ws', variant('dataset_write', null), { mode: 'shared' });
      await shared.release();
      assert.strictEqual(await other.tell({ does: 'go' }), 'has it');
    });

    it('stays where somebody only looks, and goes where a share is given', async () => {
      await leave(DEAD_LOCK);
      const service = new LocalLockService();
      assert.strictEqual(await service.getState(repoPath, 'test-ws'), null);
      assert.strictEqual(await service.getProgress(repoPath, 'test-ws'), null);
      assert.strictEqual(await getWorkspaceLockHolder(repoPath, 'test-ws'), null);
      assert.deepStrictEqual(await left(), [LOCK]);

      const shared = await acquireWorkspaceLock(repoPath, 'test-ws', variant('dataset_write', null), { mode: 'shared' });
      assert.deepStrictEqual(await left(), [path.basename(shared.lockPath)]);
      await shared.release();
    });

    it('goes where it is a share, and who asks alone has the lock', async () => {
      await leave(DEAD_LOCK, 'shared.99999999.0badc0de.beast2');
      assert.strictEqual(await ask(), 'has it');
      assert.deepStrictEqual(await left(), [LOCK]);
    });

    it('is passed over by a sweep that cannot remove it, and whoever asks for it, alone or to share, is told why', async () => {
      for (const resource of ['ws~a', 'ws~b', 'ws~c']) await leave(DEAD_LOCK, LOCK, resource);
      const fsPromises = process.getBuiltinModule('node:fs/promises');
      const writeFile = fsPromises.writeFile;
      const mocked = mock.method(fsPromises, 'writeFile', async (file: string, data: Uint8Array | string) => {
        if (path.basename(path.dirname(file)) === 'ws~b' && path.basename(file).startsWith(TURN)) {
          throw Object.assign(new Error(`ENOSPC: no space left on device, open '${file}'`), { code: 'ENOSPC', syscall: 'open', path: file });
        }
        return writeFile(file, data);
      });
      syncBuiltinESMExports();
      try {
        await removeStaleLocks(repoPath, (resource) => resource.startsWith('ws~'));
        assert.deepStrictEqual(await fs.readdir(path.join(repoPath, 'locks')), ['ws~b']);
        for (const mode of ['exclusive', 'shared'] as const) {
          await assert.rejects(acquireWorkspaceLock(repoPath, 'ws~b', variant('dataflow', null), { mode }), { code: 'ENOSPC' }, mode);
        }
      } finally {
        mocked.mock.restore();
        syncBuiltinESMExports();
      }
      assert.deepStrictEqual(await left('ws~b'), [LOCK]);
    });

    it('is none whose file may not be read: a living holder keeps its lock', async () => {
      const held = await acquireWorkspaceLock(repoPath, 'test-ws', variant('dataflow', null));
      const bytes = await fs.readFile(held.lockPath);
      await leave(bytes); // held for a while
      const fsPromises = process.getBuiltinModule('node:fs/promises');
      const readFile = fsPromises.readFile;
      const mocked = mock.method(fsPromises, 'readFile', async (file: string, options?: BufferEncoding) => {
        if (file === held.lockPath) {
          throw Object.assign(new Error(`EACCES: permission denied, open '${file}'`), { code: 'EACCES', syscall: 'open', path: file });
        }
        return readFile(file, options);
      });
      syncBuiltinESMExports();
      try {
        assert.strictEqual(await ask(), 'refused');
      } finally {
        mocked.mock.restore();
        syncBuiltinESMExports();
      }
      assert.deepStrictEqual(await fs.readFile(held.lockPath), bytes);
      await held.release();
    });
  });

  // Regression guard for the Windows-only lost-update flake (records.spec.ts:217
  // "N concurrent increments"). An exclusive lock is created atomically *with its
  // holder bytes*, so it is never observed empty and a concurrent acquirer can
  // never steal it mid-creation (which previously admitted a second holder and
  // clobbered a record commit). These exercise that guarantee deterministically,
  // on every platform — not probabilistically like the K=8 record test.
  describe('exclusive lock atomicity', () => {
    it('a held exclusive lock file already contains holder bytes (never empty)', async () => {
      const lock = await acquireWorkspaceLock(repoPath, 'ws-content', variant('dataflow', null));
      try {
        const bytes = await fs.readFile(lock.lockPath);
        assert.ok(bytes.length > 0, 'lock file must be non-empty the instant it exists');
        const holder = await getWorkspaceLockHolder(repoPath, 'ws-content');
        assert.ok(holder && holder.pid === process.pid);
      } finally {
        await lock.release();
      }
    });

    it('does NOT reclaim a freshly-created empty lock (no mid-creation steal)', async () => {
      const lockPath = workspaceLockPath(repoPath, 'ws-fresh-empty');
      await fs.mkdir(path.dirname(lockPath), { recursive: true });
      await fs.writeFile(lockPath, '');               // empty, fresh mtime
      await assert.rejects(
        acquireWorkspaceLock(repoPath, 'ws-fresh-empty', variant('dataflow', null), { wait: false }),
        WorkspaceLockError,
      );
      await fs.access(lockPath);                        // still there — not stolen
    });

    it('DOES reclaim an empty lock older than the grace (crashed-mid-create remnant)', async () => {
      const lockPath = workspaceLockPath(repoPath, 'ws-stale-empty');
      await fs.mkdir(path.dirname(lockPath), { recursive: true });
      await fs.writeFile(lockPath, '');
      const old = new Date(Date.now() - EMPTY_LOCK_GRACE_MS - 5_000);
      await fs.utimes(lockPath, old, old);             // backdate past the grace
      const lock = await acquireWorkspaceLock(repoPath, 'ws-stale-empty', variant('dataflow', null), { wait: false });
      assert.strictEqual(lock.lockPath, lockPath);
      await lock.release();
    });

    it('concurrent exclusive acquirers are mutually exclusive — no double-hold', async () => {
      const N = 8;
      let held = false;
      let concurrent = 0;
      let maxConcurrent = 0;
      let committed = 0;
      await Promise.all(Array.from({ length: N }, () => (async () => {
        const lock = await acquireWorkspaceLock(repoPath, 'ws-cas', variant('dataflow', null), { wait: true, timeout: 30_000 });
        try {
          assert.strictEqual(held, false, 'two holders in the critical section at once');
          held = true;
          concurrent += 1;
          maxConcurrent = Math.max(maxConcurrent, concurrent);
          await new Promise(r => setTimeout(r, 5));    // hold briefly so any racer would overlap
          committed += 1;
          concurrent -= 1;
          held = false;
        } finally {
          await lock.release();
        }
      })()));
      assert.strictEqual(committed, N, 'every acquirer ran its critical section');
      assert.strictEqual(maxConcurrent, 1, 'mutual exclusion held throughout');
    });

    it('an exclusive and a shared acquirer started together are never both granted', async () => {
      // The exclusive side checks for shared holders, then creates its file;
      // the shared side writes its file, then checks for an exclusive holder.
      // Started together, the shared side can write between the exclusive
      // side's check and its create, and re-check before that create lands:
      // a deploy beside a mutation, gc beside a record write.
      for (let i = 0; i < 200; i++) {
        const resource = `ws-both-${i}`;
        const outcomes = await Promise.allSettled([
          acquireWorkspaceLock(repoPath, resource, variant('deployment', null)),
          acquireWorkspaceLock(repoPath, resource, variant('dataset_write', null), { mode: 'shared' }),
        ]);
        const granted = outcomes.flatMap((outcome) => (outcome.status === 'fulfilled' ? [outcome.value] : []));
        for (const lock of granted) await lock.release();
        assert.ok(granted.length <= 1, `attempt ${i}: the exclusive and the shared lock were both granted`);
      }
    });
  });
});
