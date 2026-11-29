/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Schedule's typed adapter to record Slice's indexed queries: a kind's window
 * and its backlog read through its source of its builder's slice, the
 * window's events counted before one is read, and a reference record's rows in
 * a window read for its builder's check (#1551).
 *
 * A window read under a cap counts first: its count is the request its read
 * asks first, the same searches, so counting asks e3 nothing of its own; past
 * the cap the read answers `none` and reads no page — the builder draws the
 * kind's summary, or hatches its rows and says how many events there are
 * ({@link SCHEDULE_EVENT_CAP}).
 *
 * @packageDocumentation
 */
import {
    ArrayType, BlobType, DateTimeType, DictType, East, Expr, FloatType, FunctionType, IntegerType, OptionType, StringType, StructType,
    isSubtype, isTypeEqual, none, some, variant, type BlockBuilder, type BooleanType, type EastType, type ExprType, type SubtypeExprOrValue,
} from "@elaraai/east";
import {
    RecordSliceBindType, RecordSliceChoiceType, RecordSliceConfigType, RecordSliceReadType, RecordSliceStateType, RecordSliceWhereType,
    recordSliceReadPlatform,
} from "@elaraai/east-ui/internal";

/**
 * The most events a builder reads and draws of one kind over what it reads at
 * once (#1039): its cells, or its window. Past it, the kind's events are never
 * read or drawn: its resources' rows shade from its source's summary where the
 * source lists one, and are hatched otherwise, the builder saying how many
 * events there are.
 */
export const SCHEDULE_EVENT_CAP = 10_000;

/** Minimal typed query reader; additional index-entry fields remain opaque. */
export function ScheduleRecordSliceType<K extends EastType, R extends EastType>(key: K, row: R) {
    return StructType({ ...RecordSliceBindType.fields,
        data: StructType({ id: StringType, revision: FunctionType([], OptionType(StringType)) }),
        pageWhere: FunctionType([RecordSliceReadType, IntegerType, IntegerType],
            OptionType(ArrayType(StructType({ key, row: OptionType(row) })))),
    });
}
/** A record Slice over the event record's original key and row types. */
export type ScheduleRecordSlice<K extends EastType, R extends EastType> = SubtypeExprOrValue<ReturnType<typeof ScheduleRecordSliceType<K, R>>>;

/**
 * A kind's source of its builder's slice, as the builder hands it to the kind
 * (#1343, #1356): the source's typed record Slice handle, `Slice.bindRecords`'
 * part named after the kind's slot, bound once in the builder's payload by
 * `recordSources(…).bind($)`. The kind's reads read its members inside their
 * functions, so each holds this one source, never the whole slice.
 */
export type ScheduleKindPart = ExprType<StructType>;

/** The source's entries, at the window's own wire type: only the key and the row are inspected. */
type Entries = ArrayType<StructType<{ key: EastType; row: OptionType<EastType> }>>;

/** The source as a window's read reads it: its controls, its state, its counts and its pages, and its data's identity. */
type Source = ExprType<StructType<{
    config: RecordSliceConfigType;
    read: FunctionType<[], RecordSliceStateType>;
    countWhere: FunctionType<[RecordSliceReadType], OptionType<IntegerType>>;
    pageWhere: FunctionType<[RecordSliceReadType, IntegerType, IntegerType], OptionType<Entries>>;
    data: StructType<{ id: StringType; revision: FunctionType<[], OptionType<StringType>> }>;
}>>;

/**
 * Checks a kind's source at build: a record Slice over the kind's own record,
 * its entries carrying their rows.
 *
 * @returns The source's entries' type: the window's own wire type, its index key and covering value preserved
 * @throws {Error} When the source is not a record Slice over this event record with joined rows
 */
