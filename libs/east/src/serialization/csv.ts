/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * CSV serialization following RFC 4180 (Common Format and MIME Type for CSV Files).
 * @see https://www.rfc-editor.org/rfc/rfc4180
 */

import type { ValueTypeOf, ArrayType, StructType } from "../types.js";
import { isVariant } from "../containers/variant.js";
import type { EastTypeValue, StructTypeValue } from "../type_of_type.js";
import { toEastTypeValue } from "../type_of_type.js";
import {
  CsvError,
  resolveSerializeConfig,
  type CsvParseConfigType,
  type CsvSerializeConfigType,
} from "./csv_types.js";
import {
  CsvReader,
  isCsvOptionTypeValue,
  isSupportedCsvFieldTypeValue,
  validateCsvCharOption,
  validateCsvStreamConfig,
} from "./csv_reader.js";

export * from "./csv_types.js";
export {
  CsvReader,
  AsyncCsvReader,
  decodeCsvRowsFor,
  isSupportedCsvFieldTypeValue,
  type CsvStreamOptions,
  type CsvReaderOptions,
} from "./csv_reader.js";

// =============================================================================
// Field Encoders
// =============================================================================

type FieldEncoder = (value: any) => string;

/**
 * Create an encoder for a single field based on its type.
 */
function createFieldEncoder(type: EastTypeValue, nullString: string): FieldEncoder {
  const isOption = isCsvOptionTypeValue(type);
  const baseType = isOption ? type.value[1]!.type : type;

  return (value: any): string => {
    if (isOption) {
      if (value.type === "none") {
        return nullString;
      }
      value = value.value;
    }

    if (value === null || value === undefined) {
      return nullString;
    }

    return encodeValue(value, baseType);
  };
}

/**
 * Encode a value to a string.
 */
function encodeValue(value: any, type: EastTypeValue): string {
  switch (type.type) {
    case "Null":
      return "";

    case "Boolean":
      return value ? "true" : "false";

    case "Integer":
      return value.toString();

    case "Float":
      if (Number.isNaN(value)) return "NaN";
      if (value === Infinity) return "Infinity";
      if (value === -Infinity) return "-Infinity";
      if (Object.is(value, -0)) return "-0";
      return value.toString();

    case "String":
      return value;

    case "DateTime": {
      // ISO 8601 format in UTC without timezone suffix (zero-padded 4-digit year).
      const d = value as Date;
      const year = String(d.getUTCFullYear()).padStart(4, "0");
      const month = String(d.getUTCMonth() + 1).padStart(2, "0");
      const day = String(d.getUTCDate()).padStart(2, "0");
      const hour = String(d.getUTCHours()).padStart(2, "0");
      const minute = String(d.getUTCMinutes()).padStart(2, "0");
      const second = String(d.getUTCSeconds()).padStart(2, "0");
      const ms = String(d.getUTCMilliseconds()).padStart(3, "0");
      return `${year}-${month}-${day}T${hour}:${minute}:${second}.${ms}`;
    }

    case "Blob": {
      const bytes = value as Uint8Array;
      let hex = "0x";
      for (const byte of bytes) {
        hex += byte.toString(16).padStart(2, "0");
      }
      return hex;
    }

    default:
      throw new CsvError(`field has unsupported type ${type.type}`);
  }
}

// =============================================================================
// CSV Decoding (in-memory wrapper over CsvReader.openBytes)
// =============================================================================

/**
 * Creates a type-specialized CSV decoder for `Array<Struct>`.
 *
 * @param structType - The struct type for each row
 * @param config - Configuration as East value (from `CsvParseConfigType`)
 * @param frozen - Whether to deeply freeze the decoded rows and result array
 */
export function decodeCsvFor(structType: EastTypeValue, config?: ValueTypeOf<CsvParseConfigType>, frozen?: boolean): (blob: Uint8Array) => any;
export function decodeCsvFor<T extends StructType>(structType: T, config?: ValueTypeOf<CsvParseConfigType>, frozen?: boolean): (blob: Uint8Array) => ValueTypeOf<ArrayType<T>>;
export function decodeCsvFor(structType: EastTypeValue | StructType, config?: ValueTypeOf<CsvParseConfigType>, frozen?: boolean): (blob: Uint8Array) => any {
  const readerOpts = frozen ? { frozen: true } : undefined;
  const tv = validateCsvStreamConfig(structType, config, readerOpts);

  return (blob: Uint8Array): any[] => {
    const reader = CsvReader.openBytes(tv, blob, config, readerOpts);
    const result: any[] = [];
    let unwinding = false;
    try {
      while (reader.more()) {
        result.push(reader.next());
      }
    } catch (err) {
      unwinding = true;
      throw err;
    } finally {
      if (unwinding) {
        try {
          reader.close();
        } catch {
          // Preserve the primary error already being unwound.
        }
      } else {
        reader.close();
      }
    }
    if (frozen) Object.freeze(result);
    return result;
  };
}

