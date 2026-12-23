import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { GATE_PAGE, designGate, drawsUi, forgetDesignGate, gateRefusal, gateRoot, gateText } from "../lib/design-gate.js";
import { HOOK_TEXT_LIMIT } from "../lib/hook-io.js";

// The design gate as an agent meets it (lib/design-gate.ts): which files it is
// for, what it says, and when. The page is East's own, as the repository has it.

const repo = resolve(process.cwd(), "..", "..");
const page = readFileSync(join(repo, GATE_PAGE), "utf8");

test("the page's own list of files is the one the Design Gate check holds a pull request to", async () => {
  const check = await import(pathToFileURL(join(repo, "scripts", "lib", "design-gate.mjs")).href) as { drawsUi(path: string): boolean };
  const files = execFileSync("git", ["ls-files", "libs/east-ui"], { cwd: repo, encoding: "utf8", maxBuffer: 1 << 26 }).split("\n").filter(Boolean);
  const said = files.filter((file) => drawsUi(page, file));
  assert.deepEqual(said, files.filter((file) => check.drawsUi(file)));
  assert.ok(said.length > 100, "the renderers are found");
});

test("a page's globs: any folders, any name, either of two, and never a test", () => {
  const own = "# Gate\n\n<!-- design-gate-files: packages/{web,admin}/src/**/*.tsx, theme/*.ts -->\n";
  for (const path of ["packages/web/src/App.tsx", "packages/admin/src/a/b/Page.tsx", "theme/tokens.ts"]) assert.ok(drawsUi(own, path), path);
  for (const path of ["packages/web/src/model.ts", "packages/api/src/App.tsx", "packages/web/src/App.test.tsx", "packages/web/src/App.spec.tsx", "theme/a/b.ts", "x/theme/tokens.ts"]) {
    assert.ok(!drawsUi(own, path), path);
  }
  assert.ok(!drawsUi("# A page that names no files\n", "packages/web/src/App.tsx"));
});

