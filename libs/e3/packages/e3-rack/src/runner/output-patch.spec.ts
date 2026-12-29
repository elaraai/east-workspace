/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * A task whose output is its first input changed (`TaskOutputKindType`'s
 * `patch`, #2141), run on a rack: the contract suite every runner runs, over a
 * run's own runner, a real hub and the test agent, with every task on the rack.
 */

import { describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { some } from '@elaraai/east';
import { Budget, LocalStorage, repoInit } from '@elaraai/e3-core';
import { outputPatchTests } from '@elaraai/e3-core/test';
import { HubClient } from '../client/hub-client.js';
import { defaultHubConfig, saveHubConfig } from '../hub/config.js';
import { RackHub } from '../hub/hub.js';
import type { RackPlacementEvent } from '../protocol/placement.js';
import { DEFAULT_RACK_POLICY, setMode } from '../routing/policy.js';
import { TestRackAgent } from '../testing/test-rack-agent.js';
import { openRackRunner } from './rack-runner.js';

describe('on a rack', () => {
  outputPatchTests(async (t) => {
    const undone: (() => Promise<unknown>)[] = [];
    const placed: RackPlacementEvent[] = [];
    t.after(async () => {
      for (const undo of undone.reverse()) await undo();
      // A task that ran here instead would pass, and say nothing of a rack
      const elsewhere = placed.filter((event) => event.kind === 'placed' && event.where !== 'rack');
      assert.deepEqual(elsewhere, [], 'every task ran on the rack');
      assert.ok(placed.length > 0, 'and one did');
    });
    const home = await mkdtemp(join(tmpdir(), 'e3r-patch-'));
    undone.push(() => rm(home, { recursive: true, force: true }));
    await saveHubConfig({ ...defaultHubConfig(), listen: some({ host: '127.0.0.1', port: 0n }) }, home);
    const hub = new RackHub({ foreground: true, home });
    assert(await hub.start());
    undone.push(() => hub.stop());
    const repo = join(home, 'repo');
    assert(repoInit(repo).success);
    const storage = new LocalStorage();
    const mint = await new HubClient(home).enroll();
    const agent = await TestRackAgent.enroll(mint.apiUrl, mint.enrollmentToken, {
      certificateSha256: mint.certificateSha256.type === 'some' ? mint.certificateSha256.value : undefined,
    });
    undone.push(() => agent.close());
    const rack = await openRackRunner({
      repoPath: repo, workspace: 'dev', storage, label: 'patch test', home, waitForRackMs: 0, rackOnly: true,
      budget: new Budget({ cores: 1, memory: 512 * 1024 ** 2 }, { sampler: null }), policy: setMode(DEFAULT_RACK_POLICY, 'auto'),
      onPlacement: (event) => { placed.push(event); },
    });
    undone.push(() => rack.close());
    agent.start();
    return { runner: rack.runner, storage, repo };
  });
});
