/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { describe, test as unitTest } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, BlobType, BooleanType, DateTimeType, DictType, FloatType, IntegerType,
    MatrixType, NeverType, NullType, OptionType, RecursiveType, RefType, SetType, StringType, StructType,
    VariantType, VectorType,
    East, FunctionType, JsonReader, encodeJSONFor, equalFor, jsonSchemaFor, none, ref, some, toEastTypeValue, variant,
    type EastType, type JsonSchemaDraft, type ValueTypeOf,
} from "@elaraai/east";
import { describeEast, Assert, FileSystem, Json, NodePlatform } from "@elaraai/east-node-std";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as ex from "./json.examples.js";

// The files the East-level tests write through the platform, named once here:
// a path is host data, so it is computed outside the East bodies that use it.
const EMPTY_PATH = join(tmpdir(), "json-empty.json");
const MISSING_POINTER_PATH = join(tmpdir(), "json-missing-pointer.json");
const SCALAR_POINTER_PATH = join(tmpdir(), "json-scalar-pointer.json");
const BAD_ROW_PATH = join(tmpdir(), "json-bad-row.json");
const INVALID_UTF8_PATH = join(tmpdir(), "json-invalid-utf8.json");
const SPLIT_UTF8_PATH = join(tmpdir(), "json-split-utf8.json");
const FEFF_STRING_PATH = join(tmpdir(), "json-feff-string.json");
const CLOSED_PATH = join(tmpdir(), "json-closed.json");
const TRAILING_PATH = join(tmpdir(), "json-trailing.json");
const FOLLOWED_PATH = join(tmpdir(), "json-followed.json");
const STREAM_PROBE_PATH = join(tmpdir(), "json-stream-probe.json");

/**
 * The refusals the East-level tests pin, as exact patterns. Built here, once:
 * a pattern is host data, so nothing in an East body computes it.
 */
const REFUSALS = {
    emptyFile: exactly("json_open: the document is empty"),
    emptyText: exactly("json_open_text: expected an array or object to iterate, got end of document"),
    noMember: exactly('json_open: no member "nope"'),
    noElement: exactly("json_open_text: no element 5"),
    badIndex: exactly('json_open_text: expected an array index, got "x"'),
    descendIntoScalar: exactly('json_open_text: /a: cannot descend into a string looking for "b"'),
    badPointer: exactly('json_open_text: a JSON Pointer must be empty or start with "/", got "data"'),
    scalarTarget: exactly("json_open: /data: expected an array or object to iterate, got a string"),
    badRow: exactly('json_next: /1/id: "not-an-integer" is not a 64-bit integer in East JSON\'s form'),
    tooDeep: exactly("json_open_text: document nests deeper than 2048"),
    invalidUtf8: exactly("json_next: /0/v: invalid UTF-8 in string"),
    badMember: exactly('json_next: /b~0~1c: "x" is not a 64-bit integer in East JSON\'s form'),
    notAnEntryType: exactly("json_next: iterating an object needs a Struct with exactly the fields key and value"),
    notAStringKey: exactly("json_next: iterating an object needs a String key"),
    closedMore: exactly("json_more: no open JSON reader for this handle"),
    closedNext: exactly("json_next: no open JSON reader for this handle"),
    closedClose: exactly("json_close: no open JSON reader for this handle"),
    exhausted: exactly("json_next: the reader is exhausted"),
    exhaustedInside: exactly("json_next: /data: the reader is exhausted"),
    badValueTextInt: exactly('json_value_text: /meta/v: "not-an-integer" is not a 64-bit integer in East JSON\'s form'),
    badValueTextMissing: exactly('json_value_text: no member "missing"'),
    trailingProse: exactly('json_value_text: expected end of document, got "a" at byte 12'),
    trailingValue: exactly("json_value_text: expected end of document, got an object at byte 9"),
    trailingBracket: exactly('json_value_text: expected end of document, got "}" at byte 9'),
    trailingInFile: exactly("json_value: expected end of document, got a number at byte 10"),
    emptyArray: exactly('json_next: /0: expected Integer as a quoted decimal string, got "]"'),
    afterEmptyArrayMore: exactly("json_more: expected end of document, got an array at byte 3"),
    afterEmptyArrayNext: exactly("json_next: expected end of document, got an array at byte 3"),
    impossibleCase: exactly("json_value_text: /impossible: Never has no values, so no document satisfies it"),
    badSchemaDraft: exactly('json_schema: unsupported draft "draft-04"; expected "2020-12", "draft-07", or "openapi-3.0"'),
};

/** A regex matching exactly `text`, on every runtime's regex engine. */
function exactly(text: string): RegExp {
    return new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
}

/** Reads a whole document as `type`, for the accept/reject cases. */
function read(type: EastType, text: string): unknown {
    const reader = JsonReader.openValueText(text, "");
    try {
        return reader.readValue(toEastTypeValue(type));
    } finally {
        reader.close();
    }
}

/** Whether the reader accepts `text` as `type`. */
function accepts(type: EastType, text: string): boolean {
    try {
        read(type, text);
        return true;
    } catch {
        return false;
    }
}

const IntStruct = StructType({ v: IntegerType });
const DateStruct = StructType({ v: DateTimeType });
const BlobStruct = StructType({ v: BlobType });
const FloatStruct = StructType({ v: FloatType });
const StringStruct = StructType({ v: StringType });
const BoolStruct = StructType({ v: BooleanType });
const NullStruct = StructType({ v: NullType });
const IntArrayStruct = StructType({ v: ArrayType(IntegerType) });
const StringSetStruct = StructType({ v: SetType(StringType) });
const DictStruct = StructType({ v: DictType(StringType, IntegerType) });
const RefStruct = StructType({ v: RefType(IntegerType) });
const VariantStruct = StructType({ v: VariantType({ ok: IntegerType, err: StringType }) });
const OptionStruct = StructType({ v: OptionType(IntegerType) });
const OptionOptionStruct = StructType({ v: OptionType(OptionType(IntegerType)) });
const OptionNullStruct = StructType({ v: OptionType(NullType) });
const VectorStruct = StructType({ v: VectorType(FloatType) });
const MatrixStruct = StructType({ v: MatrixType(IntegerType) });
const NestedStruct = StructType({ v: StructType({ a: IntegerType }) });
const IdStruct = StructType({ id: IntegerType });
const IntKeyEntry = StructType({ key: IntegerType, value: IntegerType });
/** A type with no JSON form, typed as one the signature accepts, so the BUILD is what refuses it. */
const NO_JSON_FORM = FunctionType([], IntegerType) as unknown as typeof IntegerType;

/**
 * Every payload the published contract excludes, with the exact text each
 * runtime refuses it with.
 *
 * This is ONE corpus, replayed by east-c and east-py through the `describeEast`
 * block below — not three hand-maintained lists that happen to agree. The
 * divergences that hid here (east-c taking an invalid escape, a raw control
 * character, a bad \u, and JSON numbers its own grammar forbids) were invisible
 * precisely because each runtime had its own list. The message is pinned too:
 * an East program that matches on it must get the same answer on every runner.
 * Each document is read as element 0 of an array, so every pointer starts /0.
 */