function checkedSource(part: ScheduleKindPart, slot: string, key: EastType, row: EastType, label: string): Entries {
    const Type = ScheduleRecordSliceType(key, row);
    const type = Expr.type(part as unknown as Expr);
    const fields = type.type === "Struct" ? type.fields as Record<string, EastType> : {};
    const data = fields.data;
    const page = fields.pageWhere;
    const output = page?.type === "Function" ? page.output : undefined;
    const collection = output?.type === "Variant" ? output.cases.some : undefined;
    const entry = collection?.type === "Array" ? collection.value : undefined;
    const fits = page?.type === "Function" && page.inputs.length === Type.fields.pageWhere.inputs.length
        && page.inputs.every((input: EastType, i: number) => isTypeEqual(input, Type.fields.pageWhere.inputs[i]!))
        && entry?.type === "Struct" && entry.fields.key !== undefined && entry.fields.row !== undefined
        && isTypeEqual(entry.fields.key, key) && isTypeEqual(entry.fields.row, OptionType(row))
        && data?.type === "Struct"
        && Object.entries(Type.fields.data.fields).every(([name, expected]) => data.fields[name] !== undefined && isSubtype(data.fields[name]!, expected))
        && Object.entries(RecordSliceBindType.fields).every(([name, expected]) => fields[name] !== undefined && isSubtype(fields[name]!, expected));
    if (!fits) {
        throw new Error(`${label}: the builder's source "${slot}" narrows another record — name it after this kind's slot over the kind's own record, ` +
            "Data.bindPaged(record, { indexes }), its rows joined");
    }
    return collection as Entries;
}

/**
 * The copy of each event a kind's source carries (#1725): a series index of
 * the kind's record declared with a `value`, whose entries are what the value
 * gives of each row, in the row's place. A Plan draws the kind's stored
 * events from them, and a drafted row through the index's value function, as
 * the index will hold it once it is saved.
 */
export interface ScheduleCopy {
    /** The series index, by its name in the source. */
    readonly index: string;
    /** What it holds of each event: the struct its `value` gives. */
    readonly type: StructType;
    /** Its value function, `(K, R) → the copy`, as the source's binding carries it. */
    readonly of: ExprType<FunctionType<[EastType, EastType], EastType>>;
    /** The other series indexes the source lists beside it, by name: none, for a kind drawn from the copies. */
    readonly beside: readonly string[];
}

/**
 * The copy of each event a kind's source carries, read from the source's
 * type (#1725): the series index it lists whose metadata names a copy, and the
 * value function its binding carries for it.
 *
 * @param part - The kind's source of its builder's slice
 * @param slot - The kind's slot, which names its source
 * @param key - The record's key type
 * @param row - The record's row type
 * @param label - The kind, as a refusal names it
 * @returns The copy — the first such index the source lists — and the series indexes beside it; `undefined` for a
 *   source listing no series index with a `value`
 * @throws {Error} When its binding carries no value function of the copy's type for it
 */
export function scheduleCopyOf(part: ScheduleKindPart, slot: string, key: EastType, row: EastType, label: string): ScheduleCopy | undefined {
    const fieldsOf = (type: EastType | undefined) => (type?.type === "Struct" ? type.fields as Record<string, EastType> : undefined);
    const binding = fieldsOf(fieldsOf(Expr.type(part as unknown as Expr) as EastType)?.source);
    const indexes = Object.entries(fieldsOf(binding?.indexes) ?? {});
    // A series index is one whose kind's case is `series`; one with a `value` names its copy beside its fields and kind.
    const series = indexes.filter(([, meta]) => {
        const kind = fieldsOf(meta)?.kind;
        return kind?.type === "Variant" && Object.hasOwn(kind.cases, "series");
    });
    const copied = series.filter(([, meta]) => fieldsOf(meta)?.copy !== undefined);
    if (copied.length === 0) return undefined;
    const [index, meta] = copied[0]!;
    const beside = series.map(([name]) => name).filter((name) => name !== index);
    const marker = fieldsOf(meta)!.copy!;
    const type = marker.type === "Array" ? marker.value as EastType : undefined;
    const copies = binding?.copies;
    const carried = copies?.type === "Variant" ? fieldsOf((copies.cases as Record<string, EastType>).some)?.[index] : undefined;
    if (type?.type !== "Struct") {
        throw new Error(`${label}: the builder's source "${slot}" lists the series index "${index}", whose copy type is not a Struct — a Plan copy must be a Struct holding the kind's fields`);
    }
    if (carried === undefined || !isTypeEqual(carried, FunctionType([key, row], type))) {
        throw new Error(`${label}: the builder's source "${slot}" lists the series index "${index}", whose entries are copies of its events, and its ` +
            "binding carries no value function of the copy's type for it — bind it with Data.bindPaged(record, { indexes })");
    }
    const source = (part as unknown as ExprType<StructType<{ source: StructType<{ copies: OptionType<StructType> }> }>>).source;
    const of = (source.copies.unwrap("some") as unknown as Record<string, ExprType<FunctionType<[EastType, EastType], EastType>>>)[index]!;
    return { index, type, of, beside };
}

