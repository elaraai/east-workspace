/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The parts of the editing core's proof (#1599), held to the whole of it. CI
 * runs `make proof-editing` a part a job, the parts those of the one list in
 * `libs/east-ui/Makefile`, and a part that came to run less than its name says
 * would pass all the same: Vitest skips what a run is not asked for, and a run
 * that skips everything passes.
 *
 * So this asks the two that decide it. `make proof-editing LIST=1` has Vitest
 * name the tests each part would run, by the very command that runs them, and
 * Vitest names every test the harness has in a proof run. Each is to be run by
 * one part: a walk no part runs, a test file no part names, a part left out of
 * a family's count, and one that two parts run all fail here.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = path.join(here, "..", "..");
const lib = path.join(pkg, "..", "..");
/** The harness, as Vitest names its files. */
const MODEL = "src/editing/model/";

const run = promisify(execFile);

/**
 * The tests a listing names, a line each.
 *
 * @param cwd - Where the command runs
 * @param command - The command, and what it is given
 * @returns Each test of the harness's it names, as often as it names it
 */
async function listed(cwd: string, command: string, ...args: string[]): Promise<string[]> {
    // A make or a proof run this suite was started from says nothing of the run asked about here.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(MAKE|MFLAGS$|GNUMAKEFLAGS$|EDITING_MODEL_)/.test(name)));
    const { stdout } = await run(command, args, { cwd, env: { ...env, EDITING_MODEL_STATES: "1" }, maxBuffer: 64 * 1024 * 1024 });
    return stdout.split("\n").filter((line) => line.startsWith(MODEL));
}

test("the proof's parts together run every test its harness has, each in one part", async () => {
    const whole = await listed(pkg, path.join("node_modules", ".bin", "vitest"), "list", MODEL);
    const parts = await listed(lib, "make", "--silent", "--jobs=4", "--output-sync=target", "proof-editing", "PART=", "LIST=1");
    assert.ok(whole.length > 0, "the harness has tests");
    assert.deepEqual(whole.filter((name) => !parts.includes(name)), [],
        "no part of the proof runs these: see PROOF_EDITING_PARTS in libs/east-ui/Makefile, and share.test-utils.ts");
    assert.deepEqual(parts.filter((name, at) => parts.indexOf(name) !== at), [],
        "more than one part runs these: a test of a file that is dealt out is registered by its dealer (share.test-utils.ts), never by Vitest's own `it`");
    assert.deepEqual(parts.filter((name) => !whole.includes(name)), [], "a part runs these, and the harness has none of them");
});