const REJECTED: [string, EastType, string, string][] = [
    ["Integer as hexadecimal", IntStruct, '{"v":"0x10"}',
        '/0/v: "0x10" is not a 64-bit integer in East JSON\'s form'],
    ["Integer as binary", IntStruct, '{"v":"0b101"}',
        '/0/v: "0b101" is not a 64-bit integer in East JSON\'s form'],
    ["Integer as octal", IntStruct, '{"v":"0o17"}',
        '/0/v: "0o17" is not a 64-bit integer in East JSON\'s form'],
    ["Integer padded with spaces", IntStruct, '{"v":" 7 "}',
        '/0/v: " 7 " is not a 64-bit integer in East JSON\'s form'],
    ["Integer with a leading zero", IntStruct, '{"v":"007"}',
        '/0/v: "007" is not a 64-bit integer in East JSON\'s form'],
    ["Integer with an explicit plus", IntStruct, '{"v":"+7"}',
        '/0/v: "+7" is not a 64-bit integer in East JSON\'s form'],
    ["negative zero", IntStruct, '{"v":"-0"}',
        '/0/v: "-0" is not a 64-bit integer in East JSON\'s form'],
    ["Integer as a JSON number", IntStruct, '{"v":7}',
        "/0/v: expected Integer as a quoted decimal string, got a number"],
    ["Integer past the i64 ceiling", IntStruct, '{"v":"9223372036854775808"}',
        '/0/v: "9223372036854775808" is not a 64-bit integer in East JSON\'s form'],
    ["an unsigned 64-bit id", IntStruct, '{"v":"18446744073709551615"}',
        '/0/v: "18446744073709551615" is not a 64-bit integer in East JSON\'s form'],
    // DateTime: anything but an RFC 3339 date-time, the text the schema's
    // `format: "date-time"` names. The first cases are the invalid ones of the
    // JSON-Schema-Test-Suite's own format corpus (draft2020-12
    // optional/format/date-time.json), so a validator that passes the suite
    // and this reader agree on every one.
    ["DateTime with a Z after its offset", DateStruct, '{"v":"1963-06-19T08:30:06.28123+01:00Z"}',
        '/0/v: "1963-06-19T08:30:06.28123+01:00Z" is not an RFC 3339 date-time'],
    ["DateTime written as a US date", DateStruct, '{"v":"06/19/1963 08:30:06 PST"}',
        '/0/v: "06/19/1963 08:30:06 PST" is not an RFC 3339 date-time'],
    ["DateTime as an ISO 8601 ordinal date", DateStruct, '{"v":"2013-350T01:01:01"}',
        '/0/v: "2013-350T01:01:01" is not an RFC 3339 date-time'],
    ["DateTime with an unpadded month", DateStruct, '{"v":"1963-6-19T08:30:06.283185Z"}',
        '/0/v: "1963-6-19T08:30:06.283185Z" is not an RFC 3339 date-time'],
    ["DateTime with an unpadded day", DateStruct, '{"v":"1963-06-1T08:30:06.283185Z"}',
        '/0/v: "1963-06-1T08:30:06.283185Z" is not an RFC 3339 date-time'],
    ["DateTime with a Bengali digit in its date", DateStruct, '{"v":"1963-06-1৪T00:00:00Z"}',
        '/0/v: "1963-06-1৪T00:00:00Z" is not an RFC 3339 date-time'],
    ["DateTime with a Bengali digit in its time", DateStruct, '{"v":"1963-06-11T0৪:00:00Z"}',
        '/0/v: "1963-06-11T0৪:00:00Z" is not an RFC 3339 date-time'],
    ["DateTime with an extended year", DateStruct, '{"v":"+11963-06-19T08:30:06.283185Z"}',
        '/0/v: "+11963-06-19T08:30:06.283185Z" is not an RFC 3339 date-time'],
    ["DateTime with an hour-only offset", DateStruct, '{"v":"1985-04-12T23:20:50+01"}',
        '/0/v: "1985-04-12T23:20:50+01" is not an RFC 3339 date-time'],
    ["DateTime with a trailing newline", DateStruct, '{"v":"1985-04-12T23:20:50Z\\n"}',
        '/0/v: "1985-04-12T23:20:50Z\\n" is not an RFC 3339 date-time'],
    ["DateTime without seconds", DateStruct, '{"v":"1985-04-12T23:20Z"}',
        '/0/v: "1985-04-12T23:20Z" is not an RFC 3339 date-time'],
    ["DateTime with text after its offset", DateStruct, '{"v":"1985-04-12T23:20:50Ztail"}',
        '/0/v: "1985-04-12T23:20:50Ztail" is not an RFC 3339 date-time'],
    ["DateTime past a leap second", DateStruct, '{"v":"1998-12-31T23:59:61Z"}',
        '/0/v: "1998-12-31T23:59:61Z" is not an RFC 3339 date-time'],
    ["a leap second on the wrong minute", DateStruct, '{"v":"1998-12-31T23:58:60Z"}',
        '/0/v: "1998-12-31T23:58:60Z" is not an RFC 3339 date-time'],
    ["a leap second on the wrong hour", DateStruct, '{"v":"1998-12-31T22:59:60Z"}',
        '/0/v: "1998-12-31T22:59:60Z" is not an RFC 3339 date-time'],
    ["DateTime with offset hour 24", DateStruct, '{"v":"1990-12-31T15:59:59-24:00"}',
        '/0/v: "1990-12-31T15:59:59-24:00" is not an RFC 3339 date-time'],
    ["DateTime at hour 24", DateStruct, '{"v":"1990-12-31T24:00:00Z"}',
        '/0/v: "1990-12-31T24:00:00Z" is not an RFC 3339 date-time'],
    ["DateTime at minute 60", DateStruct, '{"v":"1990-12-31T15:60:00Z"}',
        '/0/v: "1990-12-31T15:60:00Z" is not an RFC 3339 date-time'],
    ["DateTime with offset minute 60", DateStruct, '{"v":"1990-12-31T10:00:00+10:60"}',
        '/0/v: "1990-12-31T10:00:00+10:60" is not an RFC 3339 date-time'],
    ["a leap second at hour 24", DateStruct, '{"v":"2016-12-31T24:59:60+01:00"}',
        '/0/v: "2016-12-31T24:59:60+01:00" is not an RFC 3339 date-time'],
    ["DateTime at minute 60 beside an offset", DateStruct, '{"v":"1985-04-12T23:60:00+00:01"}',
        '/0/v: "1985-04-12T23:60:00+00:01" is not an RFC 3339 date-time'],
    ["a day February 1990 does not have, beside an offset", DateStruct, '{"v":"1990-02-31T15:59:59.123-08:00"}',
        '/0/v: "1990-02-31T15:59:59.123-08:00" is not a real date'],
    ["February 30 in a leap year", DateStruct, '{"v":"2020-02-30T00:00:00Z"}',
        '/0/v: "2020-02-30T00:00:00Z" is not a real date'],
    ["February 29 in 2021", DateStruct, '{"v":"2021-02-29T00:00:00Z"}',
        '/0/v: "2021-02-29T00:00:00Z" is not a real date'],
    ["February 29 in the century year 0100", DateStruct, '{"v":"0100-02-29T00:00:00Z"}',
        '/0/v: "0100-02-29T00:00:00Z" is not a real date'],
    ["February 29 in the century year 2100", DateStruct, '{"v":"2100-02-29T00:00:00Z"}',
        '/0/v: "2100-02-29T00:00:00Z" is not a real date'],
    // ...and East's own: RFC 3339 has no space for the T, no empty fraction,
    // no surrounding space, no missing offset and no colon-less one.
    ["DateTime with a space for the T", DateStruct, '{"v":"2022-06-29 13:43:00Z"}',
        '/0/v: "2022-06-29 13:43:00Z" is not an RFC 3339 date-time'],
    ["DateTime with an empty fraction", DateStruct, '{"v":"2022-06-29T13:43:00.Z"}',
        '/0/v: "2022-06-29T13:43:00.Z" is not an RFC 3339 date-time'],
    ["DateTime with leading spaces", DateStruct, '{"v":"  2022-06-29T13:43:00.123Z"}',
        '/0/v: "  2022-06-29T13:43:00.123Z" is not an RFC 3339 date-time'],
    ["DateTime without an offset", DateStruct, '{"v":"2022-06-29T13:43:00.123"}',
        '/0/v: "2022-06-29T13:43:00.123" is not an RFC 3339 date-time'],
    ["DateTime with a colon-less offset", DateStruct, '{"v":"2022-06-29T13:43:00+0530"}',
        '/0/v: "2022-06-29T13:43:00+0530" is not an RFC 3339 date-time'],
    ["DateTime in month 13", DateStruct, '{"v":"2022-13-29T13:43:00.123+00:00"}',
        '/0/v: "2022-13-29T13:43:00.123+00:00" is not an RFC 3339 date-time'],
    ["a day February does not have", DateStruct, '{"v":"2026-02-30T00:00:00.000+00:00"}',
        '/0/v: "2026-02-30T00:00:00.000+00:00" is not a real date'],
    ["a day April does not have", DateStruct, '{"v":"2026-04-31T00:00:00.000+00:00"}',
        '/0/v: "2026-04-31T00:00:00.000+00:00" is not a real date'],
    ["February 29 in a common year", DateStruct, '{"v":"2025-02-29T00:00:00.000+00:00"}',
        '/0/v: "2025-02-29T00:00:00.000+00:00" is not a real date'],
    // The instants outside years 0001-9999, which python cannot hold: written
    // there, or carried there by an offset or a leap second.
    ["year zero", DateStruct, '{"v":"0000-01-01T00:00:00.000+00:00"}',
        '/0/v: "0000-01-01T00:00:00.000+00:00" is outside DateTime\'s range, 0001-01-01T00:00:00.000Z to 9999-12-31T23:59:59.999Z'],
    ["an offset that lands in year zero", DateStruct, '{"v":"0001-01-01T00:00:00+00:01"}',
        '/0/v: "0001-01-01T00:00:00+00:01" is outside DateTime\'s range, 0001-01-01T00:00:00.000Z to 9999-12-31T23:59:59.999Z'],
    ["an offset that lands in year 10000", DateStruct, '{"v":"9999-12-31T23:59:59-00:01"}',
        '/0/v: "9999-12-31T23:59:59-00:01" is outside DateTime\'s range, 0001-01-01T00:00:00.000Z to 9999-12-31T23:59:59.999Z'],
    ["a leap second at the end of year 9999", DateStruct, '{"v":"9999-12-31T23:59:60Z"}',
        '/0/v: "9999-12-31T23:59:60Z" is outside DateTime\'s range, 0001-01-01T00:00:00.000Z to 9999-12-31T23:59:59.999Z'],
    ["DateTime as a number", DateStruct, '{"v":0}',
        "/0/v: expected DateTime as a string, got a number"],
    ["Blob in uppercase hex", BlobStruct, '{"v":"0xDEADBEEF"}',
        '/0/v: "0xDEADBEEF" is not East JSON\'s 0x-prefixed lowercase hex form'],
    ["Blob with an odd digit count", BlobStruct, '{"v":"0x123"}',
        '/0/v: "0x123" is not East JSON\'s 0x-prefixed lowercase hex form'],
    ["Blob without the 0x prefix", BlobStruct, '{"v":"deadbeef"}',
        '/0/v: "deadbeef" is not East JSON\'s 0x-prefixed lowercase hex form'],
    ["Blob as an array", BlobStruct, '{"v":[0,1]}',
        "/0/v: expected Blob as a string, got an array"],
    ["a String as a number", StringStruct, '{"v":1}',
        "/0/v: expected a String, got a number"],
    ["a Boolean as a string", BoolStruct, '{"v":"true"}',
        "/0/v: expected a boolean, got a string"],
    ["Null as an array", NullStruct, '{"v":[]}',
        "/0/v: expected null, got an array"],
    ["a Float as a boolean", FloatStruct, '{"v":true}',
        "/0/v: expected a Float, got a boolean"],
    ["a Float spelling that is not one of the specials", FloatStruct, '{"v":"nan"}',
        '/0/v: "nan" is not one of the non-finite float spellings'],
    ["an unmodelled field", IntStruct, '{"v":"1","extra":1}',
        '/0: unexpected field "extra"'],
    ["a missing field", IntStruct, "{}",
        '/0: missing field "v"'],
    ["a duplicated field", IntStruct, '{"v":"1","v":"2"}',
        '/0: duplicate field "v"'],
    ["a Struct that is not an object", NestedStruct, '{"v":"1"}',
        "/0/v: expected an object, got a string"],
    ["a field name that is not a string", IntStruct, '{v:"1"}',
        '/0: expected a field name, got "v"'],
    ["a field without its colon", IntStruct, '{"v" "1"}',
        '/0: expected ":" after a field name, got a string'],
    // JSON's own rules about strings, which the lenient decoder waved through.
    ["an escape JSON does not define", StringStruct, '{"v":"a\\qb"}',
        '/0/v: invalid escape "\\q"'],
    ["a raw control character in a string", StringStruct, '{"v":"ab"}',
        "/0/v: unescaped control character U+0001 in string"],
    ["a \\u escape that is not hex", StringStruct, '{"v":"\\uzzzz"}',
        '/0/v: invalid \\u escape "\\uzzzz"'],
    ["an unterminated string", StringStruct, '{"v":"abc',
        "/0/v: unexpected end of document"],
    // ...and about numbers.
    ["a Float with a leading zero", FloatStruct, '{"v":007}',
        '/0: expected "," or "}" in object'],
    ["a Float that is a bare minus", FloatStruct, '{"v":-}',
        '/0/v: expected a digit after "-"'],
    ["a Float with an empty exponent", FloatStruct, '{"v":1e}',
        "/0/v: expected a digit in the exponent"],
    ["a Float with an empty fraction", FloatStruct, '{"v":1.}',
        "/0/v: expected a digit after the decimal point"],
    // Collections.
    ["an Array that is not an array", IntArrayStruct, '{"v":{}}',
        "/0/v: expected an array, got an object"],
    ["an Array missing a separator", IntArrayStruct, '{"v":["1" "2"]}',
        '/0/v: expected "," or "]" in array'],
    ["a Set with a repeated element", StringSetStruct, '{"v":["a","b","a"]}',
        "/0/v/2: duplicate element in Set"],
    ["a Dict entry that is not an object", DictStruct, '{"v":[1]}',
        "/0/v/0: expected an object, got a number"],
    ["an empty Dict entry", DictStruct, '{"v":[{}]}',
        "/0/v/0: a Dict entry needs key and value"],
    ["a Dict entry missing its value", DictStruct, '{"v":[{"key":"a"}]}',
        "/0/v/0: a Dict entry needs both key and value"],
    ["a Dict entry with an extra field", DictStruct, '{"v":[{"key":"a","value":"1","x":1}]}',
        '/0/v/0: unexpected field "x" in Dict entry'],
    ["a Dict entry with two keys", DictStruct, '{"v":[{"key":"a","key":"b","value":"1"}]}',
        '/0/v/0: duplicate "key" in Dict entry'],
    ["a Dict with two entries for one key", DictStruct, '{"v":[{"key":"a","value":"1"},{"key":"a","value":"2"}]}',
        "/0/v/1: duplicate key in Dict"],
    ["a Ref holding two elements", RefStruct, '{"v":["1","2"]}',
        "/0/v: expected a Ref to hold exactly one element"],
    ["a Ref holding nothing", RefStruct, '{"v":[]}',
        "/0/v: expected a Ref to hold exactly one element"],
    ["a Ref written as the encoder's alias", RefStruct, '{"v":{"$ref":"1#"}}',
        "/0/v: expected a Ref as a one-element array, got an object"],
    ["a Vector element that is not a Float", VectorStruct, '{"v":["1"]}',
        '/0/v/0: "1" is not one of the non-finite float spellings'],
    ["a Matrix row that is not an array", MatrixStruct, '{"v":["1"]}',
        "/0/v/0: expected an array, got a string"],
    ["a ragged Matrix", MatrixStruct, '{"v":[["1","2"],["3"]]}',
        "/0/v: Matrix row 1 has 1 columns, expected 2"],
    // Variants.
    ["an unknown variant case", VariantStruct, '{"v":{"type":"maybe","value":"1"}}',
        '/0/v: unknown variant case "maybe"'],
    ["a Variant whose payload precedes its tag", VariantStruct, '{"v":{"value":"1","type":"ok"}}',
        '/0/v: a Variant must carry "type" before "value"'],
    ["an empty Variant", VariantStruct, '{"v":{}}',
        "/0/v: a Variant needs type and value"],
    ["a Variant without its payload", VariantStruct, '{"v":{"type":"ok"}}',
        "/0/v: a Variant needs both type and value"],
    ["a Variant with an extra field", VariantStruct, '{"v":{"type":"ok","value":"1","extra":1}}',
        '/0/v: unexpected field "extra" in Variant'],
    ["a Variant with two tags", VariantStruct, '{"v":{"type":"ok","type":"err","value":"1"}}',
        '/0/v: duplicate "type" in Variant'],
    ["a Variant whose tag is not a string", VariantStruct, '{"v":{"type":1,"value":"1"}}',
        "/0/v: expected a variant case name, got a number"],
    ["a Variant payload of the wrong form", VariantStruct, '{"v":{"type":"ok","value":"x"}}',
        '/0/v/ok: "x" is not a 64-bit integer in East JSON\'s form'],
    // Options: null or the payload where the payload cannot itself be null, so
    // the tagged object is refused as the payload it is not, by the payload's
    // own words; tagged where the payload can be null, so a bare null is
    // refused as the object it is not.
    ["a tagged none under a flat Option", OptionStruct, '{"v":{"type":"none","value":null}}',
        "/0/v: expected Integer as a quoted decimal string, got an object"],
    ["a tagged some under a flat Option", OptionStruct, '{"v":{"type":"some","value":"1"}}',
        "/0/v: expected Integer as a quoted decimal string, got an object"],
    ["a flat Option payload of the wrong form", OptionStruct, '{"v":"x"}',
        '/0/v: "x" is not a 64-bit integer in East JSON\'s form'],
    ["a bare null under an Option of an Option", OptionOptionStruct, '{"v":null}',
        "/0/v: expected an object, got null"],
    ["a flat payload under an Option of an Option", OptionOptionStruct, '{"v":"1"}',
        "/0/v: expected an object, got a string"],
    ["a bare null under an Option of Null", OptionNullStruct, '{"v":null}',
        "/0/v: expected an object, got null"],
];

