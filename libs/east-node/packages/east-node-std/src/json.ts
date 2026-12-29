/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import {
    East, StringType, NullType, BooleanType,
    type EastType, type SubtypeExprOrValue, type ExprType, type JsonSchemaDraft,
    JsonReader, JsonReadError, jsonSchemaFor,
} from "@elaraai/east";
import type { EastTypeValue, PlatformFunction } from "@elaraai/east/internal";
import { assertJsonDescribable, assertJsonReadable, EastError, thrownMessage } from "@elaraai/east/internal";
import { randomUUID } from "node:crypto";
import { closeSync, fstatSync, openSync, readSync } from "node:fs";

const CHUNK_BYTES = 256 * 1024;

/**
 * Opens a file as a synchronous chunk iterable for {@link JsonReader}, ensuring
 * the descriptor is closed on error, early return, or exhaustion — even if
 * `open()` throws before pulling the first chunk.
 */
function openJsonFile(path: string, openFn: (chunks: Iterable<Uint8Array>) => JsonReader): JsonReader {
    const fd = openSync(path, "r");
    let closed = false;
    const closeFd = (): void => {
        if (!closed) {
            closed = true;
            closeSync(fd);
        }
    };
    try {
        const st = fstatSync(fd);
        if (st.isDirectory()) {
            throw new Error(`EISDIR: illegal operation on a directory, read '${path}'`);
        }
        if (st.isFile() && st.size === 0) {
            throw new JsonReadError("the document is empty", "");
        }
        const chunks: Iterable<Uint8Array> = {
            [Symbol.iterator]() {
                return {
                    next(): IteratorResult<Uint8Array> {
                        if (closed) return { value: undefined, done: true };
                        // Fresh buffer per chunk: the reader may retain the tail across pulls.
                        const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
                        const n = readSync(fd, buffer, 0, CHUNK_BYTES, null);
                        if (n === 0) {
                            closeFd();
                            return { value: undefined, done: true };
                        }
                        return { value: buffer.subarray(0, n), done: false };
                    },
                    return(): IteratorResult<Uint8Array> {
                        closeFd();
                        return { value: undefined, done: true };
                    },
                };
            },
        };
        return openFn(chunks);
    } catch (err) {
        try {
            closeFd();
        } catch {
            // Preserve the primary error already being unwound.
        }
        throw err;
    }
}

/**
 * Reads the one value a reader was opened in front of, and closes the reader.
 * A whole document (`""`) holds nothing after its value; past a value inside
 * one, nothing is examined.
 */
function readOne(reader: JsonReader, type: EastTypeValue, pointer: string): unknown {
    let unwinding = false;
    try {
        const value = reader.readValue(type);
        if (pointer === "") reader.expectEnd();
        return value;
    } catch (err) {
        unwinding = true;
        throw err;
    } finally {
        try {
            reader.close();
        } catch (err) {
            // The primary error, when one is already being unwound, stands.
            if (!unwinding) throw err;
        }
    }
}

/** Open readers, keyed by the opaque handle an East program carries. */
const readers = new Map<string, JsonReader>();

function hold(reader: JsonReader): string {
    const handle = randomUUID();
    readers.set(handle, reader);
    return handle;
}

function get(handle: string, fn: string): JsonReader {
    const reader = readers.get(handle);
    if (reader === undefined) {
        throw new EastError(`${fn}: no open JSON reader for this handle`, {
            location: [{ filename: fn, line: 0n, column: 0n }],
        });
    }
    return reader;
}

/** Wraps a reader failure as an East error, keeping its pointer in the message. */
function wrap<T>(fn: string, body: () => T): T {
    try {
        return body();
    } catch (err) {
        // An East error is already worded for the caller — the handle lookup's
        // is — so it passes through, as the Time and Fetch wrappers let theirs.
        if (err instanceof EastError) throw err;
        throw new EastError(`${fn}: ${thrownMessage(err)}`, {
            location: [{ filename: fn, line: 0n, column: 0n }],
            cause: err,
        });
    }
}

