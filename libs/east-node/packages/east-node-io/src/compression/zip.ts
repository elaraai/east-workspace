/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * ZIP archive platform functions for East Node IO.
 *
 * Provides ZIP archive creation and extraction operations for East programs,
 * enabling file archiving and compression using the ZIP format.
 *
 * @packageDocumentation
 */

import { East, BlobType, SortedMap } from "@elaraai/east";
import type { ValueTypeOf } from "@elaraai/east";
import type { PlatformFunction } from "@elaraai/east/internal";
import { EastError, crc32, thrownMessage } from "@elaraai/east/internal";
import { Zip, ZipDeflate, unzipSync } from "fflate";
import { posix } from "node:path";
import { ZipOptionsType, ZipEntriesType, ZipExtractedType } from "./types.js";

/**
 * Creates a ZIP archive from a list of files.
 *
 * Compresses multiple files into a single ZIP archive. Each file entry
 * contains a name (path) and its data. The compression level can be
 * controlled via options (0-9, where 0 is store only and 9 is maximum
 * compression).
 *
 * This is a platform function for the East language, enabling ZIP archive
 * creation in East programs running on Node.js.
 *
 * @param entries - List of files to include in the archive
 * @param options - Compression options (level)
 * @returns ZIP archive as compressed blob
 *
 * @throws {EastError} When compression fails due to:
 * - Invalid compression level (location: "zip_compress")
 * - Empty file name (location: "zip_compress")
 * - Memory allocation errors (location: "zip_compress")
 * - Internal compression errors (location: "zip_compress")
 *
 * @example
 * ```ts
 * import { East, BlobType, StringType, variant } from "@elaraai/east";
 * import { Compression } from "@elaraai/east-node-io";
 *
 * const createZip = East.function([StringType, StringType], BlobType, ($, file1Content, file2Content) => {
 *     const entries = $.let([
 *         {
 *             name: "file1.txt",
 *             data: file1Content.encodeUtf8(),
 *         },
 *         {
 *             name: "file2.txt",
 *             data: file2Content.encodeUtf8(),
 *         },
 *     ]);
 *     const options = $.let({
 *         level: variant('some', 9n),
 *     });
 *     const zipBlob = $.let(Compression.Zip.compress(entries, options));
 *     return $.return(zipBlob);
 * });
 *
 * const compiled = East.compile(createZip, Compression.Zip.Implementation);
 * const result = compiled("Hello", "World");  // ZIP archive blob
 * ```
 *
 * @remarks
 * - Uses the fflate library for ZIP operations
 * - Default compression level is 6 if not specified
 * - Level 0 stores files without compression
 * - Higher levels (7-9) provide better compression but are slower
 * - File names can include directory paths (e.g., "dir/file.txt"); a name is
 *   normalised as a relative path (`\` read as `/`, `.` and `..` steps
 *   resolved, a leading `/` dropped), and a later entry of the same name
 *   replaces an earlier one
 * - Entries are stored in the order of their names, compared without case
 */
export const zip_compress = East.platform("zip_compress", [ZipEntriesType, ZipOptionsType], BlobType);

/**
 * Extracts files from a ZIP archive.
 *
 * Decompresses a ZIP archive and extracts all files into a dictionary
 * mapping file names to their uncompressed data.
 *
 * This is a platform function for the East language, enabling ZIP archive
 * extraction in East programs running on Node.js.
 *
 * @param zipData - ZIP archive blob
 * @returns Dictionary mapping file names to their data
 *
 * @throws {EastError} When extraction fails due to:
 * - Invalid ZIP format (location: "zip_decompress")
 * - Corrupted archive, an entry's bytes not matching their CRC-32 among
 *   them (location: "zip_decompress")
 * - An encrypted entry (location: "zip_decompress")
 * - An entry whose name is absolute or climbs out of the archive with `..`
 *   (location: "zip_decompress")
 * - Memory allocation errors (location: "zip_decompress")
 * - Internal decompression errors (location: "zip_decompress")
 *
 * @example
 * ```ts
 * import { East, BlobType, DictType, StringType } from "@elaraai/east";
 * import { Compression } from "@elaraai/east-node-io";
 *
 * const extractZip = East.function([BlobType], DictType(StringType, BlobType), ($, zipBlob) => {
 *     const files = $.let(Compression.Zip.decompress(zipBlob));
 *     return $.return(files);
 * });
 *
 * const compiled = East.compile(extractZip, Compression.Zip.Implementation);
 * const result = compiled(zipBlob);
 * // Map { "file1.txt" => Uint8Array, "file2.txt" => Uint8Array }
 * ```
 *
 * @remarks
 * - Uses the fflate library for ZIP operations
 * - Automatically detects and validates ZIP format
 * - Preserves directory structure in file names
 * - Refuses the whole archive when any entry's name is absolute (`/x`, `\x`,
 *   `C:x`) or climbs above the archive's root with `..` (`../x`, `a/../../x`)
 * - Entry names are read as UTF-8
 */
