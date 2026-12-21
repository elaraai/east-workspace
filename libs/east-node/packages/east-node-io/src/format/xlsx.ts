/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * XLSX (Excel) file format platform functions for East Node IO.
 *
 * Provides functions for reading and writing Excel files (.xlsx) as 2D arrays
 * of literal values.
 *
 * @packageDocumentation
 */

import { East, BlobType, variant, match } from "@elaraai/east";
import type { ValueTypeOf } from "@elaraai/east";
import type { PlatformFunction } from "@elaraai/east/internal";
import { EastError, LiteralValueType, thrownMessage } from "@elaraai/east/internal";
import * as XLSX from 'xlsx';
import {
    XlsxSheetType,
    XlsxReadOptionsType,
    XlsxWriteOptionsType,
    XlsxInfoType,
} from "./types.js";

/**
 * Reads an XLSX file and returns a 2D array of cell values.
 *
 * Parses an Excel file from a blob and extracts data as a 2D array where
 * each row is an array of cell values. Cell values are represented as
 * LiteralValueType (string, number, boolean, or null).
 *
 * This is a platform function for the East language, enabling Excel file
 * operations in East programs running on Node.js.
 *
 * @param data - XLSX file content as a blob
 * @param options - Read options (sheet name)
 * @returns 2D array of cell values (ArrayType<ArrayType<LiteralValueType>>)
 *
 * @throws {EastError} When reading fails due to:
 * - Invalid XLSX file format (location: "xlsx_read")
 * - Sheet not found (location: "xlsx_read")
 * - Corrupted file data (location: "xlsx_read")
 *
 * @example
 * ```ts
 * import { East, BlobType, IntegerType, variant } from "@elaraai/east";
 * import { Format } from "@elaraai/east-node-io";
 *
 * const countRows = East.function([BlobType], IntegerType, ($, xlsxBlob) => {
 *     const options = $.let({
 *         sheetName: variant('some', "Sheet1"),
 *     });
 *
 *     const sheet = $.let(Format.XLSX.read(xlsxBlob, options));
 *
 *     // Skip header row in East code
 *     const dataRows = $.let(sheet.slice(East.value(1n), sheet.size()));
 *
 *     return $.return(dataRows.size());
 * });
 *
 * const compiled = East.compile(countRows, Format.XLSX.Implementation);
 * const xlsxBlob = new Uint8Array([]);
 * compiled(xlsxBlob);  // 99n (row count after skipping header)
 * ```
 *
 * @remarks
 * - All read operations are synchronous (use East.compile)
 * - Empty cells are represented as null
 * - Numbers are converted to JavaScript numbers (not bigint)
 * - Dates are converted to ISO 8601 strings
 * - Formulas are evaluated and their results are returned
 */
export const xlsx_read = East.platform("xlsx_read", [BlobType, XlsxReadOptionsType], XlsxSheetType);
/**
 * Writes a 2D array of cell values to an XLSX file.
 *
 * Creates an Excel file from a 2D array of literal values. Each nested array
 * represents a row, and each value in the row represents a cell.
 *
 * This is a platform function for the East language, enabling Excel file
 * creation in East programs running on Node.js.
 *
 * @param data - 2D array of cell values to write
 * @param options - Write options (sheet name)
 * @returns XLSX file content as a blob
 *
 * @throws {EastError} When writing fails due to:
 * - Invalid data structure (location: "xlsx_write")
 * - Unsupported cell value type (location: "xlsx_write")
 * - Memory allocation failure for large files (location: "xlsx_write")
 *
 * @example
 * ```ts
 * import { East, BlobType, variant } from "@elaraai/east";
 * import { Format } from "@elaraai/east-node-io";
 *
 * const createExcel = East.function([], BlobType, $ => {
 *     const data = $.let([
 *         [variant('String', "Name"), variant('String', "Age"), variant('String', "City")],
 *         [variant('String', "Alice"), variant('Float', 30), variant('String', "New York")],
 *         [variant('String', "Bob"), variant('Float', 25), variant('String', "London")],
 *     ]);
 *
 *     const options = $.let({
 *         sheetName: variant('some', "Employees"),
 *     });
 *
 *     return $.return(Format.XLSX.write(data, options));
 * });
 *
 * const compiled = East.compile(createExcel, Format.XLSX.Implementation);
 * const xlsxBlob = compiled();
 * ```
 *
 * @remarks
 * - All write operations are synchronous (use East.compile)
 * - null values create empty cells
 * - Numbers are written as numeric cells
 * - Strings are written as text cells
 * - Booleans are written as boolean cells
 * - All rows should ideally have the same number of columns
 */