/**
 * The interval index a window is read through, scanned in a read's block:
 * one from `field` — to `end`, where one is given, a kind's end, which keeps
 * its overlapping events; none given, led by no field, as a read no choice
 * narrows needs — a kind's window and a reference record's read alike (#1551).
 * @returns Whether one serves the window, and whether its field is optional
 */
function intervalIndex($: BlockBuilder<EastType>, config: ExprType<RecordSliceConfigType>, field: string | ExprType<StringType>, end: string | undefined):
    { readonly supported: ExprType<BooleanType>; readonly optional: ExprType<BooleanType> } {
    const supported = $.let(false);
    const optional = $.let(false);
    $.for(config.indexes, ($2, index) => {
        $2.match(index.interval, { some: ($3, interval) => {
            const serves = $3.const(interval.from.equal(field).and(() => end === undefined ? index.fields.size().equal(0n) : interval.to.equal(end)));
            $3.if(serves, $4 => { $4.assign(supported, true); $4.assign(optional, interval.optional); });
        } });
    });
    return { supported, optional };
}

/**
 * A plain range index on a numeric field, scanned in a read's block: an index
 * (neither interval, area, series, summary nor entries) whose indexed fields
 * include `field` and do not fan out over it as a Set.
 */
function numericRangeIndex($: BlockBuilder<EastType>, config: ExprType<RecordSliceConfigType>, field: string): ExprType<BooleanType> {
    const supported = $.let(false);
    $.for(config.indexes, ($2, index) => {
        const plain = $2.const(index.interval.hasTag("none")
            .and(() => index.area.hasTag("none"))
            .and(() => index.series.hasTag("none"))
            .and(() => index.summary.hasTag("none"))
            .and(() => index.entries.not())
            .and(() => index.sets.has(field).not()));
        $2.if(plain, ($3) => {
            $3.for(index.fields, ($4, f) => {
                $4.if(f.equal(field), ($5) => { $5.assign(supported, true); });
            });
        });
    });
    return supported;
}

/**
 * The read of a window `[from, to)` on a field, built in a read's block — a
 * window's read and its count build it alike, so they ask the same searches:
 * on the field, the window's half-open range, printed as the field's values
 * are, an optional field's `some` — or, for a backlog, the field Unset —
 * beside the source's choices but the field's where `choices` gives them, an
 * exact values choice on the field standing for the window; with none given, a
 * reference record's (#1551), the window alone. No read by area (#1432).
 */