/**
 * Opens a JSON file and positions a reader on the array or object to iterate.
 *
 * @param path - The file to read
 * @param pointer - RFC 6901 pointer to the container, `""` for the whole document
 * @returns An opaque handle
 *
 * @throws {EastError} When the file cannot be opened, the pointer does not
 * resolve, or the node it names is not an array or object
 *
 * @remarks
 * The document is never held: the reader pulls one chunk of text at a time and
 * constructs one value per {@link json_next}. Reading past the container is
 * skipping, not parsing, so a pointer naming a small envelope member costs a
 * scan and nothing more.
 *
 * Opened at `""`, the container is the whole document, and {@link json_more}
 * refuses anything but whitespace after it; opened at a pointer, what follows
 * the container is not examined.
 */
export const json_open = East.platform("json_open", [StringType, StringType], StringType);

/**
 * Opens an in-memory JSON payload, as {@link json_open} opens a file.
 *
 * @param text - The document
 * @param pointer - RFC 6901 pointer to the container, `""` for the whole document
 * @returns An opaque handle
 *
 * @remarks
 * The same reader over a string, so a request body and a multi-gigabyte file
 * are read by one implementation and held to one definition of strict. What
 * follows the container is refused at `""`, and not examined at a pointer.
 */
export const json_open_text = East.platform("json_open_text", [StringType, StringType], StringType);

/**
 * Whether the container being iterated has another element.
 *
 * @param handle - A handle from {@link json_open} or {@link json_open_text}
 * @returns True while elements remain
 *
 * @throws {EastError} When the handle is not open, the document is malformed, or
 * the reader was opened at `""` and something other than whitespace follows the
 * container, naming it and the byte it starts at
 *
 * @remarks
 * A predicate, not an advance: {@link json_next} moves the cursor, so the two
 * need not alternate and asking twice is harmless.
 *
 * False says that the container is done, and at `""` that the document has
 * ended with it. Of a container at a pointer, what follows is not examined.
 */
export const json_more = East.platform("json_more", [StringType], BooleanType);

/**
 * Reads the next element of the container as `T`.
 *
 * @param handle - A handle from {@link json_open} or {@link json_open_text}
 * @returns The decoded value
 *
 * @throws {EastError} When the element does not satisfy `T` under East JSON's
 * encoding, naming the RFC 6901 pointer of the offending node
 *
 * @remarks
 * Strict: it accepts exactly what `jsonSchemaFor(T)` describes. An integer
 * must be a quoted decimal in i64 range — not `"0x10"`, not `" 7 "`, not
 * `"007"`; a timestamp is any RFC 3339 date-time (`format: "date-time"`) —
 * `Z` or an offset, any number of fractional digits — read as UTC, truncated
 * to milliseconds, in years 0001–9999; a blob's hex must be lowercase.
 *
 * When the container is a JSON object, `T` must be a `Struct` of exactly `key`
 * and `value`, in either order, and each member arrives as one of those —
 * which is what a `Dict` output needs. An error inside an element is located
 * by its index in an array and by its member name in an object, and reads
 * word for word as it does on east-c and east-py.
 */
export const json_next = East.genericPlatform("json_next", ["T"], [StringType], "T");

/**
 * Reads one whole value from a file, without iterating.
 *
 * @param path - The file to read
 * @param pointer - RFC 6901 pointer to the value
 * @returns The decoded value
 *
 * @throws {EastError} When the file cannot be read, the pointer does not
 * resolve, the value does not satisfy `T`, or the pointer is `""` and
 * something other than whitespace follows the value
 *
 * @remarks
 * For the small parts of a document whose large parts are streamed — an
 * envelope's metadata beside a ten-million-row array. Everything outside the
 * pointer is skipped rather than constructed.
 */
export const json_value = East.genericPlatform("json_value", ["T"], [StringType, StringType], "T");

/**
 * Reads one whole value from an in-memory JSON string, without iterating.
 *
 * @param text - The document
 * @param pointer - RFC 6901 pointer to the value, `""` for the whole document
 * @returns The decoded value
 *
 * @throws {EastError} When the pointer does not resolve, the value does not
 * satisfy `T` under East JSON's strict contract, or the pointer is `""` and
 * something other than whitespace follows the value
 */
