/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ArrayType,
  DateTimeType,
  DictType,
  East,
  FunctionType,
  IntegerType,
  NullType,
  OptionType,
  PatchType,
  RefType,
  StringType,
  StructType,
  VariantType,
  compareFor,
  decodeBeast2For,
  none,
  some,
  variant,
} from '@elaraai/east';
import {
  FunctionObjectType,
  MAX_COMPOSITE_SOURCES,
  PackageObjectType,
  RecordObjectType,
  TaskObjectType,
} from '@elaraai/e3-types';
import { open as openZip } from 'yauzl';
import e3 from './index.js';
import { compositeSourceNames, isCompositeRecord } from './record-composite.js';

const JobRow = StructType({
  status: StringType,
  hours: IntegerType,
  start: OptionType(DateTimeType),
  end: OptionType(DateTimeType),
});

const DeliveryRow = StructType({
  id: StringType,
  status: StringType,
  hours: IntegerType,
});

/** Reads every entry out of an exported package `.zip`. */
async function readZipEntries(zipPath: string): Promise<Map<string, Uint8Array>> {
  return new Promise((resolve, reject) => {
    openZip(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err || !zipfile) return reject(err ?? new Error('failed to open zip'));
      const entries = new Map<string, Uint8Array>();
      zipfile.readEntry();
      zipfile.on('entry', (entry) => {
        if (/\/$/.test(entry.fileName)) {
          zipfile.readEntry();
          return;
        }
        zipfile.openReadStream(entry, (streamErr, stream) => {
          if (streamErr || !stream) return reject(streamErr ?? new Error('no stream'));
          const chunks: Buffer[] = [];
          stream.on('data', (chunk: Buffer) => chunks.push(chunk));
          stream.on('end', () => {
            entries.set(entry.fileName, new Uint8Array(Buffer.concat(chunks)));
            zipfile.readEntry();
          });
          stream.on('error', reject);
        });
      });
      zipfile.on('end', () => resolve(entries));
      zipfile.on('error', reject);
    });
  });
}

