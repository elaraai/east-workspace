import { antigravityContext, fromAntigravity, isAntigravityEvent, takeHeld, type AntigravityEvent } from "./antigravity.js";
import { hostText } from "./host.js";
export interface HookInput {
  /** Set when the event came from Antigravity, which runs Claude Code's plugin. */
  host?: "antigravity";
  session_id: string;
  transcript_path: string;
  cwd: string;
  permission_mode: string;
  hook_event_name: string;
  agent_id?: string;
  agent_type?: string;
  source?: string;
  model?: string;
  prompt?: string;
  tool_name?: string;
  tool_input?: {
    file_path?: string;
    content?: string;
    old_string?: string;
    new_string?: string;
    command?: string;
    prompt?: string;
    subagent_type?: string;
    [key: string]: unknown;
  };
  tool_response?: Record<string, unknown>;
  tool_use_id?: string;
}

/** The event this process answers when Antigravity sent it: a hook is run once for each event, and its answer is in the sender's words. */
let antigravity: AntigravityEvent | undefined;

export async function readHookInput(): Promise<HookInput> {
  let input = "";
  for await (const chunk of process.stdin) {
    input += chunk;
  }
  const payload: unknown = JSON.parse(input);
  if (!isAntigravityEvent(payload)) return payload as HookInput;
  antigravity = payload;
  return fromAntigravity(payload);
}

/**
 * Who reads what a hook says: a session, and within Claude Code each of its
 * subagents, which share the session's id and see nothing the session was
 * told. What is said once is said once to each.
 *
 * @param event - The event
 * @returns The reader's key
 */
export function readerOf(event: HookInput): string {
  return event.agent_id === undefined ? event.session_id : `${event.session_id}/${event.agent_id}`;
}

export function writeHookOutput(hookEventName: string, additionalContext: string): void {
  if (antigravity !== undefined) {
    process.stdout.write(JSON.stringify(antigravityContext(antigravity, hostText(additionalContext, "antigravity"))));
    return;
  }
  const output = {
    hookSpecificOutput: {
      hookEventName,
      additionalContext: hostText(additionalContext),
    },
  };
  process.stdout.write(JSON.stringify(output));
}

/**
 * The most a hook says at once. Claude Code replaces a hook's text of over
 * 10,000 characters with its first 2,000, so a long review was worse than a
 * short one: this leaves room for the words a host's own names add.
 */
export const HOOK_TEXT_LIMIT = 9_600;

/**
 * Texts joined, a blank line between two, within the limit: whole lines are
 * left off the last that do not fit, and counted.
 *
 * @param texts - The texts, in order
 * @param limit - The most characters
 * @returns The text to say
 */
export function fitted(texts: readonly string[], limit = HOOK_TEXT_LIMIT): string {
  const whole = texts.join("\n\n");
  if (whole.length <= limit) return whole;
  const lines = whole.split("\n");
  const told = (left: number): string => `(${left} more lines are left out here. Fix what is listed, and the rest is said with the next edit.)`;
  let length = told(lines.length).length;
  const kept = lines.findIndex((line) => (length += line.length + 1) > limit);
  return [...lines.slice(0, kept), told(lines.length - kept)].join("\n");
}

/**
 * Writes what a tool's result is to carry: each text there is, a blank line
 * between two, after what a hook held for the call before it ran (Antigravity
 * can be told nothing then). Writes nothing where there is nothing to say.
 *
 * @param texts - The texts, in order; `null` and `""` say nothing
 */
export function writeToolContext(texts: readonly (string | null)[]): void {
  const said = [antigravity === undefined ? "" : takeHeld(antigravity), ...texts].filter((text): text is string => text !== null && text !== "");
  if (said.length > 0) writeHookOutput("PostToolUse", fitted(said));
}

/** A PreToolUse permission decision (`deny` refuses the call; `reason` is shown to the agent). */
export function writeHookDecision(hookEventName: string, decision: "allow" | "deny" | "ask", reason: string): void {
  if (antigravity !== undefined) {
    process.stdout.write(JSON.stringify({ decision, reason: hostText(reason, "antigravity") }));
    return;
  }
  const output = {
    hookSpecificOutput: {
      hookEventName,
      permissionDecision: decision,
      permissionDecisionReason: hostText(reason),
    },
  };
  process.stdout.write(JSON.stringify(output));
}
