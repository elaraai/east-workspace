/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `thrownMessage` — what a caught value says, whatever was thrown.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { EastError, InternalError, LazyReadError, thrownMessage } from "./error.js";

describe("thrownMessage", () => {
    test("an error says its message, whatever its class", () => {
        assert.equal(thrownMessage(new Error("the disk is full")), "the disk is full");
        assert.equal(thrownMessage(new TypeError("not a number")), "not a number");
        assert.equal(thrownMessage(new RangeError("out of range")), "out of range");
        assert.equal(thrownMessage(new EastError("no such key", { location: [{ filename: "f", line: 1n, column: 2n }] })), "no such key");
        assert.equal(thrownMessage(new LazyReadError("segment unreadable")), "segment unreadable");
        assert.equal(thrownMessage(new InternalError("unreachable")), "Internal East error: unreachable");
        assert.equal(thrownMessage(new Error("")), "", "an empty message is still the message");
    });

    test("an error with a cause says its own message, not its cause's", () => {
        assert.equal(thrownMessage(new Error("outer", { cause: new Error("inner") })), "outer");
    });

    test("an object that carries a message as a string says it, as `.message` gave it", () => {
        assert.equal(thrownMessage({ message: "from another realm", code: "ENOENT" }), "from another realm");
        class Coded { message = "coded"; }
        assert.equal(thrownMessage(new Coded()), "coded");
        const inherited: unknown = Object.create({ message: "inherited" });
        assert.equal(thrownMessage(inherited), "inherited");
    });

    test("a value that is no error says itself", () => {
        assert.equal(thrownMessage("plain text"), "plain text");
        assert.equal(thrownMessage(""), "");
        assert.equal(thrownMessage(404), "404");
        assert.equal(thrownMessage(12n), "12");
        assert.equal(thrownMessage(false), "false");
        assert.equal(thrownMessage(null), "null");
        assert.equal(thrownMessage(undefined), "undefined");
        assert.equal(thrownMessage(Symbol("stop")), "Symbol(stop)");
        assert.equal(thrownMessage(["a", "b"]), "a,b");
    });

    test("an object with no message, or one that is not a string, says its text", () => {
        assert.equal(thrownMessage({ code: 1 }), "[object Object]");
        assert.equal(thrownMessage({ message: 42 }), "[object Object]");
        assert.equal(thrownMessage({ message: null }), "[object Object]");
        assert.equal(thrownMessage({ message: 42, toString: () => "worded by toString" }), "worded by toString");
    });

    test("it never throws: an object whose message or whose text throws", () => {
        const noPrototype: unknown = Object.create(null);
        assert.equal(thrownMessage(noPrototype), "[object Object]");
        const hostile = {
            get message(): string { throw new Error("no message for you"); },
        };
        assert.equal(thrownMessage(hostile), "[object Object]");
        assert.equal(thrownMessage({ toString: () => { throw new Error("no text either"); } }), "[object Object]");
        // A revoked proxy throws on every read, `Object.prototype.toString` included.
        const revoked = Proxy.revocable({}, {});
        revoked.revoke();
        assert.equal(thrownMessage(revoked.proxy), "[object Object]");
    });
});