test("the agent is given the four steps and the whole map, in what one hook may say", () => {
  const text = gateText(page);
  assert.ok(text !== undefined);
  for (const step of ["### 1. ", "### 2. ", "### 3. ", "### 4. "]) assert.ok(text.includes(step), step);
  for (const part of ["SliceEditPopover", "ConfirmPopover", "FieldForm", "BannerView", "BuilderFrame", "useSlotStyles", "`euc/` is"]) assert.ok(text.includes(part), part);
  const rows = (from: string): string[] => from.split("\n").filter((line) => line.startsWith("| "));
  assert.deepEqual(rows(text), rows(page), "every row of the map");
  assert.ok(!text.includes("### What the pull request says") && !text.includes("### What lint refuses"), "and none of the rest of the page");
  assert.ok(gateRefusal(text).length <= HOOK_TEXT_LIMIT, `${gateRefusal(text).length} characters`);
  // A gate with no map of its own says its steps, and a page with no steps says nothing.
  assert.match(gateText("# Gate\n\n### 1. Look it up\n\nRead the cards.\n\n## Other\n") ?? "", /### 1\. Look it up\n\nRead the cards\.\n\n<\/east-design-gate>$/);
  assert.equal(gateText("# Gate\n"), undefined);
  // Another repository's map goes by its own name, and ends where the page's next part starts.
  const own = gateText("# Gate and reuse map\n\n### 1. Look it up\n\n## The console's reuse map\n\n| A form | `FormPopover` |\n\n## Keeping it true\n\nA row names a part.\n") ?? "";
  assert.match(own, /## The console's reuse map\n\n\| A form \| `FormPopover` \|\n\n<\/east-design-gate>$/);
});

test("it is given with the first file that draws UI, once to each reader, and again once forgotten", () => {
  const dir = mkdtempSync(join(tmpdir(), "east-gate-"));
  const reader = `gate-${process.pid}-${Date.now()}`;
  const readers = [reader, `${reader}/agent`];
  try {
    const write = (path: string, text: string): string => {
      const at = join(dir, path);
      mkdirSync(dirname(at), { recursive: true });
      writeFileSync(at, text);
      return at;
    };
    write(GATE_PAGE, "# Gate\n\n<!-- design-gate-files: src/**/*.tsx -->\n\n### 1. Look it up\n\nRead the cards.\n");
    const model = write("src/model.ts", "");
    // A file being written for the first time is not there yet.
    const view = join(dir, "src", "new", "View.tsx");
    assert.equal(gateRoot(view), dir);

    assert.equal(designGate(reader, []), null);
    assert.equal(designGate(reader, [model]), null, "a file that draws nothing");
    assert.match(designGate(reader, [model, view]) ?? "", /Read the cards/);
    assert.equal(designGate(reader, [view]), null, "said once");
    assert.match(designGate(`${reader}/agent`, [view]) ?? "", /Read the cards/, "a subagent was told nothing");
    forgetDesignGate(reader);
    assert.match(designGate(reader, [view]) ?? "", /Read the cards/, "a compacted conversation has lost it");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    for (const each of readers) forgetDesignGate(each);
  }
});

test("a session in two repositories is given each one's gate, and in two checkouts of one, that one's once", () => {
  const dir = mkdtempSync(join(tmpdir(), "east-gate-two-"));
  const reader = `gate-two-${process.pid}-${Date.now()}`;
  try {
    const repository = (name: string, step: string): string => {
      mkdirSync(dirname(join(dir, name, GATE_PAGE)), { recursive: true });
      writeFileSync(join(dir, name, GATE_PAGE), `# Gate\n\n<!-- design-gate-files: src/**/*.tsx -->\n\n### 1. Look it up\n\n${step}\n\n## Other\n\n${name}\n`);
      return join(dir, name, "src", "View.tsx");
    };
    const [east, checkout, cloud] = [repository("east", "Read the cards."), repository("checkout", "Read the cards."), repository("cloud", "Read the console's parts.")];
    assert.match(designGate(reader, [east]) ?? "", /Read the cards/);
    assert.equal(designGate(reader, [checkout]), null, "the same gate, in another folder");
    assert.match(designGate(reader, [east, cloud]) ?? "", /Read the console's parts/, "another repository's, though the call's first file is the first's");
    assert.equal(designGate(reader, [east, checkout, cloud]), null, "each said once");
    forgetDesignGate(reader);
    assert.match(designGate(reader, [cloud]) ?? "", /Read the console's parts/);
    assert.match(designGate(reader, [checkout]) ?? "", /Read the cards/, "all are forgotten");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    forgetDesignGate(reader);
  }
});

test("a repository with no page has no gate", () => {
  const dir = mkdtempSync(join(tmpdir(), "east-gate-none-"));
  try {
    assert.equal(gateRoot(join(dir, "src", "App.tsx")), undefined);
    assert.equal(designGate("nobody", [join(dir, "src", "App.tsx")]), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("where the plugin has no directory of its own to record it in, no gate is given", { skip: process.getuid === undefined && "POSIX only" }, (t) => {
  // One given and never recorded would refuse the same write every time it was sent.
  const dir = mkdtempSync(join(tmpdir(), "east-gate-refused-"));
  const saved = { XDG_RUNTIME_DIR: process.env["XDG_RUNTIME_DIR"], HOME: process.env["HOME"] };
  t.after(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  mkdirSync(dirname(join(dir, GATE_PAGE)), { recursive: true });
  writeFileSync(join(dir, GATE_PAGE), "# Gate\n\n<!-- design-gate-files: src/**/*.tsx -->\n\n### 1. Look it up\n\nRead the cards.\n");
  const view = join(dir, "src", "View.tsx");
  // A directory others may write to is refused (runtime-dir.ts).
  const own = join(dir, "home", ".cache", "east-plugin");
  mkdirSync(own, { recursive: true });
  chmodSync(own, 0o777);
  delete process.env["XDG_RUNTIME_DIR"];
  process.env["HOME"] = join(dir, "home");
  assert.equal(designGate("anyone", [view]), null);
  assert.doesNotThrow(() => forgetDesignGate("anyone"));
  // Made the user's alone, it is recorded in, and the gate is given once.
  chmodSync(own, 0o700);
  assert.match(designGate("anyone", [view]) ?? "", /Read the cards/);
  assert.equal(designGate("anyone", [view]), null);
});
