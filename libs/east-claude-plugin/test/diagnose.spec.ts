import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, execSync } from "node:child_process";
import { join } from "node:path";
import { PLUGIN_ROOT } from "./plugin.js";

// Exercises the SHIPPED PostToolUse pipeline end-to-end: spawn the bundled
// diagnose hook with a real event, let it spawn the daemon, and assert it
// injects the merged <east-code-review>. Uses the east-diagnostics fixture
// (a real East project with @elaraai/east resolvable + intentional antipatterns).
const eastDiagDir = join(process.cwd(), "..", "east-diagnostics");
const fixture = join(eastDiagDir, "test-fixtures", "proj", "bad.ts");
const hook = join(PLUGIN_ROOT, ".build", "hooks", "diagnose.js");

function killDaemon(): void {
  try {
    execSync("pkill -f 'marketplace/east-claude-plugin/.build/daemon/server.js'");
  } catch {
    /* none running */
  }
}

/** What the hook says of an event, run as `entrypoint` starts Claude Code. */
function said(event: Record<string, unknown>, entrypoint: string): string {
  try {
    return execFileSync(process.execPath, [hook], {
      input: JSON.stringify({ cwd: eastDiagDir, ...event }), timeout: 20000, encoding: "utf-8", env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: entrypoint },
    });
  } finally {
    killDaemon();
  }
}

/** A session of its own, so the per-session content dedupe doesn't self-skip across runs. */
const session = (): string => `test-${Date.now()}-${Math.random()}`;

function run(toolName: string, entrypoint = "cli", agent: Record<string, unknown> = {}): string {
  return said({ session_id: session(), hook_event_name: "PostToolUse", tool_name: toolName, tool_input: { file_path: fixture }, ...agent }, entrypoint);
}

test("diagnose hook injects <east-code-review> for an antipattern East file", () => {
  const out = run("Read");
  assert.match(out, /<east-code-review>/);
  assert.match(out, /no-redundant-east-cast/);
  assert.match(out, /no-unexecuted-east-expression/);
});

test("a TypeScript edit in the session a person sits at is left to the language server, which reports it natively", () => {
  // Reviewing it here too would double every TS finding: Claude Code injects
  // the plugin LSP's diagnostics after each edit already. Python is the case
  // that needs the hook (#684), because its LSP path degrades to silence when
  // east-py does not resolve.
  assert.equal(run("Write"), "");
  assert.equal(run("Edit"), "");
});

test("a TypeScript edit is reviewed where that server answers nobody: a headless run, and a subagent", () => {
  assert.match(run("Write", "sdk-cli"), /no-redundant-east-cast/);
  assert.match(run("Edit", "cli", { agent_id: "aa027f3e8f19e9240", agent_type: "general-purpose" }), /no-redundant-east-cast/);
});

test("Antigravity, which runs this plugin, gets the review on the end of the tool's own result", () => {
  // Its payloads as its CLI sends them; a terminal inside Claude Code hands on Claude Code's variables, and they are not Antigravity's.
  const event = (name: string, args: Record<string, unknown>, result: string): Record<string, unknown> => ({
    conversationId: session(), hookEventName: "PostToolUse", toolCall: { id: `call_${Math.random()}`, name, args }, result, error: "",
  });
  const read = JSON.parse(said(event("read_file", { Path: fixture }, "1: import"), "cli")) as { overwriteResult: string };
  assert.deepEqual(Object.keys(read), ["overwriteResult"], "it refuses an answer with any other key");
  assert.match(read.overwriteResult, /^1: import\n\n<east-code-review>[\s\S]*no-redundant-east-cast/);
  const edit = JSON.parse(said(event("edit_file", { Path: fixture, Target: "a", Replacement: "b" }, "Made 1 replacement."), "cli")) as { overwriteResult: string };
  assert.match(edit.overwriteResult, /^Made 1 replacement\.\n\n<east-code-review>/);
  assert.equal(said(event("read_file", { Path: "/w/notes.md" }, "text"), "cli"), "", "nothing to say changes nothing");
});
