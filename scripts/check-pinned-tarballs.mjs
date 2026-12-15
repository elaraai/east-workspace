#!/usr/bin/env node
/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Assert every tarball the lockfile resolves by URL is held to the SHA-512
 * this repository pins for it (scripts/lib/pinned-tarballs.mjs): pnpm checks
 * a tarball against the lockfile's integrity, and writes none for a tarball
 * itself, so a resolution that lost its hash would take whatever its URL
 * serves.
 *
 * Hermetic on purpose: no network. It runs inside `make check-version`, which
 * `version-drift.yml` executes on every PR.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PINNED_TARBALLS, pinnedTarballErrors } from "./lib/pinned-tarballs.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const errors = pinnedTarballErrors(readFileSync(join(ROOT, "pnpm-lock.yaml"), "utf-8"), PINNED_TARBALLS);

if (errors.length > 0) {
    console.error("check-pinned-tarballs: a tarball the lockfile resolves is not held to its pinned SHA-512");
    for (const error of errors) console.error(`  ${error}`);
    process.exit(1);
}

const count = Object.keys(PINNED_TARBALLS).length;
console.log(`check-pinned-tarballs: the ${count} tarball${count === 1 ? "" : "s"} the lockfile resolves by URL ${count === 1 ? "is" : "are"} held to ${count === 1 ? "its" : "their"} pinned SHA-512`);