/** Documents whose fault lies before the pointer target, on the skipped path. */
const REJECTED_ON_OPEN: [string, string, string][] = [
    ["a missing element in a skipped array", '{"junk":[1,,2],"data":[]}', 'unexpected character ","'],
    ["a misspelt literal in a skipped value", '{"junk":trux,"data":[]}', "expected true"],
    ["an undefined escape in a skipped string", '{"junk":"a\\qb","data":[]}', 'invalid escape "\\q"'],
    ["a skipped object missing its colon", '{"junk":{"a" 1},"data":[]}', 'expected ":" after a field name, got a number'],
    ["a skipped number with an empty exponent", '{"junk":[1e],"data":[]}', "expected a digit in the exponent"],
    ["a skipped array missing a separator", '{"junk":[1 2],"data":[]}', 'expected "," or "]" in array'],
    ["a skipped object with an unquoted key", '{"junk":{a:1},"data":[]}', 'expected a field name, got "a"'],
];

/**
 * Nesting of mixed bracket kinds past the limit: every value counts as one
 * level, an object and an array alike, on every runtime.
 */
const DEEP_MIXED = "{\"a\":[".repeat(1500) + "1" + "]}".repeat(1500);
const DEEP_MIXED_DOC = `{"junk":${DEEP_MIXED},"data":[]}`;

