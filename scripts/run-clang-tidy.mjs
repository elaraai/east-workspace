#!/usr/bin/env node
/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Run clang-tidy over east-c's own C sources, each as a build compiles it:
 *
 *   node scripts/run-clang-tidy.mjs <build dir> -- <the clang-tidy command>
 *
 * The build directory holds a compile_commands.json (cmake writes one with
 * -DCMAKE_EXPORT_COMPILE_COMMANDS=ON); the sources are the ones it compiles
 * under libs/east-c/packages, so the third-party code a build fetches is left
 * to its own warnings. The checks are libs/east-c/.clang-tidy's, every one an
 * error. `make -C libs/east-c lint-tidy` configures the directory and runs
 * this.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { C_PACKAGES, compiledSources } from "./lib/c-sources.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** How many sources one clang-tidy process is given. */
const BATCH = 8;

const split = process.argv.indexOf("--");
const buildDir = split > 2 ? process.argv[2] : undefined;
const command = split < 0 ? [] : process.argv.slice(split + 1);
if (buildDir === undefined || command.length === 0) {
    console.error("usage: node scripts/run-clang-tidy.mjs <build dir> -- <the clang-tidy command>");
    process.exit(2);
}

const databasePath = join(buildDir, "compile_commands.json");
if (!fs.existsSync(databasePath)) {
    console.error(`run-clang-tidy: ${databasePath} is not there: configure the build with -DCMAKE_EXPORT_COMPILE_COMMANDS=ON`);
    process.exit(1);
}
const files = compiledSources(JSON.parse(fs.readFileSync(databasePath, "utf8")), join(ROOT, C_PACKAGES));
if (files.length === 0) {
    console.error(`run-clang-tidy: ${databasePath} compiles none of ${C_PACKAGES}`);
    process.exit(1);
}

/** One run of the command: its exit code and everything it printed. */
const run = (args) => new Promise((done) => {
    const child = spawn(command[0], [...command.slice(1), ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.on("error", (error) => done({ code: 1, output: `${command[0]}: ${error.message}\n` }));
    child.on("close", (code) => done({ code: code ?? 1, output }));
});

// Once by itself first: a command that fetches the tool does it here, not in
// every one of the runs below at once
const version = await run(["--version"]);
if (version.code !== 0) {
    process.stderr.write(version.output);
    console.error(`run-clang-tidy: ${command.join(" ")} does not run`);
    process.exit(1);
}

const batches = [];
for (let i = 0; i < files.length; i += BATCH) batches.push(files.slice(i, i + BATCH));

let next = 0;
let failed = 0;
const worker = async () => {
    while (next < batches.length) {
        const batch = batches[next];
        next += 1;
        const { code, output } = await run(["-p", buildDir, "--quiet", ...batch]);
        if (code !== 0) {
            failed += 1;
            process.stderr.write(output);
        }
    }
};
await Promise.all(Array.from({ length: Math.min(os.availableParallelism(), batches.length) }, worker));

if (failed > 0) {
    console.error("run-clang-tidy: east-c's sources part from clang-tidy's checks (libs/east-c/.clang-tidy; docs/conventions/EAST_C_INTEROP.md)");
    console.error("Each finding is fixed where it is: no NOLINT comment passes one over.");
    process.exit(1);
}

const tool = /version\s+(\S+)/.exec(version.output)?.[1] ?? "?";
console.log(`run-clang-tidy: ${files.length} C sources hold clang-tidy ${tool}'s checks`);
