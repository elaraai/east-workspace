/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Format.XLSX reads and writes dates as SheetJS 0.18.5 did, in every time
 * zone the recordings were made in: the fixture's every date cell reads as
 * 0.18.5 read it, and that sheet writes to the very bytes 0.18.5 wrote.
 *
 * What these pin is SheetJS's — the dates it read in the zone it ran in, and
 * the bytes it wrote — so they are node:test tests, run here through
 * Format.XLSX's own functions, and nothing is exported for other runtimes:
 * east-py-io reads spreadsheets with openpyxl, which reads these cells
 * otherwise (a time of day alone and serial 0 as text, 1900-01-01 to
 * 1900-02-28 a day later, every date as its wall-clock time in UTC whatever
 * the zone) and writes other bytes. `xlsx.spec.ts` is the suite every runtime
 * runs.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, describe, test } from "node:test";
import { BlobType, East, equalFor, none, parseFor, printFor, some } from "@elaraai/east";
import { Crypto, NodePlatform } from "@elaraai/east-node-std";
import { Format } from "@elaraai/east-node-io";
import { DATES_FIXTURE, DATES_RECORDED } from "./xlsx-dates.recorded.js";

const fixture = new Uint8Array(readFileSync(DATES_FIXTURE));
const readSheet = parseFor(Format.XLSX.Types.Sheet);
const readDigest = parseFor(BlobType);
const sameSheet = equalFor(Format.XLSX.Types.Sheet);
const sameDigest = equalFor(BlobType);
const printSheet = printFor(Format.XLSX.Types.Sheet);
const printDigest = printFor(BlobType);

/** A workbook's first sheet, as Format.XLSX.read reads it. */
const read = East.function([BlobType], Format.XLSX.Types.Sheet, ($, xlsx) => Format.XLSX.read(xlsx, { sheetName: none }))
    .toIR()
    .compile(Format.XLSX.Implementation);

/** The SHA-256 of the workbook Format.XLSX.write writes a sheet as, the sheet named "Dates". */
const writtenDigest = East.function([Format.XLSX.Types.Sheet], BlobType, ($, sheet) =>
    Crypto.hashSha256Bytes(Format.XLSX.write(sheet, { sheetName: some("Dates") })))
    .toIR()
    .compile([...Format.XLSX.Implementation, ...NodePlatform]);

// Each test runs in its recording's zone; the process's own is put back after
const zone = process.env.TZ;
after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
});

for (const recorded of DATES_RECORDED) {
    const sheet = readSheet(recorded.sheet);
    const digest = readDigest(recorded.written);
    if (!sheet.success || !digest.success) {
        throw new Error(`the ${recorded.zone} recording is not East text: ${sheet.success ? "" : sheet.error} ${digest.success ? "" : digest.error}`);
    }

    describe(`XLSX dates as SheetJS 0.18.5 read and wrote them, in ${recorded.zone}`, () => {
        test("reads every date cell as 0.18.5 read it", () => {
            process.env.TZ = recorded.zone;
            const actual = read(fixture);
            assert.ok(sameSheet(actual, sheet.value), `read ${printSheet(actual)}, not ${recorded.sheet}`);
        });

        test("writes those dates to the bytes 0.18.5 wrote", () => {
            process.env.TZ = recorded.zone;
            const actual = writtenDigest(sheet.value);
            assert.ok(sameDigest(actual, digest.value), `wrote a workbook of SHA-256 ${printDigest(actual)}, not ${recorded.written}`);
        });
    });
}
