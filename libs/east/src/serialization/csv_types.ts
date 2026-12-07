/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Shared CSV configuration types, East runtime config schemas, config
 * converters, and {@link CsvError} / {@link CsvLocation}.
 */

import type { ValueTypeOf } from "../types.js";
import { StructType, OptionType, StringType, BooleanType, ArrayType as ArrayTypeConstructor, DictType } from "../types.js";
import { variant } from "../containers/variant.js";
import { SortedMap } from "../containers/sortedmap.js";

// =============================================================================
// CSV Configuration Types (TypeScript interfaces for user-facing API)
// =============================================================================

/**
 * Configuration options for CSV parsing.
 * All properties are optional with sensible defaults.
 */
export type CsvParseOptions = {
  /** Field delimiter (default: ",") */
  delimiter?: string;
  /** Quote character (default: '"') */
  quoteChar?: string;
  /** Escape character (default: '"' for doubled quotes) */
  escapeChar?: string;
  /** Line ending - auto-detects if not provided */
  newline?: string;
  /** Whether first row is headers (default: true) */
  hasHeader?: boolean;
  /**
   * String values to treat as null (default: `[]` — no strings are null).
   *
   * By default an empty field decodes as an empty string, matching the
   * universal CSV-tool semantics (empty-field == empty-string), so files full
   * of empty `String` fields decode without configuration. Pass `[""]` to
   * treat empty fields as null instead: a null decodes to `none` for
   * `Option` columns and errors for required (non-Option) columns.
   */
  nullStrings?: string[];
  /** Skip rows that are entirely empty (default: true) */
  skipEmptyLines?: boolean;
  /**
   * Skip ragged (short) rows instead of erroring (default: false).
   *
   * A short row is one with too few fields to reach every non-Option column.
   * Machine-generated exports commonly carry a few ragged lines; with this on
   * they are dropped, matching the tolerance of tools like python's
   * `csv.reader`. Rows short of only Option trailing columns decode either
   * way (`none` fill) and are never dropped.
   */
  skipShortRows?: boolean;
  /** Trim ASCII whitespace from field values (default: false) */
  trimFields?: boolean;
  /** Map CSV headers to struct field names */
  columnMapping?: Map<string, string>;
  /** Error on schema mismatch (default: false) */
  strict?: boolean;
  /**
   * Per-column default values, keyed by struct field name, written as CSV
   * field text (e.g. `"0.0"` for a Float column) and parsed once with that
   * column's parser. A column's default applies when a present field fails
   * to decode (unparseable text, or a null-string match on a required
   * column) and when the column is absent from the header entirely
   * (constant-fill — which also lifts the missing-required-column error).
   * Rows with too few fields still error unless `skipShortRows` is set.
   */
  defaults?: Map<string, string>;
};

/**
 * Configuration options for CSV serialization.
 * All properties are optional with sensible defaults.
 */
export type CsvSerializeOptions = {
  /** Field delimiter (default: ",") */
  delimiter?: string;
  /** Quote character (default: '"') */
  quoteChar?: string;
  /** Escape character (default: '"') */
  escapeChar?: string;
  /** Line ending (default: "\r\n") */
  newline?: string;
  /** Include header row (default: true) */
  includeHeader?: boolean;
  /** String to output for null/none values (default: "") */
  nullString?: string;
  /** Always quote all fields (default: false) */
  alwaysQuote?: boolean;
};

// =============================================================================
// CSV Configuration East Types (for runtime config values)
// =============================================================================

/**
 * East type for CSV parse configuration.
 */
export const CsvParseConfigType = StructType({
  delimiter: OptionType(StringType),
  quoteChar: OptionType(StringType),
  escapeChar: OptionType(StringType),
  newline: OptionType(StringType),
  hasHeader: OptionType(BooleanType),
  nullStrings: OptionType(ArrayTypeConstructor(StringType)),
  skipEmptyLines: OptionType(BooleanType),
  skipShortRows: OptionType(BooleanType),
  trimFields: OptionType(BooleanType),
  columnMapping: OptionType(DictType(StringType, StringType)),
  strict: OptionType(BooleanType),
  defaults: OptionType(DictType(StringType, StringType)),
});

export type CsvParseConfigType = typeof CsvParseConfigType;

/**
 * East type for CSV serialize configuration.
 */
export const CsvSerializeConfigType = StructType({
  delimiter: OptionType(StringType),
  quoteChar: OptionType(StringType),
  escapeChar: OptionType(StringType),
  newline: OptionType(StringType),
  includeHeader: OptionType(BooleanType),
  nullString: OptionType(StringType),
  alwaysQuote: OptionType(BooleanType),
});

export type CsvSerializeConfigType = typeof CsvSerializeConfigType;

// =============================================================================
// Configuration Conversion Functions
// =============================================================================

/**
 * Converts TypeScript {@link CsvParseOptions} to an East config value.
 *
 * @param options - Optional parse options
 * @returns An East value of {@link CsvParseConfigType}
 */