function windowWhere<C extends DateTimeType | FloatType>(
    $: BlockBuilder<EastType>, coordType: C, field: string | ExprType<StringType>, from: ExprType<C>, to: ExprType<C>,
    optional: ExprType<BooleanType>, choices: ExprType<typeof RecordSliceWhereType> | undefined, backlog: boolean,
): ExprType<typeof RecordSliceReadType> {
    const time = $.let(variant("range", { from: East.print(from), to: East.print(to) }), RecordSliceChoiceType);
    const isFloat = isTypeEqual(coordType, FloatType);
    $.if(optional, $2 => {
        if (isFloat) {
            const start = $2.const(some(from as ExprType<FloatType>), OptionType(FloatType));
            const end = $2.const(some(to as ExprType<FloatType>), OptionType(FloatType));
            $2.assign(time, variant("range", { from: East.print(start), to: East.print(end) }));
        } else {
            const start = $2.const(some(from as ExprType<DateTimeType>), OptionType(DateTimeType));
            const end = $2.const(some(to as ExprType<DateTimeType>), OptionType(DateTimeType));
            $2.assign(time, variant("range", { from: East.print(start), to: East.print(end) }));
        }
    });
    if (backlog) {
        $.assign(time, variant("values", [East.print(isFloat ? East.value(none, OptionType(FloatType)) : East.value(none, OptionType(DateTimeType)))]));
    }
    const where = $.let(new Map(), RecordSliceWhereType);
    if (choices !== undefined) {
        $.for(choices, ($2, choice, name) => {
            $2.if(name.notEqual(field), $3 => { $3(where.insert(name, choice)); });
        });
        if (!backlog) {
            $.match(choices.tryGet(field), { some: ($2, choice) => {
                $2.match(choice, { values: ($3, values) => { $3.assign(time, variant("values", values)); } });
            } });
        }
    }
    $(where.insert(field, time));
    return $.let({ where, area: none }, RecordSliceReadType);
}

/**
 * The read a kind's window `[from, to)` asks, built in a read's block — its
 * window's read and its count build it alike, so they ask the same searches:
 * the source's choices but its start field's and, on the start field, the
 * window's half-open range — or, for a backlog, the start Unset; exact start
 * values a choice holds stand for a window ({@link windowWhere}). Refused as
 * it is read when the source's range is not the start field, or (on a time
 * axis) it declares no interval index from the start to the end, or (on a
 * number axis) no plain index on the start field.
 */
function windowRead<C extends DateTimeType | FloatType>(
    $: BlockBuilder<EastType>, coordType: C, source: Source, from: ExprType<C>, to: ExprType<C>,
    start: string, end: string, optional: boolean, backlog: boolean, label: string,
): ExprType<typeof RecordSliceReadType> {
    const config = $.const(source.config);
    const read = $.const(source.read);
    $.if(config.range.match({ none: () => true, some: (_$2, field) => field.notEqual(start) }), $2 => {
        $2.error(`${label}: set the record Slice range to '${start}' so navigation and filters share one window`);
    });
    if (isTypeEqual(coordType, FloatType)) {
        const supported = numericRangeIndex($, config, start);
        $.if(supported.not(), $2 => {
            $2.error(`${label}: declare an index on "${start}" (index.on(["${start}"])) and list it in Data.bindPaged's indexes to read numeric events by window`);
        });
    } else {
        const index = intervalIndex($, config, start, end);
        $.if(index.supported.not(), $2 => { $2.error(`${label}: declare an interval index for ${start} and ${end} to preserve overlapping events`); });
    }
    const state = $.const(read());
    const optionalStart = $.const(optional);
    return windowWhere($, coordType, start, from, to, optionalStart, state.where, backlog);
}

/**
 * Read a visible interval or backlog through the same declared Slice paths.
 * This reads only the chosen result, in bounded pages. Index bounds own all
 * membership and distinct counts; no row predicate implements narrowing. A
 * window read under a cap counts its events first — the count its read asks
 * first, so no request of its own — and past the cap reads no page.
 * @param part - The kind's source of its builder's slice, bound in the builder's payload.
 * @param slot - The kind's slot, which names its source.
 * @param key - Original record key type.
 * @param row - Record row type.
 * @param start - Interval start field.
 * @param end - Interval end field (the same field for an instant).
 * @param optional - Whether the time/number fields admit backlog rows.
 * @param backlog - Read Unset starts instead of a scheduled interval.
 * @param label - Kind name used by authoring errors.
 * @param cap - The most events a window is read with ({@link SCHEDULE_EVENT_CAP}): counted first, and past it the read
 *   answers `none`, reading no page; no cap, every window is read. A backlog is read whole, whatever the cap.
 * @param coordType - Axis coordinate type (`DateTimeType` or `FloatType`).
 * @returns A window reader compatible with the existing Schedule seams; refused as it reads when the source's range is
 *   not the start field, or it declares no supporting index.
 * @throws {Error} When the source is not a record Slice over this event record with joined rows.
 */
