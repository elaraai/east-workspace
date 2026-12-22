import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PLUGIN_ROOT } from "./plugin.js";

// The search-before-coding gate and the read reminder (#654), the design gate
// and what a start hook says, through the bundled hooks Claude Code runs, and
// Antigravity with them.
const plugin = PLUGIN_ROOT;
const preWrite = join(plugin, ".build", "hooks", "pre-write.js");
const preRead = join(plugin, ".build", "hooks", "pre-read.js");
const diagnose = join(plugin, ".build", "hooks", "diagnose.js");
const diagnoseBash = join(plugin, ".build", "hooks", "diagnose-bash.js");
const sessionStart = join(plugin, ".build", "hooks", "session-start.js");
const subagentStart = join(plugin, ".build", "hooks", "subagent-start.js");

const EAST_TS = `import { East, IntegerType } from "@elaraai/east";\nexport const f = East.function([IntegerType], IntegerType, ($, x) => x.add(1n));\n`;

function project(): string {
  const dir = mkdtempSync(join(tmpdir(), "east-gate-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "p", dependencies: { "@elaraai/east": "*" } }));
  mkdirSync(join(dir, "src"));
  return dir;
}

/** A transcript: one assistant entry, with or without a search-tool call. */
function transcript(dir: string, searched: boolean): string {
  const path = join(dir, "transcript.jsonl");
  const content = searched
    ? [{ type: "assistant", message: { content: [{ type: "tool_use", name: "mcp__plugin_east_east__search_east_examples", input: { query: "array map" } }] } }]
    : [{ type: "assistant", message: { content: [{ type: "text", text: "writing the function now" }] } }];
  writeFileSync(path, content.map((e) => JSON.stringify(e)).join("\n") + "\n");
  return path;
}

function run(hook: string, event: object, env: Record<string, string> = {}): string {
  return execFileSync(process.execPath, [hook], { input: JSON.stringify(event), encoding: "utf-8", timeout: 20000, env: { ...process.env, ...env } });
}

test("pre-write: an East write with no search on record gets the instruction to search first", () => {
  const dir = project();
  try {
    const out = run(preWrite, {
      session_id: `gate-${Date.now()}-a`, cwd: dir, transcript_path: transcript(dir, false),
      tool_name: "Write", tool_input: { file_path: join(dir, "src", "f.ts"), content: EAST_TS },
    });
    assert.match(out, /STOP: no East example search on record/);
    assert.match(out, /search_east_examples/);
    assert.match(out, /"additionalContext"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pre-write: a session that searched is silent, and stays silent on later writes", () => {
  const dir = project();
  try {
    const session = `gate-${Date.now()}-b`;
    const event = {
      session_id: session, cwd: dir, transcript_path: transcript(dir, true),
      tool_name: "Write", tool_input: { file_path: join(dir, "src", "f.ts"), content: EAST_TS },
    };
    assert.equal(run(preWrite, event), "");
    // the marker set by the first write answers the second without re-reading the transcript
    writeFileSync(event.transcript_path, "");
    assert.equal(run(preWrite, event), "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pre-write: EAST_REQUIRE_SEARCH=deny refuses the write with the same instruction", () => {
  const dir = project();
  try {
    const out = run(preWrite, {
      session_id: `gate-${Date.now()}-c`, cwd: dir, transcript_path: transcript(dir, false),
      tool_name: "Write", tool_input: { file_path: join(dir, "src", "f.ts"), content: EAST_TS },
    }, { EAST_REQUIRE_SEARCH: "deny" });
    const decision = JSON.parse(out) as { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string } };
    assert.equal(decision.hookSpecificOutput.permissionDecision, "deny");
    assert.match(decision.hookSpecificOutput.permissionDecisionReason, /search_east_examples/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pre-write: a write that is not East code is never gated", () => {
  const dir = project();
  try {
    const out = run(preWrite, {
      session_id: `gate-${Date.now()}-d`, cwd: dir, transcript_path: transcript(dir, false),
      tool_name: "Write", tool_input: { file_path: join(dir, "src", "util.ts"), content: "export const x = 1;\n" },
    });
    assert.equal(out, "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pre-write: the project is the file's, so a session started above it is gated too", () => {
  const dir = project();
  try {
    const out = run(preWrite, {
      session_id: `gate-${Date.now()}-e`, cwd: tmpdir(), transcript_path: transcript(dir, false),
      tool_name: "Write", tool_input: { file_path: join(dir, "src", "f.ts"), content: EAST_TS },
    });
    assert.match(out, /STOP: no East example search on record/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A repository with a design gate of its own (docs/conventions, from its root).
const GATE = "# Gate\n\n<!-- design-gate-files: src/**/*.tsx -->\n\n### 1. Look it up\n\nRead the cards.\n\n## The renderer reuse map\n\n| Calls for | Start from |\n|---|---|\n| A popover | `SliceEditPopover` |\n";

function gated(): string {
  const dir = mkdtempSync(join(tmpdir(), "east-design-"));
  mkdirSync(join(dir, "docs", "conventions"), { recursive: true });
  writeFileSync(join(dir, "docs", "conventions", "EAST_UI_DESIGN_GATE.md"), GATE);
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "View.tsx"), "export const v = 1;\n");
  return dir;
}

test("the design gate: a UI file written cold is refused once, with the steps and the map; the same write then goes through", () => {
  const dir = gated();
  try {
    const session = `design-${Date.now()}-a`;
    const write = { session_id: session, cwd: dir, hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: join(dir, "src", "New.tsx"), content: "export const n = 1;\n" } };
    const { hookSpecificOutput: refused } = JSON.parse(run(preWrite, write)) as { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string } };
    assert.equal(refused.permissionDecision, "deny");
    assert.match(refused.permissionDecisionReason, /it will go through[\s\S]*Read the cards\.[\s\S]*SliceEditPopover/);
    assert.equal(run(preWrite, write), "");
    // A file that draws nothing is never held up.
    assert.equal(run(preWrite, { ...write, session_id: `design-${Date.now()}-b`, tool_input: { file_path: join(dir, "src", "model.ts"), content: "" } }), "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the design gate: the first UI file read shows it, by the file tool or the shell, and a write after that is not refused", () => {
  const dir = gated();
  try {
    const view = join(dir, "src", "View.tsx");
    for (const [tag, hook, tool, input] of [["c", diagnose, "Read", { file_path: view }], ["d", diagnoseBash, "Bash", { command: `cat ${view}` }]] as const) {
      const base = { session_id: `design-${Date.now()}-${tag}`, cwd: dir };
      const { hookSpecificOutput: shown } = JSON.parse(run(hook, { ...base, hook_event_name: "PostToolUse", tool_name: tool, tool_input: input })) as { hookSpecificOutput: { additionalContext: string } };
      assert.match(shown.additionalContext, /Read the cards\.[\s\S]*SliceEditPopover/, tool);
      assert.equal(run(hook, { ...base, hook_event_name: "PostToolUse", tool_name: tool, tool_input: input }), "", "said once");
      assert.equal(run(preWrite, { ...base, hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: view, old_string: "1", new_string: "2" } }), "");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Antigravity: a refusal is in its words, and a reminder given before a call arrives with that call's result", () => {
  const dir = gated();
  const east = project();
  try {
    const conversationId = `agy-${Date.now()}`;
    const cold = JSON.parse(run(preWrite, { conversationId, cwd: dir, hookEventName: "PreToolUse", toolCall: { id: "1", name: "write_file", args: { Path: join(dir, "src", "New.tsx"), Content: "x" } } })) as { decision: string; reason: string };
    assert.deepEqual([Object.keys(cold), cold.decision], [["decision", "reason"], "deny"]);
    assert.match(cold.reason, /SliceEditPopover/);

    const toolCall = { id: "2", name: "write_file", args: { Path: join(east, "src", "f.ts"), Content: EAST_TS } };
    assert.deepEqual(JSON.parse(run(preWrite, { conversationId, cwd: east, hookEventName: "PreToolUse", toolCall })), { decision: "allow" });
    const { overwriteResult } = JSON.parse(run(diagnose, { conversationId, cwd: east, hookEventName: "PostToolUse", toolCall, result: "Created file.", error: "" })) as { overwriteResult: string };
    assert.match(overwriteResult, /^Created file\.\n\nSTOP: no East example search on record/);
    assert.ok(!overwriteResult.includes("mcp__plugin_east_east__"), "the tool by the name Antigravity has it");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(east, { recursive: true, force: true });
  }
});

test("a session's start fits what a host shows of one hook, in a project of both languages too, whose second sheet is a hook of its own", () => {
  const dir = mkdtempSync(join(tmpdir(), "east-start-"));
  try {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies: { "@elaraai/east": "*", "@elaraai/e3": "*", "@elaraai/e3-ui": "*", "@elaraai/east-ui": "*", "@elaraai/east-node-std": "*", "@elaraai/east-node-io": "*", "@elaraai/east-py-datascience": "*" } }));
    const start = (hook: string, name: string, args: string[] = []): string => {
      const out = execFileSync(process.execPath, [hook, ...args], { input: JSON.stringify({ session_id: "start", cwd: dir, hook_event_name: name }), encoding: "utf-8", timeout: 20000 });
      return out === "" ? "" : (JSON.parse(out) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext;
    };
    for (const [hook, name] of [[sessionStart, "SessionStart"], [subagentStart, "SubagentStart"]] as const) {
      assert.match(start(hook, name), /no-host-in-east-block/);
      assert.equal(start(hook, name, ["second-sheet"]), "", "one language has one sheet");
    }
    writeFileSync(join(dir, "pyproject.toml"), "[project]\nname = \"p\"\ndependencies = [\"elaraai-east-py\", \"elaraai-east-py-std\", \"elaraai-east-py-io\", \"elaraai-east-py-datascience\"]\n");
    for (const [hook, name] of [[sessionStart, "SessionStart"], [subagentStart, "SubagentStart"]] as const) {
      const [first, second] = [start(hook, name), start(hook, name, ["second-sheet"])];
      assert.match(first, /no-host-in-east-block/);
      assert.match(second, /body-takes-block-first/);
      for (const text of [first, second]) assert.ok(text.length < 10_000, `${name}: ${text.length} characters`);
    }
    // And the host is told to run it twice.
    const hooks = JSON.parse(readFileSync(join(plugin, "hooks", "hooks.json"), "utf-8")) as { hooks: Record<string, { hooks: { command: string }[] }[]> };
    for (const name of ["SessionStart", "SubagentStart"]) {
      assert.deepEqual(hooks.hooks[name]!.flatMap((entry) => entry.hooks).map((h) => h.command.endsWith("second-sheet")), [false, true], name);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pre-read: reading the East packages' declarations or sweeping the examples gets the reminder; a project file does not", () => {
  const remind = run(preRead, { tool_name: "Read", tool_input: { file_path: "/w/node_modules/@elaraai/east/dist/src/index.d.ts" } });
  assert.match(remind, /search_east_examples/);
  const sweep = run(preRead, { tool_name: "Grep", tool_input: { pattern: "groupReduce", path: "/w/node_modules/@elaraai/east" } });
  assert.match(sweep, /search_east_examples/);
  const glob = run(preRead, { tool_name: "Glob", tool_input: { pattern: "**/*.examples.ts" } });
  assert.match(glob, /search_east_examples/);
  const declarations = run(preRead, { tool_name: "Glob", tool_input: { pattern: "node_modules/@elaraai/east/**/*.d.ts" } });
  assert.match(declarations, /search_east_examples/);
  assert.equal(run(preRead, { tool_name: "Read", tool_input: { file_path: "/w/src/app.ts" } }), "");
  assert.equal(run(preRead, { tool_name: "Grep", tool_input: { pattern: "TODO", path: "/w/src" } }), "");
  // a project's own grep for its East imports is not a sweep of the packages
  assert.equal(run(preRead, { tool_name: "Grep", tool_input: { pattern: "@elaraai/east", path: "/w/src" } }), "");
});
