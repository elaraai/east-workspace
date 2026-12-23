#!/usr/bin/env node
/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What `all checks` would say of a pull request now:
 *
 *   node scripts/pull-request-checks.mjs <pull request number> [owner/repo]
 *
 * The status main requires is set by .github/workflows/pull-request-checks.yml
 * from scripts/lib/pull-request-checks.mjs. This runs the same two functions
 * over the same two lists — the pull request's changed files and the workflow
 * runs on its head commit — read through `gh`, against this checkout's
 * workflows. It reads, and sets nothing.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { STATUS_CONTEXT, verdict, workflowsStartedBy } from "./lib/pull-request-checks.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const [number, repo = "elaraai/east-workspace"] = process.argv.slice(2);
if (number === undefined || !/^\d+$/.test(number)) {
    console.error("usage: node scripts/pull-request-checks.mjs <pull request number> [owner/repo]");
    process.exit(2);
}

/** Every item an API list returns, a page after another: `pick` is the jq that takes a page's items. */
const list = (endpoint, pick) => execFileSync("gh", ["api", "--paginate", endpoint, "--jq", `${pick} | @json`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line));

const [pull] = list(`repos/${repo}/pulls/${number}`, "{ base: .base.ref, sha: .head.sha, state: .state }");
const files = list(`repos/${repo}/pulls/${number}/files?per_page=100`, ".[] | { filename, previous_filename, status }");
const runs = list(`repos/${repo}/actions/runs?head_sha=${pull.sha}&per_page=100`, ".workflow_runs[] | { path, name, status, conclusion, run_number, id }");

const dir = join(ROOT, ".github/workflows");
const workflows = fs.readdirSync(dir).filter((file) => /\.ya?ml$/.test(file)).sort()
    .map((file) => ({ path: `.github/workflows/${file}`, source: fs.readFileSync(join(dir, file), "utf8") }));

const { expected, rewritten } = workflowsStartedBy(workflows, { base: pull.base, files });
const { state, description, lines } = verdict({ expected, runs });

console.log(`#${number} (${pull.state}, into ${pull.base}) at ${pull.sha}: ${files.length} files changed`);
console.log(`its changes start ${expected.length} workflows: ${expected.map((workflow) => workflow.name).join(", ")}`);
if (rewritten.length > 0) console.log(`it rewrites, so the base's copy expects none of: ${rewritten.map((workflow) => workflow.name).join(", ")}`);
for (const line of lines) console.log(`  ${line}`);
console.log(`${STATUS_CONTEXT}: ${state}: ${description}`);
