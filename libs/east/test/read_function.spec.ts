/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A function that a program reads can only calculate: it has the language's
 * builtins and no platform. What it says when it calls a platform function,
 * in the same words on every runtime. What a runner reads for a program is
 * held by the runner corpus (`runner_corpus.spec.ts`).
 */

import { describeEast as describe, assertEast as assert } from "./platforms.spec.js";
import { ArrayType, BlobType, BooleanType, East, FunctionType, StringType, encodeBeast2For } from "../src/index.js";

const ask = East.platform("read_function_ask", [StringType], StringType);
const askIfThere = East.platform("read_function_ask_if_there", [StringType], StringType, { optional: true });
const platform = [ask.implement((name: string) => name), askIfThere.implement((name: string) => name)];

/** Greets a name, which it asks a platform function for when it is told to. */
const Greet = FunctionType([BooleanType, StringType], StringType);
const greeting = East.compile(East.function([BooleanType, StringType], StringType, (_$, asks, name) =>
    asks.ifElse(() => East.str`hello ${ask(name)}`, () => East.str`hello ${name}`)), platform);
const greet = encodeBeast2For(Greet)(greeting);
const Greets = ArrayType(Greet);
const greets = encodeBeast2For(Greets)([greeting]);
const greetIfThere = encodeBeast2For(Greet)(East.compile(East.function([BooleanType, StringType], StringType, (_$, asks, name) =>
    asks.ifElse(() => East.str`hello ${askIfThere(name)}`, () => East.str`hello ${name}`)), platform));

/** Makes a function that asks a platform function for a name. */
const Maker = FunctionType([], FunctionType([StringType], StringType));
const maker = encodeBeast2For(Maker)(East.compile(East.function([], FunctionType([StringType], StringType), (_$) =>
    East.function([StringType], StringType, (_$, name) => ask(name))), platform));

describe("Read functions", (test) => {
    test("one that calls a platform function says that it was read, and can only calculate", $ => {
        const bytes = $.const(greet, BlobType);
        const read = $.const(bytes.decodeBeast(Greet, "v2"));
        $(assert.equal(read(false, "ada"), "hello ada"));
        $(assert.throws(read(true, "ada"), /^Platform function 'read_function_ask' is not available: this function was read from stored data, and can only calculate$/));
    });

    test("and so does one that calls an optional platform function", $ => {
        const bytes = $.const(greetIfThere, BlobType);
        const read = $.const(bytes.decodeBeast(Greet, "v2"));
        $(assert.equal(read(false, "ada"), "hello ada"));
        $(assert.throws(read(true, "ada"), /^Platform function 'read_function_ask_if_there' is not available: this function was read from stored data, and can only calculate$/));
    });

    test("and one in a collection that is opened", $ => {
        const bytes = $.const(greets, BlobType);
        const opened = $.const(bytes.openBeast(Greets));
        const read = $.const(opened.get(0n));
        $(assert.equal(read(false, "ada"), "hello ada"));
        $(assert.throws(read(true, "ada"), /^Platform function 'read_function_ask' is not available: this function was read from stored data, and can only calculate$/));
    });

    test("and one that it makes", $ => {
        const bytes = $.const(maker, BlobType);
        const make = $.const(bytes.decodeBeast(Maker, "v2"));
        const made = $.const(make());
        $(assert.throws(made("ada"), /^Platform function 'read_function_ask' is not available: this function was read from stored data, and can only calculate$/));
    });
});
