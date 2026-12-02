/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A dataset's batch reads under a deadline (#1836), over a store that answers
 * slowly: e3-api-tests' `datasetBatchDeadlineTests`, against e3-api-server's
 * routes in this process.
 *
 * The routes the suite calls are mounted as the local server mounts them, over
 * repositories in a fresh directory, except that every object read a batch
 * read makes waits {@link READ_MS} first, as a store a request away answers,
 * and the dataset routes give each batch {@link BATCH_DEADLINE_MS}, as a host
 * whose requests have a time limit does. The local server gives none.
 */

import { describe, after } from 'node:test';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

import { InMemoryTransferBackend, LocalStorage, LocalTaskRunner, checkName, resolveBudget, type TaskRunner } from '@elaraai/e3-core';
import {
  createDataEndpoints, createDatasetRoutes, createPackageRoutes, createPackageTransferRoutes, createRepositoriesRoutes,
  createRepositoryGate, createTransferRoutes, createWorkspaceRoutes,
} from '@elaraai/e3-api-server';
import { createTestContext, datasetBatchDeadlineTests, type TestContext, type TestSetup } from '@elaraai/e3-api-tests';

/**
 * How long the store takes to answer each object read a batch read makes: long
 * beside what a loaded machine's timers and collector add to a request, which
 * the times below are all counted in.
 */
const READ_MS = 200;

/** The deadline the dataset routes give each batch read. */
const BATCH_DEADLINE_MS = 900;

/**
 * The host's own limit, which the batch's deadline is set under: the deadline,
 * a read's time for the reads in flight at it to land, and as long again for
 * the walk of what they read and the answer's encoding.
 */
const LIMIT_MS = BATCH_DEADLINE_MS + 2 * READ_MS;

/**
 * How many entries the suite's Dict holds: 64 segments of some 1,100, where a
 * batch reads eight at a time, a read each {@link READ_MS} — five rounds, 40
 * segments, started by the deadline — so a batch of every segment passes its
 * deadline once, and asked again reads the other 24 in three rounds, well
 * inside it.
 */
const ENTRIES = 72_000;

/** The query parameters that make a POST to a dataset's path a batch read. */
const BATCHES = ['findKeys', 'rows', 'runs', 'place', 'within'];

/** A Hono app of e3-api-server's own Hono: this package mounts the server's
 *  routes and depends on no Hono of its own. */
type App = ReturnType<typeof createRepositoriesRoutes>;

/** Set while a batch read is answered: what the slow store reads slowly for. */
const batchRead = new AsyncLocalStorage<true>();

const parentDir = mkdtempSync(join(tmpdir(), 'e3-batch-deadline-'));
const reposDir = join(parentDir, 'repos');

/**
 * The routes the suite calls, mounted in the local server's order over a
 * LocalStorage whose object reads for a batch read are slow.
 */
function createSlowBatchApp(): App {
  const storage = new LocalStorage(reposDir);
  const objects = storage.objects;
  const read = objects.read.bind(objects);
  objects.read = async (repo: string, hash: string) => {
    if (batchRead.getStore() === true) await sleep(READ_MS);
    return read(repo, hash);
  };

  const getRepoPath = (repo: string): string => {
    checkName('repository', repo);
    return join(reposDir, repo);
  };
  const budget = resolveBudget();
  const runners = new Map<string, TaskRunner>();
  const getRunner = (repoPath: string): TaskRunner => {
    let runner = runners.get(repoPath);
    if (runner === undefined) {
      runner = new LocalTaskRunner(repoPath, budget);
      runners.set(repoPath, runner);
    }
    return runner;
  };
  const transfer = new InMemoryTransferBackend({ baseUrl: '', storage, getRepoPath, getRunner, splitCallWidth: budget.cores });

  const repositories = createRepositoriesRoutes(storage);
  const app = new (repositories.constructor as new () => App)();
  const data = createDataEndpoints(transfer, storage, getRepoPath);
  app.route('/api/uploads', data.uploads);
  app.route('/api/downloads', data.downloads);
  app.use('/api/repos/:repo/*', createRepositoryGate(storage, getRepoPath));
  app.route('/api/repos', repositories);
  const packageTransfer = createPackageTransferRoutes(storage, getRepoPath, transfer);
  app.route('/api/repos/:repo', packageTransfer.repoApi);
  app.route('/api/repos/:repo/packages', packageTransfer.pkgApi);
  app.route('/api/repos/:repo/packages', createPackageRoutes(storage, getRepoPath));
  app.route('/api/repos/:repo/workspaces', createWorkspaceRoutes(storage, getRepoPath, transfer, getRunner));
  // A POST naming a batch is answered with the store slow.
  app.use('/api/repos/:repo/workspaces/:ws/datasets/*', (c, next) =>
    (c.req.method === 'POST' && BATCHES.some((batch) => c.req.query(batch) === 'true') ? batchRead.run(true, next) : next()));
  app.route('/api/repos/:repo/workspaces/:ws/datasets', createTransferRoutes(storage, getRepoPath, transfer).api);
  app.route('/api/repos/:repo/workspaces/:ws/datasets', createDatasetRoutes(storage, getRepoPath, transfer, { batchDeadlineMs: BATCH_DEADLINE_MS }));
  return app;
}

const app = createSlowBatchApp();

// Per-test setup: a fresh repository, its requests answered by the app.
const setup: TestSetup<TestContext> = async (t) => {
  const ctx = await createTestContext({
    baseUrl: 'http://batch-deadline.e3',
    getToken: () => Promise.resolve('no-auth'),
    getReaderToken: () => Promise.resolve('no-auth'),
    cleanup: true,
    fetch: async (input, init) => app.fetch(input instanceof Request ? input : new Request(input, init)),
  });
  t.after(() => ctx.cleanup());
  return ctx;
};

describe('dataset batch reads under a deadline, over a slow store', { timeout: 300_000, concurrency: false }, () => {
  after(() => rmSync(parentDir, { recursive: true, force: true }));

  datasetBatchDeadlineTests(setup, { entries: ENTRIES, limitMs: LIMIT_MS });
});
