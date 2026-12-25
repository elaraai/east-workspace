/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A patch unit's memory on east-node: it does not grow with the collection it
 * patches, nor with how many operations it applies. east-c's
 * `test_unit_patch_memory.c` and east-py's `test_exec_memory.py` hold the other
 * two runners to it.
 *
 * Each case stages a collection and a patch's operations as manifest
 * directories, a row at a time, executes the unit with `exec`, and holds the
 * result's manifest to the rows it must name. Then the peak the unit's result
 * reports, the process's own, is held to the smallest case's plus a fixed
 * allowance. With `EAST_SCALE_TESTS` set (anything but 0), the collection also
 * goes to ten million rows and the operations to a million.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    Beast2ManifestWriter,
    DictType,
    IntegerType,
    StringType,
    StructType,
    UnitResultType,
    UnitType,
    decodeBeast2For,
    decodeCollectionManifest,
    dictPatchOpsType,
    encodeBeast2For,
    none,
    variant,
    type Beast2ManifestSink,
    type ValueTypeOf,
} from '@elaraai/east';

const bin = fileURLToPath(new URL('../bin/east-node.mjs', import.meta.url));

const MIB = 1024 * 1024;

/**
 * What a case may add to the smallest case's peak. V8 collects when it sees
 * fit, so its peak moves by more than the unit holds: measured on Linux x64,
 * over five runs a case, the narrow rows add up to 40 MiB and those of a
 * megabyte up to 93. A runner holding the million rows would add 237, and one
 * holding the 192 wide rows 250.
 */
const ALLOWANCE = 160 * MIB;

const RowType = StructType({ note: StringType, qty: IntegerType });
const TableType = DictType(StringType, RowType);
const OpsType = DictType(StringType, dictPatchOpsType(RowType));

const scale = !['', '0'].includes(process.env.EAST_SCALE_TESTS ?? '');

/** Letters the rows' notes are cut from, so that a wide row is no run of one
 *  character and no two rows hold the same text. */
const letters = ((): string => {
    const bytes = Buffer.alloc(2 * MIB);
    let state = 1990;
    for (let i = 0; i < bytes.length; i++) {
        state = (Math.imul(state, 1103515245) + 12345) >>> 0;
        bytes[i] = 97 + (state >>> 16) % 26;
    }
    return bytes.toString('latin1');
})();

/** Row `j`'s key. A row of the collection has an even number, so an odd one is
 *  a key the collection lacks. */
const keyOf = (j: number): string => `k${String(j).padStart(10, '0')}`;

/** Row `j`, its note `width` characters. */
const rowOf = (j: number, width: number): ValueTypeOf<typeof RowType> => {
    const head = `row ${j} `;
    const at = j * 4099 % MIB;
    return { note: head + letters.slice(at, at + width - head.length), qty: BigInt(j) };
};

describe('exec: a patch unit\'s memory', () => {
    let dir: string;

    before(() => {
        dir = mkdtempSync(join(tmpdir(), 'east-node-exec-memory-'));
    });

    after(() => {
        rmSync(dir, { recursive: true, force: true });
    });

    /** Writes the manifest directory `<name>.beast2`'s files as a writer gives
     *  them. */
    const directory = (name: string): Beast2ManifestSink => {
        const objects = join(dir, `${name}.beast2.segments`);
        mkdirSync(objects);
        return {
            object: (hash, bytes) => writeFileSync(join(objects, `${hash}.beast2`), bytes),
            manifest: (bytes) => writeFileSync(join(dir, `${name}.beast2`), bytes),
        };
    };

    /** Stages a collection of `rows` rows, each `width` characters. */
    const stageTable = (name: string, rows: number, width: number): void => {
        const writer = new Beast2ManifestWriter(TableType, directory(name));
        for (let i = 0; i < rows; i++) writer.add([keyOf(2 * i), rowOf(2 * i, width)]);
        writer.finish();
    };

    /** Stages `count` operations spread evenly over the collection's rows: in
     *  turn, a row deleted and a row inserted after the next. Returns the rows
     *  they add, less those they take. */
    const stageOps = (name: string, rows: number, count: number, width: number): number => {
        const writer = new Beast2ManifestWriter(OpsType, directory(name));
        const step = Math.floor(rows / count);
        let net = 0;
        for (let i = 0; i < count; i++) {
            const insert = i % 2 === 1;
            const j = 2 * i * step + (insert ? 1 : 0);
            writer.add([keyOf(j), variant(insert ? 'insert' : 'delete', rowOf(j, width))]);
            net += insert ? 1 : -1;
        }
        writer.finish();
        return net;
    };

    /** Executes a unit patching the collection `base` with `count` operations,
     *  holds the rows its result names, and returns its peak, in bytes. */
    const patchPeak = (base: string, rows: number, count: number, width: number): number => {
        const name = `${base}-${count}`;
        const net = stageOps(`${name}-ops`, rows, count, width);
        writeFileSync(join(dir, `${name}-unit.beast2`), encodeBeast2For(UnitType)({
            work: variant('patch', { jobs: [{ base: `${base}.beast2`, ops: variant('file', `${name}-ops.beast2`), fold: none, output: `${name}-out.beast2` }] }),
            platforms: [],
            threads: 1n,
            fetch: false,
            result: `${name}-result.beast2`,
        }));
        const run = spawnSync(process.execPath, [bin, 'exec', join(dir, `${name}-unit.beast2`)], { encoding: 'utf8' });
        assert.equal(run.status, 0, run.stderr);
        const { entries } = decodeCollectionManifest(new Uint8Array(readFileSync(join(dir, `${name}-out.beast2`))));
        assert.equal(entries.reduce((sum, entry) => sum + entry.count, 0n), BigInt(rows + net), `${name}: the rows its result names`);
        return Number(decodeBeast2For(UnitResultType)(readFileSync(join(dir, `${name}-result.beast2`))).peakBytes);
    };

    /** Holds a case's peak to the smallest case's. */
    const hold = (what: string, peak: number, first: number): void => {
        assert.ok(peak - first <= ALLOWANCE, `${what}: a peak of ${Math.round(peak / MIB)} MiB, where the first case's is ${Math.round(first / MIB)}`);
    };

    it('grows with neither its collection nor its operations', () => {
        stageTable('table-1000', 1_000, 48);
        const first = patchPeak('table-1000', 1_000, 64, 48);
        // A collection a line, and the operations each is patched with in
        // turn: the collection grows, then the operations do over the same
        // million rows.
        const cases: [rows: number, counts: number[]][] = [
            [100_000, [64]],
            [1_000_000, [64, 10_000, 100_000, ...(scale ? [1_000_000] : [])]],
            ...(scale ? [[10_000_000, [64]] as [number, number[]]] : []),
        ];
        for (const [rows, counts] of cases) {
            stageTable(`table-${rows}`, rows, 48);
            for (const count of counts) hold(`${count} operations over ${rows} rows`, patchPeak(`table-${rows}`, rows, count, 48), first);
        }
    });

    it('holds no more than a few of its widest rows', () => {
        stageTable('narrow', 1_000, 48);
        const first = patchPeak('narrow', 1_000, 64, 48);
        for (const [rows, count] of [[48, 8], [192, 128]] as const) {
            stageTable(`wide-${rows}`, rows, MIB);
            hold(`${count} operations over ${rows} rows of a megabyte`, patchPeak(`wide-${rows}`, rows, count, MIB), first);
        }
    });
});