export const zip_decompress = East.platform("zip_decompress", [BlobType], ZipExtractedType);

/** Unix permissions a file entry is stored with: a regular file, `rw-r--r--`. */
const FILE_ATTRS = (0o100644 << 16) >>> 0;

/** Unix permissions a directory entry is stored with, and the MS-DOS directory flag. */
const DIRECTORY_ATTRS = ((0o040755 << 16) | 0x10) >>> 0;

/** The operating system the entries' attributes are given for: Unix. */
const UNIX = 3;

/**
 * Whether an entry's name names a directory: it ends with `/` or `\`.
 *
 * @param name - The entry's name
 * @returns True for a directory entry
 */
function isDirectoryName(name: string): boolean {
    return name.endsWith("/") || name.endsWith("\\");
}

/**
 * Normalises an entry's name as a relative path: `\` read as `/`, `.` and
 * `..` steps resolved, a leading `/` dropped.
 *
 * @param name - The name an entry is given
 * @returns The name it is stored under
 */
function entryName(name: string): string {
    return posix.join(".", posix.normalize("/" + name.split("\\").join("/")));
}

/**
 * Helper function to compress files into a ZIP archive using fflate.
 *
 * @param entries - List of file entries
 * @param level - Compression level (0-9)
 * @returns ZIP archive as Uint8Array
 */
function compressZip(
    entries: ValueTypeOf<typeof ZipEntriesType>,
    level: number
): Uint8Array {
    // Validate level
    if (level < 0 || level > 9) {
        throw new EastError(`Invalid compression level: ${level}. Must be 0-9.`, {
            location: [{ filename: "zip_compress", line: 0n, column: 0n }]
        });
    }

    // Each normalised name once, at its first place, with its last data
    const files = new Map<string, Uint8Array>();
    for (const entry of entries) {
        if (!entry.name || entry.name.length === 0) {
            throw new EastError("File name cannot be empty", {
                location: [{ filename: "zip_compress", line: 0n, column: 0n }]
            });
        }
        files.set(entryName(entry.name), entry.data);
    }

    // The archive keeps its entries in the order of their names compared
    // without case, and names that compare equal in the order given; this is
    // the archive's own layout, not an order of East values.
    const names = [...files.keys()].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));

    const chunks: Uint8Array[] = [];
    let failure: Error | null = null;
    const archive = new Zip((err, chunk) => {
        if (err) failure = err;
        else chunks.push(chunk);
    });
    // Each file is finished before the next is added, so the archive is
    // written as each is pushed, within this call.
    for (const name of names) {
        const file = new ZipDeflate(name, { level: level as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 });
        file.os = UNIX;
        file.attrs = isDirectoryName(name) ? DIRECTORY_ATTRS : FILE_ATTRS;
        archive.add(file);
        file.push(files.get(name)!, true);
    }
    archive.end();
    if (failure !== null) throw failure;

    const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const result = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.length;
    }
    return result;
}

/**
 * Refuses an entry whose name would land outside the directory the archive
 * is extracted into: an absolute name, or one whose `..` steps climb above
 * the archive's root.
 *
 * @param name - The entry's name
 * @throws {EastError} When the name is absolute or climbs out with `..`
 */
function refuseOutside(name: string): void {
    const absolute = name.startsWith("/") || name.startsWith("\\") || /^[A-Za-z]:/.test(name);
    let depth = 0;
    let climbs = false;
    for (const part of name.split(/[\\/]/)) {
        if (part === "..") {
            depth -= 1;
            if (depth < 0) {
                climbs = true;
                break;
            }
        } else if (part !== "" && part !== ".") {
            depth += 1;
        }
    }
    if (absolute || climbs) {
        throw new EastError(`ZIP entry "${name}" is outside the archive: its name ${absolute ? "is absolute" : "climbs out with .."}`, {
            location: [{ filename: "zip_decompress", line: 0n, column: 0n }]
        });
    }
}

/** Reads an entry name that is not marked as UTF-8 as UTF-8 all the same. */
const utf8 = new TextDecoder();

