#!/usr/bin/env node
/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Hold the C runtime's sources to East's own rules (scripts/lib/c-sources.mjs):
 * no call the runtime has its own function for, no read of a field that only
 * a value's own code may touch, no two values compared by hand. The compiler
 * holds the rest (`make -C libs/east-c build` fails on a warning).
 *
 * `make -C libs/east-c lint` runs it, and so does CI's lint of east-c. It
 * reads the sources and builds nothing.
 */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { C_PACKAGES, C_RULES, cSourceErrors, cSources } from "./lib/c-sources.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const sources = cSources(join(ROOT, C_PACKAGES));
const errors = cSourceErrors(sources);

if (errors.length > 0) {
    console.error("check-c-sources: east-c's sources part from East's rules for C (docs/conventions/EAST_C_INTEROP.md)");
    for (const error of errors) console.error(`  ${error}`);
    console.error(`${errors.length} finding${errors.length === 1 ? "" : "s"}. Each is fixed where it is: no comment passes one over.`);
    process.exit(1);
}

console.log(`check-c-sources: ${sources.length} C and C++ sources hold East's ${C_RULES.length} rules for C`);