export function csvParseOptionsToValue(options?: CsvParseOptions): ValueTypeOf<CsvParseConfigType> {
  const columnMappingValue = options?.columnMapping
    ? new SortedMap([...options.columnMapping.entries()])
    : undefined;
  const defaultsValue = options?.defaults
    ? new SortedMap([...options.defaults.entries()])
    : undefined;

  return {
    delimiter: options?.delimiter !== undefined ? variant("some", options.delimiter) : variant("none", null),
    quoteChar: options?.quoteChar !== undefined ? variant("some", options.quoteChar) : variant("none", null),
    escapeChar: options?.escapeChar !== undefined ? variant("some", options.escapeChar) : variant("none", null),
    newline: options?.newline !== undefined ? variant("some", options.newline) : variant("none", null),
    hasHeader: options?.hasHeader !== undefined ? variant("some", options.hasHeader) : variant("none", null),
    nullStrings: options?.nullStrings !== undefined ? variant("some", options.nullStrings) : variant("none", null),
    skipEmptyLines: options?.skipEmptyLines !== undefined ? variant("some", options.skipEmptyLines) : variant("none", null),
    skipShortRows: options?.skipShortRows !== undefined ? variant("some", options.skipShortRows) : variant("none", null),
    trimFields: options?.trimFields !== undefined ? variant("some", options.trimFields) : variant("none", null),
    columnMapping: columnMappingValue !== undefined ? variant("some", columnMappingValue) : variant("none", null),
    strict: options?.strict !== undefined ? variant("some", options.strict) : variant("none", null),
    defaults: defaultsValue !== undefined ? variant("some", defaultsValue) : variant("none", null),
  };
}

/**
 * Converts TypeScript {@link CsvSerializeOptions} to an East config value.
 *
 * @param options - Optional serialize options
 * @returns An East value of {@link CsvSerializeConfigType}
 */
export function csvSerializeOptionsToValue(options?: CsvSerializeOptions): ValueTypeOf<CsvSerializeConfigType> {
  return {
    delimiter: options?.delimiter !== undefined ? variant("some", options.delimiter) : variant("none", null),
    quoteChar: options?.quoteChar !== undefined ? variant("some", options.quoteChar) : variant("none", null),
    escapeChar: options?.escapeChar !== undefined ? variant("some", options.escapeChar) : variant("none", null),
    newline: options?.newline !== undefined ? variant("some", options.newline) : variant("none", null),
    includeHeader: options?.includeHeader !== undefined ? variant("some", options.includeHeader) : variant("none", null),
    nullString: options?.nullString !== undefined ? variant("some", options.nullString) : variant("none", null),
    alwaysQuote: options?.alwaysQuote !== undefined ? variant("some", options.alwaysQuote) : variant("none", null),
  };
}

/**
 * Extracts resolved options from an East parse config value, applying defaults.
 *
 * @param config - An East value of {@link CsvParseConfigType}
 * @returns Resolved options with defaults applied
 */
export function resolveParseConfig(config: ValueTypeOf<CsvParseConfigType>): Required<Omit<CsvParseOptions, "columnMapping" | "defaults">> & { columnMapping: Map<string, string>; defaults: Map<string, string> } {
  return {
    delimiter: config.delimiter?.type === "some" ? config.delimiter.value : ",",
    quoteChar: config.quoteChar?.type === "some" ? config.quoteChar.value : '"',
    escapeChar: config.escapeChar?.type === "some" ? config.escapeChar.value : '"',
    newline: config.newline?.type === "some" ? config.newline.value : "",
    hasHeader: config.hasHeader?.type === "some" ? config.hasHeader.value : true,
    nullStrings: config.nullStrings?.type === "some" ? config.nullStrings.value : [],
    skipEmptyLines: config.skipEmptyLines?.type === "some" ? config.skipEmptyLines.value : true,
    skipShortRows: config.skipShortRows?.type === "some" ? config.skipShortRows.value : false,
    trimFields: config.trimFields?.type === "some" ? config.trimFields.value : false,
    columnMapping: config.columnMapping?.type === "some" ? new Map(config.columnMapping.value) : new Map(),
    strict: config.strict?.type === "some" ? config.strict.value : false,
    defaults: config.defaults?.type === "some" ? new Map(config.defaults.value) : new Map(),
  };
}

/**
 * Extracts resolved options from an East serialize config value, applying defaults.
 *
 * @param config - An East value of {@link CsvSerializeConfigType}
 * @returns Resolved options with defaults applied
 */
export function resolveSerializeConfig(config: ValueTypeOf<CsvSerializeConfigType>): Required<CsvSerializeOptions> {
  return {
    delimiter: config.delimiter?.type === "some" ? config.delimiter.value : ",",
    quoteChar: config.quoteChar?.type === "some" ? config.quoteChar.value : '"',
    escapeChar: config.escapeChar?.type === "some" ? config.escapeChar.value : '"',
    newline: config.newline?.type === "some" ? config.newline.value : "\r\n",
    includeHeader: config.includeHeader?.type === "some" ? config.includeHeader.value : true,
    nullString: config.nullString?.type === "some" ? config.nullString.value : "",
    alwaysQuote: config.alwaysQuote?.type === "some" ? config.alwaysQuote.value : false,
  };
}

// =============================================================================
// CSV Error Types
// =============================================================================

/**
 * Location information for CSV parsing errors.
 */
export interface CsvLocation {
  /** 1-indexed logical data row number (excluding header and skipped rows) */
  row: number;
  /** 0-indexed column index */
  column: number;
  /** Column header / struct field name if available */
  columnName?: string;
}

/**
 * Error thrown during CSV parsing with optional location information.
 */
export class CsvError extends Error {
  /**
   * Creates a new CSV error.
   *
   * @param message - Human-readable description of the CSV fault
   * @param location - Optional row/column location in the CSV
   */
  constructor(
    message: string,
    public location?: CsvLocation,
  ) {
    const locationStr = location
      ? ` at row ${location.row}, column ${location.column}${location.columnName ? ` (${location.columnName})` : ""}`
      : "";
    super(`CSV error: ${message}${locationStr}`);
    this.name = "CsvError";
  }
}
