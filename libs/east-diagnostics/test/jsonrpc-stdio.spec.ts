/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { frame, FrameReader, stringAt, valueAt, type JsonRpcMessage } from "../src/jsonrpc-stdio.js";

// A message's params are JSON from the other end: `valueAt` and `stringAt`
// are how the servers read them, a step at a time, each one checked.

const params = {
  textDocument: { uri: "file:///p/a.ts", version: 2, text: "" },
  contentChanges: [{ text: "first" }, { text: "last" }],
  rootUri: null,
  flags: [true, false],
};

test("valueAt reads a key of an object, and a path of them", () => {
  assert.equal(valueAt(params, "textDocument", "uri"), "file:///p/a.ts");
  assert.equal(valueAt(params, "textDocument", "version"), 2);
  assert.equal(valueAt(params, "rootUri"), null);
  assert.equal(valueAt(params), params, "no path: the value itself");
});

test("valueAt reads an array by index, from the end when negative", () => {
  assert.equal(valueAt(params, "contentChanges", 0, "text"), "first");
  assert.equal(valueAt(params, "contentChanges", -1, "text"), "last");
  assert.equal(valueAt(params, "flags", 1), false);
  assert.equal(valueAt(params, "contentChanges", 2), undefined, "past the end");
  assert.equal(valueAt([], -1, "text"), undefined, "an empty array has no last");
});

test("valueAt answers undefined where a step is not there, whatever is", () => {
  for (const absent of [undefined, null, 1, "text", true]) {
    assert.equal(valueAt(absent, "textDocument"), undefined, `a key of ${JSON.stringify(absent)}`);
    assert.equal(valueAt(absent, 0), undefined, `an index of ${JSON.stringify(absent)}`);
  }
  assert.equal(valueAt(params, "missing"), undefined);
  assert.equal(valueAt(params, "missing", "uri"), undefined, "a step past a missing one");
  assert.equal(valueAt(params, "rootUri", "path"), undefined, "a key of null");
  assert.equal(valueAt(params, "textDocument", 0), undefined, "an index of an object");
  assert.equal(valueAt(params, "textDocument", "uri", "length"), undefined, "a key of a string: JSON has none");
});

test("valueAt reads only what JSON holds: an array has no keys, an object none it inherits", () => {
  assert.equal(valueAt(params, "contentChanges", "text"), undefined, "only an index reaches an element");
  assert.equal(valueAt(params, "contentChanges", "length"), undefined);
  assert.equal(valueAt(params, "constructor"), undefined);
  assert.equal(valueAt(params, "textDocument", "toString"), undefined);
  assert.equal(valueAt({ constructor: "own" }, "constructor"), "own", "a key the object holds itself is its own");
});

test("stringAt is the string there, and undefined for anything else", () => {
  assert.equal(stringAt(params, "textDocument", "uri"), "file:///p/a.ts");
  assert.equal(stringAt(params, "textDocument", "text"), "", "an empty string is a string");
  assert.equal(stringAt(params, "contentChanges", -1, "text"), "last");
  assert.equal(stringAt(params, "textDocument", "version"), undefined, "a number");
  assert.equal(stringAt(params, "rootUri"), undefined, "null");
  assert.equal(stringAt(params, "textDocument"), undefined, "an object");
  assert.equal(stringAt(params, "missing"), undefined);
  assert.equal(stringAt(undefined, "uri"), undefined);
});

test("a frame is read back as the message it was written from, whatever the chunks", () => {
  const sent = { id: 7, method: "textDocument/didOpen", params };
  const bytes = Buffer.from(frame(sent) + frame({ id: 8, result: null }), "utf8");
  for (const size of [1, 5, bytes.length]) {
    const seen: JsonRpcMessage[] = [];
    const reader = new FrameReader((message) => seen.push(message));
    for (let at = 0; at < bytes.length; at += size) reader.push(bytes.subarray(at, at + size));
    assert.deepEqual(seen, [{ jsonrpc: "2.0", ...sent }, { jsonrpc: "2.0", id: 8, result: null }], `in chunks of ${size}`);
  }
});