const IntEntry = StructType({ key: StringType, value: IntegerType });

/**
 * Whole documents of one element with something after them, and what a reader
 * that goes through the document says of it, once the element is read.
 */
const FOLLOWED: [string, EastType, string, string][] = [
    ["a second document after an array", IdStruct, '[{"id":"1"}]\n[{"id":"2"}]',
        "expected end of document, got an array at byte 13"],
    ["words after an array", IdStruct, '[{"id":"1"}] and so on',
        'expected end of document, got "a" at byte 13'],
    ["a stray bracket after an array", IdStruct, '[{"id":"1"}]]',
        'expected end of document, got "]" at byte 12'],
    ["a second document after an object", IntEntry, '{"a":"1"}{"b":"2"}',
        "expected end of document, got an object at byte 9"],
    ["words after an object", IntEntry, '{"a":"1"} true and so on',
        "expected end of document, got a boolean at byte 10"],
    ["a stray bracket after an object", IntEntry, '{"a":"1"} }',
        'expected end of document, got "}" at byte 10'],
];

/** Every order in which `more` (true) and `next` (false) can be asked four times. */
const FOUR_CALLS: boolean[][] = Array.from({ length: 16 }, (_, order) =>
    [0, 1, 2, 3].map(call => ((order >> call) & 1) === 0));

/** Every payload the published contract includes, read as element 0 of an array. */
const ACCEPTED: [EastType, string][] = [
    [IntStruct, '{"v":"0"}'],
    [IntStruct, '{"v":"-9223372036854775808"}'],
    [IntStruct, '{"v":"9223372036854775807"}'],
    [DateStruct, '{"v":"2024-02-29T00:00:00.000+00:00"}'],
    [DateStruct, '{"v":"0001-01-01T00:00:00.000+00:00"}'],
    [DateStruct, '{"v":"9999-12-31T23:59:59.999+00:00"}'],
    [BlobStruct, '{"v":"0x"}'],
    [BlobStruct, '{"v":"0x00ff"}'],
    [FloatStruct, '{"v":0}'],
    [FloatStruct, '{"v":-1.5e10}'],
    [FloatStruct, '{"v":"NaN"}'],
    [StringStruct, '{"v":"a\\u0041b"}'],
    [BoolStruct, '{"v":false}'],
    [NullStruct, '{"v":null}'],
    [IntArrayStruct, '{"v":[]}'],
    [IntArrayStruct, '{"v":["1","2"]}'],
    [StringSetStruct, '{"v":["b","a"]}'],
    [DictStruct, '{"v":[{"value":"1","key":"a"}]}'],
    [RefStruct, '{"v":["7"]}'],
    [VariantStruct, '{"v":{"type":"err","value":"bad"}}'],
    // An Option is null or its payload where the payload cannot be null, and
    // tagged where it can.
    [OptionStruct, '{"v":null}'],
    [OptionStruct, '{"v":"1"}'],
    [OptionOptionStruct, '{"v":{"type":"none","value":null}}'],
    [OptionOptionStruct, '{"v":{"type":"some","value":null}}'],
    [OptionOptionStruct, '{"v":{"type":"some","value":"1"}}'],
    [OptionNullStruct, '{"v":{"type":"some","value":null}}'],
    [VectorStruct, '{"v":[1.5,"NaN","-Infinity",2]}'],
    [MatrixStruct, '{"v":[["1","2"],["3","4"]]}'],
    [MatrixStruct, '{"v":[]}'],
    [MatrixStruct, '{"v":[[]]}'],
    [NestedStruct, '{"v":{"a":"1"}}'],
    // Pretty-printed input is JSON too.
    [IntStruct, '{\n\t"v" : "1"\n}'],
];

/**
 * RFC 3339 date-times and the UTC instant each one is. The valid cases of the
 * JSON-Schema-Test-Suite's `format: "date-time"` corpus come first — a leap
 * second reading as the Unix time its fields add up to, digits past the
 * millisecond dropped — then East's own: the encoder's form, the offsets, the
 * range's two ends, and a lowercase `t` read at its time rather than at
 * midnight.
 */
const DATETIMES_READ: [string, Date][] = [
    ["1963-06-19T08:30:06.283185Z", new Date("1963-06-19T08:30:06.283Z")],
    ["1963-06-19T08:30:06Z", new Date("1963-06-19T08:30:06.000Z")],
    ["1937-01-01T12:00:27.87+00:20", new Date("1937-01-01T11:40:27.870Z")],
    ["1990-12-31T15:59:50.123-08:00", new Date("1990-12-31T23:59:50.123Z")],
    ["1998-12-31T23:59:60Z", new Date("1999-01-01T00:00:00.000Z")],
    ["1998-12-31T15:59:60.123-08:00", new Date("1999-01-01T00:00:00.123Z")],
    ["1963-06-19t08:30:06.283185z", new Date("1963-06-19T08:30:06.283Z")],
    ["1985-04-12T00:59:59.999999999999999Z", new Date("1985-04-12T00:59:59.999Z")],
    ["2021-02-28T00:00:00Z", new Date("2021-02-28T00:00:00.000Z")],
    ["2020-02-29T00:00:00Z", new Date("2020-02-29T00:00:00.000Z")],
    ["0400-02-29T00:00:00Z", new Date("0400-02-29T00:00:00.000Z")],
    ["2022-06-29T13:43:00.123+00:00", new Date("2022-06-29T13:43:00.123Z")],
    ["2022-06-29T13:43:00.5Z", new Date("2022-06-29T13:43:00.500Z")],
    ["2022-06-29T13:43:00.123-00:00", new Date("2022-06-29T13:43:00.123Z")],
    ["2022-06-29T18:43:00.123+05:00", new Date("2022-06-29T13:43:00.123Z")],
    ["2000-01-01T00:30:00+01:00", new Date("1999-12-31T23:30:00.000Z")],
    ["2000-01-01T00:00:00+23:59", new Date("1999-12-31T00:01:00.000Z")],
    ["1969-12-31T23:59:59.9999Z", new Date("1969-12-31T23:59:59.999Z")],
    ["0001-01-01T00:00:00Z", new Date("0001-01-01T00:00:00.000Z")],
    ["9999-12-31T23:59:59.999999Z", new Date("9999-12-31T23:59:59.999Z")],
    ["2022-06-29t13:43:00.123z", new Date("2022-06-29T13:43:00.123Z")],
];

const LinkedListType = RecursiveType(self => VariantType({
    nil: NullType,
    cons: StructType({ head: IntegerType, tail: self }),
}));

