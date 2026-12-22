import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { antigravityContext, fromAntigravity, isAntigravityEvent, takeHeld, type AntigravityEvent } from "../lib/antigravity.js";
import { hostText } from "../lib/host.js";
import { searchedInTranscript } from "../lib/transcript.js";

// Antigravity's hooks, by the payloads its CLI sent to a logging hook (1.5.28)
// and the answers its model was seen to read: each shape here is one of those.

const base = {
  conversationId: "6ff538cf-0851-4333-afda-1a36e1a1bf06",
  rootConversationId: "6ff538cf-0851-4333-afda-1a36e1a1bf06",
  cwd: "/w/app",
  transcriptPath: "/home/a/.gemini/transcript_full.jsonl",
  modelName: "gemini-4-neon-high",
  lastUserInput: "Do it",
  workspacePaths: ["/w/app"],
};

function call(name: string, args: Record<string, unknown>, after?: { result?: string; error?: string }): AntigravityEvent {
  return {
    ...base,
    hookEventName: after === undefined ? "PreToolUse" : "PostToolUse",
    toolCall: { id: "call_3792432460220022470", name, args },
    ...(after !== undefined && { error: "", ...after }),
  };
}

test("an event is Antigravity's when it names a conversation, and Claude Code's or Codex's when it names a session", () => {
  assert.ok(isAntigravityEvent({ ...base, hookEventName: "SessionStart" }));
  assert.ok(!isAntigravityEvent({ session_id: "s", hook_event_name: "SessionStart", cwd: "/w" }));
  // A session's own payload is its host's, whatever else it holds.
  assert.ok(!isAntigravityEvent({ session_id: "s", conversationId: "c", hookEventName: "PreToolUse" }));
  assert.ok(!isAntigravityEvent(null));
  assert.ok(!isAntigravityEvent("text"));
});

test("each tool reads as the one the hooks know, with its file, its text and its command", () => {
  const read = fromAntigravity(call("read_file", { Path: "/w/app/a.ts", StartLine: 1, EndLine: 9 }));
  assert.deepEqual([read.host, read.session_id, read.cwd, read.hook_event_name, read.tool_name], ["antigravity", base.conversationId, "/w/app", "PreToolUse", "Read"]);
  assert.deepEqual(read.tool_input, { file_path: "/w/app/a.ts" });
  assert.equal(read.transcript_path, base.transcriptPath);
  assert.equal(read.agent_id, undefined, "a subagent is a conversation of its own");

  const write = fromAntigravity(call("write_file", { Path: "/w/app/b.ts", Content: "export const a = 1;\n", Overwrite: true }));
  assert.deepEqual([write.tool_name, write.tool_input], ["Write", { file_path: "/w/app/b.ts", content: "export const a = 1;\n" }]);

  const edit = fromAntigravity(call("edit_file", { Path: "/w/app/b.ts", Target: "1", Replacement: "2" }));
  assert.deepEqual([edit.tool_name, edit.tool_input], ["Edit", { file_path: "/w/app/b.ts", new_string: "2" }]);
  const edits = fromAntigravity(call("edit_file", { Path: "/w/app/b.ts", Edits: [{ Target: "1", Replacement: "2" }, { Target: "3", Replacement: "4" }] }));
  assert.deepEqual(edits.tool_input, { file_path: "/w/app/b.ts", new_string: "2\n4" });

  const run = fromAntigravity(call("run_command", { CommandLine: "cat a.ts", WaitMsBeforeAsync: 5000, toolSummary: "Read" }));
  assert.deepEqual([run.tool_name, run.tool_input], ["Bash", { command: "cat a.ts" }]);

  const search = fromAntigravity(call("call_mcp_tool", { ServerName: "east_east", ToolName: "search_east_examples", Arguments: { query: "map" } }));
  assert.equal(search.tool_name, "mcp__east_east__search_east_examples");
});

test("what a tool answered comes after the call, and a failure says so", () => {
  const done = fromAntigravity(call("read_file", { Path: "/w/app/a.ts" }, { result: "1: x" }));
  assert.deepEqual([done.hook_event_name, done.tool_response], ["PostToolUse", { result: "1: x", isError: false }]);
  const failed = fromAntigravity(call("read_file", { Path: "/w/app/none.ts" }, { result: "", error: "no such file" }));
  assert.deepEqual(failed.tool_response, { result: "", isError: true });
});

test("a session's start is told as a system message", () => {
  assert.deepEqual(antigravityContext({ ...base, hookEventName: "SessionStart" }, "Hello."), {
    injectSteps: [{ systemMessage: { systemMessage: "Hello." } }],
  });
});

test("after a call the text goes on the end of the tool's own result, which stays whole", () => {
  assert.deepEqual(antigravityContext(call("read_file", { Path: "a.ts" }, { result: "1: x\n2: y" }), "Review."), { overwriteResult: "1: x\n2: y\n\nReview." });
  // A call that failed keeps its error: the answer replaces what the model reads.
  assert.deepEqual(antigravityContext(call("write_file", { Path: "a.ts" }, { result: "", error: "refused" }), "Review."), { overwriteResult: "refused\n\nReview." });
});

test("before a call the text is held for that call's result, given once, and the call goes on", () => {
  const before = call("edit_file", { Path: "a.ts", Target: "1", Replacement: "2" });
  const after = call("edit_file", { Path: "a.ts", Target: "1", Replacement: "2" }, { result: "Made 1 replacement." });
  takeHeld(after);
  assert.deepEqual(antigravityContext(before, "Search first."), { decision: "allow" });
  assert.deepEqual(antigravityContext(before, "And this."), { decision: "allow" });
  const other = { ...after, toolCall: { ...after.toolCall, id: "call_other" } };
  assert.equal(takeHeld(other), "", "another call's result is not told");
  assert.equal(takeHeld(after), "Search first.\n\nAnd this.");
  assert.equal(takeHeld(after), "", "it is given once");
});

test("the tools and skills are named as Antigravity names them", () => {
  assert.equal(
    hostText("Call `mcp__plugin_east_east__search_east_examples`, then see /east:e3-ui. Claude Code runs it.", "antigravity"),
    "Call `search_east_examples`, then see e3-ui. Antigravity runs it.",
  );
  assert.equal(hostText("/east:e3-ui in Claude Code", "claude"), "/east:e3-ui in Claude Code");
});

test("a search is found in Antigravity's transcript, where the tool's name is an argument", async () => {
  const dir = mkdtempSync(join(tmpdir(), "east-antigravity-"));
  try {
    const path = join(dir, "transcript_full.jsonl");
    // Asking for a search is none, and neither is reading the tool's schema.
    writeFileSync(path, `${JSON.stringify({ content: "Call search_east_examples once", tool_calls: [{ name: "read_file", args: { Path: "/x/search_east_examples.json" } }] })}\n`);
    assert.equal(await searchedInTranscript(path), false);
    writeFileSync(path, `${JSON.stringify({ tool_calls: [{ name: "call_mcp_tool", args: { Arguments: { query: "map" }, ServerName: "east_east", ToolName: "search_east_examples" } }] })}\n`);
    assert.equal(await searchedInTranscript(path), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
