/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a test of Colour by lists and asks (test use): an app's colourings, as
 * a payload carries them, and a slice over its kinds' rows whose two reads a
 * test answers, holds or fails. What each read costs over a real index, and
 * which index answers, are the record slice's own tests'.
 *
 * @packageDocumentation
 */

import { none, printFor, some, variant, StringType, type ValueTypeOf } from "@elaraai/east";
import { StateRuntime, UIStore } from "@elaraai/east-ui-components";
import { trackKey } from "@elaraai/east-ui-components/internal";
import type { RecordSliceFieldType, TickFormatType } from "@elaraai/east-ui/internal";
import type { ColorSchemeName } from "./colors.js";
import type { ColoringValue, NamedValue } from "./join.js";
import type { Ends } from "./range.js";
import type { SliceHandle } from "./scale.js";
import type { ColorByOptions } from "./use-color-by.js";

const printText = printFor(StringType);

/** A text as a category's value: its `.east` text. */
export const text = (value: string): string => printText(value);

/** Values of text, with the words given them: none for a text alone. */
export const named = (...values: readonly (string | readonly [value: string, words: string])[]): NamedValue[] =>
    values.map((given) => (typeof given === "string" ? { value: text(given), label: "" } : { value: text(given[0]), label: given[1] }));

/** What a category's test says of it. */
export interface CategoryGiven {
    readonly label?: string;
    readonly field?: string;
    readonly column?: string;
    readonly values?: readonly NamedValue[];
    /** Whether the record, read whole, holds more than those. */
    readonly more?: boolean;
    /** The app's colours, by text. */
    readonly colors?: Readonly<Record<string, ColorSchemeName>>;
    readonly unset?: boolean;
}

const optional = <T>(value: T | undefined) => (value === undefined ? none : some(value));

/** A category, as the payload carries it. */
export function category(key: string, { label = key, field, column, values = [], more = false, colors = {}, unset = false }: CategoryGiven = {}): ColoringValue {
    return {
        key, label, field: optional(field), column: optional(column),
        by: variant("category", {
            values: [...values], more, unset,
            colors: new Map(Object.entries(colors).map(([value, scheme]) => [text(value), variant(scheme, null)])),
        }),
    } as ColoringValue;
}

/** What a range's test says of it. */
export interface RangeGiven {
    readonly label?: string;
    readonly field?: string;
    readonly column?: string;
    readonly min?: number;
    readonly max?: number;
    readonly middle?: number;
    readonly colors?: readonly ColorSchemeName[];
    readonly format?: ValueTypeOf<TickFormatType>;
    readonly unset?: boolean;
    readonly whole?: boolean;
}

/** A range, as the payload carries it. */
export function range(key: string, { label = key, field, column, min, max, middle, colors = [], format, unset = false, whole = false }: RangeGiven = {}): ColoringValue {
    return {
        key, label, field: optional(field), column: optional(column),
        by: variant("range", {
            min: optional(min), max: optional(max), middle: optional(middle), colors: colors.map((scheme) => variant(scheme, null)), format: optional(format), unset, whole,
        }),
    } as ColoringValue;
}

/** What an item answers: a text's value, a number, or none. */
export const answers = (...given: readonly (string | number | null)[]) =>
    given.map((one) => (one === null ? variant("Null", null) : typeof one === "string" ? variant("String", text(one)) : variant("Float", one)));

/** What one source of the slice answers. */
export interface SourceGiven {
    /** Its fields' first values, by field. */
    readonly values?: Readonly<Record<string, readonly string[]>>;
    /** Its fields' ends, by field: `undefined` for one no row holds a number of. */
    readonly ends?: Readonly<Record<string, Ends | undefined>>;
    /** The fields its filters offer, with their hints and their formats. */
    readonly fields?: readonly (Pick<ValueTypeOf<RecordSliceFieldType>, "fieldId"> & Partial<ValueTypeOf<RecordSliceFieldType>>)[];
}

/** How the reads stand. */
export type ReadState = "landed" | "pending" | "failed";

/** A slice whose reads a test answers. */
export interface ColorSlice {
    /** The payload's chrome. */
    readonly chrome: NonNullable<ColorByOptions["chrome"]>;
    /** Every read asked, in order: `job.firstValues(customer, 7)`. */
    readonly asked: string[];
    /** The sources asked again. */
    readonly retried: string[];
    /** Changes what the sources answer, or how their reads stand, and tells every reader. */
    readonly move: (next: { readonly state?: ReadState; readonly sources?: Readonly<Record<string, SourceGiven>> }) => void;
}

const persistOf = (persist: "local" | "session" | "url" | undefined) => (persist === undefined ? none : some(variant(persist, null)));

const KEY = "color.test.slice";

/**
 * A slice over a builder's sources, on a store of its own.
 *
 * @param given - What each source answers, by its name
 * @param options - How its reads stand at first, and where its filters are kept
 * @returns The slice, and what moves its reads
 */
export function colorSlice(given: Readonly<Record<string, SourceGiven>>, { state = "landed", persist }: { state?: ReadState; persist?: "local" | "session" | "url" } = {}): ColorSlice {
    StateRuntime.initializeStore(new UIStore());
    const network = { state, sources: given, moves: 0 };
    const asked: string[] = [], retried: string[] = [];
    const tell = () => { network.moves += 1; StateRuntime.getStore().write(KEY, new Uint8Array([network.moves])); };
    tell();
    const read = <T,>(source: string, call: string, answer: (from: SourceGiven) => T) => {
        trackKey(KEY);
        asked.push(`${source}.${call}`);
        if (network.state === "failed") throw new Error("The record could not be read");
        return network.state === "pending" ? none : some(answer(network.sources[source]!));
    };
    const parts = Object.entries(given).map(([source, { fields = [] }]) => {
        const nothing = { where: new Map(), preset: none, resolution: none };
        // The whole handle, over a source whose filters hold nothing: a colouring reads its config, its two reads and its Retry.
        const slice: SliceHandle = {
            key: `${KEY}.${source}`, sourceId: source,
            config: {
                fields: fields.map((one) => ({ label: one.fieldId, kind: "string", optional: false, multiple: true, set: false, values: [], format: none, ...one })),
                indexes: [], range: none, search: [], presets: [], scope: new Map(),
            },
            firstValues: (field, count) => read(source, `firstValues(${field}, ${count})`, ({ values }) =>
                (values?.[field] ?? []).slice(0, Number(count)).map((value) => ({ value: text(value), label: value }))),
            ends: (field) => read(source, `ends(${field})`, ({ ends }) => optional(ends?.[field])),
            // Deferred, as the slice's is: a read in the same tick still throws, and the evaluation runs again by itself.
            retry: () => { retried.push(source); queueMicrotask(() => { network.state = "landed"; tell(); }); return null; },
            read: () => nothing, write: () => null, choose: () => null, range: () => null, prefix: () => null, clear: () => null, clearAll: () => null,
            count: () => none, countWhere: () => none, total: () => none, domain: () => none, suggest: () => none, values: () => [], replaces: () => [],
            togglePreset: () => null, setResolution: () => null, readEntry: () => some(none), contains: () => some(false), containsRow: () => some(false),
        };
        return { source, slice };
    });
    return {
        chrome: { slice: { parts }, persist: persistOf(persist) }, asked, retried,
        move(next) {
            if (next.state !== undefined) network.state = next.state;
            if (next.sources !== undefined) network.sources = next.sources;
            tell();
        },
    };
}
