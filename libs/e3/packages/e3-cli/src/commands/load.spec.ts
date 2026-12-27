/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  ArrayType,
  EastTypeType,
  IntegerType,
  StringType,
  StructType,
  decodeBeast2,
  printFor,
  toEastTypeValue,
  variant,
} from '@elaraai/east';
import e3 from '@elaraai/e3';
import {
  LocalStorage,
  packageImport,
  workspaceCreate,
  workspaceDeploy,
  workspaceSetDataset,
} from '@elaraai/e3-core';
import { createTempDir, createTestRepo, removeTempDir, removeTestRepo } from '@elaraai/e3-core/test';
import { parseDeliveryText, parseLoadSpec, loadCommand, resolveDatasetHashRef } from './load.js';
import { getCommand, parseGetFormat } from './get.js';
import { setCommand } from './set.js';

const DeliveryRow = StructType({ id: StringType, qty: IntegerType });
const DeliveryArray = ArrayType(DeliveryRow);
const OrderRow = StructType({ qty: IntegerType });

async function withExitCapture(fn: () => Promise<void>): Promise<{ exitCode: number | null; stderr: string }> {
  const origExit = process.exit;
  const origErr = console.error;
  let exitCode: number | null = null;
  let stderr = '';
  process.exit = ((code?: number) => {
    exitCode = code ?? 0;
    throw new Error(`__EXIT_${exitCode}__`);
  }) as never;
  console.error = (...args: unknown[]) => {
    stderr += `${args.map(String).join(' ')}\n`;
  };
  try {
    await fn();
  } catch (err) {
    if (!(err instanceof Error && err.message.startsWith('__EXIT_'))) throw err;
  } finally {
    process.exit = origExit;
    console.error = origErr;
  }
  return { exitCode, stderr };
}

