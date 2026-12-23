import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { runtimeFile } from "./runtime-dir.js";

// The design gate, shown while the work is done. A repository that draws East's
// UI keeps a page of the lookups to make before any is drawn, with a map of the
// parts that already draw each pattern. In East's own, the `Design Gate` check
// asks a pull request what they found, which is after the fact: by then the
// second popover is written. So the agent is given the steps and the map with
// the first UI file it opens, and a UI file written by one that was never given
// them is refused once, with them.
//
// What the gate says and which files it is for are the page's, so a repository
// has a gate by writing one: nothing here names a repository.

/** Where a repository keeps its gate, from its root. */
export const GATE_PAGE = "docs/conventions/EAST_UI_DESIGN_GATE.md";

/** The page's line that says which files it is for: globs from the repository's root, a comma between two. */
const GATE_FILES = /^<!--\s*design-gate-files:([\s\S]*?)-->/m;

/** A test or a test's helper, which draws nothing whatever its name ends in. */
const TEST_FILE = /\.(?:test|test-utils|spec)\.tsx?$/;

/** A glob as an expression: `**` any folders, `*` any name, `{a,b}` either. */
function globExpression(glob: string): RegExp {
  const source = glob.replace(/\*\*\/|\*|\{([^{}]*)\}|[.+^$()|[\]\\?]/g, (found, either: string | undefined) =>
    found === "**/" ? "(?:[^/]+/)*" : found === "*" ? "[^/]*" : either !== undefined ? `(?:${either.split(",").map((s) => s.trim()).join("|")})` : `\\${found}`);
  return new RegExp(`^${source}$`);
}

/**
 * Whether a file draws UI, as its repository's gate page says it.
 *
 * @param page - The page, as markdown
 * @param path - The file's path from the repository's root, with `/`
 * @returns Whether the gate is for it
 */
export function drawsUi(page: string, path: string): boolean {
  if (TEST_FILE.test(path)) return false;
  const globs = GATE_FILES.exec(page)?.[1] ?? "";
  // A comma inside braces is the glob's own.
  return globs.split(/,(?![^{}]*\})/).map((glob) => glob.trim()).some((glob) => glob !== "" && globExpression(glob).test(path));
}

/**
 * The repository a file is in that keeps a design gate.
 *
 * @param filePath - The file, absolute; it need not exist yet
 * @returns The repository's root, or `undefined` where nothing above the file has the page
 */
export function gateRoot(filePath: string): string | undefined {
  for (let dir = dirname(resolve(filePath)); ; dir = dirname(dir)) {
    if (existsSync(join(dir, GATE_PAGE))) return dir;
    if (dirname(dir) === dir) return undefined;
  }
}

/** The lines of a page from the first that `from` matches to the one before `until` matches. */
function lines(page: string, from: RegExp, until: RegExp): string {
  const all = page.split(/\r?\n/);
  const start = all.findIndex((line) => from.test(line));
  if (start < 0) return "";
  const rest = all.slice(start + 1);
  const end = rest.findIndex((line) => until.test(line));
  return [all[start], ...(end < 0 ? rest : rest.slice(0, end))].join("\n").trim();
}

/**
 * What the agent is given of the page, in the page's own words: its numbered
 * steps, and the reuse map with what its short paths stand for, where it has
 * one.
 *
 * @param page - The page, as markdown
 * @returns The text, or `undefined` where the page has no steps
 */
export function gateText(page: string): string | undefined {
  const steps = lines(page, /^### 1\. /, /^### (?!\d)|^## /);
  if (steps === "") return undefined;
  const map = lines(page, /^## .*\breuse map\b/, /^### |^## /);
  return [
    "<east-design-gate>",
    `This file draws UI. Before you design, mock or write any UI in this repository, make these lookups, in order. They are ${GATE_PAGE}'s, which is right wherever it says more.`,
    steps,
    ...(map === "" ? [] : [map]),
    "</east-design-gate>",
  ].join("\n\n");
}

/** A text's digest, short enough for a file's name. */
function digest(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 24);
}

/** The file of the plugin's per-user directory that records the gates a reader was given, a line to each; null where there is no such directory. */
function markerOf(reader: string): string | null {
  return runtimeFile(`east-design-gate-${digest(reader)}`);
}

/** The digests of the gates a marker records. */
function given(marker: string): string[] {
  try {
    return readFileSync(marker, "utf8").split("\n");
  } catch {
    return []; // it was given none
  }
}

/**
 * The gate for the files a call touches, the first time its reader touches one
 * that draws UI; after that, nothing. A session that works in two repositories
 * is given each one's, and one that works in two checkouts of a repository is
 * given their gate once: what is remembered is the text. Where the plugin has
 * no directory to remember it in, no gate is given: one never recorded would
 * refuse the same write every time it was sent.
 *
 * @param reader - Who is told (`readerOf(event)`)
 * @param paths - The files the call reads or writes, absolute
 * @returns The gate's text, or `null`
 */
export function designGate(reader: string, paths: readonly string[]): string | null {
  let marker: string | null | undefined;
  for (const path of paths) {
    const root = gateRoot(path);
    if (root === undefined) continue;
    const page = readFileSync(join(root, GATE_PAGE), "utf8");
    if (!drawsUi(page, relative(root, resolve(path)).split(sep).join("/"))) continue;
    const text = gateText(page);
    if (text === undefined) continue;
    marker ??= markerOf(reader);
    if (marker === null) return null;
    if (given(marker).includes(digest(text))) continue;
    try {
      appendFileSync(marker, `${digest(text)}\n`);
    } catch {
      /* unrecorded, it is shown again */
    }
    return text;
  }
  return null;
}

/**
 * The refusal a UI file written before the gate was seen meets, once: the
 * same write sent again goes through.
 *
 * @param gate - The gate's text (`designGate(...)`)
 * @returns The reason the agent is given
 */
export function gateRefusal(gate: string): string {
  return `Not written, this once: this file draws UI, and no file of its repository that does had been opened yet, so the design gate had not been shown. Make its lookups first: the usual failure is a part built beside the one that already draws it. Then send the write again, changed by what you found; it will go through.\n\n${gate}`;
}

/**
 * Forgets that a reader was given any gate, so each is given again: what a
 * compacted or cleared conversation was told is gone from it.
 *
 * @param reader - Who was told
 */
export function forgetDesignGate(reader: string): void {
  const marker = markerOf(reader);
  if (marker !== null) rmSync(marker, { force: true });
}
