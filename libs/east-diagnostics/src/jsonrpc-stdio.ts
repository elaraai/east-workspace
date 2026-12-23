/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

// Content-Length framed JSON-RPC over a byte stream — the transport every
// language server here speaks (the TypeScript server, the python launcher, and
// the proxy to `east-py lsp`). Hand-rolled to keep the package dependency-free.

export interface JsonRpcMessage {
  jsonrpc: "2.0";
  id?: number | string | null;
  method?: string;
  /** JSON from the other end, whatever it sent: read with `valueAt` / `stringAt`. */
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
}

/**
 * The value at a path in a message's `params` or `result`: a name is an
 * object's own key, a number an array's index, counted from the end when
 * negative. A message is JSON from the other end, so every step is checked:
 * `undefined` where a step is not there. Only what JSON holds is read: an
 * array has no keys, and an object none it inherits.
 */
export function valueAt(value: unknown, ...path: (string | number)[]): unknown {
  let at = value;
  for (const step of path) {
    if (typeof step === "number") {
      if (!Array.isArray(at)) return undefined;
      at = (at as unknown[]).at(step);
    } else {
      if (typeof at !== "object" || at === null || Array.isArray(at) || !Object.hasOwn(at, step)) return undefined;
      at = (at as Record<string, unknown>)[step];
    }
  }
  return at;
}

/** The string at a path (`valueAt`); `undefined` where there is none, or it is not a string. */
export function stringAt(value: unknown, ...path: (string | number)[]): string | undefined {
  const found = valueAt(value, ...path);
  return typeof found === "string" ? found : undefined;
}

/** Encode one message as a framed chunk. */
export function frame(message: object): string {
  const body = JSON.stringify({ jsonrpc: "2.0", ...message });
  return `Content-Length: ${Buffer.byteLength(body, "utf8")}\r\n\r\n${body}`;
}

/**
 * A reader that reassembles framed messages from arbitrary chunks. A
 * malformed frame is skipped, not fatal — a session survives a bad message.
 */
export class FrameReader {
  private buffer = Buffer.alloc(0);

  constructor(private readonly onMessage: (message: JsonRpcMessage) => void) {}

  push(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const headerEnd = this.buffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) return;
      const header = this.buffer.subarray(0, headerEnd).toString("utf8");
      const match = /Content-Length:\s*(\d+)/i.exec(header);
      if (match === null) {
        this.buffer = this.buffer.subarray(headerEnd + 4);
        continue;
      }
      const length = Number(match[1]);
      const bodyStart = headerEnd + 4;
      if (this.buffer.length < bodyStart + length) return;
      const body = this.buffer.subarray(bodyStart, bodyStart + length).toString("utf8");
      this.buffer = this.buffer.subarray(bodyStart + length);
      let message: JsonRpcMessage;
      try {
        message = JSON.parse(body) as JsonRpcMessage;
      } catch {
        continue;
      }
      this.onMessage(message);
    }
  }

  reset(): void {
    this.buffer = Buffer.alloc(0);
  }
}