describe('e3.recordComposite SDK', () => {
  it('constructs a composite record with mixed own, manual load, and fed loadDiff sources, and exports canonical metadata', async () => {
    const erpFeed = e3.input('erp_feed', ArrayType(DeliveryRow), variant('value', []));
    const wmsTask = e3.task(
      'wms_sync',
      [erpFeed],
      East.function([ArrayType(DeliveryRow)], DictType(StringType, JobRow), () => new Map()),
    );

    const jobs = e3.recordComposite('jobs', JobRow, {
      sources: (source) => ({
        wms: source.loadDiff(StringType, wmsTask, East.function([DictType(StringType, JobRow)], DictType(StringType, JobRow), (_$, d) => d)),
        own: source.mutations(StringType),
        erp: source.load(StringType, ArrayType(DeliveryRow), ($, delivery, current, emit) => {
          $.for(delivery, ($, item) => {
            $.if(current.has(item.id), ($) => {
              $(emit.set(item.id, { status: item.status, hours: item.hours, start: none, end: none }));
            }).else(($) => {
              $(emit.set(item.id, { status: item.status, hours: item.hours, start: none, end: none }));
            });
          });
        }),
      }),
      initial: {
        own: new Map([['seed-1', { status: 'open', hours: 4n, start: none, end: none }]]),
      },
      indexes: (index) => ({
        by_status: index.on(['status']),
        totals_by_status: index.totals({ on: ['status'], from: 'start', to: 'end', tile: 'day' }),
      }),
      mutations: (mutation, { state, edit }) => ({
        patch: mutation.patch(),
        bump: mutation.edit(East.function([state, StringType, IntegerType, edit], NullType, ($, current, id, delta, emit) => {
          const cur = $.let(current.tryGet(variant('own', id)));
          $.match(cur, {
            some: ($, row) => {
              $(emit.set(variant('own', id), { ...row, hours: row.hours.add(delta) }));
            },
            none: () => {},
          });
        })),
      }),
    });

    assert.equal(isCompositeRecord(jobs), true);
    // Canonical source order is compareFor(StringType): erp < own < wms
    assert.deepEqual(compositeSourceNames(jobs), ['erp', 'own', 'wms']);
    assert.equal(jobs.sources.erp.kind, 'load');
    assert.equal(jobs.sources.own.kind, 'mutations');
    assert.equal(jobs.sources.wms.kind, 'load');

    // Callback task reading composite entry index expands into S=3 per-source inputs; summary stays 1 input.
    const readByStatus = e3.task(
      'read_by_status',
      {
        inputs: [e3.index(jobs.indexes.by_status), e3.index(jobs.indexes.totals_by_status)],
        output: IntegerType,
      },
      ($, byStatus, totals) => {
        const openRows = $.let(byStatus.of('open').collect($));
        const totalTiles = $.let(totals.totals({ on: { status: 'open' }, from: new Date(0), to: new Date(86_400_000) }).collect($));
        return openRows.size().add(totalTiles.size());
      },
    );

    const fnByStatus = e3.function(
      'fn_by_status',
      {
        inputs: [e3.index(jobs.indexes.by_status)],
        args: [StringType],
        output: IntegerType,
        drafts: [jobs],
      },
      ($, byStatus, status) => byStatus.of(status).collect($).size(),
    );

    const pkg = e3.package('composite_pkg', '1.0.0', erpFeed, wmsTask, jobs, readByStatus, fnByStatus);
    const dir = mkdtempSync(join(tmpdir(), 'e3-composite-sdk-'));
    try {
      const zipPath = join(dir, 'pkg.zip');
      await e3.export(pkg, zipPath);
      const entries = await readZipEntries(zipPath);
      const pkgHash = decodeBeast2For(StringType)(entries.get('packages/composite_pkg/1.0.0.beast2')!);
      const obj = (hash: string) => entries.get(`objects/${hash.slice(0, 2)}/${hash.slice(2)}.beast2`)!;
      const pkgObj = decodeBeast2For(PackageObjectType)(obj(pkgHash));
      const recObj = decodeBeast2For(RecordObjectType)(obj(pkgObj.records.get('jobs')!));

      assert.deepEqual([...recObj.sources.keys()].sort(compareFor(StringType)), ['erp', 'own', 'wms']);
      assert.equal(recObj.sources.get('own')!.kind.type, 'mutations');
      assert.equal(recObj.sources.get('erp')!.kind.type, 'load');
      const erpSpec = recObj.sources.get('erp')!.kind;
      assert.equal(erpSpec.type, 'load');
      assert.equal(erpSpec.value.feed.type, 'none');
      assert.ok(erpSpec.value.bodyIr.length === 64);
      assert.ok(erpSpec.value.primaryIr.length === 64);
      assert.ok(erpSpec.value.deltaIr.length === 64);

      const wmsSpec = recObj.sources.get('wms')!.kind;
      assert.equal(wmsSpec.type, 'load');
      assert.equal(wmsSpec.value.feed.type, 'some');

      // Task inputs: 3 expanded per-source entry index inputs (erp, own, wms) + 1 summary input (source: none)
      const taskObj = decodeBeast2For(TaskObjectType)(obj(pkgObj.tasks.get('read_by_status')!));
      assert.equal(taskObj.inputs.length, 4);
      assert.deepEqual(
        taskObj.inputs.slice(0, 3).map((inp) => ({ index: inp.index, source: inp.source })),
        [
          { index: some('by_status'), source: some('erp') },
          { index: some('by_status'), source: some('own') },
          { index: some('by_status'), source: some('wms') },
        ],
      );
      assert.deepEqual(taskObj.inputs[3]!.index, some('totals_by_status'));
      assert.deepEqual(taskObj.inputs[3]!.source, none);

      // Function inputs: 3 expanded per-source entry index inputs (erp, own, wms)
      const fnObj = decodeBeast2For(FunctionObjectType)(obj(pkgObj.functions.get('fn_by_status')!));
      assert.equal(fnObj.inputs.length, 3);
      assert.deepEqual(
        fnObj.inputs.map((inp) => ({ index: inp.index, source: inp.source })),
        [
          { index: some('by_status'), source: some('erp') },
          { index: some('by_status'), source: some('own') },
          { index: some('by_status'), source: some('wms') },
        ],
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses invalid source counts, names, initial keys, and impure types', () => {
    // 0 sources
    assert.throws(() => {
      e3.recordComposite('empty', JobRow, { sources: () => ({}) });
    }, /at least 1 source/i);

    // > MAX_COMPOSITE_SOURCES (17)
    assert.throws(() => {
      e3.recordComposite('too_many', JobRow, {
        sources: (source) => {
          const out: Record<string, ReturnType<typeof source.mutations<typeof StringType>>> = {};
          for (let i = 0; i <= MAX_COMPOSITE_SOURCES; i++) out[`s${i}`] = source.mutations(StringType);
          return out;
        },
      });
    }, new RegExp(`${MAX_COMPOSITE_SOURCES}`));

    // Invalid source name
    assert.throws(() => {
      e3.recordComposite('bad_src', JobRow, {
        sources: (source) => ({ '1bad-name': source.mutations(StringType) }),
      });
    }, /source name/i);

    // Impure row type (FunctionType)
    assert.throws(() => {
      e3.recordComposite('impure_fn', StructType({ fn: FunctionType([IntegerType], IntegerType) }), {
        sources: (source) => ({ own: source.mutations(StringType) }),
      });
    }, /pure data|Function/i);

    // Impure row type (RefType)
    assert.throws(() => {
      e3.recordComposite('impure_ref', StructType({ r: RefType(StringType) }), {
        sources: (source) => ({ own: source.mutations(StringType) }),
      });
    }, /pure data|Ref/i);

    // Non-immutable source key type (ArrayType)
    assert.throws(() => {
      e3.recordComposite('mutable_key', JobRow, {
        sources: (source) => ({ own: source.mutations(ArrayType(StringType)) }),
      });
    }, /key|immutable|Array/i);

    // Initial values provided for an external source
    assert.throws(() => {
      e3.recordComposite('ext_init', JobRow, {
        sources: (source) => ({
          erp: source.load(StringType, ArrayType(DeliveryRow), () => {}),
          own: source.mutations(StringType),
        }),
        initial: {
          erp: new Map(),
        } as Record<string, ReadonlyMap<string, unknown>>,
      });
    }, /external|mutations|solution/i);
  });

  it('refuses raw e3.task taking a composite entry index without callback overload', () => {
    const jobs = e3.recordComposite('jobs', JobRow, {
      sources: (source) => ({
        erp: source.load(StringType, ArrayType(DeliveryRow), () => {}),
        own: source.mutations(StringType),
      }),
      indexes: (index) => ({
        by_status: index.on(['status']),
      }),
    });

    const entryIndex = e3.index(jobs.indexes.by_status);
    assert.throws(() => {
      e3.task(
        'raw_task',
        [entryIndex],
        East.function([entryIndex.type], IntegerType, () => 0n),
      );
    }, /callback|composite|spec/i);
  });

  it('detects <record>.<source> task name clash in e3.package and builds clean VariantType key', () => {
    const seed = e3.input('seed', IntegerType, variant('value', 1n));

    // Task name colliding with `<record>.<source>`
    const clashing = e3.task(
      'orders.erp',
      [seed],
      East.function([IntegerType], ArrayType(DeliveryRow), () => []),
    );
    const orders = e3.recordComposite('orders', JobRow, {
      sources: (source) => ({
        erp: source.load(StringType, ArrayType(DeliveryRow), () => {}),
        own: source.mutations(StringType),
      }),
    });
    assert.throws(() => {
      e3.package('clash_pkg', '1.0.0', seed, clashing, orders);
    }, /orders\.erp|collid|clash|name/i);

    // Valid acyclic feed DAG succeeds
    const feedTask = e3.task(
      'feed_task',
      [orders],
      East.function([orders.type], ArrayType(DeliveryRow), () => []),
    );
    const fedRec = e3.recordComposite('fed_rec', JobRow, {
      sources: (source) => ({
        own: source.mutations(StringType),
        erp: source.load(StringType, feedTask, () => {}),
      }),
    });
    assert.ok(e3.package('non_cyclic', '1.0.0', orders, feedTask, fedRec));

    const keyCases = (fedRec.type as DictType<VariantType<{ erp: typeof StringType; own: typeof StringType }>, typeof JobRow>).key;
    assert.equal(keyCases.type, 'Variant');
    assert.ok(PatchType(fedRec.type).type === 'Variant');
    assert.ok(NullType.type === 'Null');
  });
});