export const json_value_text = East.genericPlatform("json_value_text", ["T"], [StringType, StringType], "T");

/**
 * Emits the canonical East JSON Schema for `T` as a compact JSON string.
 *
 * @param draft - Schema release: `"2020-12"`, `"draft-07"`, or `"openapi-3.0"`
 * @returns Compact JSON Schema document identical across Node, C, and Python
 *
 * @throws {EastError} When `draft` is unsupported or `T` has no JSON form
 */
export const json_schema = East.genericPlatform("json_schema", ["T"], [StringType], StringType);

/**
 * Closes a reader and releases its file descriptor.
 *
 * @param handle - A handle from {@link json_open} or {@link json_open_text}
 * @returns Null
 *
 * @remarks
 * Handles are held until closed, as a database connection is. A body that can
 * fail mid-document should close in a `.catch` that re-raises, since a `$.try`
 * whose `.catch` is left implicit swallows the error.
 */
export const json_close = East.platform("json_close", [StringType], NullType);

/** Node.js implementation of the JSON reader platform functions. */
const JsonImpl: PlatformFunction[] = [
    json_open.implement((path: string, pointer: string) =>
        wrap("json_open", () => hold(openJsonFile(path, (chunks) => JsonReader.open(chunks, pointer))))),

    json_open_text.implement((text: string, pointer: string) =>
        wrap("json_open_text", () => hold(JsonReader.openText(text, pointer)))),

    json_more.implement((handle: string) =>
        wrap("json_more", () => get(handle, "json_more").more())),

    json_next.implement((T) => (handle: unknown) =>
        wrap("json_next", () => get(handle as string, "json_next").next(T))),

    // A pointer to a scalar cannot be "entered", so both read from a reader
    // that stops in front of the value the pointer names.
    json_value.implement((T) => (path: unknown, pointer: unknown) =>
        wrap("json_value", () => {
            const at = pointer as string;
            return readOne(openJsonFile(path as string, (chunks) => JsonReader.openValue(chunks, at)), T, at);
        })),

    json_value_text.implement((T) => (text: unknown, pointer: unknown) =>
        wrap("json_value_text", () => {
            const at = pointer as string;
            return readOne(JsonReader.openValueText(text as string, at), T, at);
        })),

    json_schema.implement((T) => (draft: unknown) =>
        wrap("json_schema", () =>
            JSON.stringify(jsonSchemaFor(T, { draft: draft as JsonSchemaDraft })))),

    json_close.implement((handle: string) => {
        const reader = readers.get(handle);
        if (reader === undefined) {
            throw new EastError("json_close: no open JSON reader for this handle", {
                location: [{ filename: "json_close", line: 0n, column: 0n }],
            });
        }
        readers.delete(handle);
        reader.close();
        return null;
    }),
];

/**
 * Reading JSON documents that do not fit in memory.
 *
 * @remarks
 * The ingest half of the contract boundary: `jsonSchemaFor(T)` publishes what a
 * producer must send, and these read it back under exactly that contract. One
 * element is in flight at a time, whatever the document's size, so the natural
 * home is an `e3.streamTask` producer that emits as it reads.
 *
 * @example
 * ```ts
 * const rows = e3.streamTask('rows', {
 *     inputs: [path],
 *     output: e3.output.array(RowType),
 * }, ($, p, emit) => {
 *     const handle = $.let(Json.open(p, "/data"));
 *     $.while(Json.more(handle), $ => {
 *         $(emit(Json.next(RowType, handle)));
 *     });
 *     $(Json.close(handle));
 * });
 * ```
 */