/** The ordinary linked list: an Option of the struct itself, flat at every depth. */
const ChainType = RecursiveType(self => StructType({ head: IntegerType, next: OptionType(self) }));

/** Every type the reader constructs, for the round trip replayed on each runtime. */
const RoundTripType = StructType({
    id: IntegerType, name: StringType, at: DateTimeType, ratio: FloatType,
    ok: BooleanType, note: OptionType(StringType), tags: SetType(StringType),
    meta: DictType(StringType, IntegerType), raw: BlobType,
    vec: VectorType(FloatType), cell: RefType(IntegerType),
    list: LinkedListType, grid: ArrayType(ArrayType(IntegerType)), nothing: NullType,
    // Every form an Option takes: flat, tagged over a payload that can be
    // null, flat inside a collection, and flat through a recursive wrapper.
    maybe: OptionType(OptionType(IntegerType)), unit: OptionType(NullType),
    flags: ArrayType(OptionType(BooleanType)), chain: ChainType,
});

describeEast("Json platform functions", (test) => {
    Assert.examples(test, {
        jsonReadArray: ex.jsonReadArray,
        jsonReadPointer: ex.jsonReadPointer,
        jsonValueEnvelope: ex.jsonValueEnvelope,
        jsonReadText: ex.jsonReadText,
        jsonReadObjectAsEntries: ex.jsonReadObjectAsEntries,
        jsonReadOptional: ex.jsonReadOptional,
        jsonReadTimestamps: ex.jsonReadTimestamps,
        jsonValueText: ex.jsonValueText,
        jsonSchema: ex.jsonSchema,
    });

    test("open of a missing path throws", $ => {
        // The detail is the host's own — three runtimes, three spellings, as
        // for the FileSystem family — so only the prefix is pinned.
        $(Assert.throws(Json.open("/definitely/does/not/exist-679.json", ""), /^json_open: /));
    });

    test("an empty document is refused by name", $ => {
        const path = $.let(EMPTY_PATH);
        $(FileSystem.writeFile(path, ""));
        $(Assert.throws(Json.open(path, ""), REFUSALS.emptyFile));
        $(Assert.throws(Json.openText("", ""), REFUSALS.emptyText));
    });

    test("a pointer that does not resolve throws, naming the member", $ => {
        const path = $.let(MISSING_POINTER_PATH);
        $(FileSystem.writeFile(path, '{"data":[]}'));
        $(Assert.throws(Json.open(path, "/nope"), REFUSALS.noMember));
        $(Assert.throws(Json.openText("[[1],[2]]", "/5"), REFUSALS.noElement));
        $(Assert.throws(Json.openText("[[1],[2]]", "/x"), REFUSALS.badIndex));
        $(Assert.throws(Json.openText('{"a":"s"}', "/a/b"), REFUSALS.descendIntoScalar));
        $(Assert.throws(Json.openText("[]", "data"), REFUSALS.badPointer));
    });

    test("pointing at a scalar rather than a container throws", $ => {
        const path = $.let(SCALAR_POINTER_PATH);
        $(FileSystem.writeFile(path, '{"data":"not a container"}'));
        $(Assert.throws(Json.open(path, "/data"), REFUSALS.scalarTarget));
    });

    test("a row that violates the contract throws, naming its pointer", $ => {
        const path = $.let(BAD_ROW_PATH);
        $(FileSystem.writeFile(path, '[{"id":"1"},{"id":"not-an-integer"}]'));
        const handle = $.let(Json.open(path, ""));
        $(Json.next(IdStruct, handle));
        $(Assert.throws(Json.next(IdStruct, handle), REFUSALS.badRow));
        $(Json.close(handle));
    });

    // One compliance test per excluded payload, so a divergence names its case
    // on every runtime. The document and the pattern are host data, built here.
    for (const [name, type, text, message] of REJECTED) {
        const doc = `[${text}]`;
        const pattern = exactly(`json_next: ${message}`);
        test(`refuses ${name}, with the same text on every runtime`, $ => {
            const handle = $.let(Json.openText(doc, ""));
            $(Assert.throws(Json.next(type, handle), pattern));
            $(Json.close(handle));
        });
    }

    // Navigating past junk is not reading it, but it is still JSON: a fault
    // before the pointer target is refused at open, and refused alike.
    for (const [name, text, message] of REJECTED_ON_OPEN) {
        const pattern = exactly(`json_open_text: ${message}`);
        test(`holds ${name} to the grammar, with the same text on every runtime`, $ => {
            $(Assert.throws(Json.openText(text, "/data"), pattern));
        });
    }

    test("holds a skipped value to the nesting bound, with the same text on every runtime", $ => {
        $(Assert.throws(Json.openText(DEEP_MIXED_DOC, "/data"), REFUSALS.tooDeep));
    });

    test("refuses invalid UTF-8 in a string on every runtime", $ => {
        // Bytes, not text: an East String cannot carry them, so they arrive
        // through a file. Node used to repair them to U+FFFD, east-c to pass
        // them through — a document that read as different values per runtime.
        const path = $.let(INVALID_UTF8_PATH);
        $(FileSystem.writeFileBytes(path, new Uint8Array([
            0x5b, 0x7b, 0x22, 0x76, 0x22, 0x3a, 0x22, 0x61, 0xff, 0x62, 0x22, 0x7d, 0x5d, // [{"v":"a<ff>b"}]
        ])));
        const handle = $.let(Json.open(path, ""));
        $(Assert.throws(Json.next(StringStruct, handle), REFUSALS.invalidUtf8));
        $(Json.close(handle));
        // ...whereas a well-formed multi-byte character, escaped or raw, reads.
        const text = $.let(Json.openText('[{"v":"\\u00e9\\ud83d\\ude00é😀"}]', ""));
        $(Assert.equal(Json.next(StringStruct, text).v, "é😀é😀"));
        $(Json.close(text));
    });

    test("reads half of a character as U+FFFD on every runtime", $ => {
        for (const [text, value] of [
            ["\\ud83d", "\ufffd"], ["a\\ude00b", "a\ufffdb"], ["\\ud83dx\\ude00", "\ufffdx\ufffd"],
            ["\\ude00\\ud83d", "\ufffd\ufffd"], ["\\ud83d\\ud83d\\ude00", "\ufffd\u{1F600}"],
        ] as [string, string][]) {
            const handle = $.let(Json.openText(`[{"v":"${text}"},{"v":"after"}]`, ""));
            $(Assert.equal(Json.next(StringStruct, handle).v, value));
            $(Assert.equal(Json.next(StringStruct, handle).v, "after"));
            $(Json.close(handle));
        }
    });

    test("refuses a split UTF-8 sequence interrupted by ASCII (0xC2 'a' 0x80) on every runtime", $ => {
        const path = $.let(SPLIT_UTF8_PATH);
        $(FileSystem.writeFileBytes(path, new Uint8Array([
            0x5b, 0x7b, 0x22, 0x76, 0x22, 0x3a, 0x22, 0xc2, 0x61, 0x80, 0x22, 0x7d, 0x5d, // [{"v":"\xc2a\x80"}]
        ])));
        const handle = $.let(Json.open(path, ""));
        $(Assert.throws(Json.next(StringStruct, handle), REFUSALS.invalidUtf8));
        $(Json.close(handle));
    });

    test("preserves U+FEFF inside JSON strings on every runtime", $ => {
        const path = $.let(FEFF_STRING_PATH);
        $(FileSystem.writeFileBytes(path, new Uint8Array([
            0x5b, 0x7b, 0x22, 0x76, 0x22, 0x3a, 0x22, 0xef, 0xbb, 0xbf, 0x68, 0x69, 0x22, 0x7d, 0x5d,
        ])));
        const handle = $.let(Json.open(path, ""));
        $(Assert.equal(Json.next(StringStruct, handle).v, "\uFEFFhi"));
        $(Json.close(handle));
    });

    // One compliance test per included payload, on every runtime.
    for (const [i, [type, text]] of ACCEPTED.entries()) {
        const doc = `[ ${text} ]`;
        test(`accepts what the contract includes, case ${i}: ${text.replace(/\s+/g, " ")}`, $ => {
            const handle = $.let(Json.openText(doc, ""));
            $(Json.next(type, handle));
            $(Assert.equal(Json.more(handle), false));
            $(Json.close(handle));
        });
    }

    // One compliance test per RFC 3339 date-time, pinning the instant it reads
    // as, so a runtime that reads the text at a different time fails by name.
    for (const [text, want] of DATETIMES_READ) {
        const doc = JSON.stringify([{ v: text }]);
        test(`reads the RFC 3339 date-time ${text} as ${want.toISOString()}, on every runtime`, $ => {
            const handle = $.let(Json.openText(doc, ""));
            $(Assert.equal(Json.next(DateStruct, handle).v, want));
            $(Json.close(handle));
        });
    }

    test("everything the encoder emits reads back equal, on every runtime", $ => {
        // The other half of the invariant, for every type the reader
        // constructs — Vector, Ref and a recursive type included (a Matrix has
        // no literal, so it gets its own case): what this runtime's printJson
        // writes, its reader reads back as the same value.
        const rows = $.const([
            {
                id: 0n, name: "a", at: new Date(0), ratio: 1.5, ok: true, note: none,
                tags: new Set(["x", "y"]), meta: new Map([["k", 1n]]), raw: new Uint8Array([1, 255]),
                vec: new Float64Array([0.5, -2, 1e21]),
                cell: ref(7n), list: variant("cons", { head: 1n, tail: variant("cons", { head: 2n, tail: variant("nil", null) }) }),
                grid: [[1n], []], nothing: null,
                maybe: some(none), unit: some(null), flags: [none, some(true)],
                chain: { head: 1n, next: some({ head: 2n, next: none }) },
            },
            {
                id: 9223372036854775807n, name: "é中\"\\\n\t", at: new Date("2026-02-28T23:59:59.999Z"),
                ratio: -0, ok: false, note: some("hi"), tags: new Set<string>(), meta: new Map<string, bigint>(),
                raw: new Uint8Array([]), vec: new Float64Array([]),
                cell: ref(-1n), list: variant("nil", null), grid: [], nothing: null,
                maybe: none, unit: none, flags: [], chain: { head: 0n, next: none },
            },
            {
                id: -1n, name: "", at: new Date(0), ratio: 0, ok: true, note: some(""),
                tags: new Set<string>(), meta: new Map<string, bigint>(), raw: new Uint8Array([0]),
                vec: new Float64Array([]), cell: ref(0n), list: variant("nil", null), grid: [], nothing: null,
                maybe: some(some(3n)), unit: none, flags: [some(false)], chain: { head: 3n, next: none },
            },
        ], ArrayType(RoundTripType));
        const text = $.let(East.String.printJson(rows));
        const reader = $.let(Json.openText(text, ""));
        const back = $.let([], ArrayType(RoundTripType));
        $.while(Json.more(reader), $ => {
            $(back.pushLast(Json.next(RoundTripType, reader)));
        });
        $(Json.close(reader));
        $(Assert.equal(back, rows));
    });

    test("a Matrix prints and reads back equal, on every runtime", $ => {
        const rows = $.let([], ArrayType(VectorType(IntegerType)));
        $(rows.pushLast(East.Vector.fromArray(East.value([1n, -2n], ArrayType(IntegerType)))));
        $(rows.pushLast(East.Vector.fromArray(East.value([3n, 9223372036854775807n], ArrayType(IntegerType)))));
        const mats = $.let([], ArrayType(MatrixType(IntegerType)));
        $(mats.pushLast(East.Matrix.fromRows(rows)));
        const text = $.let(East.String.printJson(mats));
        const reader = $.let(Json.openText(text, ""));
        const back = $.let([], ArrayType(MatrixType(IntegerType)));
        $.while(Json.more(reader), $ => {
            $(back.pushLast(Json.next(MatrixType(IntegerType), reader)));
        });
        $(Json.close(reader));
        $(Assert.equal(back, mats));
    });

    test("iterates an object as key and value in either field order, naming a bad member by name", $ => {
        // The two fields may be declared in either order — the struct is built
        // in the type's own order on every runtime — and an error inside a
        // member is located by its name, as RFC 6901 addresses an object.
        const KeyFirst = StructType({ key: StringType, value: IntegerType });
        const ValueFirst = StructType({ value: IntegerType, key: StringType });
        const a = $.let(Json.openText('{"a":"1","b":"2"}', ""));
        $(Assert.equal(Json.next(KeyFirst, a), { key: "a", value: 1n }));
        $(Assert.equal(Json.next(KeyFirst, a), { key: "b", value: 2n }));
        $(Json.close(a));
        const b = $.let(Json.openText('{"a":"1","b":"2"}', ""));
        $(Assert.equal(Json.next(ValueFirst, b), { value: 1n, key: "a" }));
        $(Assert.equal(Json.next(ValueFirst, b), { value: 2n, key: "b" }));
        $(Json.close(b));
        const bad = $.let(Json.openText('{"a":"1","b~/c":"x"}', ""));
        $(Json.next(KeyFirst, bad));
        $(Assert.throws(Json.next(KeyFirst, bad), REFUSALS.badMember));
        $(Json.close(bad));
    });

    test("iterating an object with the wrong row type is refused at the container", $ => {
        const handle = $.let(Json.openText('{"a":"1"}', ""));
        $(Assert.throws(Json.next(IntegerType, handle), REFUSALS.notAnEntryType));
        $(Assert.throws(Json.next(IntKeyEntry, handle), REFUSALS.notAStringKey));
        $(Json.close(handle));
    });

    test("a handle cannot be used after it is closed", $ => {
        const path = $.let(CLOSED_PATH);
        $(FileSystem.writeFile(path, "[]"));
        const handle = $.let(Json.open(path, ""));
        $(Json.close(handle));
        $(Assert.throws(Json.more(handle), REFUSALS.closedMore));
        $(Assert.throws(Json.next(IntStruct, handle), REFUSALS.closedNext));
        $(Assert.throws(Json.close(handle), REFUSALS.closedClose));
    });

    test("reading past the end is refused, and the reader stays closed", $ => {
        const handle = $.let(Json.openText('[{"v":"1"}]', ""));
        $(Json.next(IntStruct, handle));
        $(Assert.throws(Json.next(IntStruct, handle), REFUSALS.exhausted));
        $(Assert.equal(Json.more(handle), false));
        $(Json.close(handle));
    });

    test("Json.valueText reads a whole value or pointer subtree and round-trips every East type, on every runtime", $ => {
        const sample = $.const({
            id: -42n, name: "é中\"\\\n\t", at: new Date("2026-06-15T12:30:00.123Z"), ratio: 1.5,
            ok: true, note: some("hello"), tags: new Set(["a", "b"]),
            meta: new Map([["k", 9n]]), raw: new Uint8Array([0, 255]),
            vec: new Float64Array([1.25, -0.5]), cell: ref(3n),
            list: variant("cons", { head: 10n, tail: variant("nil", null) }),
            grid: [[1n, 2n], []], nothing: null,
            maybe: some(none), unit: some(null), flags: [none, some(true)],
            chain: { head: 1n, next: some({ head: 2n, next: none }) },
        }, RoundTripType);
        const text = $.let(East.String.printJson(sample));
        $(Assert.equal(Json.valueText(RoundTripType, text, ""), sample));
        const envelope = $.let(East.str`{"skip":[1,2,3],"item":${text}}`);
        $(Assert.equal(Json.valueText(RoundTripType, envelope, "/item"), sample));
        $(Assert.throws(
            Json.valueText(IntStruct, '{"meta":{"v":"not-an-integer"}}', "/meta"),
            REFUSALS.badValueTextInt,
        ));
        $(Assert.throws(
            Json.valueText(IntStruct, '{"other":{"v":"1"}}', "/missing"),
            REFUSALS.badValueTextMissing,
        ));
    });

    test("a whole document ends where its value does, on every runtime", $ => {
        // Bytes, not characters: "é" is two, so the text after it starts at 12.
        $(Assert.throws(Json.valueText(StringStruct, '{"v":"é"}  and so on', ""), REFUSALS.trailingProse));
        $(Assert.throws(Json.valueText(IntStruct, '{"v":"1"}{"v":"2"}', ""), REFUSALS.trailingValue));
        $(Assert.throws(Json.valueText(IntStruct, '{"v":"1"}}', ""), REFUSALS.trailingBracket));
        const path = $.let(TRAILING_PATH);
        $(FileSystem.writeFile(path, '{"v":"1"} 2'));
        $(Assert.throws(Json.value(IntStruct, path, ""), REFUSALS.trailingInFile));
        // White space is not something, and past a value inside a document nothing is examined.
        $(Assert.equal(Json.valueText(IntStruct, ' {"v":"1"} \n\t\r ', "").v, 1n));
        $(Assert.equal(Json.valueText(IntegerType, '{"v":"1"} and then prose', "/v"), 1n));
        $(Assert.equal(Json.value(IntegerType, path, "/v"), 1n));
    });

    // The same of a document gone through an element at a time, in whatever
    // order it is asked: what follows is refused each time, so no program
    // takes the first of two documents for the whole file.
    for (const [name, type, doc, message] of FOLLOWED) {
        const more = exactly(`json_more: ${message}`);
        const next = exactly(`json_next: ${message}`);
        // Bytes, so the file holds the document as it is and the byte named is right on every host.
        const bytes = new TextEncoder().encode(doc);
        test(`refuses ${name}, from text and from a file, on every runtime`, $ => {
            const orders = $.const(FOUR_CALLS, ArrayType(ArrayType(BooleanType)));
            $.for(orders, ($, calls) => {
                const handle = $.let(Json.openText(doc, ""));
                $(Json.next(type, handle));
                $.for(calls, ($, asksMore) => {
                    $.if(asksMore, $ => {
                        $(Assert.throws(Json.more(handle), more));
                    }).else($ => {
                        $(Assert.throws(Json.next(type, handle), next));
                    });
                });
                $(Json.close(handle));
            });
            const path = $.let(FOLLOWED_PATH);
            $(FileSystem.writeFileBytes(path, bytes));
            const file = $.let(Json.open(path, ""));
            $(Json.next(type, file));
            $(Assert.throws(Json.more(file), more));
            $(Json.close(file));
        });
    }

    test("a program that leaves out the rows it cannot read is refused a second document, on every runtime", $ => {
        const handle = $.let(Json.openText('["1","x","3"] ["4"]', ""));
        const rows = $.let([], ArrayType(IntegerType));
        const turns = $.let(0n);
        const refusal = $.let("");
        $.try($ => {
            $.while(Json.more(handle), ($, label) => {
                $.assign(turns, turns.add(1n));
                // One turn for each row and one more, so a loop that would not end fails instead.
                $.if(East.greater(turns, 4n), $ => { $.break(label); });
                $.try($ => {
                    $(rows.pushLast(Json.next(IntegerType, handle)));
                }).catch(() => {});
            });
        }).catch(($, message) => {
            $.assign(refusal, message);
        });
        $(Json.close(handle));
        $(Assert.equal(refusal, "json_more: expected end of document, got an array at byte 14"));
        $(Assert.equal(rows, [1n, 3n]));
        $(Assert.equal(turns, 3n));
    });

    test("refuses what follows an empty array, on every runtime", $ => {
        const asked = $.let(Json.openText('[] ["1"]', ""));
        $(Assert.throws(Json.more(asked), REFUSALS.afterEmptyArrayMore));
        $(Assert.throws(Json.next(IntegerType, asked), REFUSALS.afterEmptyArrayNext));
        $(Json.close(asked));
        // Asked for an element first, `next` meets the bracket where the element would be.
        const taken = $.let(Json.openText('[] ["1"]', ""));
        $(Assert.throws(Json.next(IntegerType, taken), REFUSALS.emptyArray));
        $(Assert.throws(Json.more(taken), REFUSALS.afterEmptyArrayMore));
        $(Json.close(taken));
    });

    test("a container is done where only white space follows it, or where it is not the whole document, on every runtime", $ => {
        const spaced = $.let(Json.openText('[{"id":"1"}] \n\t\r ', ""));
        $(Json.next(IdStruct, spaced));
        $(Assert.equal(Json.more(spaced), false));
        $(Assert.equal(Json.more(spaced), false));
        $(Assert.throws(Json.next(IdStruct, spaced), REFUSALS.exhausted));
        $(Json.close(spaced));
        // Past a container inside a document nothing is examined.
        const inside = $.let(Json.openText('{"data":[{"id":"1"}],"meta":1} and so on', "/data"));
        $(Json.next(IdStruct, inside));
        $(Assert.equal(Json.more(inside), false));
        $(Assert.throws(Json.next(IdStruct, inside), REFUSALS.exhaustedInside));
        $(Json.close(inside));
        // Nor is it where the reader is closed before its last element.
        const left = $.let(Json.openText('[{"id":"1"},{"id":"2"}] ["3"]', ""));
        $(Json.next(IdStruct, left));
        $(Json.close(left));
    });

    test("a Variant with a case that has no values reads as its other cases, on every runtime", $ => {
        const Outcome = VariantType({ impossible: NeverType, ok: IntegerType });
        $(Assert.equal(Json.valueText(Outcome, '{"type":"ok","value":"5"}', "").unwrap("ok"), 5n));
        $(Assert.throws(Json.valueText(Outcome, '{"type":"impossible","value":null}', ""), REFUSALS.impossibleCase));
    });

    // Pin Json.schema byte-for-byte across Node, C, and Python for every draft
    // and tricky type shape (recursive, flat/tagged Options, integer-named keys).
    const IntegerNamedStruct = StructType([["b", IntegerType], ["10", StringType], ["2", FloatType]]);
    const SCHEMA_PARITY_TYPES: [string, EastType][] = [
        ["RoundTripType", RoundTripType],
        ["OptionNull", OptionType(NullType)],
        ["OptionOptionInt", OptionType(OptionType(IntegerType))],
        ["ChainType", ChainType],
        ["IntegerNamedStruct", IntegerNamedStruct],
    ];
    const SCHEMA_DRAFTS: JsonSchemaDraft[] = ["2020-12", "draft-07", "openapi-3.0"];
    for (const draft of SCHEMA_DRAFTS) {
        for (const [label, type] of SCHEMA_PARITY_TYPES) {
            const expected = JSON.stringify(jsonSchemaFor(type, { draft }));
            test(`Json.schema emits byte-identical ${draft} schema for ${label}, on every runtime`, $ => {
                $(Assert.equal(Json.schema(type, draft), expected));
            });
        }
    }

    test("Json.schema refuses an unsupported draft with the same text on every runtime", $ => {
        $(Assert.throws(Json.schema(StringType, "draft-04"), REFUSALS.badSchemaDraft));
    });
}, {
    platformFns: NodePlatform,
});

