/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import {
    East, Expr, StringType, NullType, BooleanType,
    CsvParseConfigType, CsvReader, csvParseOptionsToValue,
    fromEastTypeValue, isSupportedCsvFieldTypeValue, isTypeValueEqual, isVariant,
    printType, toEastTypeValue,
    type CsvParseOptions, type EastType, type ExprType, type StructType, type SubtypeExprOrValue, type ValueTypeOf,
} from "@elaraai/east";
import type { PlatformFunction } from "@elaraai/east/internal";
import { EastError, thrownMessage } from "@elaraai/east/internal";
import { randomUUID } from "node:crypto";
import { closeSync, fstatSync, openSync, readSync } from "node:fs";

const CHUNK_BYTES = 64 * 1024;

const KNOWN_CSV_PARSE_CONFIG_KEYS = [
    "delimiter",
    "quoteChar",
    "escapeChar",
    "newline",
    "hasHeader",
    "nullStrings",
    "skipEmptyLines",
    "skipShortRows",
    "trimFields",
    "columnMapping",
    "strict",
    "defaults",
] as const;

/**
 * Opens a CSV file as a synchronous chunk iterable for {@link CsvReader},
 * ensuring the descriptor is always closed on error, early return, or EOF —
 * including when `hasHeader: false` opens without pulling any bytes, or when
 * `open()` throws before pulling a chunk.
 */