export const Json = {
    /**
     * Opens a JSON file and positions a reader on the container to iterate.
     *
     * @param path - The file to read
     * @param pointer - RFC 6901 pointer to the container, `""` for the whole document
     * @returns An opaque handle
     * @throws {EastError} When the file cannot be opened or the pointer does not resolve
     *
     * @remarks
     * What follows the container is refused by {@link Json.more} at `""`, and
     * not examined at a pointer.
     */
    open: json_open,

    /**
     * Opens an in-memory payload, as {@link Json.open} opens a file.
     *
     * @param text - The document
     * @param pointer - RFC 6901 pointer to the container, `""` for the whole document
     * @returns An opaque handle
     * @throws {EastError} When the pointer does not resolve
     *
     * @remarks
     * What follows the container is refused by {@link Json.more} at `""`, and
     * not examined at a pointer.
     */
    openText: json_open_text,

    /**
     * Whether the container has another element.
     *
     * @param handle - A handle from {@link Json.open} or {@link Json.openText}
     * @returns True while elements remain
     * @throws {EastError} When the reader was opened at `""` and something other
     * than whitespace follows the container. What follows a container at a
     * pointer is not examined
     */
    more: json_more,

    /**
     * Reads the next element as `type`.
     *
     * @typeParam T - The element's East type
     * @param type - The type to decode the element as
     * @param handle - A handle from {@link Json.open} or {@link Json.openText}
     * @returns The decoded element
     * @throws {Error} When `type` has no JSON form (at build time)
     * @throws {EastError} When the element does not satisfy `type`, naming the
     * RFC 6901 pointer of the offending node
     */
    next<T extends EastType>(type: T, handle: SubtypeExprOrValue<StringType>): ExprType<T> {
        assertJsonReadable(type, "Json.next");
        return json_next([type], handle) as ExprType<T>;
    },

    /**
     * Reads one whole value from a file without iterating.
     *
     * @typeParam T - The value's East type
     * @param type - The type to decode the value as
     * @param path - The file to read
     * @param pointer - RFC 6901 pointer to the value
     * @returns The decoded value
     * @throws {Error} When `type` has no JSON form (at build time)
     * @throws {EastError} When the value does not satisfy `type`, or the pointer
     * is `""` and something other than whitespace follows the value
     */
    value<T extends EastType>(
        type: T,
        path: SubtypeExprOrValue<StringType>,
        pointer: SubtypeExprOrValue<StringType>,
    ): ExprType<T> {
        assertJsonReadable(type, "Json.value");
        return json_value([type], path, pointer) as ExprType<T>;
    },

    /**
     * Reads one whole value from an in-memory JSON string without iterating.
     *
     * @typeParam T - The value's East type
     * @param type - The type to decode the value as
     * @param text - The JSON document string
     * @param pointer - RFC 6901 pointer to the value, `""` for the whole document
     * @returns The decoded value
     * @throws {Error} When `type` has no JSON form (at build time)
     * @throws {EastError} When the value does not satisfy `type`, or the pointer
     * is `""` and something other than whitespace follows the value
     */
    valueText<T extends EastType>(
        type: T,
        text: SubtypeExprOrValue<StringType>,
        pointer: SubtypeExprOrValue<StringType>,
    ): ExprType<T> {
        assertJsonReadable(type, "Json.valueText");
        return json_value_text([type], text, pointer) as ExprType<T>;
    },

    /**
     * Emits the canonical East JSON Schema for `type` as a compact JSON string.
     *
     * @typeParam T - The East type to describe
     * @param type - The type to emit a schema for
     * @param draft - Schema release (`"2020-12"`, `"draft-07"`, or `"openapi-3.0"`)
     * @returns Compact JSON Schema document identical across Node, C, and Python
     * @throws {Error} When `type` has no JSON form (at build time)
     * @throws {EastError} When `draft` is unsupported
     */
    schema<T extends EastType>(
        type: T,
        draft: SubtypeExprOrValue<StringType>,
    ): ExprType<StringType> {
        assertJsonDescribable(type, "Json.schema");
        return json_schema([type], draft) as ExprType<StringType>;
    },

    /**
     * Closes a reader and releases its file descriptor.
     *
     * @param handle - A handle from {@link Json.open} or {@link Json.openText}
     * @returns Null
     */
    close: json_close,

    /**
     * Node.js implementation of the JSON reader platform functions.
     *
     * Pass this to {@link East.compile} to enable them.
     */
    Implementation: JsonImpl,
} as const;

export { JsonImpl };
export { JsonReadError } from "@elaraai/east";
