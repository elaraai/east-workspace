/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createDiagnosticsService, type DiagnosticsService } from "./service.js";
import { frame, FrameReader, stringAt, valueAt, type JsonRpcMessage } from "./jsonrpc-stdio.js";
import type { EastDiagnosticCategory } from "./types.js";

// Minimal LSP server over stdio for TypeScript: full-document sync in,
// publishDiagnostics out, everything backed by the shared DiagnosticsService.
// Hand-rolled JSON-RPC framing keeps the package dependency-free.
//
// Python is NOT this server's: `runEastPyLsp` (python-lsp-server.ts) is its
// own server with its own lifecycle, registered for `.py` beside this one. A
// `.py` document that still reaches here — an old manifest — gets an empty
// publish, never a verdict.

const EAST_IMPORT_PATTERN = /@elaraai\//;
// Vendored / built / generated trees: never diagnose code the user doesn't own.
const SKIP_PATH = /[/\\](node_modules|dist|build|\.venv|\.git)[/\\]/;
const DEBOUNCE_MS = 100;

const SEVERITY: Record<EastDiagnosticCategory, number> = {
  error: 1,
  warning: 2,
  suggestion: 3,
};

function lineStarts(content: string): number[] {
  const starts = [0];
  for (let i = 0; i < content.length; i++) {
    if (content[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

function offsetToPosition(starts: number[], offset: number): { line: number; character: number } {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid]! <= offset) low = mid;
    else high = mid - 1;
  }
  return { line: low, character: offset - starts[low]! };
}

function uriToPath(uri: string): string | undefined {
  if (!uri.startsWith("file://")) return undefined;
  try {
    return fileURLToPath(uri);
  } catch {
    return undefined;
  }
}

export interface EastLspOptions {
  service?: DiagnosticsService;
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  /** Called on `exit`; defaults to `process.exit`. */
  exit?: (code: number) => void;
}

/** Run the East LSP server until the client disconnects. */
export function runEastLsp(options: EastLspOptions = {}): void {
  const service = options.service ?? createDiagnosticsService();
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const exit = options.exit ?? ((code: number) => process.exit(code));

  // path -> current buffer content (mirrors the service overlay).
  const open = new Map<string, string>();
  const pending = new Map<string, ReturnType<typeof setTimeout>>();
  let shuttingDown = false;

  function send(message: object): void {
    output.write(frame(message));
  }

  function publish(path: string): void {
    const content = open.get(path) ?? (() => {
      try {
        return readFileSync(path, "utf-8");
      } catch {
        return undefined;
      }
    })();
    let diagnostics: object[] = [];
    if (content !== undefined && !SKIP_PATH.test(path) && EAST_IMPORT_PATTERN.test(content)) {
      const starts = lineStarts(content);
      diagnostics = service.diagnose(path).map((d) => ({
        range: {
          start: offsetToPosition(starts, d.start),
          end: offsetToPosition(starts, d.start + d.length),
        },
        severity: SEVERITY[d.category],
        code: d.ruleName === "tsc" ? `TS${d.code}` : d.ruleName,
        source: "east",
        message: d.messageText,
      }));
    }
    send({ method: "textDocument/publishDiagnostics", params: { uri: `file://${path}`, diagnostics } });
  }

  function schedule(path: string): void {
    const existing = pending.get(path);
    if (existing !== undefined) clearTimeout(existing);
    pending.set(path, setTimeout(() => {
      pending.delete(path);
      try {
        publish(path);
      } catch {
        // Never let a diagnose failure kill the server.
      }
    }, DEBOUNCE_MS));
  }

  /** A python document is another server's: clear it, never judge it. */
  function notOurs(path: string): boolean {
    if (!path.endsWith(".py")) return false;
    send({ method: "textDocument/publishDiagnostics", params: { uri: `file://${path}`, diagnostics: [] } });
    return true;
  }

  function handle(message: JsonRpcMessage): void {
    const { method, id, params } = message;
    if (method === undefined) return; // a response — we send no requests

    switch (method) {
      case "initialize": {
        const folders: string[] = [];
        const root = stringAt(params, "rootUri") ?? stringAt(params, "rootPath");
        if (root !== undefined) {
          const p = root.startsWith("file://") ? uriToPath(root) : root;
          if (p !== undefined) folders.push(p);
        }
        const workspaceFolders = valueAt(params, "workspaceFolders");
        for (const f of Array.isArray(workspaceFolders) ? workspaceFolders as unknown[] : []) {
          const p = uriToPath(stringAt(f, "uri") ?? "");
          if (p !== undefined) folders.push(p);
        }
        send({
          id,
          result: {
            capabilities: {
              textDocumentSync: { openClose: true, change: 1, save: { includeText: true } },
            },
            serverInfo: { name: "east-diagnostics" },
          },
        });
        // Warm off the request path so initialize returns immediately.
        setImmediate(() => {
          for (const folder of folders) {
            try {
              service.warm(folder);
            } catch {
              /* best-effort warm */
            }
          }
        });
        return;
      }
      case "initialized":
        return;
      case "shutdown":
        shuttingDown = true;
        send({ id, result: null });
        return;
      case "exit":
        shutdown(shuttingDown ? 0 : 1);
        return;
      case "textDocument/didOpen": {
        const path = uriToPath(stringAt(params, "textDocument", "uri") ?? "");
        const text = stringAt(params, "textDocument", "text");
        if (path === undefined || text === undefined) return;
        if (notOurs(path)) return;
        open.set(path, text);
        service.setOverlay(path, text);
        schedule(path);
        return;
      }
      case "textDocument/didChange": {
        const path = uriToPath(stringAt(params, "textDocument", "uri") ?? "");
        const text = stringAt(params, "contentChanges", -1, "text");
        if (path === undefined || text === undefined) return;
        if (notOurs(path)) return;
        open.set(path, text);
        service.setOverlay(path, text);
        schedule(path);
        return;
      }
      case "textDocument/didSave": {
        const path = uriToPath(stringAt(params, "textDocument", "uri") ?? "");
        if (path === undefined) return;
        if (notOurs(path)) return;
        const text = stringAt(params, "text");
        if (text !== undefined) {
          open.set(path, text);
          service.setOverlay(path, text);
        } else {
          open.delete(path);
          service.clearOverlay(path);
        }
        schedule(path);
        return;
      }
      case "textDocument/didClose": {
        const path = uriToPath(stringAt(params, "textDocument", "uri") ?? "");
        if (path === undefined) return;
        open.delete(path);
        if (!path.endsWith(".py")) service.clearOverlay(path);
        const timer = pending.get(path);
        if (timer !== undefined) clearTimeout(timer);
        pending.delete(path);
        send({ method: "textDocument/publishDiagnostics", params: { uri: `file://${path}`, diagnostics: [] } });
        return;
      }
      default:
        if (id !== undefined) {
          send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
        }
        return;
    }
  }

  const reader = new FrameReader((message) => {
    try {
      handle(message);
    } catch {
      // Never let one message kill the server.
    }
  });
  input.on("data", (chunk: Buffer) => reader.push(chunk));
  // The client going away ends the session: a disconnecting client may never
  // send the `exit` message.
  const shutdown = (code: number): void => exit(code);
  input.on("close", () => shutdown(0));
  input.on("end", () => shutdown(0));
}
