#!/usr/bin/env node
/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE.md for details.
 */

/**
 * Launcher for the native east-c binary.
 *
 * Finds the binary (`binary.mjs`: the per-platform package's,
 * `@elaraai/east-c-cli-<os>-<cpu>`, pulled in as an optionalDependency gated on
 * os/cpu) and execs it, forwarding argv, stdio and the exit code.
 *
 * The launcher — not the per-platform packages — owns the `east-c` bin, because
 * npm does not reliably create `node_modules/.bin/east-c` for a bin that comes
 * from an optionalDependency. A direct dependency's bin is always linked, so
 * `.bin/east-c` exists after a plain `npm install`. (Same reason esbuild, turbo
 * and Biome ship a launcher rather than relying on the platform package's bin.)
 */

import { createRequire } from 'node:module';
import { delimiter, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { EAST_C_TARGET, eastCBinary } from './binary.mjs';

let binPath;
try {
    binPath = eastCBinary();
} catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
}

// The platform packages (@elaraai/east-c-datascience and @elaraai/east-c-llm,
// installed beside this one) are libraries the binary opens for `-p <package>`.
// Point the binary at each one installed — from here, then from the project, a
// layout that keeps it out of this package's reach (pnpm's can) — unless the
// caller already has. Absent, the binary says so when a program names it.
const env = { ...process.env };
if (!env.EAST_C_PACKAGE_PATH) {
    const dirs = [];
    for (const name of ['east-c-datascience', 'east-c-llm']) {
        for (const from of [import.meta.url, pathToFileURL(join(process.cwd(), 'package.json')).href]) {
            try {
                dirs.push(join(dirname(createRequire(from).resolve(`@elaraai/${name}-${EAST_C_TARGET}/package.json`)), 'lib'));
                break;
            } catch {
                /* not installed from here */
            }
        }
    }
    if (dirs.length > 0) env.EAST_C_PACKAGE_PATH = dirs.join(delimiter);
}

const result = spawnSync(binPath, process.argv.slice(2), { stdio: 'inherit', env });
if (result.error) {
    console.error(`east-c: failed to run ${binPath}: ${result.error.message}`);
    process.exit(1);
}
// Re-raise a terminating signal so callers see the real cause; otherwise
// propagate the child's exit code.
if (result.signal) {
    process.kill(process.pid, result.signal);
}
process.exit(result.status ?? 1);
