import { designGate } from "../lib/design-gate.js";
import { readHookInput, readerOf, writeToolContext } from "../lib/hook-io.js";
import { lintFile } from "../lib/project-lint.js";
import { reviewFile } from "../lib/review.js";
import { writtenPaths } from "../lib/bash-writes.js";
import { shellReadPaths } from "../lib/codex-tools.js";

// PostToolUse(Bash): what the file hooks say, for the files a command WROTE
// (#684), and the design gate for those it read too.
//
// Until this hook existed, a file created through the shell — a `cat > f.py
// <<'EOF'` heredoc, a `>` redirect, `tee`, `sed -i` — passed through no gate
// and got no review, because every other hook matches Edit|Write or Read.
// Silent unless there is something to say; deduped by content per session
// through the same marker as the file hooks, so a file written here and read
// afterwards is reviewed once, not twice. The files are looked at together:
// each review has its own budget, and the hook has one of its own to fit inside.
async function main() {
  const event = await readHookInput();
  const command = event.tool_input?.command;
  if (typeof command !== "string" || command === "") {
    writeToolContext([]);
    return;
  }
  const cwd = event.cwd || process.cwd();
  const reader = readerOf(event);
  const written = writtenPaths(command, cwd);
  const blocks = await Promise.all(written.slice(0, 10).map(async (path) => {
    const said = (await Promise.all([reviewFile(reader, path), lintFile(path)])).filter((text) => text !== null && text !== "");
    return said.length === 0 ? null : `### ${path}\n${said.join("\n\n")}`;
  }));
  writeToolContext([designGate(reader, [...written, ...shellReadPaths(command, cwd)]), ...blocks]);
}

main().catch(() => process.exit(0));
