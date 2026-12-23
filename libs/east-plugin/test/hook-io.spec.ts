import { test } from "node:test";
import assert from "node:assert/strict";
import { HOOK_TEXT_LIMIT, fitted, readerOf, type HookInput } from "../lib/hook-io.js";

// What a hook says at once (lib/hook-io.ts): Claude Code shows the first 2,000
// characters of a text over 10,000, so a longer one is cut here, where the cut
// can fall between two findings and say how much it left out.

test("texts within the limit are said whole, a blank line between two", () => {
  assert.equal(fitted(["a", "b\nc"]), "a\n\nb\nc");
  const exact = "x".repeat(HOOK_TEXT_LIMIT);
  assert.equal(fitted([exact]), exact);
});

test("a longer one keeps its first whole lines, and counts the rest", () => {
  const lines = Array.from({ length: 1000 }, (_, i) => `- [error] ${i + 1}:1 (rule) a finding of some length`);
  const said = fitted(["first", lines.join("\n")]);
  assert.ok(said.length <= HOOK_TEXT_LIMIT, `${said.length} characters`);
  assert.ok(said.length > HOOK_TEXT_LIMIT - 200, "and as many of them as fit");
  const kept = said.split("\n");
  assert.deepEqual(kept.slice(0, 3), ["first", "", lines[0]]);
  const left = /^\((\d+) more lines are left out here\./.exec(kept.at(-1)!);
  assert.equal(Number(left?.[1]) + kept.length - 1, lines.length + 2, "every line is said or counted");
  assert.equal(kept.at(-2), lines[kept.length - 4], "none is cut in two");
});

test("a line longer than the limit is left out, never half said", () => {
  const said = fitted(["short", "y".repeat(HOOK_TEXT_LIMIT)]);
  assert.match(said, /^short\n\n\(1 more lines are left out here\./);
});

test("a subagent is a reader of its own, though it shares its session's id", () => {
  const event = { session_id: "s", transcript_path: "", cwd: "/w", permission_mode: "", hook_event_name: "PostToolUse" } satisfies HookInput;
  assert.equal(readerOf(event), "s");
  assert.notEqual(readerOf({ ...event, agent_id: "a" }), readerOf(event));
  assert.notEqual(readerOf({ ...event, agent_id: "a" }), readerOf({ ...event, agent_id: "b" }));
});
