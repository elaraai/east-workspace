/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What SheetJS 0.18.5 — the release Format.XLSX read and wrote spreadsheets
 * with before it moved to SheetJS's own 0.20 — read the dates fixture as, and
 * the SHA-256 of the workbook it wrote that sheet back as, in three time zones.
 *
 * How they were recorded (outside this repository): `npm install xlsx@0.18.5`
 * in a scratch directory; the fixture written there with 0.18.5, one row per
 * case — a label, and a numeric cell holding the serial in a date number
 * format, as Excel stores a date (a time of day alone, serial 0 shown as
 * 1900-01-00, 1900-01-01, 1900-01-31, 1900-02-28, serial 60 shown as
 * 1900-02-29, 1900-03-01, two serials below 0, 1970-01-01 and the second
 * before it, a modern date in a custom and in the built-in format 14, a
 * modern date and time, the repeated and the skipped hour of Sydney's and of
 * New York's daylight saving, and a plain 60 in General); then, with `TZ` set
 * to each zone, read with 0.18.5 through the loop xlsx_read ran before the
 * move (`cellDates`, the first sheet, the cell's type choosing the variant),
 * printed with `printFor(Format.XLSX.Types.Sheet)`, and written back as
 * xlsx_write wrote it before the move (`aoa_to_sheet`, one sheet named
 * "Dates") and hashed.
 */

/** The dates fixture, relative to this package, as the specs run. */
export const DATES_FIXTURE = "test/format/fixtures/dates.xlsx";

/** One time zone's recording. */
export interface DatesRecording {
    /** The time zone (`TZ`) it was recorded in */
    zone: string;
    /** The sheet 0.18.5 read the fixture as, in East's text */
    sheet: string;
    /** The SHA-256 of the workbook 0.18.5 wrote that sheet back as, in East's text */
    written: string;
}

/** The recordings, a time zone each. */
export const DATES_RECORDED: readonly DatesRecording[] = [
    {
        zone: "UTC",
        sheet: "[[.String \"case\", .String \"value\"], [.String \"time-only 10:30\", .DateTime 1899-12-30T10:30:00.000], [.String \"time-only 23:59:59\", .DateTime 1899-12-30T23:59:59.000], [.String \"serial 0 (1900-01-00, 1899-12-31)\", .DateTime 1899-12-30T00:00:00.000], [.String \"1900-01-01\", .DateTime 1899-12-31T00:00:00.000], [.String \"1900-01-01 12:00\", .DateTime 1899-12-31T12:00:00.000], [.String \"1900-01-31\", .DateTime 1900-01-30T00:00:00.000], [.String \"1900-02-28\", .DateTime 1900-02-27T00:00:00.000], [.String \"serial 60 (1900-02-29)\", .DateTime 1900-02-28T00:00:00.000], [.String \"serial 60.5 (1900-02-29 12:00)\", .DateTime 1900-02-28T12:00:00.000], [.String \"1900-03-01\", .DateTime 1900-03-01T00:00:00.000], [.String \"pre-1900, serial -1\", .DateTime 1899-12-29T00:00:00.000], [.String \"pre-1900, serial -36522\", .DateTime 1800-01-01T00:00:00.000], [.String \"1970-01-01\", .DateTime 1970-01-01T00:00:00.000], [.String \"1969-12-31 23:59:59\", .DateTime 1969-12-31T23:59:59.000], [.String \"modern date\", .DateTime 2024-01-15T00:00:00.000], [.String \"modern date, built-in format 14\", .DateTime 2024-01-15T00:00:00.000], [.String \"modern datetime\", .DateTime 2024-01-15T10:30:00.000], [.String \"Sydney repeated hour 2024-04-07 02:30\", .DateTime 2024-04-07T02:30:00.000], [.String \"Sydney skipped hour 2024-10-06 02:30\", .DateTime 2024-10-06T02:30:00.000], [.String \"New York skipped hour 2024-03-10 02:30\", .DateTime 2024-03-10T02:30:00.000], [.String \"New York repeated hour 2024-11-03 01:30\", .DateTime 2024-11-03T01:30:00.000], [.String \"plain number 60\", .Float 60.0]]",
        written: "0x08ad150e2d6babd57a209d1221f5bca9be7bdc8e3d77720e54bb70c309cd1f5c",
    },
    {
        zone: "Australia/Sydney",
        sheet: "[[.String \"case\", .String \"value\"], [.String \"time-only 10:30\", .DateTime 1899-12-30T00:30:00.000], [.String \"time-only 23:59:59\", .DateTime 1899-12-30T13:59:59.000], [.String \"serial 0 (1900-01-00, 1899-12-31)\", .DateTime 1899-12-29T14:00:00.000], [.String \"1900-01-01\", .DateTime 1899-12-30T14:00:00.000], [.String \"1900-01-01 12:00\", .DateTime 1899-12-31T02:00:00.000], [.String \"1900-01-31\", .DateTime 1900-01-29T14:00:00.000], [.String \"1900-02-28\", .DateTime 1900-02-26T14:00:00.000], [.String \"serial 60 (1900-02-29)\", .DateTime 1900-02-27T14:00:00.000], [.String \"serial 60.5 (1900-02-29 12:00)\", .DateTime 1900-02-28T02:00:00.000], [.String \"1900-03-01\", .DateTime 1900-02-28T14:00:00.000], [.String \"pre-1900, serial -1\", .DateTime 1899-12-28T14:00:00.000], [.String \"pre-1900, serial -36522\", .DateTime 1799-12-31T13:56:00.000], [.String \"1970-01-01\", .DateTime 1969-12-31T14:00:00.000], [.String \"1969-12-31 23:59:59\", .DateTime 1969-12-31T13:59:59.000], [.String \"modern date\", .DateTime 2024-01-14T13:00:00.000], [.String \"modern date, built-in format 14\", .DateTime 2024-01-14T13:00:00.000], [.String \"modern datetime\", .DateTime 2024-01-14T23:30:00.000], [.String \"Sydney repeated hour 2024-04-07 02:30\", .DateTime 2024-04-06T15:30:00.000], [.String \"Sydney skipped hour 2024-10-06 02:30\", .DateTime 2024-10-05T16:30:00.000], [.String \"New York skipped hour 2024-03-10 02:30\", .DateTime 2024-03-09T15:30:00.000], [.String \"New York repeated hour 2024-11-03 01:30\", .DateTime 2024-11-02T14:30:00.000], [.String \"plain number 60\", .Float 60.0]]",
        written: "0x6f17be79d56c6fd62f86c2dd4a13962858c22f09abcbe7876a10b3f1a1f126c2",
    },
    {
        zone: "America/New_York",
        sheet: "[[.String \"case\", .String \"value\"], [.String \"time-only 10:30\", .DateTime 1899-12-30T15:30:00.000], [.String \"time-only 23:59:59\", .DateTime 1899-12-31T04:59:59.000], [.String \"serial 0 (1900-01-00, 1899-12-31)\", .DateTime 1899-12-30T05:00:00.000], [.String \"1900-01-01\", .DateTime 1899-12-31T05:00:00.000], [.String \"1900-01-01 12:00\", .DateTime 1899-12-31T17:00:00.000], [.String \"1900-01-31\", .DateTime 1900-01-30T05:00:00.000], [.String \"1900-02-28\", .DateTime 1900-02-27T05:00:00.000], [.String \"serial 60 (1900-02-29)\", .DateTime 1900-02-28T05:00:00.000], [.String \"serial 60.5 (1900-02-29 12:00)\", .DateTime 1900-02-28T17:00:00.000], [.String \"1900-03-01\", .DateTime 1900-03-01T05:00:00.000], [.String \"pre-1900, serial -1\", .DateTime 1899-12-29T05:00:00.000], [.String \"pre-1900, serial -36522\", .DateTime 1800-01-01T04:56:00.000], [.String \"1970-01-01\", .DateTime 1970-01-01T05:00:00.000], [.String \"1969-12-31 23:59:59\", .DateTime 1970-01-01T04:59:59.000], [.String \"modern date\", .DateTime 2024-01-15T05:00:00.000], [.String \"modern date, built-in format 14\", .DateTime 2024-01-15T05:00:00.000], [.String \"modern datetime\", .DateTime 2024-01-15T15:30:00.000], [.String \"Sydney repeated hour 2024-04-07 02:30\", .DateTime 2024-04-07T06:30:00.000], [.String \"Sydney skipped hour 2024-10-06 02:30\", .DateTime 2024-10-06T06:30:00.000], [.String \"New York skipped hour 2024-03-10 02:30\", .DateTime 2024-03-10T06:30:00.000], [.String \"New York repeated hour 2024-11-03 01:30\", .DateTime 2024-11-03T06:30:00.000], [.String \"plain number 60\", .Float 60.0]]",
        written: "0xb879ccb2dba30b9e0d4c583c54288630cd82e091ebe7761cdd011653a527e0ed",
    },
];