// =============================================================================
// CSV Serialization
// =============================================================================

/**
 * Check if a string needs quoting.
 */
function needsQuoting(value: string, delimiter: string, quoteChar: string): boolean {
  return value.includes(delimiter)
    || value.includes(quoteChar)
    || value.includes("\r")
    || value.includes("\n");
}

/**
 * Quote a string value without regex construction, escaping internal escape
 * characters (when `escapeChar !== quoteChar`) and internal quote characters.
 */
function quoteField(value: string, quoteChar: string, escapeChar: string): string {
  // Replacer functions avoid String.prototype.replaceAll interpreting `$` patterns
  // (`$$`, `$&`, `$'`, `` $` ``) when `escapeChar` or `quoteChar` is `$`.
  const escapedEscape = escapeChar + escapeChar;
  const escapedQuote = escapeChar + quoteChar;
  const escaped = escapeChar !== quoteChar
    ? value.replaceAll(escapeChar, () => escapedEscape).replaceAll(quoteChar, () => escapedQuote)
    : value.replaceAll(quoteChar, () => escapedQuote);
  return quoteChar + escaped + quoteChar;
}

/**
 * Creates a type-specialized CSV encoder for `Array<Struct>`.
 *
 * @param structType - The struct type for each row
 * @param config - Configuration as East value (from `CsvSerializeConfigType`)
 */
export function encodeCsvFor(structType: EastTypeValue, config?: ValueTypeOf<CsvSerializeConfigType>): (value: any[]) => Uint8Array;
export function encodeCsvFor<T extends StructType>(structType: T, config?: ValueTypeOf<CsvSerializeConfigType>): (value: ValueTypeOf<ArrayType<T>>) => Uint8Array;
export function encodeCsvFor(structType: EastTypeValue | StructType, config?: ValueTypeOf<CsvSerializeConfigType>): (value: any[]) => Uint8Array {
  const tv = isVariant(structType) ? structType : toEastTypeValue(structType);
  if (tv.type !== "Struct") {
    throw new CsvError("expected Struct type for CSV rows");
  }

  const fields = (tv as StructTypeValue).value;

  for (const { name, type: fieldType } of fields) {
    if (!isSupportedCsvFieldTypeValue(fieldType)) {
      throw new CsvError(`field '${name}' has unsupported type`);
    }
  }

  const resolved = config ? resolveSerializeConfig(config) : {
    delimiter: ",",
    quoteChar: '"',
    escapeChar: '"',
    newline: "\r\n",
    includeHeader: true,
    nullString: "",
    alwaysQuote: false,
  };

  const delimCode = validateCsvCharOption("delimiter", resolved.delimiter);
  const quoteCode = validateCsvCharOption("quoteChar", resolved.quoteChar);
  validateCsvCharOption("escapeChar", resolved.escapeChar);
  if (delimCode === quoteCode) {
    throw new CsvError("delimiter and quoteChar must differ");
  }

  const { delimiter, quoteChar, escapeChar, newline, includeHeader, nullString, alwaysQuote } = resolved;

  const fieldNames = fields.map(f => f.name);
  const encoder = new TextEncoder();
  const encoders: FieldEncoder[] = fields.map(({ type }) => createFieldEncoder(type, nullString));

  return (value: any[]): Uint8Array => {
    const lines: string[] = [];

    if (includeHeader) {
      const headerFields = fieldNames.map(name => {
        if (alwaysQuote || needsQuoting(name, delimiter, quoteChar)) {
          return quoteField(name, quoteChar, escapeChar);
        }
        return name;
      });
      lines.push(headerFields.join(delimiter));
    }

    for (const row of value) {
      const rowFields: string[] = [];
      for (let i = 0; i < fieldNames.length; i++) {
        const fieldName = fieldNames[i]!;
        const fieldValue = row[fieldName];
        let encoded = encoders[i]!(fieldValue);

        if (alwaysQuote || needsQuoting(encoded, delimiter, quoteChar)) {
          encoded = quoteField(encoded, quoteChar, escapeChar);
        }

        rowFields.push(encoded);
      }
      lines.push(rowFields.join(delimiter));
    }

    return encoder.encode(lines.join(newline));
  };
}