export const xlsx_write = East.platform("xlsx_write", [XlsxSheetType, XlsxWriteOptionsType], BlobType);

/**
 * Gets metadata about an XLSX file without reading all data.
 *
 * Returns information about sheets in the workbook including names and
 * approximate row/column counts. Useful for inspecting files before reading.
 *
 * @param data - XLSX file content as a blob
 * @returns Metadata with sheet names and sizes
 *
 * @throws {EastError} When reading fails due to:
 * - Invalid XLSX file format (location: "xlsx_info")
 * - Corrupted file data (location: "xlsx_info")
 *
 * @example
 * ```ts
 * import { East, BlobType, StringType } from "@elaraai/east";
 * import { Format } from "@elaraai/east-node-io";
 *
 * const getFirstSheetName = East.function([BlobType], StringType, ($, xlsxBlob) => {
 *     const info = $.let(Format.XLSX.info(xlsxBlob));
 *     const firstSheet = $.let(info.sheets.at(East.value(0n)));
 *     return $.return(firstSheet.name);
 * });
 *
 * const compiled = East.compile(getFirstSheetName, Format.XLSX.Implementation);
 * const xlsxBlob = new Uint8Array([]);
 * compiled(xlsxBlob);  // "Sheet1"
 * ```
 */
export const xlsx_info = East.platform("xlsx_info", [BlobType], XlsxInfoType);

/**
 * A cell as SheetJS takes it in an array of rows: text, a number, a boolean,
 * a date, or `null` for an empty cell.
 *
 * @internal
 */
type NativeCell = string | number | boolean | Date | null;

/**
 * Converts East LiteralValueType to native JavaScript value for XLSX.
 *
 * @param value - East LiteralValueType value
 * @returns Native JavaScript value
 * @internal
 */
function convertLiteralToCell(value: ValueTypeOf<typeof LiteralValueType>): NativeCell {
    return match(value, {
        Null: () => null,
        String: (v) => v,
        Integer: (v) => Number(v),  // Convert BigInt to Number for Excel
        Float: (v) => v,
        Boolean: (v) => v,
        DateTime: (v) => v,  // Keep as Date object
        Blob: (v) => v.toString(),  // Convert Blob to string representation
    });
}

/*
 * Dates are read and written as SheetJS 0.18.5 read and wrote them, which
 * solutions' spreadsheets were first read with. SheetJS 0.20 reads a date
 * cell as the `Date` whose UTC fields are its wall-clock time, counts serials
 * below 61 (before 1900-03-01) as Excel does rather than a day earlier, and
 * reads serial 60 (Excel's 1900-02-29) as a number. A cell's serial is
 * recovered from what 0.20 reads, and 0.18.5's own conversions applied to it.
 */

/** Milliseconds in a day. */
const DAY = 24 * 60 * 60 * 1000;

/** Serial 0 as SheetJS 0.20 counts it: 1899-12-30T00:00:00 UTC. */
const SERIAL_ZERO = Date.UTC(1899, 11, 30);

/** The first instant SheetJS 0.20 reads serial 61 or above as: 1900-03-01 UTC. */
const SERIAL_61 = Date.UTC(1900, 2, 1);

/** The days the 1904 date system's serials start after the 1900 system's. */
const DAYS_1904 = 1462;

/**
 * The constants SheetJS 0.18.5's `numdate` takes from the time zone, which
 * it computed once, when loaded: here once per zone the process runs in.
 *
 * @internal
 */
interface DateZone {
    /** The zone (`process.env.TZ`) the constants were computed in. */
    tz: string | undefined;
    /** The local midnight of 1899-12-30, moved by the offset now. */
    dnthresh: number;
    /** The zone's offset now, in minutes. */
    refoffset: number;
}

/** The constants of the zone last read in. */
let dateZone: DateZone | null = null;

/**
 * The constants of the zone the process runs in, computed as SheetJS 0.18.5
 * computed them on load.
 *
 * @returns The zone's constants
 * @internal
 */
function currentDateZone(): DateZone {
    const tz = process.env.TZ;
    if (dateZone === null || dateZone.tz !== tz) {
        const basedate = new Date(1899, 11, 30, 0, 0, 0);
        const refdate = new Date();
        dateZone = {
            tz,
            dnthresh: basedate.getTime() + (refdate.getTimezoneOffset() - basedate.getTimezoneOffset()) * 60000,
            refoffset: refdate.getTimezoneOffset(),
        };
    }
    return dateZone;
}

