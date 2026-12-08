/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { East, FloatType, IntegerType, OptionType, StringType, StructType, example } from "@elaraai/east";
import { Csv, FileSystem } from "@elaraai/east-node-std";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROWS_PATH = join(tmpdir(), "ex-csv-rows.csv");
const DELIM_PATH = join(tmpdir(), "ex-csv-delim.csv");
const DEFAULTS_PATH = join(tmpdir(), "ex-csv-defaults.csv");
const NO_HEADER_PATH = join(tmpdir(), "ex-csv-no-header.csv");

export const csvReadFile = example({
    keywords: ["csv", "Csv", "open", "more", "next", "close", "stream", "file", "rows", "read"],
    description: "Read a CSV file one typed row at a time, holding one row in memory",
    fn: East.asyncFunction([], IntegerType, ($) => {
        const RowType = StructType({ name: StringType, age: IntegerType });
        const path = $.let(ROWS_PATH);
        $(FileSystem.writeFile(path, "name,age\nAlice,30\nBob,25\n"));
        const handle = $.let(Csv.open(RowType, path));
        const total = $.let(0n);
        $.while(Csv.more(handle), ($) => {
            $.assign(total, total.add(Csv.next(RowType, handle).age));
        });
        $(Csv.close(handle));
        return total;
    }),
    inputs: [],
    returns: 55n,
});

export const csvReadText = example({
    keywords: ["csv", "Csv", "openText", "more", "next", "close", "string", "memory", "payload"],
    description: "Read an in-memory CSV string one row at a time using the same streaming reader",
    fn: East.asyncFunction([], StringType, ($) => {
        const RowType = StructType({ id: IntegerType, label: StringType });
        const handle = $.let(Csv.openText(RowType, "id,label\n1,alpha\n2,beta\n"));
        const first = $.let(Csv.next(RowType, handle).label);
        $(Csv.close(handle));
        return first;
    }),
    inputs: [],
    returns: "alpha",
});

export const csvReadCustomOptions = example({
    keywords: ["csv", "Csv", "open", "delimiter", "nullStrings", "columnMapping", "Option", "OptionType", "trimFields"],
    description: "Stream a semicolon-delimited CSV with column mapping, trimming, and optional null sentinels",
    fn: East.asyncFunction([], IntegerType, ($) => {
        const RowType = StructType({ sku: StringType, note: OptionType(StringType) });
        const path = $.let(DELIM_PATH);
        $(FileSystem.writeFile(path, "Item Code;Comment\n A1 ; urgent \n B2 ; N/A \n C3 ; ok \n"));
        const handle = $.let(Csv.open(RowType, path, {
            delimiter: ";",
            trimFields: true,
            nullStrings: ["N/A"],
            columnMapping: new Map([["Item Code", "sku"], ["Comment", "note"]]),
        }));
        const noted = $.let(0n);
        $.while(Csv.more(handle), ($) => {
            const row = $.let(Csv.next(RowType, handle));
            $.if(row.note.hasTag("some"), ($) => {
                $.assign(noted, noted.add(1n));
            });
        });
        $(Csv.close(handle));
        return noted;
    }),
    inputs: [],
    returns: 2n,
});

export const csvReadDefaultsAndShortRows = example({
    keywords: ["csv", "Csv", "open", "defaults", "skipShortRows", "ragged", "fallback", "dirty"],
    description: "Stream messy CSV data using per-column defaults and skipping short rows",
    fn: East.asyncFunction([], FloatType, ($) => {
        const RowType = StructType({ sku: StringType, qty: FloatType });
        const path = $.let(DEFAULTS_PATH);
        $(FileSystem.writeFile(path, "sku,qty\nA,1.5\nshort-line\nB,n/a\nC,2.5\n"));
        const handle = $.let(Csv.open(RowType, path, {
            skipShortRows: true,
            defaults: new Map([["qty", "0.0"]]),
        }));
        const sum = $.let(0.0);
        $.while(Csv.more(handle), ($) => {
            $.assign(sum, sum.add(Csv.next(RowType, handle).qty));
        });
        $(Csv.close(handle));
        return sum;
    }),
    inputs: [],
    returns: 4.0,
});

export const csvReadWithoutHeader = example({
    keywords: ["csv", "Csv", "open", "hasHeader", "headerless", "positional"],
    description: "Stream a headerless CSV file positionally against the struct field order",
    fn: East.asyncFunction([], IntegerType, ($) => {
        const RowType = StructType({ a: IntegerType, b: IntegerType });
        const path = $.let(NO_HEADER_PATH);
        $(FileSystem.writeFile(path, "10,20\n30,40\n"));
        const handle = $.let(Csv.open(RowType, path, { hasHeader: false }));
        const sum = $.let(0n);
        $.while(Csv.more(handle), ($) => {
            const row = $.let(Csv.next(RowType, handle));
            $.assign(sum, sum.add(row.a).add(row.b));
        });
        $(Csv.close(handle));
        return sum;
    }),
    inputs: [],
    returns: 100n,
});
