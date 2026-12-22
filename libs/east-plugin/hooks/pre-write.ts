import { resolve } from "node:path";
import { designGate, gateRefusal } from "../lib/design-gate.js";
import { readHookInput, readerOf, writeHookDecision } from "../lib/hook-io.js";
import { EAST_SEARCH_GATE, preWriteGate, writeSearchHookReply } from "../lib/search-hooks.js";

// PreToolUse(Edit|Write): the two gates a write meets.
//
// The design gate (lib/design-gate.ts): a file that draws UI, written before
// the agent has opened one, is refused once with the lookups to make. A first
// read shows them already, so this is the part written cold, beside the one
// that draws it.
//
// The search-before-coding gate (#654). Nothing is injected any more — the
// agent pulls examples through the MCP search tool — so the first write of East
// code in a session with no search on record gets the instruction to search
// first. A reminder by default; `EAST_REQUIRE_SEARCH=deny` makes it a refusal
// of that write (the reason tells the agent what to do). Once a search is seen,
// a per-session marker keeps every later write silent. The gate is
// lib/search-hooks.ts's, configured with East's names.

export { GATE_TEXT } from "../lib/search-guidance.js";

async function main() {
  const event = await readHookInput();
  const filePath = event.tool_input?.file_path;
  const gate = filePath === undefined ? null : designGate(readerOf(event), [resolve(event.cwd || process.cwd(), filePath)]);
  if (gate !== null) {
    writeHookDecision("PreToolUse", "deny", gateRefusal(gate));
    return;
  }
  const reply = await preWriteGate(event, EAST_SEARCH_GATE);
  if (reply !== null) writeSearchHookReply("PreToolUse", reply);
}

main().catch(() => process.exit(0));
