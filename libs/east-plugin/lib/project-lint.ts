import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inEastRepository } from "./east-project.js";

// A project's own lint, over the file just written. What a renderer package's
// lint refuses (a dialog, a popover built by hand, a style written on an
// element, an icon of another set) is no type error and no East rule, so
// neither the language server nor the East review says it, and an agent learnt
// of it when the whole package was linted, if it linted at all. Here a file is
// held to its project's own config as it is written: East's repository, e3
// cloud's, or any project that works with East and has eslint set up.
//
// The rules that read types are left to the project's own `lint`: they need its
// whole program, which can take many seconds to build, and East's own among
// them are what the East review runs. Without them a file takes under a second.

/** One finding of a project's lint. */
export interface LintFinding {
  line: number;
  column: number;
  /** The rule, or `null` for a file that does not parse. */
  rule: string | null;
  severity: "error" | "warning";
  message: string;
}

/** What a file's lint found: how many findings, and the first of them. */
export interface LintReport {
  total: number;
  listed: LintFinding[];
}

/** The findings a review lists; the rest are counted. */
export const LISTED = 20;

/** The names eslint finds a config under, in the order it looks, of those Node runs as they are. */
const CONFIGS = ["eslint.config.js", "eslint.config.mjs", "eslint.config.cjs"];

/** What an eslint config lints. */
const LINTED = /\.(?:[cm]?[jt]s|[jt]sx)$/;

/** Vendored, built or generated: never the agent's own. */
const SKIP_PATH = /[/\\](?:node_modules|dist|build|\.build|\.venv|\.git)[/\\]/;

/**
 * The eslint config a file is linted by: the nearest above it, no higher than
 * its repository's root.
 *
 * @param filePath - The file, absolute
 * @returns The config's path, or `undefined` where there is none
 */
export function lintConfigOf(filePath: string): string | undefined {
  for (let dir = dirname(resolve(filePath)); ; dir = dirname(dir)) {
    const found = CONFIGS.map((name) => join(dir, name)).find((path) => existsSync(path));
    if (found !== undefined) return found;
    if (existsSync(join(dir, ".git")) || dirname(dir) === dir) return undefined;
  }
}

/** The script that lints, bundled beside the hooks: `dist/lib` and `.build/hooks` are each one level under what holds `hooks/`. */
function linter(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", "hooks", "lint-file.js");
}

/**
 * A file's findings, from a process of its own: a config is code, and one
 * that prints, hangs or throws must not take the hook's answer with it.
 *
 * @param config - The eslint config
 * @param filePath - The file, absolute
 * @param budgetMs - How long it may take
 * @returns What it found, or `undefined` where the lint did not run
 */
function lint(config: string, filePath: string, budgetMs: number): Promise<LintReport | undefined> {
  return new Promise((settle) => {
    const child = spawn(process.execPath, [linter(), config, filePath], { stdio: ["ignore", "ignore", "ignore", "pipe"], timeout: budgetMs });
    let output = "";
    child.stdio[3]?.on("data", (chunk: Buffer) => { output += chunk.toString("utf8"); });
    child.on("error", () => settle(undefined));
    child.on("close", (code) => {
      try {
        settle(code === 0 ? JSON.parse(output) as LintReport : undefined);
      } catch {
        settle(undefined);
      }
    });
  });
}

/**
 * The `<east-lint-review>` text for a file just written.
 *
 * @param filePath - The file, absolute
 * @param budgetMs - How long the lint may take
 * @returns The findings as text, `""` where the file is clean, or `null` where no lint is run on it or it did not run
 */
export async function lintFile(filePath: string, budgetMs = 10_000): Promise<string | null> {
  if (!LINTED.test(filePath) || SKIP_PATH.test(filePath) || !existsSync(filePath)) return null;
  const config = lintConfigOf(filePath);
  if (config === undefined || !(await inEastRepository(dirname(resolve(filePath))))) return null;
  const report = await lint(config, resolve(filePath), budgetMs);
  if (report === undefined) return null;
  if (report.total === 0) return "";
  return [
    "<east-lint-review>",
    "## What this project's own lint says of this file",
    "",
    ...report.listed.map((f) => `- [${f.severity}] ${f.line}:${f.column} (${f.rule ?? "parse"}) ${f.message}`),
    ...(report.total > report.listed.length ? [`- and ${report.total - report.listed.length} more`] : []),
    "",
    `By ${config}, without its rules that read types: the project's lint command runs those too. Fix a finding; never disable or exempt it.`,
    "</east-lint-review>",
  ].join("\n");
}
