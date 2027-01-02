/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A test file of the proof harness dealt out to several runs (test use): a
 * file's tests run one after another on one core, and a proof run of some
 * files is hours of them.
 *
 * `EDITING_MODEL_SHARE=2/6` runs the second of six shares: of the tests a
 * dealer registers, its second, eighth, fourteenth and so on. The others are
 * skipped, each by name, so a run says what it ran and what it left to another
 * share. A test's share is its place among those its dealer registers and
 * nothing else, so each is in one share and in one only, whatever is added,
 * moved or renamed. With no share named, as in the unit suite, every test runs.
 *
 * The parts of `make proof-editing` are such shares (libs/east-ui/Makefile),
 * and `test/editing/proof-parts.spec.ts` holds them together to the whole
 * harness, each test run by one of them.
 *
 * @packageDocumentation
 */
import { it } from "vitest";

/** Registers a test: its name, what it runs, and how long that may take where the suite's own limit is too short. */
export type Deal = (name: string, run: () => Promise<void>, within?: number) => void;

/** The share this run takes, and of how many: the one there is, every test, unless `EDITING_MODEL_SHARE` names another. */
function taken(): { share: number; of: number } {
    const said = process.env["EDITING_MODEL_SHARE"] ?? "1/1";
    const [, share, of] = (/^(\d+)\/(\d+)$/.exec(said) ?? []).map(Number);
    if (share === undefined || of === undefined || share < 1 || share > of) {
        throw new Error(`EDITING_MODEL_SHARE is "${said}": it names one of several shares, as 2/6 does the second of six`);
    }
    return { share, of };
}

/**
 * A dealer: registers tests as Vitest's `it` does, each in the share its place falls to, those of another share than
 * this run's skipped.
 *
 * @returns What registers a test, its places counted from the dealer's first
 * @throws {Error} Where `EDITING_MODEL_SHARE` names no share there is
 */
export function dealt(): Deal {
    const { share, of } = taken();
    let place = 0;
    return (name, run, within) => {
        it.skipIf(place % of !== share - 1)(name, run, within);
        place++;
    };
}