export function scheduleRecordWindow<C extends DateTimeType | FloatType = DateTimeType>(
    part: ScheduleKindPart, slot: string, key: EastType, row: EastType, start: string, end: string,
    optional: boolean, backlog: boolean, label: string, cap?: number, coordType: C = DateTimeType as C,
): ExprType<FunctionType<[C, C], OptionType<DictType<EastType, EastType>>>> {
    const entriesType = checkedSource(part, slot, key, row, label);
    const Held = DictType(key, row);
    return East.function([coordType, coordType], OptionType(Held), ($, from, to) => {
        // The source as the builder bound it, its members read here: the reader captures the source alone.
        const source = $.const(part as unknown as Source);
        const countWhere = $.const(source.countWhere);
        const pageWhere = $.const(source.pageWhere);
        const id = $.const(source.data.id);
        const revision = $.const(source.data.revision);
        const window = windowRead($ as unknown as BlockBuilder<EastType>, coordType, source, from as ExprType<C>, to as ExprType<C>, start, end, optional, backlog, label);
        const result = $.let(none, OptionType(Held));
        // The window's entries, read a page at a time once their count is known: the rows by their keys.
        const read = ($b: BlockBuilder<EastType>) => {
            $b.match(recordSliceReadPlatform([entriesType], id, revision, countWhere, pageWhere, window), {
                some: ($2, entries) => {
                    const held = $2.let(new Map(), Held);
                    $2.for(entries, ($3, entry) => {
                        $3.match(entry.row, {
                            none: $4 => { $4.error(`${label}: the builder's source "${slot}" reads no rows — bind it with Data.bindPaged with join: true`); },
                            some: ($4, value) => { $4(held.insert(entry.key as never, value as never)); },
                        });
                    });
                    $2.assign(result, some(held));
                },
            });
        };
        if (cap === undefined || backlog) {
            read($ as unknown as BlockBuilder<EastType>);
        } else {
            // Counted first, as the read counts first: past the cap, no page is read and the window answers none.
            $.match(countWhere(window), {
                some: ($2, count) => { $2.if(count.lessEqual(BigInt(cap)), ($3) => { read($3 as unknown as BlockBuilder<EastType>); }); },
            });
        }
        return result;
    }) as unknown as ExprType<FunctionType<[C, C], OptionType<DictType<EastType, EastType>>>>;
}

/**
 * Read a reference record's rows in a window through its source of a
 * builder's slice (#1551): every row overlapping `[from, to)`, by its key, as
 * its row's bytes — whatever the source's choices hold, since the builder's
 * check reads them and a check reads every row, whatever the rail hides. The
 * window is read on the source's range's field through an interval index from
 * that field led by no field, so a row that starts before the window and runs
 * into it is among them; the record is never read whole.
 * @param part - The `reference` source of the builder's slice, bound in the builder's payload.
 * @param row - The reference record's row type.
 * @param label - The builder, as its refusals name it.
 * @returns `(from, to)` → the window's rows by key, each its row's beast2 bytes; `none` while the read is in flight.
 *   Refused as it reads when the source holds no range, or declares no interval index from its range's field led by no field.
 * @throws {Error} When the source is not a record Slice over a record keyed by String with joined rows.
 */
