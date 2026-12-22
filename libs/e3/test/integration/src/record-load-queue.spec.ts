/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A server and the manual loads its repositories have queued: one that starts
 * goes on with what an earlier one left, though no one asks it for a load; one
 * that stops ends the load it runs, and starts no other; and a stored load that
 * does not read is reported to whoever loads, by a server and by the CLI. What
 * the queue does in each case is proved on every store by `manualLoadTests`;
 * these prove the server and the CLI ask it to.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import e3 from '@elaraai/e3';
import { ArrayType, IntegerType, StringType, StructType, encodeBeast2PagedFor, none } from '@elaraai/east';
import { ApiError, workspaceRecordLoad, workspaceRecordLoadStatus } from '@elaraai/e3-api-client';
import { createServer, type Server } from '@elaraai/e3-api-server';
import {
  LocalStorage,
  LocalTaskRunner,
  loadIsTerminal,
  packageImport,
  recordLoadSubmit,
  repoInit,
  storeDatasetBytes,
  workspaceCreate,
  workspaceDeploy,
} from '@elaraai/e3-core';
import type { RecordLoadJob } from '@elaraai/e3-types';
import { createTestDir, removeTestDir, runE3Command, waitFor } from './helpers.js';

const Delivery = ArrayType(StructType({ id: StringType, qty: IntegerType, hold: IntegerType }));
const encodeDelivery = encodeBeast2PagedFor(Delivery);

/** Orders whose `erp` deliveries take as long to load as a row's `hold` says. */
const orders = e3.recordComposite('orders', StructType({ qty: IntegerType }), {
  sources: (source) => ({
    erp: source.loadDiff(StringType, Delivery, ($, rows, emit) => {
      $.for(rows, ($, row) => {
        const i = $.let(0n);
        $.while(i.less(row.hold), ($) => {
          $.assign(i, i.add(1n));
        });
        $(emit(row.id, { qty: row.qty.add(i.subtract(i)) }));
      });
    }, { runner: { runtime: 'east-node', platforms: [] } }),
    own: source.mutations(StringType),
  }),
  mutations: (m) => ({ patch: m.patch() }),
});

/** A hold of about a second, on the runner the source names. */
const HOLD = 10_000_000n;

describe('a server and the loads its repositories have queued', { concurrency: false }, () => {
  let dir: string;
  let repo: string;
  let storage: LocalStorage;
  let servers: Server[];

  beforeEach(async () => {
    dir = createTestDir();
    mkdirSync(dir, { recursive: true });
    repo = join(dir, 'repos', 'main');
    mkdirSync(repo, { recursive: true });
    servers = [];
    assert.equal(repoInit(repo).success, true);
    storage = new LocalStorage();
    const zip = join(dir, 'queue.zip');
    await e3.export(e3.package('queue-pkg', '1.0.0', orders), zip);
    await packageImport(storage, repo, zip);
    await workspaceCreate(storage, repo, 'ws');
    await workspaceDeploy(storage, repo, 'ws', 'queue-pkg', '1.0.0', { runner: new LocalTaskRunner(repo) });
  });

  afterEach(async () => {
    for (const server of servers) await server.stop().catch(() => undefined);
    removeTestDir(dir);
  });

  const served = async (config: Parameters<typeof createServer>[0]): Promise<Server> => {
    const server = await createServer({ port: 0, host: '127.0.0.1', ...config });
    servers.push(server);
    return server;
  };
  const send = async (id: string, hold = 0n): Promise<RecordLoadJob> => recordLoadSubmit(
    storage, repo, 'ws', 'orders', 'erp', await storeDatasetBytes(storage, repo, encodeDelivery([{ id, qty: 1n, hold }])), { actor: 'test' },
  );
  const states = async (jobs: readonly RecordLoadJob[]) =>
    Promise.all(jobs.map(async ({ id }) => (await storage.loads.get(repo, 'ws', id))!.state.type));
  const ended = (jobs: readonly RecordLoadJob[]) => waitFor(async () =>
    (await Promise.all(jobs.map(({ id }) => storage.loads.get(repo, 'ws', id)))).every((job) => job !== null && loadIsTerminal(job.state)), 30_000);

  it('goes on with the loads of its one repository as it starts, though no one asks it for any', async () => {
    const jobs = [await send('a'), await send('b')];
    await (await served({ singleRepoPath: repo })).start();
    await ended(jobs);
    assert.deepEqual(await states(jobs), ['committed', 'committed']);
  });

  it('goes on with the loads of one of several repositories at the first request to it', async () => {
    const jobs = [await send('a'), await send('b')];
    const server = await served({ reposDir: join(dir, 'repos') });
    await server.start();
    assert.deepEqual(await states(jobs), ['queued', 'queued']);
    assert.equal((await fetch(`http://127.0.0.1:${server.port}/api/repos/main/status`)).status, 200);
    await ended(jobs);
    assert.deepEqual(await states(jobs), ['committed', 'committed']);
  });

  it('ends the load it runs as it stops, starts no other, and goes on with the rest when it starts again', async () => {
    const jobs = [await send('a', HOLD), await send('b', HOLD), await send('c')];
    const server = await served({ singleRepoPath: repo });
    await server.start();
    await waitFor(async () => (await states(jobs))[0] === 'running', 30_000);
    await server.stop();
    assert.deepEqual(await states(jobs), ['committed', 'queued', 'queued']);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    assert.deepEqual(await states(jobs), ['committed', 'queued', 'queued'], 'and nothing of it goes on');
    await server.start();
    await ended(jobs);
    assert.deepEqual(await states(jobs), ['committed', 'committed', 'committed']);
  });

  it('reports a stored load that does not read to whoever loads, naming it, through a server and without one', async () => {
    const broken = await send('a');
    const stored = (await storage.loads.readStored(repo)).find(({ id }) => id === broken.id)!;
    const queued = await send('b');
    await stored.replace(new TextEncoder().encode('not a load'));
    const file = join(dir, 'delivery.beast2');
    writeFileSync(file, encodeDelivery([{ id: 'c', qty: 1n, hold: 0n }]));

    const local = await runE3Command(['load', repo, 'orders.erp', '-w', 'ws', '--from-file', file], dir);
    assert.equal(local.exitCode, 1, local.stdout);
    assert.match(local.stderr, new RegExp(`the load ${broken.id} that workspace 'ws' keeps does not read`));

    const server = await served({ reposDir: join(dir, 'repos') });
    await server.start();
    const names = (err: unknown) => err instanceof ApiError && (err.details as { message: string }).message.includes(broken.id);
    const at = [`http://127.0.0.1:${server.port}`, 'main', 'ws', 'orders'] as const;
    const req = { deliveryHash: queued.deliveryHash, actor: none, force: false, verbose: false };
    await assert.rejects(workspaceRecordLoad(...at, 'erp', req, { token: null }), names);
    // One sent before it broke says why it waits to whoever waits for it
    await assert.rejects(workspaceRecordLoadStatus(...at, queued.id, { token: null }, { waitMs: 20_000 }), names);
    assert.equal((await storage.loads.get(repo, 'ws', queued.id))?.state.type, 'queued');
  });
});
