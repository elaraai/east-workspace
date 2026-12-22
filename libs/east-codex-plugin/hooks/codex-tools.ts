import { EAST_CODEX_SEARCH_GATE, codexSearchGate, codexToolCall } from "@elaraai/east-plugin/lib/codex-hook";
import { designGate, gateRefusal } from "@elaraai/east-plugin/lib/design-gate";
import { lintFile } from "@elaraai/east-plugin/lib/project-lint";
import { writeSearchHookReply } from "@elaraai/east-plugin/lib/search-hooks";
import { readHookInput, readerOf, writeHookDecision, writeToolContext } from '../lib/hook-io.js';
import { reviewFile } from '../lib/review.js';

// Codex's one hook for every tool: before a call, the design gate and the
// search-first gate (East's, through the shared lib/codex-hook.ts); after it,
// the design gate with the first UI file read, the East review of each file
// the call wrote or read, and the project's own lint of each it wrote.
async function main() {
  const event = await readHookInput();
  // What the call touches is read once: the gates', and the reviews'.
  const call = codexToolCall(event);
  const reader = readerOf(event);
  if (event.hook_event_name === 'PreToolUse') {
    const design = designGate(reader, call.written);
    if (design !== null) {
      writeHookDecision('PreToolUse', 'deny', gateRefusal(design));
      return;
    }
  }
  const gate = await codexSearchGate(event, EAST_CODEX_SEARCH_GATE, call);
  if (event.hook_event_name === 'PostToolUse') {
    if (gate === 'recorded') return;
    const reviews = await Promise.all(call.paths.map(async path => {
      const said = (await Promise.all([
        reviewFile(reader, path),
        call.written.includes(path) ? lintFile(path) : null,
      ])).filter(Boolean);
      return said.length > 0 ? `### ${path}\n${said.join('\n\n')}` : null;
    }));
    writeToolContext([designGate(reader, call.paths), ...reviews]);
    return;
  }
  if (gate !== null && gate !== 'recorded') writeSearchHookReply('PreToolUse', gate);
}
main().catch(error => { process.stderr.write(`East hook: ${String(error)}\n`); });