/**
 * The `Date` SheetJS 0.18.5 read a date cell as (its `numdate`).
 *
 * @param ms - The cell's serial, times the milliseconds in a day
 * @returns The `Date` 0.18.5 gave for it
 * @internal
 */
function readSerial018(ms: number): Date {
    const { dnthresh, refoffset } = currentDateZone();
    const out = new Date(0);
    out.setTime(ms + dnthresh);
    if (out.getTimezoneOffset() !== refoffset) {
        out.setTime(out.getTime() + (out.getTimezoneOffset() - refoffset) * 60000);
    }
    return out;
}

/**
 * The serial SheetJS 0.18.5 wrote a `Date` as (its `datenum`).
 *
 * @param date - The `Date` written
 * @returns The serial 0.18.5 gave for it
 * @internal
 */
function writeSerial018(date: Date): number {
    const basedate = new Date(1899, 11, 30, 0, 0, 0);
    const dnthresh = basedate.getTime() + (date.getTimezoneOffset() - basedate.getTimezoneOffset()) * 60000;
    return (date.getTime() - dnthresh) / DAY;
}

/**
 * Reads a date cell as SheetJS 0.18.5 read it, from the `Date` SheetJS 0.20
 * reads it as.
 *
 * @param cell - The cell's value as SheetJS 0.20 reads it
 * @param date1904 - Whether the workbook counts serials in the 1904 system
 * @returns The `Date` 0.18.5 gave for the cell
 * @internal
 */
function readDateCell(cell: Date, date1904: boolean): Date {
    // 0.20 counts a serial below 61 a day later than 0.18.5 did, and adds
    // the 1904 system's days, which 0.18.5 did not
    let ms = cell.getTime() - SERIAL_ZERO;
    if (cell.getTime() < SERIAL_61) ms -= DAY;
    if (date1904) ms -= DAYS_1904 * DAY;
    return readSerial018(ms);
}

/**
 * Whether a numeric cell is one SheetJS 0.18.5 read as a date and 0.20 reads
 * as a number: a serial of 60 to 61 (Excel's 1900-02-29) in a date format.
 * 0.20 leaves such a cell's number as it counts it, with the 1904 system's
 * days added.
 *
 * @param cell - The cell, read with its number format
 * @returns True for such a cell
 * @internal
 */
function isSerial60Date(cell: XLSX.CellObject): boolean {
    if (typeof cell.v !== 'number' || typeof cell.z !== 'string') return false;
    return cell.v >= 60 && cell.v < 61 && XLSX.SSF.is_date(cell.z);
}

/**
 * Node.js platform implementation for XLSX operations.
 *
 * Provides the runtime implementations for XLSX read/write operations.
 * Pass this to East.compile() to enable XLSX functionality.
 */
