/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import { createDiagnosticsService, runEastLsp } from "../src/index.js";
import type { JsonRpcMessage } from "../src/jsonrpc-stdio.js";
import { published, syncsOpenClose } from "./lsp-wire.js";

const PROJ = join(process.cwd(), "test-fixtures", "proj");
// A virtual buffer (never on disk) inside the fixture project — exercises the
// overlay path end to end.
const OVERLAY_FILE = join(PROJ, "overlay-only.ts");

const BAD_SOURCE = `import { East, IntegerType, ArrayType, FloatType } from "@elaraai/east";
export const f = East.function([], IntegerType, ($) => {
  const a = $.let([] as number[], ArrayType(FloatType));
  East.value(5n);
  return a.size();
});
`;

const GOOD_SOURCE = `import { East, IntegerType, ArrayType, FloatType } from "@elaraai/east";
export const f = East.function([], IntegerType, ($) => {
  const a = $.let([], ArrayType(FloatType));
  return a.size();
});
`;

function startServer() {
  const input = new PassThrough();
  const output = new PassThrough();
  const messages: JsonRpcMessage[] = [];
  let buffer = Buffer.alloc(0);
  output.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) return;
      const match = /Content-Length:\s*(\d+)/i.exec(buffer.subarray(0, headerEnd).toString("utf8"));
      if (match === null) return;
      const length = Number(match[1]);
      const bodyStart = headerEnd + 4;
      if (buffer.length < bodyStart + length) return;
      messages.push(JSON.parse(buffer.subarray(bodyStart, bodyStart + length).toString("utf8")) as JsonRpcMessage);
      buffer = buffer.subarray(bodyStart + length);
    }
  });

  const service = createDiagnosticsService();
  runEastLsp({ service, input, output, exit: () => undefined });

  function send(message: object): void {
    const body = JSON.stringify({ jsonrpc: "2.0", ...message });
    input.write(`Content-Length: ${Buffer.byteLength(body, "utf8")}\r\n\r\n${body}`);
  }

  async function waitFor(predicate: (m: JsonRpcMessage) => boolean, fromIndex = 0, timeoutMs = 60_000): Promise<{ message: JsonRpcMessage; index: number }> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      for (let i = fromIndex; i < messages.length; i++) {
        if (predicate(messages[i]!)) return { message: messages[i]!, index: i };
      }
      if (Date.now() > deadline) throw new Error(`timed out waiting; saw: ${JSON.stringify(messages.map((m) => m.method ?? m.id))}`);
      await new Promise((r) => setTimeout(r, 25));
    }
  }

  // Ending the input is what a client disconnecting looks like: it is the
  // signal the server cleans up on, including stopping the python child.
  // Without it a stand-in `east-py lsp` outlives every test in the file.
  return {
    send,
    waitFor,
    /** Every message the server has sent so far. */
    sent: (): readonly JsonRpcMessage[] => messages,
    dispose: () => {
      input.end();
      service.dispose();
    },
  };
}

test("LSP lifecycle: initialize, overlay diagnostics, clean after change, shutdown", async () => {
  const server = startServer();
  const uri = pathToFileURL(OVERLAY_FILE).href;

  server.send({ id: 1, method: "initialize", params: { rootUri: pathToFileURL(PROJ).href, capabilities: {} } });
  const init = await server.waitFor((m) => m.id === 1);
  assert.ok(syncsOpenClose(init.message), "advertises open/close sync");

  server.send({ method: "initialized", params: {} });
  server.send({ method: "textDocument/didOpen", params: { textDocument: { uri, languageId: "typescript", version: 1, text: BAD_SOURCE } } });

  const bad = await server.waitFor((m) => (published(m, "overlay-only.ts")?.length ?? 0) > 0);
  const diagnostics = published(bad.message, "overlay-only.ts") ?? [];
  const ruleNames = diagnostics.map((d) => d.code);
  assert.ok(ruleNames.includes("no-redundant-east-cast"), `rule diagnostics over the overlay buffer: ${ruleNames.join(", ")}`);
  assert.ok(ruleNames.includes("no-unexecuted-east-expression"), "unexecuted expression rule");
  const first = diagnostics[0]!;
  assert.equal(first.source, "east");
  assert.equal(typeof first.range.start.line, "number");

  server.send({ method: "textDocument/didChange", params: { textDocument: { uri, version: 2 }, contentChanges: [{ text: GOOD_SOURCE }] } });
  await server.waitFor((m) => published(m, "overlay-only.ts")?.length === 0, bad.index + 1);

  server.send({ method: "textDocument/didClose", params: { textDocument: { uri } } });
  server.send({ id: 2, method: "shutdown" });
  const shutdown = await server.waitFor((m) => m.id === 2);
  assert.equal(shutdown.message.result, null);
  server.dispose();
});