describe("the reader accepts exactly what jsonSchemaFor describes", () => {
    // The invariant the contract rests on. The schema pins what the ENCODER
    // emits for every scalar but DateTime, whose schema is RFC 3339's
    // `date-time`, so the accept corpus is the encoder's own output and the
    // RFC 3339 cases, and the reject corpus is the decoder's historic
    // tolerances and everything RFC 3339 excludes.
    const RowType = StructType({
        id: IntegerType, name: StringType, at: DateTimeType, ratio: FloatType,
        ok: BooleanType, note: OptionType(StringType), tags: SetType(StringType),
        meta: DictType(StringType, IntegerType), raw: BlobType,
        maybe: OptionType(OptionType(IntegerType)), flags: ArrayType(OptionType(BooleanType)),
    });
    const rows: ValueTypeOf<typeof RowType>[] = [
        {
            id: 0n, name: "a", at: new Date(0), ratio: 1.5, ok: true, note: none,
            tags: new Set(["x", "y"]), meta: new Map([["k", 1n]]), raw: new Uint8Array([1, 255]),
            maybe: some(none), flags: [none, some(true)],
        },
        {
            id: 9223372036854775807n, name: "é中\"\\\n", at: new Date("2026-02-28T23:59:59.999Z"),
            ratio: -0, ok: false, note: some("hi"), tags: new Set(), meta: new Map(),
            raw: new Uint8Array([]), maybe: none, flags: [],
        },
        {
            id: -9223372036854775808n, name: "", at: new Date("1999-12-31T00:00:00.001Z"),
            ratio: Infinity, ok: true, note: some(""), tags: new Set(["z"]),
            meta: new Map([["a", -1n], ["b", 2n]]), raw: new Uint8Array([0]),
            maybe: some(some(3n)), flags: [some(false)],
        },
    ];

    unitTest("everything the encoder emits reads back equal", () => {
        const T = ArrayType(RowType);
        const encoded = new TextDecoder().decode(encodeJSONFor(T)(rows));
        const reader = JsonReader.openText(encoded, "");
        const out: ValueTypeOf<typeof RowType>[] = [];
        while (reader.more()) out.push(reader.next(toEastTypeValue(RowType)) as ValueTypeOf<typeof RowType>);
        reader.close();
        assert.ok(equalFor(T)(out, rows), "the encoder's output must round-trip through the reader");
    });

    for (const [name, type, text] of REJECTED) {
        unitTest(`rejects ${name}`, () => {
            assert.equal(accepts(type, text), false, `${text} must not satisfy the contract`);
        });
    }

    unitTest("joins an escaped surrogate pair into one code point", () => {
        // A producer emitting ASCII-only JSON escapes an astral character as a
        // surrogate pair; every runtime must read it back as the character.
        const want = "a\u{1F600}b";
        assert.equal(read(StringType, JSON.stringify(want)), want);
        assert.equal(read(StringType, '"a\\ud83d\\ude00b"'), want);
    });

    unitTest("accepts February 29 in a leap year", () => {
        assert.ok(accepts(DateStruct, '{"v":"2024-02-29T00:00:00.000+00:00"}'));
    });

    unitTest("reads every RFC 3339 date-time as the instant it names", () => {
        for (const [text, want] of DATETIMES_READ) {
            const got = read(DateTimeType, JSON.stringify(text)) as Date;
            assert.equal(got.getTime(), want.getTime(), `${text} should read as ${want.toISOString()}`);
        }
    });

    unitTest("accepts an object's fields in any order", () => {
        // JSON objects are unordered, so the encoder's field order is not
        // something the contract can require.
        const T = StructType({ a: IntegerType, b: StringType });
        assert.ok(accepts(T, '{"a":"1","b":"x"}'));
        assert.ok(accepts(T, '{"b":"x","a":"1"}'));
    });

    unitTest("refuses a Variant whose payload precedes its tag", () => {
        // The payload cannot be typed before the case is known.
        const T = VariantType({ ok: IntegerType, err: StringType });
        assert.ok(accepts(T, '{"type":"ok","value":"1"}'));
        assert.equal(accepts(T, '{"value":"1","type":"ok"}'), false);
    });

    unitTest("reads an Option as null or its payload, and tagged only where the payload can be null", () => {
        const eq = (T: EastType, got: unknown, want: unknown) => assert.ok(equalFor(T)(got, want), `got ${JSON.stringify(got, (_, v) => typeof v === "bigint" ? String(v) : v)}`);
        eq(OptionType(IntegerType), read(OptionType(IntegerType), "null"), none);
        eq(OptionType(IntegerType), read(OptionType(IntegerType), '"7"'), some(7n));
        assert.equal(accepts(OptionType(IntegerType), '{"type":"some","value":"7"}'), false);
        // some(none) must stay distinct from none, and some(null) from none.
        eq(OptionType(OptionType(IntegerType)), read(OptionType(OptionType(IntegerType)), '{"type":"some","value":null}'), some(none));
        assert.equal(accepts(OptionType(OptionType(IntegerType)), "null"), false);
        eq(OptionType(NullType), read(OptionType(NullType), '{"type":"none","value":null}'), none);
        assert.equal(accepts(OptionType(NullType), "null"), false);
        // A recursive payload is judged by what the wrapper encodes.
        eq(ChainType, read(ChainType, '{"head":"2","next":{"head":"1","next":null}}'), { head: 2n, next: some({ head: 1n, next: none }) });
        eq(OptionType(ChainType), read(OptionType(ChainType), "null"), none);
        assert.equal(accepts(ChainType, '{"head":"1","next":{"type":"none","value":null}}'), false);
    });
});