function openCsvFile(path: string, openFn: (chunks: Iterable<Uint8Array>) => CsvReader): CsvReader {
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
            closeFd();
            return openFn([]);
        }
        const chunks: Iterable<Uint8Array> = {
            [Symbol.iterator]() {
                return {
                    next(): IteratorResult<Uint8Array> {
                        if (closed) return { value: undefined, done: true };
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

/** Open readers, keyed by the opaque handle an East program carries. */
const readers = new Map<string, CsvReader>();

function hold(reader: CsvReader): string {
    const handle = randomUUID();
    readers.set(handle, reader);
    return handle;
}

function get(handle: string, fn: string): CsvReader {
    const reader = readers.get(handle);
    if (reader === undefined) {
        throw new EastError(`${fn}: no open CSV reader for this handle`, {
            location: [{ filename: fn, line: 0n, column: 0n }],
        });
    }
    return reader;
}

/** Wraps a reader failure as an East error. */
function wrap<T>(fn: string, body: () => T): T {
    try {
        return body();
    } catch (err) {
        if (err instanceof EastError) throw err;
        throw new EastError(`${fn}: ${thrownMessage(err)}`, {
            location: [{ filename: fn, line: 0n, column: 0n }],
            cause: err,
        });
    }
}

/**
 * Opens a CSV file and validates its schema, config, defaults, and header row.
 *
 * @param path - The CSV file to read
 * @param config - CSV parse configuration (`CsvParseConfigType`)
 * @returns An opaque handle
 *
 * @throws {EastError} When the file cannot be opened, the config/schema is invalid,
 * or the header row fails validation
 */
export const csv_open = East.genericPlatform("csv_open", ["T"], [StringType, CsvParseConfigType], StringType);

/**
 * Opens an in-memory CSV string, as {@link csv_open} opens a file.
 *
 * @param text - The CSV text
 * @param config - CSV parse configuration (`CsvParseConfigType`)
 * @returns An opaque handle
 */
export const csv_open_text = East.genericPlatform("csv_open_text", ["T"], [StringType, CsvParseConfigType], StringType);

/**
 * Whether another data row remains in the CSV stream.
 *
 * @param handle - A handle from {@link csv_open} or {@link csv_open_text}
 * @returns True while rows remain
 */
export const csv_more = East.platform("csv_more", [StringType], BooleanType);

/**
 * Decodes and returns the next row struct as `T`.
 *
 * @param handle - A handle from {@link csv_open} or {@link csv_open_text}
 * @returns The decoded row struct
 *
 * @throws {EastError} When `T` does not match the reader's opened row type,
 * when the reader is exhausted, or when the row fails CSV decoding
 */
export const csv_next = East.genericPlatform("csv_next", ["T"], [StringType], "T");

/**
 * Closes a CSV reader and releases its file descriptor.
 *
 * @param handle - A handle from {@link csv_open} or {@link csv_open_text}
 * @returns Null
 */
export const csv_close = East.platform("csv_close", [StringType], NullType);

/** Node.js implementation of the CSV reader platform functions. */
const CsvImpl: PlatformFunction[] = [
    csv_open.implement((T) => (path: unknown, config: unknown) =>
        wrap("csv_open", () => hold(
            openCsvFile(
                path as string,
                (chunks) => CsvReader.open(T, chunks, config as ValueTypeOf<CsvParseConfigType>),
            ),
        ))),

    csv_open_text.implement((T) => (text: unknown, config: unknown) =>
        wrap("csv_open_text", () => hold(
            CsvReader.openText(T, text as string, config as ValueTypeOf<CsvParseConfigType>),
        ))),

    csv_more.implement((handle: string) =>
        wrap("csv_more", () => get(handle, "csv_more").more())),

    csv_next.implement((T) => (handle: unknown) =>
        wrap("csv_next", () => {
            const reader = get(handle as string, "csv_next");
            if (!isTypeValueEqual(reader.rowType, T)) {
                throw new Error(
                    `expected row type ${printType(fromEastTypeValue(reader.rowType))}, got ${printType(fromEastTypeValue(T))}`,
                );
            }
            return reader.next();
        })),

    csv_close.implement((handle: string) => {
        const reader = readers.get(handle);
        if (reader === undefined) {
            throw new EastError("csv_close: no open CSV reader for this handle", {
                location: [{ filename: "csv_close", line: 0n, column: 0n }],
            });
        }
        readers.delete(handle);
        reader.close();
        return null;
    }),
];

/** Validates at build time that `type` is a StructType whose fields have CSV forms. */
function checkCsvRowType(type: EastType, fn: string): void {
    const tv = toEastTypeValue(type);
    if (tv.type !== "Struct") {
        throw new Error(`${fn} cannot read ${printType(type)} — expected a StructType`);
    }
    for (const { name, type: fieldType } of tv.value) {
        if (!isSupportedCsvFieldTypeValue(fieldType)) {
            throw new Error(
                `${fn} cannot read ${printType(type)} — field '${name}' has unsupported type ${printType(fromEastTypeValue(fieldType))}`,
            );
        }
    }
}

/**
 * Normalizes an optional plain {@link CsvParseOptions} or East
 * `SubtypeExprOrValue<CsvParseConfigType>` into a `SubtypeExprOrValue<CsvParseConfigType>`.
 */
function normalizeCsvParseConfig(
    config?: CsvParseOptions | SubtypeExprOrValue<CsvParseConfigType>,
): SubtypeExprOrValue<CsvParseConfigType> {
    if (config === undefined) {
        return East.value(csvParseOptionsToValue(), CsvParseConfigType);
    }
    if (config instanceof Expr) {
        return config as SubtypeExprOrValue<CsvParseConfigType>;
    }
    const rec = config as Record<string, unknown>;
    let hasEast = false;
    let hasPlain = false;
    for (const key of KNOWN_CSV_PARSE_CONFIG_KEYS) {
        if (!(key in rec) || rec[key] === undefined) continue;
        const v = rec[key];
        if (isVariant(v) || v instanceof Expr) hasEast = true;
        else hasPlain = true;
    }
    if (hasEast && hasPlain) {
        throw new Error("Csv: parse config cannot mix East Option/Expr fields with plain CsvParseOptions");
    }
    if (hasEast) {
        return config as SubtypeExprOrValue<CsvParseConfigType>;
    }
    return East.value(csvParseOptionsToValue(config as CsvParseOptions), CsvParseConfigType);
}

/**
 * Reading CSV files that do not fit in memory, one typed row at a time.
 *
 * @remarks
 * Holds O(single row) memory regardless of file size, making it the natural
 * companion to `Json` for `e3.streamTask` ingestion of multi-gigabyte CSV exports.
 *
 * @example
 * ```ts
 * const RowType = StructType({ id: IntegerType, name: StringType });
 * const handle = $.let(Csv.open(RowType, path));
 * $.while(Csv.more(handle), $ => {
 *     $(emit(Csv.next(RowType, handle)));
 * });
 * $(Csv.close(handle));
 * ```
 */
export const Csv = {
    /**
     * Opens a CSV file for row-by-row typed reading.
     *
     * @typeParam T - The row's East `StructType`
     * @param type - The struct type describing each row
     * @param path - Path to the CSV file
     * @param config - Optional plain {@link CsvParseOptions} or East `CsvParseConfigType`
     * @returns An opaque handle
     */
    open<T extends StructType>(
        type: T,
        path: SubtypeExprOrValue<StringType>,
        config?: CsvParseOptions | SubtypeExprOrValue<CsvParseConfigType>,
    ): ExprType<StringType> {
        checkCsvRowType(type, "Csv.open");
        return csv_open([type], path, normalizeCsvParseConfig(config));
    },

    /**
     * Opens an in-memory CSV string for row-by-row typed reading.
     *
     * @typeParam T - The row's East `StructType`
     * @param type - The struct type describing each row
     * @param text - CSV text
     * @param config - Optional plain {@link CsvParseOptions} or East `CsvParseConfigType`
     * @returns An opaque handle
     */
    openText<T extends StructType>(
        type: T,
        text: SubtypeExprOrValue<StringType>,
        config?: CsvParseOptions | SubtypeExprOrValue<CsvParseConfigType>,
    ): ExprType<StringType> {
        checkCsvRowType(type, "Csv.openText");
        return csv_open_text([type], text, normalizeCsvParseConfig(config));
    },

    /**
     * Whether another data row remains in the CSV stream.
     *
     * @param handle - A handle from {@link Csv.open} or {@link Csv.openText}
     * @returns True while rows remain
     */
    more: csv_more,

    /**
     * Decodes and returns the next row struct as `type`.
     *
     * @typeParam T - The row's East `StructType`
     * @param type - The struct type (must match the type passed to `open` / `openText`)
     * @param handle - A handle from {@link Csv.open} or {@link Csv.openText}
     * @returns The decoded row struct
     */
    next<T extends StructType>(type: T, handle: SubtypeExprOrValue<StringType>): ExprType<T> {
        checkCsvRowType(type, "Csv.next");
        return csv_next([type], handle) as ExprType<T>;
    },

    /**
     * Closes a CSV reader and releases its file descriptor.
     *
     * @param handle - A handle from {@link Csv.open} or {@link Csv.openText}
     * @returns Null
     */
    close: csv_close,

    /** East types used by CSV operations. */
    Types: {
        ParseConfig: CsvParseConfigType,
    },

    /**
     * Node.js implementation of the CSV reader platform functions.
     *
     * Pass this to {@link East.compile} to enable them.
     */
    Implementation: CsvImpl,
} as const;

export { CsvImpl };
export { CsvError } from "@elaraai/east";