export function scheduleReferenceWindow(part: ScheduleKindPart, row: EastType, label: string):
    ExprType<FunctionType<[DateTimeType, DateTimeType], OptionType<DictType<StringType, BlobType>>>> {
    const entriesType = checkedSource(part, "reference", StringType, row, label);
    const Held = DictType(StringType, BlobType);
    return East.function([DateTimeType, DateTimeType], OptionType(Held), ($, from, to) => {
        // The source as the builder bound it, its members read here: the reader captures the source alone.
        const source = $.const(part as unknown as Source);
        const config = $.const(source.config);
        const countWhere = $.const(source.countWhere);
        const pageWhere = $.const(source.pageWhere);
        const id = $.const(source.data.id);
        const revision = $.const(source.data.revision);
        // Its range's field: where the builder writes its window, and what the window is read by.
        const field = $.let("");
        $.match(config.range, {
            none: $2 => {
                $2.error(`${label}: the slice's reference source holds no range — bind it reference: { source: Data.bindPaged(record, { indexes }), ` +
                    "range: \"<its start field>\" }, its record read through an interval index from that field");
            },
            some: ($2, name) => { $2.assign(field, name); },
        });
        // An interval index from that field, led by no field: the window's rows by overlap, a row running into it among them.
        const index = intervalIndex($ as unknown as BlockBuilder<EastType>, config, field, undefined);
        $.if(index.supported.not(), $2 => {
            $2.error(`${label}: the slice's reference source reads its window through an interval index from its range's field, led by no field — ` +
                "declare index.interval({ from: \"<its start field>\", to: \"<its end field>\" }) among the record's indexes and list it in Data.bindPaged's indexes");
        });
        // The window alone, on the range's field, as a kind's window is printed: no choice of the source's narrows what the check reads.
        const window = windowWhere($ as unknown as BlockBuilder<EastType>, DateTimeType, field, from, to, index.optional, undefined, false);
        const result = $.let(none, OptionType(Held));
        // The window's rows, read a page at a time once their count is known, each kept as its row's bytes.
        $.match(recordSliceReadPlatform([entriesType], id, revision, countWhere, pageWhere, window), {
            some: ($2, entries) => {
                const held = $2.let(new Map(), Held);
                $2.for(entries, ($3, entry) => {
                    $3.match(entry.row, {
                        none: $4 => { $4.error(`${label}: the slice's reference source reads no rows — bind it with Data.bindPaged with join: true`); },
                        some: ($4, value) => { $4(held.insert(entry.key as ExprType<StringType>, East.Blob.encodeBeast(value, "v2"))); },
                    });
                });
                $2.assign(result, some(held));
            },
        });
        return result;
    }) as unknown as ExprType<FunctionType<[DateTimeType, DateTimeType], OptionType<DictType<StringType, BlobType>>>>;
}

/**
 * Count a window's events through a kind's source before one is read: the
 * count {@link scheduleRecordWindow} asks first over the same window — the same
 * searches, so a count and its window's read ask e3 once.
 * @param part - The kind's source of its builder's slice, bound in the builder's payload.
 * @param slot - The kind's slot, which names its source.
 * @param key - Original record key type.
 * @param row - Record row type.
 * @param start - Interval start field.
 * @param end - Interval end field (the same field for an instant).
 * @param optional - Whether the time fields admit backlog rows: a row with no start is in no window, and not counted.
 * @param label - Kind name used by authoring errors.
 * @returns `(from, to)` → how many of the source's events overlap `[from, to)`, under its narrowing; `none` while the
 *   count is in flight. Refused as it counts, as the window's read is.
 * @throws {Error} When the source is not a record Slice over this event record with joined rows.
 */
export function scheduleRecordCount<C extends DateTimeType | FloatType = DateTimeType>(
    part: ScheduleKindPart, slot: string, key: EastType, row: EastType, start: string, end: string,
    optional: boolean, label: string, coordType: C = DateTimeType as C,
): ExprType<FunctionType<[C, C], OptionType<IntegerType>>> {
    checkedSource(part, slot, key, row, label);
    return East.function([coordType, coordType], OptionType(IntegerType), ($, from, to) => {
        const source = $.const(part as unknown as Source);
        const countWhere = $.const(source.countWhere);
        return countWhere(windowRead($ as unknown as BlockBuilder<EastType>, coordType, source, from as ExprType<C>, to as ExprType<C>, start, end, optional, false, label));
    }) as unknown as ExprType<FunctionType<[C, C], OptionType<IntegerType>>>;
}
