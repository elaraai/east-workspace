import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { getEastProjectInfo, inEastRepository } from "../lib/east-project.js";
import { LISTED, lintConfigOf, lintFile } from "../lib/project-lint.js";

// A project's own lint over one file (lib/project-lint.ts, hooks/lint-file.ts),
// and which projects it is run in (lib/east-project.ts). The projects are made
// here, with the repository's own eslint and a config that stands for theirs.

const eslintDir = dirname(createRequire(join(resolve(process.cwd(), "..", ".."), "package.json")).resolve("eslint/package.json"));

/** A project of the files given, its `node_modules/eslint` the repository's. */
function project(files: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "east-lint-")));
  for (const [path, text] of Object.entries({ ".git/HEAD": "", ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  mkdirSync(join(dir, "node_modules"), { recursive: true });
  symlinkSync(eslintDir, join(dir, "node_modules", "eslint"), "junction");
  return dir;
}

const EAST = JSON.stringify({ dependencies: { "@elaraai/east": "*" } });

/** A config with a plain rule, one that says it reads types, and two that need types and do not say so. */
const CONFIG = `
const typed = (docs) => ({ meta: { docs }, create(context) { return { Program(node) { context.sourceCode.parserServices.program.getTypeChecker(); context.report({ node, message: "typed" }); } }; } });
const loads = { create() { throw new Error("needs a program to load"); } };
console.log("a config may print");
export default [
  { ignores: ["skipped/**"] },
  {
    files: ["**/*.js"],
    linterOptions: { reportUnusedDisableDirectives: "error" },
    languageOptions: { parserOptions: { project: "./tsconfig.json" } },
    plugins: { own: { rules: { says: typed({ requiresTypeChecking: true }), silent: typed({}), loads } } },
    rules: { "no-alert": "error", "no-var": "warn", "own/says": "error", "own/silent": "error", "own/loads": "error" },
  },
];
`;

test("a file is held to its project's own config, but for the rules that read types", async () => {
  const dir = project({
    "package.json": EAST,
    "eslint.config.mjs": CONFIG,
    // Turning off a rule left out here is no fault of the file's.
    "src/a.js": "/* eslint-disable own/says */\nvar a = 1;\nalert(a);\n",
    "src/clean.js": "export const a = 1;\n",
    "src/broken.js": "export const = ;\n",
    "skipped/a.js": "alert(1);\n",
  });
  try {
    const said = await lintFile(join(dir, "src", "a.js"));
    assert.ok(said !== null);
    assert.deepEqual(said.split("\n").filter((line) => line.startsWith("- [")).map((line) => line.replace(/\) .*/, ")")), ["- [warning] 2:1 (no-var)", "- [error] 3:1 (no-alert)"]);
    assert.ok(said.includes(join(dir, "eslint.config.mjs")), "it names whose word it is");
    assert.equal(await lintFile(join(dir, "src", "clean.js")), "");
    assert.match(await lintFile(join(dir, "src", "broken.js")) ?? "", /- \[error\] 1:14 \(parse\) Parsing error/);
    assert.equal(await lintFile(join(dir, "skipped", "a.js")), "", "a file the config ignores is not its to judge");
    assert.equal(await lintFile(join(dir, "src", "none.js")), null, "a file that is not there");
    assert.equal(await lintFile(join(dir, "src", "notes.md")), null, "a file eslint does not lint");
    assert.equal(await lintFile(join(dir, "node_modules", "eslint", "lib", "api.js")), null, "a package installed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a long list is cut and counted, and a lint that does not run says nothing", async () => {
  const dir = project({
    "package.json": EAST,
    "eslint.config.mjs": CONFIG,
    "src/many.js": "alert(1);\n".repeat(LISTED + 5),
    "broken/eslint.config.mjs": "throw new Error('no');\n",
    "broken/a.js": "alert(1);\n",
    "slow/eslint.config.mjs": "await new Promise((done) => setTimeout(done, 60000));\nexport default [];\n",
    "slow/a.js": "alert(1);\n",
  });
  try {
    const said = await lintFile(join(dir, "src", "many.js")) ?? "";
    assert.equal(said.split("\n").filter((line) => line.startsWith("- [")).length, LISTED);
    assert.match(said, /^- and 5 more$/m);
    assert.equal(await lintFile(join(dir, "broken", "a.js")), null);
    const at = Date.now();
    assert.equal(await lintFile(join(dir, "slow", "a.js"), 500), null);
    assert.ok(Date.now() - at < 10_000, "it is stopped at its budget");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the config is the nearest within the repository, and only an East project's is run", async () => {
  const dir = project({
    "package.json": JSON.stringify({ name: "root" }),
    "eslint.config.js": "export default [];\n",
    "packages/web/package.json": EAST,
    "packages/web/eslint.config.js": "export default [];\n",
    "packages/web/src/a.js": "",
    "packages/api/src/a.js": "",
    "inner/.git/HEAD": "",
    "inner/a.js": "",
  });
  try {
    assert.equal(lintConfigOf(join(dir, "packages", "web", "src", "a.js")), join(dir, "packages", "web", "eslint.config.js"));
    assert.equal(lintConfigOf(join(dir, "packages", "api", "src", "a.js")), join(dir, "eslint.config.js"));
    assert.equal(lintConfigOf(join(dir, "inner", "a.js")), undefined, "a repository inside another has its own");
    // The root names no workspace, so nothing here says East but the one package.
    assert.equal(await lintFile(join(dir, "packages", "web", "src", "a.js")), "");
    assert.equal(await lintFile(join(dir, "packages", "api", "src", "a.js")), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a workspace's root is an East project by its packages, and so is every package in it", async () => {
  const yaml = "# the workspace\npackages:\n  # apps\n  - \"apps/*\"\n  - 'libs/core'\n  - \"!apps/old\"\nonlyBuiltDependencies:\n  - elsewhere\n";
  const python = "[project]\nname = \"m\"\ndependencies = [\"elaraai-east-py>=1.0\"]\n";
  const dir = project({
    "package.json": JSON.stringify({ name: "root", private: true }),
    "pnpm-workspace.yaml": yaml,
    "apps/web/package.json": JSON.stringify({ dependencies: { "@elaraai/e3-ui": "*", "@elaraai/east": "*" } }),
    "apps/model/package.json": JSON.stringify({ dependencies: { "@elaraai/east": "*" } }),
    "apps/model/pyproject.toml": python,
    "apps/README.md": "",
    "libs/core/package.json": JSON.stringify({ name: "core" }),
    "libs/core/src/a.js": "",
    "elsewhere/package.json": JSON.stringify({ dependencies: { "@elaraai/e3": "*" } }),
  });
  const plain = project({ "package.json": JSON.stringify({ workspaces: ["packages/*"] }), "packages/a/package.json": JSON.stringify({ name: "a" }) });
  const npm = project({ "package.json": JSON.stringify({ workspaces: { packages: ["packages/*"] } }), "packages/a/package.json": EAST });
  try {
    const root = await getEastProjectInfo(dir);
    assert.deepEqual([root.isEast, root.skills, root.languages], [true, ["east", "e3-ui", "east-py"], ["typescript", "python"]]);
    // A package that says it itself is described by itself, not by its neighbours.
    assert.deepEqual((await getEastProjectInfo(join(dir, "apps", "web"))).skills, ["east", "e3-ui"]);
    // One that uses nothing of East's is no East project, and is in an East repository.
    assert.equal((await getEastProjectInfo(join(dir, "libs", "core"))).isEast, false);
    assert.equal(await inEastRepository(join(dir, "libs", "core", "src")), true);
    assert.equal((await getEastProjectInfo(plain)).isEast, false);
    assert.equal(await inEastRepository(join(plain, "packages", "a")), false);
    assert.equal((await getEastProjectInfo(npm)).isEast, true, "npm's own workspaces");
  } finally {
    for (const each of [dir, plain, npm]) rmSync(each, { recursive: true, force: true });
  }
});

test("East's own repository is an East project from its root, in both languages", async () => {
  const info = await getEastProjectInfo(resolve(process.cwd(), "..", ".."));
  assert.equal(info.isEast, true);
  assert.deepEqual(info.languages, ["typescript", "python"]);
});