export const XlsxImpl: PlatformFunction[] = [
    xlsx_read.implement((
        data: ValueTypeOf<typeof BlobType>,
        options: ValueTypeOf<typeof XlsxReadOptionsType>
    ): ValueTypeOf<typeof XlsxSheetType> => {
        try {
            // Convert Uint8Array blob to Buffer
            const buffer = Buffer.from(data);

            // Parse the workbook with cellDates option to parse dates as Date
            // objects, and each cell's number format, to know a serial-60 date
            const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true, cellNF: true });
            const date1904 = workbook.Workbook?.WBProps?.date1904 === true;

            // Determine which sheet to read
            let sheetName: string;
            if (options.sheetName?.type === 'some') {
                sheetName = options.sheetName.value;
                if (!workbook.Sheets[sheetName]) {
                    throw new EastError(`Sheet "${sheetName}" not found in workbook`, {
                        location: [{ filename: "xlsx_read", line: 0n, column: 0n }]
                    });
                }
            } else {
                // Use first sheet if no name specified
                const firstSheetName = workbook.SheetNames[0];
                if (!firstSheetName) {
                    throw new EastError('Workbook contains no sheets', {
                        location: [{ filename: "xlsx_read", line: 0n, column: 0n }]
                    });
                }
                sheetName = firstSheetName;
            }

            const worksheet = workbook.Sheets[sheetName];
            if (!worksheet) {
                throw new EastError(`Sheet "${sheetName}" not found in workbook`, {
                    location: [{ filename: "xlsx_read", line: 0n, column: 0n }]
                });
            }

            // Get the range of the worksheet
            const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1');

            // Convert worksheet to 2D array using cell metadata
            const eastData: ValueTypeOf<typeof XlsxSheetType> = [];

            for (let R = range.s.r; R <= range.e.r; R++) {
                const row: ValueTypeOf<typeof LiteralValueType>[] = [];
                for (let C = range.s.c; C <= range.e.c; C++) {
                    const cellAddress = XLSX.utils.encode_cell({ r: R, c: C });
                    const cell = worksheet[cellAddress];

                    if (!cell) {
                        // Empty cell
                        row.push(variant('Null', null));
                    } else {
                        // Use cell type metadata to determine the correct variant
                        switch (cell.t) {
                            case 'b': // Boolean
                                row.push(variant('Boolean', cell.v as boolean));
                                break;
                            case 'n': // Number, or Excel's 1900-02-29 in a date format
                                if (isSerial60Date(cell)) {
                                    const serial = (cell.v as number) - (date1904 ? DAYS_1904 : 0);
                                    row.push(variant('DateTime', readSerial018(serial * DAY)));
                                } else {
                                    row.push(variant('Float', cell.v as number));
                                }
                                break;
                            case 's': // String
                                row.push(variant('String', cell.v as string));
                                break;
                            case 'd': // Date
                                row.push(variant('DateTime', readDateCell(cell.v as Date, date1904)));
                                break;
                            case 'z': // Stub (blank)
                            case 'e': // Error
                            default:
                                row.push(variant('Null', null));
                                break;
                        }
                    }
                }
                eastData.push(row);
            }

            return eastData;
        } catch (err) {
            if (err instanceof EastError) {
                throw err;
            }
            throw new EastError(`Failed to read XLSX file: ${thrownMessage(err)}`, {
                location: [{ filename: "xlsx_read", line: 0n, column: 0n }],
                cause: err
            });
        }
    }),

    xlsx_write.implement((
        data: ValueTypeOf<typeof XlsxSheetType>,
        options: ValueTypeOf<typeof XlsxWriteOptionsType>
    ): ValueTypeOf<typeof BlobType> => {
        try {
            // Convert East 2D array to native JavaScript array
            const nativeData: NativeCell[][] = data.map(row =>
                row.map(convertLiteralToCell)
            );

            // Create a new workbook and worksheet
            const workbook = XLSX.utils.book_new();
            const worksheet = XLSX.utils.aoa_to_sheet(nativeData);

            // Each DateTime cell holds the serial SheetJS 0.18.5 wrote it as
            data.forEach((row, r) => row.forEach((value, c) => {
                if (value.type !== 'DateTime') return;
                const cell = worksheet[XLSX.utils.encode_cell({ r, c })];
                if (cell !== undefined) cell.v = writeSerial018(value.value);
            }));

            // Determine sheet name
            const sheetName = options.sheetName?.type === 'some' ? options.sheetName.value : 'Sheet1';

            // Add worksheet to workbook
            XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);

            // Write workbook to buffer
            const buffer = XLSX.write(workbook, {
                type: 'buffer',
                bookType: 'xlsx',
            });

            // Convert Buffer to Uint8Array
            return new Uint8Array(buffer);
        } catch (err) {
            throw new EastError(`Failed to write XLSX file: ${thrownMessage(err)}`, {
                location: [{ filename: "xlsx_write", line: 0n, column: 0n }],
                cause: err
            });
        }
    }),

    xlsx_info.implement((
        data: ValueTypeOf<typeof BlobType>
    ): ValueTypeOf<typeof XlsxInfoType> => {
        try {
            // Convert Uint8Array blob to Buffer
            const buffer = Buffer.from(data);

            // Parse the workbook (but don't read all data)
            const workbook = XLSX.read(buffer, { type: 'buffer', bookVBA: false });

            // Extract sheet information
            const sheets = workbook.SheetNames.map(name => {
                const worksheet = workbook.Sheets[name];
                if (!worksheet) {
                    return {
                        name,
                        rowCount: 0n,
                        columnCount: 0n,
                    };
                }
                const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1');

                return {
                    name,
                    rowCount: BigInt(range.e.r - range.s.r + 1),
                    columnCount: BigInt(range.e.c - range.s.c + 1),
                };
            });

            return { sheets };
        } catch (err) {
            throw new EastError(`Failed to read XLSX file info: ${thrownMessage(err)}`, {
                location: [{ filename: "xlsx_info", line: 0n, column: 0n }],
                cause: err
            });
        }
    }),
];
