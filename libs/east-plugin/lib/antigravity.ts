import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, rmSync } from "node:fs";
import type { HookInput } from "./hook-io.js";
import { runtimeFile } from "./runtime-dir.js";

// Antigravity's hooks, translated. `agy plugin import claude` takes a Claude
// Code plugin as it is and points its hooks at Antigravity's own tools, but the
// scripts it then runs are sent Antigravity's payload and must answer in
// Antigravity's words: read as Claude Code's, every event names no file and
// every answer is thrown away, so the plugin says nothing at all. The hooks stay
// one set of scripts. `readHookInput` reads either payload into one `HookInput`,
// and the writers of `hook-io.ts` answer in the words of the host that asked.

/** An event as Antigravity sends it to a hook (measured on its CLI 1.5.28). */
export interface AntigravityEvent {
  hookEventName: string;
  /** The conversation, a subagent's being its own. */
  conversationId: string;
  /** The agent's working directory: the hook's own is the plugin's folder. */
  cwd?: string;
  transcriptPath?: string;
  modelName?: string;
  /** The call a tool event is about, the same before it and after. */
  toolCall?: { id?: string; name?: string; args?: Record<string, unknown> };
  /** What the tool answered, after the call. */
  result?: string;
  /** Why the tool failed, after the call; empty when it did not. */
  error?: string;
}

/** Each tool of Antigravity's as the hooks name it: the names `agy plugin import` matches a Claude Code hook against. */
const TOOLS: Readonly<Record<string, string>> = {
  read_file: "Read", view_file: "Read",
  write_file: "Write", write_to_file: "Write",
  edit_file: "Edit", replace_file_content: "Edit",
  run_command: "Bash",
  grep_search: "Grep",
  find_by_name: "Glob",
};

/**
 * Whether a hook's payload is Antigravity's: it names a conversation, where
 * Claude Code and Codex name a session.
 *
 * @param payload - The payload, parsed
 * @returns Whether Antigravity sent it
 */
export function isAntigravityEvent(payload: unknown): payload is AntigravityEvent {
  if (typeof payload !== "object" || payload === null) return false;
  const event = payload as Record<string, unknown>;
  return typeof event["conversationId"] === "string" && typeof event["hookEventName"] === "string" && !("session_id" in event);
}

/** The first of `names` that `args` holds a string under. */
function text(args: Record<string, unknown>, ...names: string[]): string | undefined {
  for (const name of names) {
    const value = args[name];
    if (typeof value === "string") return value;
  }
  return undefined;
}

/** What an edit puts in the file: its one replacement, or each of a list's. */
function replacements(args: Record<string, unknown>): string | undefined {
  const edits = args["Edits"];
  if (!Array.isArray(edits)) return text(args, "Replacement", "ReplacementContent");
  return edits.map((edit) => (typeof edit === "object" && edit !== null ? text(edit as Record<string, unknown>, "Replacement") ?? "" : "")).join("\n");
}

/**
 * An event of Antigravity's as the hooks read one: its tool under Claude
 * Code's name, its file, text and command under Claude Code's keys, and an MCP
 * call under the name Claude Code would give it.
 *
 * @param event - The event as sent
 * @returns The event as a hook reads it
 */
export function fromAntigravity(event: AntigravityEvent): HookInput {
  const call = event.toolCall;
  const args = call?.args ?? {};
  const mcp = call?.name === "call_mcp_tool" ? `mcp__${text(args, "ServerName") ?? ""}__${text(args, "ToolName") ?? ""}` : undefined;
  const file = text(args, "Path", "AbsolutePath", "TargetFile");
  const content = text(args, "Content", "CodeContent");
  const replacement = replacements(args);
  const command = text(args, "CommandLine");
  return {
    host: "antigravity",
    session_id: event.conversationId,
    transcript_path: event.transcriptPath ?? "",
    cwd: event.cwd ?? "",
    permission_mode: "",
    hook_event_name: event.hookEventName,
    ...(event.modelName !== undefined && { model: event.modelName }),
    ...(call?.name !== undefined && {
      tool_name: mcp ?? TOOLS[call.name] ?? call.name,
      tool_input: {
        ...(file !== undefined && { file_path: file }),
        ...(content !== undefined && { content }),
        ...(replacement !== undefined && { new_string: replacement }),
        ...(command !== undefined && { command }),
      },
    }),
    ...(call?.id !== undefined && { tool_use_id: call.id }),
    ...(event.result !== undefined && { tool_response: { result: event.result, isError: (event.error ?? "") !== "" } }),
  };
}

/** The file of the plugin's per-user directory that holds what a hook before a call had to say, until the call's result can carry it; null where there is no such directory. */
function heldPath(event: AntigravityEvent): string | null {
  const key = createHash("sha256").update(`${event.conversationId}\0${event.toolCall?.id ?? ""}`).digest("hex").slice(0, 24);
  return runtimeFile(`east-antigravity-held-${key}`);
}

/**
 * Takes what was held for a call: read once, then gone.
 *
 * @param event - The event after the call
 * @returns The text held, or `""` where there is none
 */
export function takeHeld(event: AntigravityEvent): string {
  const path = heldPath(event);
  if (path === null) return "";
  try {
    const held = readFileSync(path, "utf8");
    rmSync(path, { force: true });
    return held.trimEnd();
  } catch {
    return "";
  }
}

/**
 * Antigravity's answer that gives the model `context`. At a session's start it
 * is a system message. After a call it goes on the end of the tool's own
 * result, which the answer replaces. Before a call there is no way to say
 * anything and let the call go on (the reason given with an `allow` reaches no
 * model), so the text is held for the call's result, and the answer allows it.
 *
 * @param event - The event answered
 * @param context - What the model is to be told
 * @returns The answer to print
 */
export function antigravityContext(event: AntigravityEvent, context: string): Record<string, unknown> {
  switch (event.hookEventName) {
    case "PreToolUse": {
      const path = heldPath(event);
      try {
        if (path !== null) appendFileSync(path, `${context}\n\n`);
      } catch {
        /* what cannot be held is not said; the call goes on */
      }
      return { decision: "allow" };
    }
    case "PostToolUse": {
      // A call that failed has no result to add to: its error stays what the model reads.
      const result = event.result !== undefined && event.result !== "" ? event.result : event.error ?? "";
      return { overwriteResult: result === "" ? context : `${result}\n\n${context}` };
    }
    default:
      return { injectSteps: [{ systemMessage: { systemMessage: context } }] };
  }
}