describe('e3 load and e3 dataset get -o (CLI unit)', () => {
  let repo: string;
  let tempDir: string;
  let storage: LocalStorage;

  before(async () => {
    repo = createTestRepo();
    tempDir = createTempDir();
    storage = new LocalStorage(dirname(repo));

    const feedInput = e3.input('feed', DeliveryArray, variant('value', []));
    const orders = e3.recordComposite('orders', OrderRow, {
      sources: (source) => ({
        erp: source.loadDiff(StringType, DeliveryArray, ($, rows, emit) => {
          $.for(rows, ($, row) => {
            $(emit(row.id, { qty: row.qty }));
          });
        }),
        fed_src: source.loadDiff(StringType, feedInput, ($, rows, emit) => {
          $.for(rows, ($, row) => {
            $(emit(row.id, { qty: row.qty }));
          });
        }),
        own: source.mutations(StringType),
      }),
      mutations: (m) => ({ patch: m.patch() }),
    });

    const zipPath = join(tempDir, 'orders-1.0.0.zip');
    await e3.export(e3.package('orders-pkg', '1.0.0', feedInput, orders), zipPath);
    await packageImport(storage, repo, zipPath);
    await workspaceCreate(storage, repo, 'main');
    await workspaceDeploy(storage, repo, 'main', 'orders-pkg', '1.0.0');
  });

  after(() => {
    removeTestRepo(repo);
    removeTempDir(tempDir);
  });

  it('parseLoadSpec validates <record>.<source> format', () => {
    assert.deepEqual(parseLoadSpec('orders.erp'), { record: 'orders', source: 'erp' });
    assert.throws(() => parseLoadSpec('orders'), /Expected <record>\.<source>/);
    assert.throws(() => parseLoadSpec('a.b.c'), /Expected <record>\.<source>/);
    assert.throws(() => parseLoadSpec('orders.bad-name'), /Invalid composite source name/);
  });

  it('parseGetFormat infers beast2 for .beast2 output paths when -f is omitted', () => {
    assert.equal(parseGetFormat(undefined), 'east');
    assert.equal(parseGetFormat(undefined, 'out.east'), 'east');
    assert.equal(parseGetFormat(undefined, 'out.beast2'), 'beast2');
    assert.equal(parseGetFormat('json', 'out.beast2'), 'json');
    assert.throws(() => parseGetFormat('xml'), /Unknown format/);
  });

  it('loadCommand refuses missing workspace, conflicting input flags, fed sources, and solution sources', async () => {
    const noWs = await withExitCapture(() => loadCommand(repo, 'orders.erp', undefined, { hash: 'a'.repeat(64) }));
    assert.equal(noWs.exitCode, 1);
    assert.match(noWs.stderr, /requires --workspace/);

    const noSrc = await withExitCapture(() => loadCommand(repo, 'orders.erp', undefined, { workspace: 'main' }));
    assert.equal(noSrc.exitCode, 1);
    assert.match(noSrc.stderr, /Provide a delivery file/);

    const both = await withExitCapture(() => loadCommand(repo, 'orders.erp', 'a.east', { workspace: 'main', hash: 'a'.repeat(64) }));
    assert.equal(both.exitCode, 1);
    assert.match(both.stderr, /Specify only one/);

    const noWaitLocal = await withExitCapture(() => loadCommand(repo, 'orders.erp', undefined, { workspace: 'main', hash: 'a'.repeat(64), wait: false }));
    assert.equal(noWaitLocal.exitCode, 1);
    assert.match(noWaitLocal.stderr, /--no-wait is only supported for remote repositories/);

    const fed = await withExitCapture(() => loadCommand(repo, 'orders.fed_src', undefined, { workspace: 'main', hash: 'a'.repeat(64) }));
    assert.equal(fed.exitCode, 1);
    assert.match(fed.stderr, /fed by the dataflow/i);

    const own = await withExitCapture(() => loadCommand(repo, 'orders.own', undefined, { workspace: 'main', hash: 'a'.repeat(64) }));
    assert.equal(own.exitCode, 1);
    assert.match(own.stderr, /solution mutation source/i);
  });

  it('loadCommand and setCommand refuse a .json and a .csv file, naming what they read', async () => {
    for (const [name, text] of [['rows.json', '[{"id":"A","qty":"1"}]'], ['rows.csv', 'id,qty\nA,1\n']] as const) {
      const file = join(tempDir, name);
      writeFileSync(file, text);

      const loaded = await withExitCapture(() => loadCommand(repo, 'orders.erp', file, { workspace: 'main' }));
      assert.equal(loaded.exitCode, 1);
      assert.match(loaded.stderr, /Unsupported delivery extension '\.(json|csv)'\. Use \.beast2, \.east, -, @<dataset>, --from-file, or --hash/);

      const set = await withExitCapture(() => setCommand(repo, 'main.feed', file, { type: printFor(EastTypeType)(toEastTypeValue(DeliveryArray)) }));
      assert.equal(set.exitCode, 1);
      assert.match(set.stderr, /Unknown file extension: \.(json|csv)\. Supported: \.beast2, \.east/);
    }
  });

  it('resolveDatasetHashRef resolves @.inputs.<name> and @<name>', async () => {
    await workspaceSetDataset(storage, repo, 'main', [variant('field', 'inputs'), variant('field', 'feed')], [
      { id: 'A', qty: 11n },
      { id: 'B', qty: 22n },
    ], DeliveryArray);

    const hCanonical = await resolveDatasetHashRef({ type: 'local', path: repo }, 'main', '@.inputs.feed');
    const hShort = await resolveDatasetHashRef({ type: 'local', path: repo }, 'main', '@feed');
    assert.match(hCanonical, /^[0-9a-f]{64}$/);
    assert.equal(hCanonical, hShort, '@.inputs.feed and @feed must resolve to the exact same hash');

    await assert.rejects(
      () => resolveDatasetHashRef({ type: 'local', path: repo }, 'main', '@'),
      /Invalid dataset reference/,
    );
  });

  it('parseDeliveryText reads East text from stdin and a .east file, a line end after it, and refuses JSON', () => {
    const rows = [{ id: 'A', qty: 11n }];
    const type = toEastTypeValue(DeliveryArray);
    const text = Buffer.from(`${printFor(DeliveryArray)(rows)}\n`, 'utf-8');
    for (const ext of ['-', '.east']) {
      assert.deepEqual(decodeBeast2(parseDeliveryText(ext, text, type)).value, rows);
    }

    const json = Buffer.from('[{"id":"A","qty":"11"}]', 'utf-8');
    assert.throws(() => parseDeliveryText('-', json, type), /Failed to parse stdin delivery: .+/);
    assert.throws(() => parseDeliveryText('.east', json, type), /Failed to parse \.east delivery: .+/);
  });

  it('getCommand -o streams segmented collection datasets to .beast2 and formats to json/east files', async () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ id: `r-${i}`, qty: BigInt(i * 3) }));
    await workspaceSetDataset(storage, repo, 'main', [variant('field', 'inputs'), variant('field', 'feed')], rows, DeliveryArray);

    const outB2 = join(tempDir, 'feed-out.beast2');
    await getCommand(repo, 'main.feed', { output: outB2 });
    const decoded = decodeBeast2(readFileSync(outB2));
    assert.deepEqual(decoded.value, rows);

    const outJson = join(tempDir, 'feed-out.json');
    await getCommand(repo, 'main.feed', { format: 'json', output: outJson });
    const parsedJson = JSON.parse(readFileSync(outJson, 'utf-8')) as Array<{ id: string; qty: string }>;
    assert.equal(parsedJson.length, 20);
    assert.equal(parsedJson[19]!.qty, '57');

    const outEast = join(tempDir, 'feed-out.east');
    await getCommand(repo, 'main.feed', { format: 'east', output: outEast });
    assert.ok(readFileSync(outEast, 'utf-8').includes('r-19'));
  });
});
