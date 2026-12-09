/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Format.XLSX reads and writes dates as SheetJS 0.18.5 did, in every time
 * zone the recordings were made in: the fixture's every date cell reads as
 * 0.18.5 read it, and that sheet writes to the very bytes 0.18.5 wrote.
 */
import { readFileSync } from "node:fs";
import { BlobType, none, parseFor, some } from "@elaraai/east";
import { describeEast, Assert, Crypto, NodePlatform } from "@elaraai/east-node-std";
import { Format } from "@elaraai/east-node-io";
import { DATES_FIXTURE, DATES_RECORDED } from "./xlsx-dates.recorded.js";

const fixture = new Uint8Array(readFileSync(DATES_FIXTURE));
const readSheet = parseFor(Format.XLSX.Types.Sheet);
const readDigest = parseFor(BlobType);

for (const recorded of DATES_RECORDED) {
    const sheet = readSheet(recorded.sheet);
    const digest = readDigest(recorded.written);
    if (!sheet.success || !digest.success) {
        throw new Error(`the ${recorded.zone} recording is not East text: ${sheet.success ? "" : sheet.error} ${digest.success ? "" : digest.error}`);
    }

    // Each zone's suite runs to its end before the next zone is set
    process.env.TZ = recorded.zone;
    await describeEast(`XLSX dates as SheetJS 0.18.5 read and wrote them, in ${recorded.zone}`, (test) => {
        test("reads every date cell as 0.18.5 read it", $ => {
            const read = $.let(Format.XLSX.read(fixture, { sheetName: none }));
            $(Assert.equal(read, sheet.value));
        });

        test("writes those dates to the bytes 0.18.5 wrote", $ => {
            const written = $.let(Format.XLSX.write(sheet.value, { sheetName: some("Dates") }));
            $(Assert.equal(Crypto.hashSha256Bytes(written), digest.value));
        });
    }, { platformFns: [...Format.XLSX.Implementation, ...NodePlatform] });
}
