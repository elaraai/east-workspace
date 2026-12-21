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
 * And each TypeScript file a lint reads is read with types and held to the
 * East value rules, which know an East value by its type, or sits under a
 * folder that module lists with why: eslint's config for the file says both.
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
import { PASSED_OVER, WITHOUT_EAST_RULES, coverageErrors, eastRuleErrors, eslintRunsFor, languageOf, unlintedCounts } from "./lib/lint-coverage.mjs";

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

/** A rule's severity, as a config holds it: alone or first in a list, a number or a word. */
const severityOf = (rule) => (Array.isArray(rule) ? rule[0] : rule);

/**
 * How a package's eslint reads a file: null when it gives it no rule (the file
 * is ignored, or its config turns none on); else whether it reads it with
 * types (its parser is given a project) and whether it runs the East value
 * rules on it, at error.
 */
async function eslintReading(dir, file) {
    const eslint = eslintIn(dir);
    const path = join(ROOT, file);
    if (await eslint.isPathIgnored(path)) return null;
    const config = await eslint.calculateConfigForFile(path);
    const rules = config?.rules ?? {};
    if (!Object.values(rules).some((rule) => severityOf(rule) !== 0 && severityOf(rule) !== "off")) return null;
    const { project, projectService } = config.languageOptions?.parserOptions ?? {};
    const given = (option) => option !== undefined && option !== null && option !== false;
    const east = severityOf(rules["east/east-rules"]);
    return { typed: given(project) || given(projectService), eastRules: east === 2 || east === "error" };
}

/** The lint that reads a script file, with how it reads it, or why none does. */
async function scriptLint(file) {
    const runs = eslintRunsFor(file, packages);
    for (const { dir, script } of runs) {
        const reading = await eslintReading(dir, file);
        if (reading !== null) return { readBy: `${dir === "" ? "the root" : dir}'s ${script}`, ...reading };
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

const read = coverageErrors(files);
const east = eastRuleErrors(files);
const errors = [...read.errors, ...east.errors];
if (errors.length > 0) {
    console.error("check-lint-coverage: code that no lint reads, TypeScript read without the East value rules, or a listing nothing needs (scripts/lib/lint-coverage.mjs)");
    for (const error of errors) console.error(`  ${error}`);
    console.error(`${errors.length} finding${errors.length === 1 ? "" : "s"}.`);
    process.exit(1);
}

const count = (n, one) => `${n.toLocaleString("en")} ${one}${n === 1 ? "" : "s"}`;
console.log(`check-lint-coverage: ${count(files.length, "code file")}, ${count(files.length - read.passed, "file")} read by a lint and ${read.passed} under the ${PASSED_OVER.length} entries passed over`);
console.log(`  TypeScript a lint reads: ${count(east.held, "file")} read with types and held to the East value rules, ${east.without} under the ${WITHOUT_EAST_RULES.length} entries listed without them`);
const unlinted = unlintedCounts(tracked);
if (unlinted.length > 0) {
    console.log(`  not held, for no lint is configured for them: ${unlinted.map(({ name, count: n }) => `${n} ${name}`).join(", ")} files`);
}