/** What fflate does not check of an entry: its flags and the CRC-32 its bytes must have. */
interface EntryRecord {
    /** The entry's general purpose flags; bit 0 marks it encrypted. */
    flags: number;
    /** The CRC-32 the central directory records for the entry's bytes. */
    crc: number;
}

/**
 * Reads each entry's flags and CRC-32 from the archive's central directory,
 * in the directory's order: found as fflate's `unzipSync` finds it, so the
 * n-th record is the entry its filter is given n-th.
 *
 * @param zip - The ZIP archive
 * @returns One record per entry, in the central directory's order
 * @throws {RangeError} When the central directory lies outside the archive
 */
function entryRecords(zip: Uint8Array): EntryRecord[] {
    const data = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    let end = zip.length - 22;
    while (end >= 0 && zip.length - end <= 65558 && data.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0 || zip.length - end > 65558) return [];
    let count = data.getUint16(end + 8, true);
    let offset = data.getUint32(end + 16, true);
    if (end >= 20 && data.getUint32(end - 20, true) === 0x07064b50) {
        const zip64 = Number(data.getBigUint64(end - 12, true));
        if (zip64 + 56 <= zip.length && data.getUint32(zip64, true) === 0x06064b50) {
            count = data.getUint32(zip64 + 32, true);
            offset = Number(data.getBigUint64(zip64 + 48, true));
        }
    }
    const records: EntryRecord[] = [];
    for (let i = 0; i < count; i++) {
        records.push({ flags: data.getUint16(offset + 8, true), crc: data.getUint32(offset + 16, true) });
        offset += 46 + data.getUint16(offset + 28, true) + data.getUint16(offset + 30, true) + data.getUint16(offset + 32, true);
    }
    return records;
}

/**
 * Helper function to extract files from a ZIP archive using fflate.
 *
 * @param zipData - ZIP archive data
 * @returns Map of file names to their data
 */
function decompressZip(zipData: ValueTypeOf<typeof BlobType>): Map<string, Uint8Array> {
    const files = new SortedMap<string, Uint8Array>();

    // Every entry's name is checked before any is extracted, and an encrypted
    // entry refused; directories are not extracted, only files, each checked
    // against the CRC-32 its record gives (the last of a name is the one kept)
    const records = entryRecords(zipData);
    const crcs = new Map<string, number>();
    let next = 0;
    const extracted = unzipSync(zipData, {
        filter: (file) => {
            refuseOutside(file.name);
            const record = records[next++];
            if (record === undefined) {
                throw new EastError("Invalid ZIP archive: its central directory does not list its entries", {
                    location: [{ filename: "zip_decompress", line: 0n, column: 0n }]
                });
            }
            if (isDirectoryName(file.name)) return false;
            if ((record.flags & 1) !== 0) {
                throw new EastError(`ZIP entry "${file.name}" is encrypted`, {
                    location: [{ filename: "zip_decompress", line: 0n, column: 0n }]
                });
            }
            crcs.set(file.name, record.crc);
            return true;
        },
        filenameDecoder: (encoded) => utf8.decode(encoded),
    });

    for (const [name, data] of Object.entries(extracted)) {
        if (crc32(data) !== crcs.get(name)) {
            throw new EastError(`ZIP entry "${name}" is corrupted: its CRC-32 does not match`, {
                location: [{ filename: "zip_decompress", line: 0n, column: 0n }]
            });
        }
        files.set(name, data);
    }

    return files;
}

/**
 * Node.js implementation of ZIP platform functions.
 *
 * Pass this array to {@link East.compile} to enable ZIP archive operations.
 */
export const ZipImpl: PlatformFunction[] = [
    zip_compress.implement((
        entries: ValueTypeOf<typeof ZipEntriesType>,
        options: ValueTypeOf<typeof ZipOptionsType>
    ) => {
        try {
            // Extract compression level (default to 6)
            const level = options.level.type === "some"
                ? Number(options.level.value)
                : 6;

            return compressZip(entries, level);
        } catch (err) {
            if (err instanceof EastError) throw err;
            throw new EastError(`ZIP compression failed: ${thrownMessage(err)}`, {
                location: [{ filename: "zip_compress", line: 0n, column: 0n }],
                cause: err
            });
        }
    }),

    zip_decompress.implement((
        zipData: ValueTypeOf<typeof BlobType>
    ) => {
        try {
            return decompressZip(zipData);
        } catch (err) {
            if (err instanceof EastError) throw err;
            throw new EastError(`ZIP decompression failed: ${thrownMessage(err)}`, {
                location: [{ filename: "zip_decompress", line: 0n, column: 0n }],
                cause: err
            });
        }
    }),
];