test("LSP ignores non-East files", async () => {
  const server = startServer();
  const path = join(PROJ, "not-east.ts");
  const uri = pathToFileURL(path).href;

  server.send({ id: 1, method: "initialize", params: { capabilities: {} } });
  await server.waitFor((m) => m.id === 1);
  server.send({ method: "textDocument/didOpen", params: { textDocument: { uri, languageId: "typescript", version: 1, text: "const s: string = 1;\n" } } });

  const publish = await server.waitFor((m) => published(m, "not-east.ts") !== undefined);
  assert.deepEqual(published(publish.message, "not-east.ts"), [], "non-East file gets no diagnostics from the East server");
  server.dispose();
});

test("unknown requests get MethodNotFound, unknown notifications are ignored", async () => {
  const server = startServer();
  server.send({ id: 1, method: "initialize", params: { capabilities: {} } });
  await server.waitFor((m) => m.id === 1);
  server.send({ method: "$/setTrace", params: { value: "off" } });
  server.send({ id: 9, method: "textDocument/hover", params: {} });
  const err = await server.waitFor((m) => m.id === 9);
  assert.equal(err.message.error?.code, -32601);
  server.dispose();
});

test("a message whose params are not the protocol's shape is read as far as it goes, and answered", async () => {
  const server = startServer();
  try {
    // Folders that are no list, a folder with no uri, a root that is no string
    server.send({ id: 1, method: "initialize", params: { rootUri: 7, workspaceFolders: { uri: 3 }, capabilities: {} } });
    const init = await server.waitFor((m) => m.id === 1);
    assert.ok(syncsOpenClose(init.message), "initialize is answered");
    server.send({ id: 2, method: "initialize", params: { workspaceFolders: [null, { uri: 3 }, "x"] } });
    assert.ok(syncsOpenClose((await server.waitFor((m) => m.id === 2)).message));
    // Documents with no uri, a uri that is no string, text that is no string: nothing is published for them
    server.send({ method: "textDocument/didOpen", params: { textDocument: { uri: 5, text: BAD_SOURCE } } });
    server.send({ method: "textDocument/didOpen", params: { textDocument: { uri: pathToFileURL(OVERLAY_FILE).href, text: 5 } } });
    server.send({ method: "textDocument/didChange", params: { textDocument: { uri: pathToFileURL(OVERLAY_FILE).href }, contentChanges: "all of it" } });
    server.send({ method: "textDocument/didChange", params: null });
    server.send({ method: "textDocument/didSave" });
    // The server is still up, and has said nothing of any of them, once
    // a publish it had put off would have gone out
    await new Promise((r) => setTimeout(r, 300));
    server.send({ id: 3, method: "shutdown" });
    const shutdown = await server.waitFor((m) => m.id === 3);
    assert.equal(shutdown.message.result, null);
    assert.deepEqual(server.sent().filter((m) => m.method !== undefined), [], "no publish for a document it could not read");
  } finally {
    server.dispose();
  }
});

test("a python document is another server's: cleared, never judged, no child spawned", async () => {
  const server = startServer();
  try {
    const file = join(tmpdir(), "not-mine.py");
    const uri = pathToFileURL(file).href;
    server.send({ id: 1, method: "initialize", params: { capabilities: {} } });
    await server.waitFor((m) => m.id === 1);
    server.send({ method: "textDocument/didOpen", params: { textDocument: { uri, languageId: "python", version: 1, text: "from east import East\nx = 1 // 2\n" } } });
    const publish = await server.waitFor((m) => published(m, "not-mine.py") !== undefined);
    assert.deepEqual(published(publish.message, "not-mine.py"), []);
  } finally {
    server.dispose();
  }
});