describe("streaming and hardening", () => {
    unitTest("refuses a document nested deeper than the limit", () => {
        // Skipping past a value recurses per level, so a document of nothing
        // but brackets would otherwise exhaust the stack. east-c applies the
        // same bound, so every runtime refuses the same documents.
        const deep = "[".repeat(100_000) + "]".repeat(100_000);
        assert.throws(
            () => JsonReader.openText(`{"junk":${deep},"data":[]}`, "/data"),
            /nests deeper than 2048/);
    });

    unitTest("reports a pointer into the document, not just the root", () => {
        assert.throws(
            () => read(ArrayType(StructType({ v: IntegerType })), '[{"v":"1"},{"v":"x"}]'),
            /\/1\/v/);
    });

    unitTest("holds one row, not the document", () => {
        // The measurement runs in a child with the collector exposed: heap is
        // sampled after a forced collection, so it reflects what is retained
        // rather than what has yet to be swept. The child writes the probe
        // file itself, before the reader opens it, and removes it after.
        const script = `
            import { JsonReader, IntegerType, StringType, StructType, toEastTypeValue } from "@elaraai/east";
            import { closeSync, openSync, readSync, statSync, unlinkSync, writeFileSync } from "node:fs";
            const path = ${JSON.stringify(STREAM_PROBE_PATH)};
            const parts = ['{"data":['];
            for (let i = 0; i < 300000; i++) parts.push((i ? "," : "") + '{"id":"' + i + '","name":"row-' + i + '"}');
            parts.push('],"meta":{"n":"300000"}}');
            writeFileSync(path, parts.join(""));
            function* chunks(p) {
                const fd = openSync(p, "r");
                try {
                    for (;;) {
                        const buf = Buffer.allocUnsafe(256 * 1024);
                        const n = readSync(fd, buf, 0, buf.length, null);
                        if (n === 0) break;
                        yield buf.subarray(0, n);
                    }
                } finally {
                    closeSync(fd);
                }
            }
            try {
                const T = toEastTypeValue(StructType({ id: IntegerType, name: StringType }));
                const bytes = statSync(path).size;
                const settle = () => { globalThis.gc(); globalThis.gc(); return process.memoryUsage().heapUsed; };
                const before = settle();
                const r = JsonReader.open(chunks(path), "/data");
                let n = 0, peak = 0, sum = 0n;
                while (r.more()) {
                    const row = r.next(T);
                    sum += row.id; n++;
                    if (n % 50000 === 0) peak = Math.max(peak, settle() - before);
                }
                r.close();
                console.log([bytes, n, peak, String(sum)].join("\\n"));
            } finally {
                unlinkSync(path);
            }
        `;
        const out = execFileSync(
            process.execPath,
            ["--expose-gc", "--input-type=module", "-e", script],
            { cwd: fileURLToPath(new URL("../..", import.meta.url)), encoding: "utf8" });
        // One number per line, so the child's report needs no parser here.
        const [bytesText, nText, peakText, sum] = out.trim().split("\n") as [string, string, string, string];
        const bytes = Number(bytesText), n = Number(nText), peak = Number(peakText);
        assert.equal(n, 300_000, "every row is read");
        assert.equal(sum, String((299_999n * 300_000n) / 2n), "every row is read correctly");
        assert.ok(
            peak < bytes / 8,
            `retained heap must not track the document (file ${bytes} bytes, retained ${peak})`);
    });

    unitTest("reads an envelope member that follows a large array", () => {
        // The member after the array is reached by skipping the array, not by
        // parsing it — the same path a file takes, on a payload in hand.
        const parts = ['{"data":['];
        for (let i = 0; i < 20_000; i++) parts.push(`${i ? "," : ""}{"id":"${i}"}`);
        parts.push('],"meta":{"n":"20000"}}');
        const reader = JsonReader.openValueText(parts.join(""), "/meta");
        try {
            const meta = reader.readValue(toEastTypeValue(StructType({ n: IntegerType }))) as { n: bigint };
            assert.equal(meta.n, 20_000n);
        } finally {
            reader.close();
        }
    });

    unitTest("a type with no JSON form is refused when the expression is built", () => {
        assert.throws(
            () => East.function([StringType], IntegerType, ($, handle) => Json.next(NO_JSON_FORM, handle)),
            /cannot read .* it has no JSON form/);
        assert.throws(
            () => East.function([StringType], IntegerType, ($, text) => Json.valueText(NO_JSON_FORM, text, "")),
            /cannot read .* it has no JSON form/);
        assert.throws(
            () => East.function([], StringType, () => Json.schema(NO_JSON_FORM, "2020-12")),
            /Json\.schema cannot describe .* Function has no JSON form/);
        const NestedNoJson = ArrayType(FunctionType([], IntegerType)) as unknown as typeof IntArrayStruct;
        assert.throws(
            () => East.function([StringType], IntArrayStruct, ($, handle) => Json.next(NestedNoJson, handle)),
            /cannot read .* it has no JSON form/);
        assert.throws(
            () => East.function([], StringType, () => Json.schema(NestedNoJson, "2020-12")),
            /Json\.schema cannot describe .* Function has no JSON form/);
    });
});
