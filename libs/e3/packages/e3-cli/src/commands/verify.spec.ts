/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { ArrayType, IntegerType, StringType, StructType } from '@elaraai/east';
import e3 from '@elaraai/e3';
import {
  DEFAULT_VERIFY_HISTORY_LIMIT,
  LocalStorage,
  packageImport,
  verifyRecord,
  workspaceCreate,
  workspaceDeploy,
} from '@elaraai/e3-core';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from '@elaraai/e3-core/test';
import { formatVerifyReport, resolveVerifyOptions, verifyCommand } from './verify.js';

const JobRow = StructType({ status: StringType, hours: IntegerType });
const DeliveryRow = StructType({ id: StringType, status: StringType, hours: IntegerType });

async function withExitStub(fn: () => Promise<void>): Promise<void> {
  const origExit = process.exit;
  const origErr = console.error;
  process.exit = ((code?: number) => { throw new Error(`exit ${code ?? 0}`); }) as never;
  console.error = () => {};
  try {
    await fn();
  } finally {
    process.exit = origExit;
    console.error = origErr;
  }
}

describe('e3 verify CLI command', () => {
  it('resolves tier flags and history-limit, refusing mutually exclusive or malformed options', () => {
    assert.deepEqual(resolveVerifyOptions({}), { tier: 'structural', historyLimit: DEFAULT_VERIFY_HISTORY_LIMIT });
    assert.deepEqual(resolveVerifyOptions({ structural: true }), { tier: 'structural', historyLimit: DEFAULT_VERIFY_HISTORY_LIMIT });
    assert.deepEqual(resolveVerifyOptions({ segments: true, historyLimit: '50' }), { tier: 'segments', historyLimit: 50 });
    assert.deepEqual(resolveVerifyOptions({ equivalence: true, historyLimit: '0' }), { tier: 'equivalence', historyLimit: 0 });

    assert.throws(() => resolveVerifyOptions({ structural: true, segments: true }), /at most one verification tier/i);
    assert.throws(() => resolveVerifyOptions({ segments: true, equivalence: true }), /at most one verification tier/i);
    assert.throws(() => resolveVerifyOptions({ historyLimit: '-1' }), /non-negative integer/i);
    assert.throws(() => resolveVerifyOptions({ historyLimit: 'abc' }), /non-negative integer/i);
  });

  it('verifies a composite record end-to-end through verifyCommand in human and JSON modes', async () => {
    const dir = createTempDir();
    const repoPath = createTestRepo();
    const storage = new LocalStorage(dirname(repoPath));
    try {
      const jobs = e3.recordComposite('jobs', JobRow, {
        sources: (source) => ({
          erp: source.load(StringType, ArrayType(DeliveryRow), () => {}),
          own: source.mutations(StringType),
        }),
        initial: { own: new Map([['j1', { status: 'open', hours: 3n }]]) },
      });
      const zip = join(dir, 'pkg.zip');
      await e3.export(e3.package('verify_cli_pkg', '1.0.0', jobs), zip);
      await packageImport(storage, repoPath, zip);
      await workspaceCreate(storage, repoPath, 'dev');
      await workspaceDeploy(storage, repoPath, 'dev', 'verify_cli_pkg', '1.0.0');

      const report = await verifyRecord(storage, repoPath, 'dev', 'jobs', { tier: 'equivalence' });
      assert.equal(report.ok, true);
      const formatted = formatVerifyReport(report);
      assert.match(formatted, /verify dev\.jobs \(composite, tier=equivalence\): OK/);

      // Run verifyCommand with --json capturing console.log
      const captured: string[] = [];
      const origLog = console.log;
      console.log = (...args: unknown[]) => captured.push(args.join(' '));
      try {
        await verifyCommand(repoPath, 'jobs', { workspace: 'dev', equivalence: true, json: true });
      } finally {
        console.log = origLog;
      }
      const parsed = JSON.parse(captured.join('\n')) as { ok: boolean; kind: string; tier: string; rowsChecked: number };
      assert.equal(parsed.ok, true);
      assert.equal(parsed.kind, 'composite');
      assert.equal(parsed.tier, 'equivalence');
      assert.equal(parsed.rowsChecked, 1);

      // Missing --workspace exits non-zero
      await assert.rejects(
        withExitStub(() => verifyCommand(repoPath, 'jobs', {})),
        /exit 1/,
      );
      // Unknown record exits non-zero
      await assert.rejects(
        withExitStub(() => verifyCommand(repoPath, 'no_such_record', { workspace: 'dev' })),
        /exit 1/,
      );
    } finally {
      removeTestRepo(repoPath);
      removeTempDir(dir);
    }
  });
});
