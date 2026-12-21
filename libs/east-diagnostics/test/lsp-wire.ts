/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { stringAt, valueAt, type JsonRpcMessage } from "../src/jsonrpc-stdio.js";
import type { PythonDiagnostic } from "../src/python-lsp-proxy.js";

// What the language servers' specs read of a message a server sent.

/**
 * The diagnostics `message` publishes for the document whose uri ends with
 * `uriEnd`: `undefined` where it is no publish, or one for another document.
 * Their shape is the protocol's, the one the python server's are typed as.
 */
export function published(message: JsonRpcMessage, uriEnd: string): PythonDiagnostic[] | undefined {
  if (message.method !== "textDocument/publishDiagnostics") return undefined;
  if (stringAt(message.params, "uri")?.endsWith(uriEnd) !== true) return undefined;
  const diagnostics = valueAt(message.params, "diagnostics");
  return Array.isArray(diagnostics) ? diagnostics as PythonDiagnostic[] : undefined;
}

/** Whether an `initialize` reply says the server takes a document's open and close. */
export function syncsOpenClose(reply: JsonRpcMessage): boolean {
  return valueAt(reply.result, "capabilities", "textDocumentSync", "openClose") === true;
}
