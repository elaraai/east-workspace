import { resolve } from "node:path";
import { designGate } from "../lib/design-gate.js";
import { readHookInput, readerOf, writeToolContext, type HookInput } from "../lib/hook-io.js";
import { lintFile } from "../lib/project-lint.js";
import { reviewFile } from "../lib/review.js";

// PostToolUse(Read|Edit|Write): what the agent should know of the file it just
// opened or wrote.
//
// - The East review: a TS/JS file that imports @elaraai/east goes through the
//   warm daemon (native type errors + the east-diagnostics rule set); a python
//   file that imports east through the project's own `east-py lint` (#648).
// - After a write, the project's own lint (lib/project-lint.ts).
// - The design gate, with the first file that draws UI (lib/design-gate.ts).
//
// A TypeScript edit in Claude Code's own session is the one the review leaves
// to the plugin's language server, which Claude Code injects after each edit.
// That server answers nobody else: read off the transcripts of many sessions,
// every report of its went to a session a person sat at, and none to a headless
// run or to a subagent, whose TypeScript edits went unreviewed. Python is
// reviewed here always (#684): its path through that server depends on
// `east-py` resolving from the file's directory and is silent when it does not.
//
// Silent unless there is something to say. The gating, resolution and dedupe of
// each part live in its own module, shared with the Bash hook and Codex's.

/** Whether the language server reports this edit itself. */
function serverReports(event: HookInput, path: string): boolean {
  return event.tool_name !== "Read" && !path.endsWith(".py")
    && event.host === undefined && event.agent_id === undefined && process.env["CLAUDE_CODE_ENTRYPOINT"] === "cli";
}

async function main() {
  const event = await readHookInput();
  const filePath = event.tool_input?.file_path;
  if (filePath === undefined) {
    writeToolContext([]);
    return;
  }
  const path = resolve(event.cwd || process.cwd(), filePath);
  const reader = readerOf(event);
  const [review, lint] = await Promise.all([
    serverReports(event, path) ? null : reviewFile(reader, path),
    event.tool_name === "Read" ? null : lintFile(path),
  ]);
  writeToolContext([designGate(reader, [path]), review, lint]);
}

main().catch(() => process.exit(0));
