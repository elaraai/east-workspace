/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Server } from 'node:http';
import { once } from 'node:events';
import { createAdaptorServer } from '@hono/node-server';
import { LocalStorage, processOwner, repoInit } from '@elaraai/e3-core';
import { InMemoryMachineIdentityStore, generateEnrollmentToken, InMemoryRackRegistry,
  InMemoryRackLeaseStore, InMemoryLeaseCoordinator, RACK_CALL_VALUE_OBJECTS, RACK_OBJECT_KEY_BYTES, RACK_SEALED_OBJECTS, StoreRackDispatch, createRackRoutes,
  type RackReport } from '@elaraai/e3-rack';
import { InMemoryRackStorageBridge, RecordingLogStore, rackProtocolSuite, type RackProtocolFixture } from '@elaraai/e3-rack/testing';
import { sessionAttempts } from '../client/session-attempts.js';

/**
 * Starts the shared routes over memory dispatch and a real repository, for one
 * case of the suite: a host that takes a call's value as an object, or one that
 * takes none, whose hello names nothing.
 */
const host = (callValueObjects: boolean) => async (): Promise<RackProtocolFixture> => {
  const repo = await mkdtemp(join(tmpdir(), 'e3-contract-'));
  const otherRepo = await mkdtemp(join(tmpdir(), 'e3-contract-other-'));
  let server: Server | undefined;
  const teardown = async () => {
    if (server?.listening) await new Promise<void>((resolve, reject) => {
      server!.close((error) => error ? reject(error) : resolve()); server!.closeAllConnections();
    });
    await rm(repo, { recursive: true, force: true });
    await rm(otherRepo, { recursive: true, force: true });
  };
  try {
    assert(repoInit(repo).success);
    assert(repoInit(otherRepo).success);
    let time = Date.now(); const now = () => time;
    const storage = new LocalStorage(); const identities = new InMemoryMachineIdentityStore();
    const registry = new InMemoryRackRegistry(); const leases = new InMemoryRackLeaseStore(now);
    const bridge = new InMemoryRackStorageBridge(storage, leases); const logs = new RecordingLogStore();
    const owner = await processOwner(); const attempts = { ...sessionAttempts(storage, repo, () => owner), logs };
    const coordinator = new InMemoryLeaseCoordinator();
    const dispatch = new StoreRackDispatch(leases, registry, { now, coordinator, endings: { stopped: attempts.stopped, writes: bridge } });
    // A key for each repository, made here, for a rack whose last report names sealed-objects
    const sealing = new Set<string>();
    const keys = new Map<string, Uint8Array>();
    const objectKeys = { keyFor: (rackId: string, of: string) => {
      if (!sealing.has(rackId)) return Promise.resolve(undefined);
      const key = keys.get(of) ?? new Uint8Array(randomBytes(RACK_OBJECT_KEY_BYTES));
      keys.set(of, key);
      return Promise.resolve(key);
    } };
    const onReport = (rackId: string, report: RackReport) => { if (report.features.includes(RACK_SEALED_OBJECTS)) sealing.add(rackId); else sealing.delete(rackId); };
    const app = createRackRoutes(identities, registry, leases, bridge, attempts, { now, coordinator, leaseWindowMs: 20, pollIntervalMs: 5, callValueObjects, objectKeys, onReport });
    const listener = createAdaptorServer({ fetch: app.fetch }); assert(listener instanceof Server); server = listener;
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const address = server.address(); assert(address && typeof address !== 'string');
    const transport: typeof fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.startsWith('mem://')) return fetch(input, init);
      const request = new Request(input, init);
      if (request.method === 'PUT') {
        const result = bridge.put(url, new Uint8Array(await request.arrayBuffer()), Object.fromEntries(request.headers));
        return 'refused' in result ? new Response(result.refused, { status: 400 }) : new Response(null, { headers: { 'x-amz-version-id': result.version } });
      }
      const bytes = await bridge.fetch(url);
      return bytes === null ? new Response(null, { status: 404 }) : new Response(bytes);
    };
    return { repo, otherRepo, baseUrl: `http://127.0.0.1:${address.port}`, fetch: transport, dispatch, features: callValueObjects ? [RACK_CALL_VALUE_OBJECTS, RACK_SEALED_OBJECTS] : [RACK_SEALED_OBJECTS],
      async mintEnrollmentToken() {
        const token = generateEnrollmentToken(); await identities.putEnrollmentToken(token.tokenHash, new Date(time + 60000)); return token.token;
      },
      seedObject: (repo, bytes) => storage.objects.write(repo, bytes),
      readObject: async (repo, hash) => await storage.objects.exists(repo, hash) ? storage.objects.read(repo, hash) : null,
      readLog: async (repo, taskHash, inputsHash, executionId, stream) => logs.entries.filter((entry) =>
        entry.repo === repo && entry.taskHash === taskHash && entry.inputsHash === inputsHash && entry.executionId === executionId && entry.stream === stream).map((entry) => entry.data).join(''),
      advanceClock: (ms) => { time += ms; }, teardown,
    };
  } catch (error) { await teardown(); throw error; }
};

rackProtocolSuite('memory dispatch, real repository', host(true));
rackProtocolSuite('memory dispatch, real repository, a host that takes no call\'s value', host(false));
