#!/usr/bin/env node
/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Hold every code file to a lint (scripts/lib/lint-coverage.mjs): each file git
 * tracks that is TypeScript, JavaScript, python, C or C++ is read by a lint
 * `make lint` runs, or sits under a folder that module lists with why.
 *
 * Each lint is asked what it reads, as the lint itself decides it:
 *
 * - eslint, for each package's `lint` and the root's `lint:js`: whether the
 *   config that run finds gives the file a rule;
 * - ruff: the files it would check (`ruff check --show-files`), by the root's
 *   ruff.toml;
 * - East's rules for C: the sources its walk takes (scripts/lib/c-sources.mjs).
 *
 * It lints nothing, so it takes about a second. It needs what the lints'
 * configs load — the workspace installed, and the East rules built
 * (`pnpm --filter "@elaraai/eslint-plugin-east..." run build`) — and uv, for
 * ruff at the version east-py's lock names.
 *
 * `make lint-coverage` runs it, `make lint` runs it first, and CI's Lint
 * coverage workflow runs it for a change to any code file or lint config.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { C_PACKAGES, cSources } from "./lib/c-sources.mjs";
import { PASSED_OVER, coverageErrors, eslintRunsFor, languageOf, unlintedCounts } from "./lib/lint-coverage.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** A command's output, run from a folder of the repository. */
function output(command, args, dir = "") {
    return execFileSync(command, args, { cwd: join(ROOT, dir), encoding: "utf8", maxBuffer: 1 << 28 });
}

/** A path from the repository's root, `/` between its parts. */
const fromRoot = (path) => relative(ROOT, path).split(sep).join("/");

/** Every file git tracks. */
const tracked = output("git", ["ls-files"]).split("\n").filter((file) => file !== "");

/** The workspace's packages, as pnpm lists them: each one's folder and its scripts. */
const packages = JSON.parse(output("pnpm", ["m", "ls", "--json", "--depth=-1"])).map(({ path }) => ({
    dir: fromRoot(path),
    scripts: JSON.parse(readFileSync(join(path, "package.json"), "utf8")).scripts ?? {},
}));

/** One eslint a package, loaded from the package's own dependencies and run from its folder, as its script runs it. */
const engines = new Map();
function eslintIn(dir) {
    if (!engines.has(dir)) {
        const cwd = join(ROOT, dir);
        const { ESLint } = createRequire(join(cwd, "package.json"))("eslint");
        engines.set(dir, new ESLint({ cwd }));
    }
    return engines.get(dir);
}

/** Whether a package's eslint gives a file a rule: it is not ignored, and its config turns one on. */
async function eslintReads(dir, file) {
    const eslint = eslintIn(dir);
    const path = join(ROOT, file);
    if (await eslint.isPathIgnored(path)) return false;
    const config = await eslint.calculateConfigForFile(path);
    return Object.values(config?.rules ?? {}).some((rule) => {
        const severity = Array.isArray(rule) ? rule[0] : rule;
        return severity !== 0 && severity !== "off";
    });
}

/** The lint that reads a script file, or why none does. */
async function scriptLint(file) {
    const runs = eslintRunsFor(file, packages);
    for (const { dir, script } of runs) {
        if (await eslintReads(dir, file)) return { readBy: `${dir === "" ? "the root" : dir}'s ${script}` };
    }
    if (runs.length === 0) return { because: "no package above it has a lint, and the root's lint:js does not name it" };
    const asked = runs.map(({ dir, script }) => `${dir === "" ? "the root" : dir}'s ${script}`).join(" and ");
    return { because: `the eslint config of ${asked} gives it no rule` };
}

/** The python files ruff would check, as `make -C libs/east-py lint-ruff` runs it over the checkout. */
let ruffFiles = null;
function ruffReads(file) {
    if (ruffFiles === null) {
        const shown = output("uv", ["run", "--frozen", "--only-dev", "ruff", "check", "--show-files", ROOT], "libs/east-py");
        ruffFiles = new Set(shown.split("\n").filter((line) => line !== "").map(fromRoot));
    }
    return ruffFiles.has(file);
}

/** The sources East's rules for C read. */
let cFiles = null;
function cRulesRead(file) {
    if (cFiles === null) cFiles = new Set(cSources(join(ROOT, C_PACKAGES)).map((source) => `${C_PACKAGES}/${source.file}`));
    return cFiles.has(file);
}

const files = [];
for (const file of tracked) {
    const language = languageOf(file);
    if (language === null) continue;
    if (language.id === "script") {
        files.push({ file, readBy: null, because: null, ...(await scriptLint(file)) });
    } else if (language.id === "python") {
        files.push(ruffReads(file) ? { file, readBy: "ruff" } : { file, readBy: null, because: "ruff's config excludes it" });
    } else {
        files.push(cRulesRead(file)
            ? { file, readBy: "East's rules for C" }
            : { file, readBy: null, because: `it is outside ${C_PACKAGES}, which the C lints walk` });
    }
}

const { errors, passed } = coverageErrors(files);
if (errors.length > 0) {
    console.error("check-lint-coverage: code that no lint reads, or a listing nothing needs (scripts/lib/lint-coverage.mjs)");
    for (const error of errors) console.error(`  ${error}`);
    console.error(`${errors.length} finding${errors.length === 1 ? "" : "s"}.`);
    process.exit(1);
}

const count = (n, one) => `${n.toLocaleString("en")} ${one}${n === 1 ? "" : "s"}`;
console.log(`check-lint-coverage: ${count(files.length, "code file")}, ${count(files.length - passed, "file")} read by a lint and ${passed} under the ${count(PASSED_OVER.length, "folder")} passed over`);
const unlinted = unlintedCounts(tracked);
if (unlinted.length > 0) {
    console.log(`  not held, for no lint is configured for them: ${unlinted.map(({ name, count: n }) => `${n} ${name}`).join(", ")} files`);
}
