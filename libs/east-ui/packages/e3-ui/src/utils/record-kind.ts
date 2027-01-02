/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A kind over the app's own record: what the Schematic's kinds (#1386) and the
 * Flowchart's (#1500) share. A kind maps the fields of the app's row to the
 * builder's roles and closes the record behind East functions over beast2
 * bytes — its stored rows a read holds, each one's roles beside its bytes; a
 * drafted row's roles; the fields an author's card sets, any field at any
 * depth; the shared editing session over the record with its patch door; the
 * record read by key; its history, its form, its own Details and the app's
 * check — so a builder's payload is one type whatever the rows hold, and its
 * renderer needs no row type.
 *
 * A kind's record is bound three ways, as each builder's binding check tells
 * them apart: `Record.bind(record)` with its patch door, editable — read
 * whole, or through its source of the builder's slice with `entries:
 * Data.bindPaged(record)` beside it; `Data.bind(record)`, read only and whole;
 * or `Data.bindPaged(record)`, read only, through its source. Each builder
 * keeps its own check and its own words; what this module holds is the same
 * for every builder.
 *
 * A kind's record may be keyed by any type a Dict takes. Its keys travel as
 * text, a String key as itself and any other as East prints it, so the wire is
 * one type whatever the key; an accessor, a kind's roles and the app's check
 * hear each key parsed back at the record's key type, and its session writes
 * a Save at it.
 *
 * A kind whose builder adds rows to its record declares how a new row is
 * keyed ({@link KindRowKeys}), the same in every builder: its `rowKey` builds
 * the key from the row, or its `newKey` makes one from the keys taken — one
 * or neither — and its `keyField` names the field of the row that holds the
 * key too, a field its `rowKey` never reads.
 *
 * @packageDocumentation
 */

import {
    ArrayType, AsyncFunctionType, BlobType, BooleanType, DictType, East, EastTypeType, Expr, FunctionType, IntegerType, OptionType, PatchType, SetType, StringType,
    StructType, TypeMismatchError, isSubtype, isTypeEqual, none, printType, some, toEastTypeValue, variant,
    type EastType, type ExprType, type NullType, type SubtypeExprOrValue,
} from "@elaraai/east";
import { LiteralValueType } from "@elaraai/east/internal";
import { RecordCommitInfoType } from "@elaraai/e3-types";
import type { UIComponentType } from "@elaraai/east-ui";
import {
    EditingReadinessType, EditingType, Fields, FieldSpecType, RecordSliceBindType, RecordSliceReadType, recordSliceReadPlatform, resolveRowSource,
    type FieldHints, type RecordSliceConfigType, type RecordSliceStateType,
} from "@elaraai/east-ui/internal";
import {
    RecordOutcomeType, checkRecordKeyField, externalLockReasonOf, recordExternalSourcesOf, recordSourcesOf, resolvedSolutionSource,
    type RecordBindingSource, type RecordKeyField,
} from "../bind/record.js";
import { ItemColorsType } from "../color/types.js";
import { scheduleAccessor } from "../schedule/accessor.js";
import { checkKeyField, fieldOf, fieldSetters, keyFieldValue, type KeyField } from "../schedule/fields.js";
import { keyFieldHints, scheduleEntriesSeam, scheduleRecordSession } from "../schedule/session.js";
import { ScheduleEntriesType, ScheduleFieldWriteType, ScheduleNewKeyType, ScheduleReadyEntryType } from "../schedule/types.js";
import { checkEntries, keyOfText, keyTextOf, optionOf, scheduleEntryByKey, scheduleLastKey, scheduleLastKeyInCase, typeText } from "../schedule/window.js";
import { RowInspectorType, rowInspector } from "./row-inspector.js";
import { rowReadIn } from "./row-reads.js";

// ============================================================================
// The wire
// ============================================================================

/** A record's commits, newest first, as its handle reads them. */
export const KindHistoryType = FunctionType([], OptionType(ArrayType(RecordCommitInfoType)));

/** Type representing {@link KindHistoryType}. */
export type KindHistoryType = typeof KindHistoryType;

/** The author's check over drafted entries, one result each. */
export const KindReadyType = FunctionType([ArrayType(ScheduleReadyEntryType)], ArrayType(EditingReadinessType));

/** Type representing {@link KindReadyType}. */
export type KindReadyType = typeof KindReadyType;

/**
 * The kind's fail-closed lock check over entries: one `Option<String>` lock reason per entry, in order —
 * composite external sources checked strictly before any app lock callback, and any failure locking fail-closed.
 */
export const KindLockedType = FunctionType([ArrayType(ScheduleReadyEntryType)], ArrayType(OptionType(StringType)));

/** Type representing {@link KindLockedType}. */
export type KindLockedType = typeof KindLockedType;

/** An author's lock predicate over a row and its key: an `Option<String>` lock reason, or a `Boolean`. */
export type KindLockedAccessor<R extends EastType = StructType, K extends EastType = EastType> =
    (row: ExprType<R>, key: ExprType<K>) => SubtypeExprOrValue<OptionType<StringType>> | SubtypeExprOrValue<BooleanType>;

/**
 * Reifies an author's `locked(row, key)` accessor into an East function returning `Option<String>` —
 * lifting a `Boolean` result (`true` → `some("Locked")`, `false` → `none`) and preserving an `Option<String>` reason.
 */
export function normalizeLockedAccessor(
    rowType: EastType,
    keyType: EastType,
    where: string,
    fn: unknown,
): ExprType<FunctionType<[EastType, EastType], OptionType<StringType>>> {
    if (typeof fn !== "function") {
        throw new Error(`${where}: \`locked\` is an accessor, (row, key) => Option<String> | Boolean`);
    }
    const accessor = fn as (row: ExprType<EastType>, key: ExprType<EastType>) => unknown;
    try {
        return East.function([rowType, keyType], OptionType(StringType), ($, row, key) => {
            const raw = accessor(row, key);
            if (typeof raw === "boolean") {
                return East.value(raw ? some("Locked") : none, OptionType(StringType));
            }
            if (raw instanceof Expr) {
                const rawType = Expr.type(raw as Expr) as EastType;
                if (isTypeEqual(rawType, BooleanType)) {
                    return (raw as ExprType<BooleanType>).ifElse(
                        () => East.value(some("Locked"), OptionType(StringType)),
                        () => East.value(none, OptionType(StringType)),
                    );
                }
            }
            return $.const(raw as SubtypeExprOrValue<OptionType<StringType>>, OptionType(StringType));
        }) as unknown as ExprType<FunctionType<[EastType, EastType], OptionType<StringType>>>;
    } catch (err) {
        if (!(err instanceof TypeMismatchError)) throw err;
        const inferred = East.function([rowType, keyType], undefined, (_$, row, key) => accessor(row, key) as ExprType<EastType>);
        const returns = printType((Expr.type(inferred as unknown as Expr) as FunctionType).output as EastType);
        throw new Error(`${where}: \`locked\` answers whether the row is locked, an Option<String> or Boolean — and this one returns ${returns}`);
    }
}

/**
 * Builds a fail-closed per-row lock evaluator `(row, key) => Option<String>`:
 * 1. Composite external sources are checked strictly BEFORE the user callback (which is never run on external rows).
 * 2. If the user callback throws, the row fails closed with `some("Locked: lock check failed")`.
 * Returns `undefined` when there are neither external sources nor a user callback (emitting zero IR).
 */
export function lockedEvalOf(
    keyType: EastType,
    rowType: EastType,
    externalSources: readonly string[],
    userLocked: ExprType<FunctionType<[EastType, EastType], OptionType<StringType>>> | undefined,
): ExprType<FunctionType<[EastType, EastType], OptionType<StringType>>> | undefined {
    const extFn = externalLockReasonOf(keyType, externalSources);
    if (extFn === undefined && userLocked === undefined) return undefined;
    return East.function([rowType, keyType], OptionType(StringType), ($, row, key) => {
        const result = $.let(East.value(none, OptionType(StringType)), OptionType(StringType));
        if (extFn !== undefined) {
            const extOf = $.const(extFn);
            $.assign(result, extOf(key));
        }
        if (userLocked !== undefined) {
            const check = $.const(userLocked);
            $.if(result.hasTag("none"), ($2) => {
                $2.assign(result, some(East.value("Locked: lock check failed", StringType)));
                $2.try(($3) => {
                    $3.assign(result, check(row, key));
                }).catch(() => {});
            });
        }
        return result;
    }) as unknown as ExprType<FunctionType<[EastType, EastType], OptionType<StringType>>>;
}

/**
 * Convenience helper for kinds (`Plan.links`, `Flowchart.*`, `Schematic.*`): builds the fail-closed per-row lock
 * evaluator `(row, key) => Option<String>` from a `KindBinding` and an optional user `locked` accessor, or returns
 * `undefined` when neither external composite sources nor a user callback are present.
 */
export function kindLockEval(
    bound: Pick<KindBinding, "form" | "keyType" | "rowType" | "sources">,
    where: string,
    locked: unknown,
): ExprType<FunctionType<[EastType, EastType], OptionType<StringType>>> | undefined {
    const externalSources = bound.form === "record" ? bound.sources.filter((s) => s.external).map((s) => s.name) : [];
    const userLocked = locked === undefined ? undefined : normalizeLockedAccessor(bound.rowType, bound.keyType, where, locked);
    return lockedEvalOf(bound.keyType, bound.rowType, externalSources, userLocked);
}

/**
 * Builds a fail-closed batch lock evaluator `Array<ScheduleReadyEntry> => Array<Option<String>>`:
 * - Key parse failure fails closed (`some("Locked: key check failed")`).
 * - External composite source check runs strictly BEFORE row decode or user callback.
 * - Row decode, copy projection, or user callback failure fails closed (`some("Locked: lock check failed")`).
 * Returns `undefined` when there are neither external sources nor a user callback.
 */
export function lockedBatchOf(
    keyType: EastType,
    rowType: EastType,
    externalSources: readonly string[],
    userLocked: ExprType<FunctionType<[EastType, EastType], OptionType<StringType>>> | undefined,
    copyOf?: ExprType<FunctionType<[EastType, EastType], EastType>>,
): ExprType<KindLockedType> | undefined {
    const extFn = externalLockReasonOf(keyType, externalSources);
    if (extFn === undefined && userLocked === undefined) return undefined;
    const keyOf = keyOfText(keyType);
    return East.function([ArrayType(ScheduleReadyEntryType)], ArrayType(OptionType(StringType)), ($, batch) => {
        const parse = $.const(keyOf);
        const extOf = extFn === undefined ? undefined : $.const(extFn);
        const check = userLocked === undefined ? undefined : $.const(userLocked);
        const copy = copyOf === undefined ? undefined : $.const(copyOf);
        return batch.map(($2, item) => {
            const result = $2.let(some(East.value("Locked: key check failed", StringType)), OptionType(StringType));
            $2.try(($3) => {
                const key = $3.const(parse(item.id));
                $3.assign(result, extOf === undefined ? East.value(none, OptionType(StringType)) : extOf(key));
                if (check !== undefined) {
                    $3.if(result.hasTag("none"), ($4) => {
                        $4.assign(result, some(East.value("Locked: lock check failed", StringType)));
                        $4.try(($5) => {
                            const row = $5.const(item.entry.decodeBeast(rowType, "v2"));
                            $5.assign(result, copy === undefined ? check(row, key) : check(copy(key, row), key));
                        }).catch(() => {});
                    });
                }
            }).catch(() => {});
            return result;
        });
    });
}

/**
 * Every colouring a kind lists, asked of one row (east-workspace#2172): a
 * function from the row to its answers, in the kind's order, which a stored
 * row and a drafted one are both asked by.
 *
 * Each is asked in a `try` of its own, as the app's lock is: one that throws
 * answers Null, as for a row with no value, and costs the row nothing else.
 *
 * @param rowType - The type of what each is given: the row's, or its copy's (#1725)
 * @param colorings - Each colouring's answer of a row (`coloringsOf`)
 * @returns `(row)` → its answer to each; `undefined` for a kind that lists none (emitting zero IR)
 */
export function colorsEvalOf(
    rowType: EastType,
    colorings: readonly ExprType<FunctionType<[EastType], LiteralValueType>>[],
): ExprType<FunctionType<[EastType], ItemColorsType>> | undefined {
    if (colorings.length === 0) return undefined;
    return East.function([rowType], ItemColorsType, ($, row) => {
        const answers = $.let([], ItemColorsType);
        for (const coloring of colorings) {
            const ask = $.const(coloring);
            const answer = $.let(variant("Null", null), LiteralValueType);
            $.try(($2) => {
                $2.assign(answer, ask(row));
            }).catch(() => {});
            $(answers.pushLast(answer));
        }
        return answers;
    }) as unknown as ExprType<FunctionType<[EastType], ItemColorsType>>;
}

/**
 * What every kind over the app's record carries: how the record is read and
 * written, and the inspector's form.
 *
 * @property editable - Whether the record is bound with its patch door: what its gestures, drops and edits write
 * @property editing - The shared session over the record, with its patch door; `none` for a record bound read only
 * @property entries - The record read by key, for a record read through its source or bound with `Data.bindPaged`; `none` for one read whole
 * @property newKey - The app's rule for a new row's key (`newKey`): given the keys taken, each as its text, one that is not; `none` for a kind given none, or whose builder adds no row
 * @property history - The record's commits, newest first; `none` for a record bound with `Data.bind` or `Data.bindPaged`
 * @property fields - The inspector's form over the fields no role writes (`Fields`) — and over a Schematic item's centre and box and a zone's box, which a hint holds to their bounds (#1585)
 * @property together - Its fields that are one value, a list for each value: an item's x and y, a state's lane and order, a link's two ends, the one it leads from first. Changed by two people, such a value is one conflict
 * @property inspector - The kind's own Details in place of its form, over bytes
 * @property ready - The app's check on drafted rows, one result each
 * @property set - The row with each field write applied in order — a field at any depth, its value as bytes at the field's type — and every other field as it was: what an author's card dropped on a row sets (#1390); `none` for a write naming no field of the row
 * @property rowType - The record's row type
 */
export const KindSideFields = {
    editable: BooleanType,
    editing: OptionType(EditingType),
    entries: OptionType(ScheduleEntriesType),
    newKey: OptionType(ScheduleNewKeyType),
    history: OptionType(KindHistoryType),
    fields: ArrayType(FieldSpecType),
    together: ArrayType(ArrayType(StringType)),
    inspector: OptionType(RowInspectorType),
    ready: OptionType(KindReadyType),
    locked: OptionType(KindLockedType),
    externalSources: ArrayType(StringType),
    solutionSource: OptionType(StringType),
    set: FunctionType([BlobType, ArrayType(ScheduleFieldWriteType)], OptionType(BlobType)),
    rowType: EastTypeType,
} as const;

// ============================================================================
// The binding
// ============================================================================

/** A kind's record, bound: how, its handle, its key type, its row type, and its composite sources (if any). */
export interface KindBinding {
    /** `record`: `Record.bind` with its patch door, editable; `data`: `Data.bind`, read whole; `paged`: `Data.bindPaged`, read through a source. */
    readonly form: "record" | "data" | "paged";
    /** The binding's handle. */
    readonly handle: ExprType<EastType>;
    /** The record's key type: what its accessors and the app's check hear a key at, and what its session writes a Save at. */
    readonly keyType: EastType;
    /** The record's row type. */
    readonly rowType: StructType;
    /** Composite sources carried by `Record.bind(compositeRecord)`; empty for plain records and non-Record bindings. */
    readonly sources: readonly RecordBindingSource[];
}

/**
 * How a builder's refusals of a kind's binding read: each builder names the
 * forms it takes, and what its rows are, in its own words.
 */
export interface KindBindingWords {
    /** What is refused that is no binding of the app's record of structs — `why` what was given, after it. */
    readonly refuse: (why: string) => string;
    /** For a kind read whole only: why a `Data.bindPaged` binding is refused. Left out, the kind may be read through a source. */
    readonly whole?: string | undefined;
    /** Why a paged read serving the record's indexes is refused. */
    readonly indexes: string;
    /** Why a paged read of an index's window is refused. */
    readonly window: string;
    /** The refusal of a record that holds no rows by key, each a struct — given what it holds. */
    readonly rows: (holds: string) => string;
    /** What a paged binding is named by, where it is checked to be the record's own entries. */
    readonly paged: string;
    /** The refusal of a `Record.bind` without its patch door. */
    readonly door: string;
}

/**
 * Tells a kind's binding by its handle's East struct (`bind/sources.ts`'
 * rule): a `page` field is `Data.bindPaged`'s, a `mutate` field
 * `Record.bind`'s — checked for its patch door — and any other `Data.bind`'s.
 * The one check every builder's kinds run, each refusing in its own words.
 *
 * @param record - What the kind was given
 * @param where - The kind, as a refusal names it
 * @param words - The builder's words for each refusal
 * @returns The binding
 * @throws {Error} In the builder's words: anything but a binding of a record of structs; a paged binding for a kind
 *   read whole, one serving the record's indexes or an index's window, or one naming no snapshot; and a `Record.bind`
 *   without its patch door
 */
export function kindBinding(record: unknown, where: string, words: KindBindingWords): KindBinding {
    const refuse = (why: string): never => { throw new Error(words.refuse(why)); };
    if (!(record instanceof Expr)) return refuse("");
    const type = Expr.type(record) as EastType;
    const fields = type.type === "Struct" ? type.fields as Record<string, EastType> : undefined;
    if (fields === undefined) return refuse(` — and this is ${printType(type)}`);
    let form: KindBinding["form"];
    let recordType: EastType;
    if (fields["page"] !== undefined) {
        if (words.whole !== undefined) return refuse(words.whole);
        form = "paged";
        if (fields["indexes"] !== undefined) return refuse(words.indexes);
        const resolved = resolveRowSource(record, where);
        if (resolved.kind !== "paged") return refuse(words.window);
        recordType = resolved.collectionType;
    } else {
        form = fields["mutate"] !== undefined ? "record" : "data";
        const read = fields["read"];
        if (read === undefined || read.type !== "Function" || read.inputs.length !== 0 || fields["binding"] === undefined) return refuse("");
        recordType = read.output as EastType;
    }
    if (recordType.type !== "Dict" || (recordType.value as EastType).type !== "Struct") throw new Error(words.rows(typeText(recordType)));
    const rowType = recordType.value as StructType;
    // A paged read of the record's own entries, at the snapshot every read of it is at, keyed as the record is.
    if (form === "paged") checkEntries(record, recordType.key as EastType, rowType, words.paged);
    if (form === "record") {
        // The patch door: the record's mutation.patch(), the mutation named `patch` taking the record's patch.
        const commit = fields["commit"];
        const door = commit?.type === "Struct" ? (commit.fields as Record<string, EastType>)["patch"] : undefined;
        if (door === undefined || !isTypeEqual(door, AsyncFunctionType([StringType, PatchType(recordType)], RecordOutcomeType))) throw new Error(words.door);
    }
    return {
        form,
        handle: record as ExprType<EastType>,
        keyType: recordType.key as EastType,
        rowType,
        sources: form === "record" ? recordSourcesOf(record) : [],
    };
}

/**
 * An accessor of a row and its key, the key at the record's key type: what a
 * computed role is.
 *
 * @typeParam R - The record's row type
 * @typeParam T - The type it returns
 * @typeParam K - The record's key type
 */
export type KindAccessor<R extends EastType, T extends EastType, K extends EastType = StringType> =
    (row: ExprType<R>, key: ExprType<K>) => SubtypeExprOrValue<T>;

/** A kind's own Details: an East function over the row and its writer, as the Sheet's are. */
export type KindRowInspector<R extends StructType> = SubtypeExprOrValue<FunctionType<[R, FunctionType<[R], NullType>], UIComponentType>>;

// ============================================================================
// The reads
// ============================================================================

/** A kind's rows, by key at the record's key type: what a read of it gives; `none` while it is in flight. */
export type KindRowsRead = ExprType<FunctionType<[], OptionType<DictType<EastType, EastType>>>>;

/** A kind's roles, from a row and its key at the record's key type. */
type KindRolesOf = ExprType<FunctionType<[EastType, EastType], EastType>>;

/**
 * A kind's record read whole: its binding's `read()` — `Record.bind`'s or
 * `Data.bind`'s — by key.
 *
 * @param handle - The record's binding
 * @param keyType - Its key type
 * @param rowType - Its row type
 * @returns `()` → the record's rows, by key
 */
export function kindWholeRows(handle: ExprType<EastType>, keyType: EastType, rowType: StructType): KindRowsRead {
    const Held = DictType(keyType, rowType);
    const read = (handle as unknown as { read: () => ExprType<DictType<EastType, StructType>> }).read;
    return East.function([], OptionType(Held), (_$) => East.value(some(read()) as never, OptionType(Held))) as unknown as KindRowsRead;
}

/**
 * A kind's narrowing read complete through its source of the builder's slice
 * — the record slice's `PagedScan`, over `recordSliceReadPlatform` — answering
 * `none` while a search or a page is in flight.
 *
 * Through its source a kind reads what its narrowing holds and nothing else:
 * the source's choices, each as the rail holds it, with its page's scope
 * (#1621). Read with `every`, it reads every row through its source instead —
 * every row its page's scope holds, which no choice changes, on a scoped page —
 * and never the viewer's choices, so a choice reads none of its rows again: the
 * renderer draws the rows the choices leave out as context, from the source's
 * shown keys. An entry's row is its `row` — the source joins it — or its
 * `value`, for an index that carries the whole row.
 *
 * @param part - The kind's source of the slice, bound once in the builder's payload (`recordSources(…).bind($)`)
 * @param source - The source's name
 * @param keyType - The kind's record's key type
 * @param rowType - The kind's record's row type
 * @param where - The kind, as a refusal names it
 * @param every - Whether it reads every row — every row its page's scope holds (#1621) — the viewer's choices read nowhere: what they leave out draws as context
 * @param remedy - How the refusal of a source over another record names the source to give
 * @returns `()` → the rows the narrowing holds — or every row — by key; `none` while a search or a page is in flight
 * @throws {Error} When the source narrows another record — its entries keyed or holding rows of other types — or reads
 *   neither its rows nor an index carrying them
 */
export function kindSourceRows(part: ExprType<StructType>, source: string, keyType: EastType, rowType: StructType, where: string, every: boolean,
    remedy: string): KindRowsRead {
    const type = Expr.type(part as unknown as Expr) as EastType;
    const fields = type.type === "Struct" ? type.fields as Record<string, EastType> : {};
    const data = fields["data"];
    const page = fields["pageWhere"];
    const output = page?.type === "Function" ? page.output : undefined;
    const collection = output === undefined ? undefined : optionOf(output);
    const entry = collection?.type === "Array" ? collection.value as EastType : undefined;
    const entryFields = entry?.type === "Struct" ? entry.fields as Record<string, EastType> : undefined;
    const keyed = entryFields?.["key"] !== undefined && isTypeEqual(entryFields["key"], keyType);
    // An entry's row: its `row`, which a joined read fills, or its `value`, when the index carries the whole row.
    const joined = entryFields?.["row"] !== undefined && isTypeEqual(entryFields["row"], OptionType(rowType));
    const carried = entryFields?.["value"] !== undefined && isTypeEqual(entryFields["value"], rowType);
    const pages = page?.type === "Function" && page.inputs.length === 3 && isTypeEqual(page.inputs[0]!, RecordSliceReadType)
        && isTypeEqual(page.inputs[1]!, IntegerType) && isTypeEqual(page.inputs[2]!, IntegerType);
    const identified = data?.type === "Struct" && data.fields["id"] !== undefined && isTypeEqual(data.fields["id"], StringType)
        && data.fields["revision"] !== undefined && data.fields["revision"].type === "Function";
    const sliced = Object.entries(RecordSliceBindType.fields).every(([name, expected]) => fields[name] !== undefined && isSubtype(fields[name]!, expected));
    if (!pages || !keyed || !(joined || carried) || !identified || !sliced) {
        throw new Error(`${where}: the slice's source "${source}" narrows another record — ${remedy}: ` +
            `Data.bindPaged(record, { indexes }), its rows joined or carried by its indexes`);
    }
    const Held = DictType(keyType, rowType);
    const Entries = collection as ArrayType<StructType<{ key: EastType; row: OptionType<EastType>; value: EastType }>>;
    const noRows = `${where}: the slice's source "${source}" reads no rows — bind it with Data.bindPaged(record, { indexes, join: true })`;
    return East.function([], OptionType(Held), ($) => {
        // The source as the payload bound it, its members read here: the read captures the source alone.
        const bound = $.const(part as unknown as ExprType<StructType<{
            config: RecordSliceConfigType;
            read: FunctionType<[], RecordSliceStateType>;
            countWhere: FunctionType<[typeof RecordSliceReadType], OptionType<IntegerType>>;
            pageWhere: FunctionType<[typeof RecordSliceReadType, IntegerType, IntegerType], OptionType<typeof Entries>>;
            data: StructType<{ id: StringType; revision: FunctionType<[], OptionType<StringType>> }>;
        }>>);
        const countWhere = $.const(bound.countWhere);
        const pageWhere = $.const(bound.pageWhere);
        const id = $.const(bound.data.id);
        const revision = $.const(bound.data.revision);
        // The read: with `every`, the page's scope alone (#1621) — every row, on a page with none — the source's state
        // read nowhere, so a choice reads nothing again and the renderer dims what it leaves out; else the rail's, each
        // of the source's choices with the scope. Never a read by area.
        let taken: ExprType<typeof RecordSliceReadType>;
        if (every) {
            const config = $.const(bound.config);
            taken = $.let({ where: config.scope, area: none }, RecordSliceReadType);
        } else {
            const read = $.const(bound.read);
            const state = $.const(read());
            taken = $.let({ where: state.where, area: none }, RecordSliceReadType);
        }
        const result = $.let(none, OptionType(Held));
        $.match(recordSliceReadPlatform([Entries], id, revision, countWhere, pageWhere, taken), {
            some: ($2, entries) => {
                const held = $2.let(new Map(), Held);
                $2.for(entries, ($3, e) => {
                    if (joined) {
                        $3.match(e.row, {
                            some: ($4, row) => { $4(held.insert(e.key as never, row as never)); },
                            none: ($4) => {
                                if (carried) $4(held.insert(e.key as never, e.value as never));
                                else $4.error(noRows);
                            },
                        });
                    } else {
                        $3(held.insert(e.key as never, e.value as never));
                    }
                });
                $2.assign(result, some(held));
            },
        });
        return result;
    }) as unknown as KindRowsRead;
}

// ============================================================================
// The roles
// ============================================================================

/**
 * A field's type by name, refused naming the role when the row lacks it.
 *
 * @param rowType - The kind's row type
 * @param where - The kind, as a refusal names it
 * @returns `(role, name)` → the field's type
 */
export function fieldTypeOf(rowType: StructType, where: string) {
    const fields = rowType.fields as Record<string, EastType>;
    return (role: string, name: string): EastType => {
        const type = fields[name];
        if (type === undefined) throw new Error(`${where}: \`${role}\` names "${name}", a field the row does not have (${Object.keys(fields).join(", ")})`);
        return type;
    };
}

/**
 * A role naming a field of one type: the field's name, refused naming the
 * role, the field and its type.
 *
 * @param rowType - The kind's row type
 * @param where - The kind, as a refusal names it
 * @returns `(role, name, type, what)` → the field's name; `undefined` for a role not given
 */
export function roleField(rowType: StructType, where: string) {
    const typeOf = fieldTypeOf(rowType, where);
    return (role: string, name: string | undefined, type: EastType, what: string): string | undefined => {
        if (name === undefined) return undefined;
        const held = typeOf(role, name);
        if (!isTypeEqual(held, type)) throw new Error(`${where}: \`${role}\` names ${what} — "${name}" holds ${typeText(held)}`);
        return name;
    };
}

/**
 * An accessor role, reified once and held to the type it returns, naming the
 * role and what it returns.
 *
 * @typeParam T - The type it returns
 * @param keyType - The kind's key type: the key the accessor hears
 * @param rowType - The kind's row type
 * @param where - The kind, as a refusal names it
 * @param role - The role, as the refusal names it
 * @param out - The type it returns
 * @param what - What it returns, as the refusal says it
 * @param fn - What the kind was given
 * @returns The accessor, reified; `undefined` when not given
 * @throws {Error} When it is no function, or returns another type
 */
export function accessorRole<T extends EastType>(keyType: EastType, rowType: StructType, where: string, role: string, out: T, what: string, fn: unknown) {
    if (fn === undefined) return undefined;
    if (typeof fn !== "function") throw new Error(`${where}: \`${role}\` is an accessor, (row, key) => ${what}`);
    return scheduleAccessor(rowType, keyType, out, fn as (row: ExprType<EastType>, key: ExprType<EastType>) => SubtypeExprOrValue<T>,
        (returns) => `${where}: \`${role}\` returns ${what} — and this one returns ${returns}`);
}

/**
 * A declaration's `newKey`, checked and put on the wire: the app's rule for a
 * new row's key — an East function from the keys taken to a new one, at the
 * record's key type — over the keys' text, as rows' ids are: a String key's
 * function as it is, any other key's read from its text and printed back.
 * What every builder that adds rows to a record takes.
 *
 * @param keyType - The record's key type
 * @param where - The declaration, as a refusal names it
 * @param newKey - What it was given
 * @returns The rule over the keys' text
 * @throws {Error} When it is no East function from a Set of the record's keys to one, naming both types
 */
export function newKeyOf(keyType: EastType, where: string, newKey: unknown): ExprType<ScheduleNewKeyType> {
    const fn = East.value(newKey as SubtypeExprOrValue<EastType>) as ExprType<EastType>;
    const type = Expr.type(fn as Expr<EastType>) as EastType;
    if (type.type !== "Function" || type.inputs.length !== 1 || !isTypeEqual(type.inputs[0]!, SetType(keyType)) || !isTypeEqual(type.output, keyType)) {
        throw new Error(`${where}: \`newKey\` takes the keys taken and gives a new one — an East function from ${printType(SetType(keyType))} to ${printType(keyType)}`);
    }
    if (keyType.type === "String") return fn as ExprType<ScheduleNewKeyType>;
    return East.function([SetType(StringType)], StringType, ($, taken) => {
        const mint = $.const(fn as ExprType<FunctionType<[SetType<EastType>], EastType>>);
        return East.print(mint(taken.toSet((_$, id) => id.parse(keyType))));
    });
}

/**
 * Refuses a declaration given both ways a new row's key is decided — `rowKey`,
 * built from the row, and `newKey`, made from the keys taken: a declaration
 * gives one or neither, in every builder.
 *
 * @param where - The declaration, as the refusal names it
 * @param config - What it was given
 * @throws {Error} When it is given both, naming them
 */
export function checkOneKeyRule(where: string, config: { readonly rowKey?: unknown; readonly newKey?: unknown }): void {
    if (config.rowKey === undefined || config.newKey === undefined) return;
    throw new Error(`${where}: \`rowKey\` and \`newKey\` each decide a new row's key — give one: \`rowKey\` builds it from the row, \`newKey\` makes it from the keys taken`);
}

/**
 * A new row's key, built from its row by the app (#1549): what a kind's `rowKey`
 * takes — `(move) => ({ from: move.from, to: move.to })`.
 *
 * @typeParam R - The record's row type
 * @typeParam K - The record's key type
 */
export type KindKeyBuilder<R extends EastType, K extends EastType> = (row: ExprType<R>) => SubtypeExprOrValue<K>;

/**
 * A kind's `rowKey`, reified once and held to the record's key type (#1549): on
 * the wire, a new row's key's text from the row's bytes — a String key as
 * itself, any other as East prints it — which the renderer makes a new row
 * under, and moves the row to as an edit changes what it reads. It reads no
 * field its declaration's `keyField` names: that field holds a copy of the
 * key, which the builder keeps there, so a key built from it would be built
 * from itself. Beside a `keyField` it hands the row whole to no function that
 * cannot be read where it is declared — a platform function, a function held
 * in a value — which may read the field unseen.
 *
 * @param keyType - The record's key type
 * @param rowType - The record's row type
 * @param where - The kind, as a refusal names it
 * @param noun - A row of the kind, as the refusal names it (`a transition`)
 * @param fn - What the kind was given
 * @param keyField - The field its declaration says holds each row's key; `undefined` for a declaration naming none
 * @returns `(bytes)` → the key's text; `undefined` when not given
 * @throws {Error} When it is no function, builds a key of another type than the record's, naming both, reads the
 *   field `keyField` names, naming it, or — beside a `keyField` — hands the row whole to a function that cannot be
 *   read where it is declared, which may read it
 */
export function keyBuilderOf(keyType: EastType, rowType: StructType, where: string, noun: string, fn: unknown,
    keyField: string | undefined): ExprType<FunctionType<[BlobType], StringType>> | undefined {
    if (fn === undefined) return undefined;
    if (typeof fn !== "function") throw new Error(`${where}: \`rowKey\` builds ${noun}'s key from its row, (row) => …`);
    const author = fn as (row: ExprType<EastType>) => SubtypeExprOrValue<EastType>;
    let built: ExprType<FunctionType<[EastType], EastType>>;
    try {
        built = East.function([rowType], keyType, (_$, row) => author(row)) as unknown as ExprType<FunctionType<[EastType], EastType>>;
    } catch (err) {
        if (!(err instanceof TypeMismatchError)) throw err;
        // What it builds, as East infers it from its own body.
        const inferred = East.function([rowType], undefined, (_$, row) => author(row) as ExprType<EastType>);
        const builds = (Expr.type(inferred as unknown as Expr) as FunctionType).output as EastType;
        throw new Error(`${where}: \`rowKey\` builds ${noun}'s key, of the record's key type ${typeText(keyType)} — and this one builds ${typeText(builds)}`);
    }
    // The key field holds a copy of the key, kept there by the builder: a key that reads it is built from itself.
    const read = keyField === undefined ? undefined : rowReadIn(built, new Set([keyField]));
    if (read?.kind === "reads") {
        throw new Error(`${where}: \`rowKey\` reads "${keyField}", the field \`keyField\` names — that field holds a copy of ${noun}'s key, kept there by its builder, ` +
            "so no key is built from it: leave `keyField` out, and `rowKey` alone keys each one by what the field holds");
    }
    // A function handed the row whole that the walk cannot see into — a platform function, a function held in a value —
    // may read the field: what cannot be told is refused, never let through.
    if (read?.kind === "opaque") {
        throw new Error(`${where}: \`rowKey\` hands the row to a function that cannot be read where it is declared, so whether it reads "${keyField}", ` +
            "the field `keyField` names, cannot be told — and a key built from that field is built from itself: read the row's fields in `rowKey` itself, " +
            "or leave `keyField` out");
    }
    const textOf = keyTextOf(keyType);
    return East.function([BlobType], StringType, ($, bytes) => {
        const build = $.const(built);
        const text = $.const(textOf);
        return text(build(bytes.decodeBeast(rowType, "v2") as never));
    }) as unknown as ExprType<FunctionType<[BlobType], StringType>>;
}

/**
 * Refuses an editable kind of rows whose key is never typed — a Flowchart's
 * transitions, a Schematic's links and nets, a Roster's duties and targets,
 * an Allocation's bookings, the events a Calendar or a Plan makes — keyed by
 * neither String nor Integer and given neither `rowKey` nor `newKey` (#1549): a
 * String key is made up and an Integer one counted on, and any other only the
 * app can make. A composite record's is made under the one source of its own;
 * whose a new row is, of several, only the app says.
 *
 * @param bound - The kind's binding: how it is bound, and its record's key type
 * @param keyed - Whether the kind says how a new row is keyed: its `rowKey`, or its `newKey`
 * @param where - The kind, as a refusal names it
 * @param noun - Its rows, as the refusal names them (`transitions`)
 * @param made - What makes a new row of the kind, as the refusal says it (`Connect makes one`)
 * @throws {Error} For an editable kind keyed by another type than String or Integer, given neither `rowKey` nor `newKey`
 */
export function checkMadeKeys(
    bound: Pick<KindBinding, "form" | "keyType"> & { readonly sources?: readonly RecordBindingSource[] },
    keyed: boolean,
    where: string,
    noun: string,
    made: string,
): void {
    const keyType = bound.keyType;
    if (bound.form !== "record" || keyed || keyType.type === "String" || keyType.type === "Integer") return;
    const sol = resolvedSolutionSource(DictType(keyType, StringType), bound.sources ?? []);
    if (sol !== undefined && (sol.keyType.type === "String" || sol.keyType.type === "Integer")) return;
    throw new Error(`${where}: the ${noun} are keyed by ${typeText(keyType)}, and ${made} with no key typed — give \`rowKey\`, building one's key from its row, ` +
        "or `newKey`, making one from the keys taken, or key them by String or Integer");
}

/**
 * A row of the record's type, field by field: each field `set` names from it,
 * every other from `source`.
 *
 * @param rowType - The record's row type
 * @param source - The row, or a card's values, the other fields are read from
 * @param set - The fields written, by name
 * @returns The row
 */
export function rowWith(rowType: StructType, source: unknown, set: Readonly<Record<string, unknown>>): ExprType<EastType> {
    return East.value(Object.fromEntries(Object.keys(rowType.fields).map((f) => [f, set[f] ?? fieldOf(source, f)])) as never, rowType) as ExprType<EastType>;
}

/**
 * The row's fields less those its roles write on a drop: what a card's values
 * give.
 *
 * @param rowType - The record's row type
 * @param placed - The fields a drop writes
 * @returns The values' type
 */
export function valuesTypeOf(rowType: StructType, placed: readonly string[]): StructType {
    return StructType(Object.entries(rowType.fields as Record<string, EastType>).filter(([name]) => !placed.includes(name)));
}

/**
 * An accessor's value for a row, bound in the block; `otherwise` for a kind
 * with no such accessor.
 *
 * @typeParam T - The type the accessor returns
 * @param $ - The block
 * @param fn - The accessor, reified; `undefined` for none
 * @param row - The row
 * @param key - Its key
 * @param wrap - What the value becomes
 * @param otherwise - The value without the accessor
 * @returns The value
 */
export function called<T extends EastType>(
    $: { const: (value: unknown) => unknown }, fn: ExprType<FunctionType<[EastType, EastType], T>> | undefined, row: unknown, key: unknown,
    wrap: (value: ExprType<T>) => unknown, otherwise: unknown,
): unknown {
    if (fn === undefined) return otherwise;
    const bound = $.const(fn) as (row: unknown, key: unknown) => ExprType<T>;
    return wrap(bound(row, key));
}

// ============================================================================
// A link's ends
// ============================================================================

/** How a link kind's refusals name its ends: what an end joins, and what its `of` names. */
export interface LinkEndWords {
    /** The kind, as a refusal names it. */
    readonly where: string;
    /** What an end joins (`item`, `event`). */
    readonly noun: string;
    /** What an end's `of` names, with its article (`the item slot`, `the event kind`). */
    readonly of: string;
}

/**
 * A link kind's two ends, checked: each `{ field, of }`, its field holding the
 * key of what the link joins — of one kind, or of a kind per case of a variant
 * — and never an Option, a link having both its ends; and the two are two
 * fields. What a Schematic's links and a Plan's link kinds both declare.
 *
 * @param rowType - The record's row type
 * @param from - The kind's `from`
 * @param to - Its `to`
 * @param words - How the refusals name the ends
 * @returns The two fields, checked
 * @throws {Error} Naming the end: one that is no `{ field, of }`, a field the row lacks or one no key is held in
 *   (`checkKeyField`), an Option, and both ends naming one field
 */
export function linkEndFields(rowType: StructType, from: unknown, to: unknown, words: LinkEndWords): { readonly from: KeyField; readonly to: KeyField } {
    const { where, noun, of } = words;
    const fields = rowType.fields as Record<string, EastType>;
    const typeOf = fieldTypeOf(rowType, where);
    const one = `${/^[aeiou]/.test(noun) ? "an" : "a"} ${noun}`;
    const end = (prop: "from" | "to", given: unknown): KeyField => {
        const config = given as { field?: unknown; of?: unknown } | null | undefined;
        if (config === undefined || config === null || typeof config.field !== "string") {
            throw new Error(`${where}: \`${prop}\` is { field, of } — the field holding ${one}'s key, and ${of} it holds keys of`);
        }
        const checked = checkKeyField(config.field, typeOf(`${prop}.field`, config.field), config.of, { where, prop, noun });
        if (checked.optional) {
            throw new Error(`${where}: a link has both its ends — \`${prop}.field\` names a field holding ${one}'s key, or a variant holding one per case, ` +
                `never an Option — and "${config.field}" holds ${typeText(fields[config.field]!)}`);
        }
        return checked;
    };
    const ends = { from: end("from", from), to: end("to", to) };
    if (ends.from.field === ends.to.field) throw new Error(`${where}: \`from\` and \`to\` both name "${ends.from.field}" — a link's ends are two fields`);
    return ends;
}

/** A block a link's ends are written in: what binds a constant, declares a variable and matches an Option. */
interface EndsBlock {
    const: (value: unknown) => unknown;
    let: (value: unknown, type?: EastType) => unknown;
    match: (value: unknown, arms: object) => void;
}

/**
 * A link's row with its ends written: each end from a reference to what it
 * joins — its kind's slot and its key's text, read back at the end field's
 * type — and every other field from `source`. `none` for an end of a kind its
 * field holds no keys of, or a text no key of that kind prints as.
 *
 * @param rowType - The record's row type
 * @param from - The `from` field, checked
 * @param to - The `to` field, checked
 * @returns `($, source, ends)` → the row's bytes, in the block given: `source` the row, or a card's values, the other fields are read from
 */
export function linkEndsWriter(rowType: StructType, from: KeyField, to: KeyField) {
    const fields = rowType.fields as Record<string, EastType>;
    const fromValue = keyFieldValue(from, fields[from.field]!);
    const toValue = keyFieldValue(to, fields[to.field]!);
    return ($: EndsBlock, source: unknown, ends: { readonly from: unknown; readonly to: unknown }): ExprType<OptionType<BlobType>> => {
        const fromOf = $.const(fromValue) as (ref: unknown) => ExprType<OptionType<EastType>>;
        const toOf = $.const(toValue) as (ref: unknown) => ExprType<OptionType<EastType>>;
        const result = $.let(East.value(none, OptionType(BlobType)), OptionType(BlobType)) as ExprType<OptionType<BlobType>>;
        $.match(fromOf(some(ends.from)), {
            some: ($2: { match: (value: unknown, arms: object) => void }, f: ExprType<EastType>) => {
                $2.match(toOf(some(ends.to)), {
                    some: ($3: { assign: (target: unknown, value: unknown) => void }, t: ExprType<EastType>) => {
                        $3.assign(result, East.value(some(East.Blob.encodeBeast(rowWith(rowType, source, { [from.field]: f, [to.field]: t }), "v2")), OptionType(BlobType)));
                    },
                });
            },
        });
        return result;
    };
}

// ============================================================================
// The rows
// ============================================================================

/**
 * A kind's stored rows a read holds, by key: each one's roles, read in the
 * pass that reads the row, beside its bytes. The renderer puts its drafts in
 * place itself.
 *
 * @param read - The kind's read: whole, or through its source
 * @param keyType - The record's key type: the rows' roles hear each key at it, and the wire holds each as its text
 * @param rolesOf - A row's roles, from it and its key
 * @param EntryType - A stored row's type: its roles beside its bytes
 * @returns `()` → the rows, by their keys' text; `none` while the read is in flight
 */
export function storedRows(read: KindRowsRead, keyType: EastType, rolesOf: KindRolesOf, EntryType: StructType) {
    const Rows = DictType(StringType, EntryType);
    const textOf = keyTextOf(keyType);
    return East.function([], OptionType(Rows), ($) => {
        const readRows = $.const(read);
        const roles = $.const(rolesOf);
        const text = $.const(textOf);
        const result = $.let(East.value(none, OptionType(Rows)), OptionType(Rows));
        $.match(readRows(), {
            some: ($2, held) => {
                const out = $2.let(new Map(), Rows);
                $2.for(held, ($3, row, key) => {
                    $3(out.insert(text(key), East.value({ roles: roles(row as never, key), row: East.Blob.encodeBeast(row as ExprType<EastType>, "v2") } as never, EntryType)));
                });
                $2.assign(result, some(out));
            },
        });
        return result;
    });
}

/**
 * The rows a reader read of a record by area or by key, made its stored rows
 * (#1393): each row's roles, read in the pass that reads it, beside its bytes,
 * as `rows` gives them — from the rows as beast2 bytes of an `Array` of
 * `{ key, row }` at the record's row type, each key its text, which the
 * reader encodes from what it read.
 *
 * @param keyType - The record's key type: each key's text is parsed back at it for the row's roles
 * @param rowType - The record's row type
 * @param rolesOf - A row's roles, from it and its key
 * @param EntryType - A stored row's type: its roles beside its bytes
 * @returns `(bytes)` → the rows, by their keys' text
 */
export function rowsReadOf(keyType: EastType, rowType: StructType, rolesOf: KindRolesOf, EntryType: StructType) {
    const Read = ArrayType(StructType({ key: StringType, row: rowType }));
    const Rows = DictType(StringType, EntryType);
    const keyOf = keyOfText(keyType);
    return East.function([BlobType], Rows, ($, bytes) => {
        const roles = $.const(rolesOf);
        const parse = $.const(keyOf);
        const read = $.const(bytes.decodeBeast(Read, "v2"));
        const out = $.let(new Map(), Rows);
        $.for(read, ($2, entry) => {
            $2(out.insert(entry.key, East.value({ roles: roles(entry.row as never, parse(entry.key)), row: East.Blob.encodeBeast(entry.row as ExprType<EastType>, "v2") } as never, EntryType)));
        });
        return out;
    });
}

/**
 * A drafted row's roles, from its bytes and its key's text: what `rows` gives
 * a stored one.
 *
 * @param keyType - The record's key type: the key's text is parsed back at it for the row's roles
 * @param rowType - The record's row type
 * @param rolesOf - A row's roles, from it and its key
 * @param RolesType - The roles' type
 * @returns `(bytes, key)` → the roles
 */
export function readOf(keyType: EastType, rowType: StructType, rolesOf: KindRolesOf, RolesType: StructType) {
    const keyOf = keyOfText(keyType);
    return East.function([BlobType, StringType], RolesType, ($, bytes, id) => {
        const roles = $.const(rolesOf);
        const parse = $.const(keyOf);
        return roles(bytes.decodeBeast(rowType, "v2") as never, parse(id)) as never;
    });
}

/**
 * The app's check over drafted rows, one result each; a check that throws
 * refuses its own row alone.
 *
 * @param keyType - The record's key type: each drafted row's key is parsed back at it for the check
 * @param rowType - The record's row type
 * @param ready - The app's check over a row and its key
 * @returns The check over bytes; `undefined` for none
 */
export function readyOf(keyType: EastType, rowType: StructType, ready: ((row: ExprType<StructType>, key: ExprType<EastType>) => unknown) | undefined) {
    if (ready === undefined) return undefined;
    const author = East.function([rowType, keyType], EditingReadinessType, ($, row, key) =>
        $.const(ready(row, key) as SubtypeExprOrValue<typeof EditingReadinessType>, EditingReadinessType));
    const keyOf = keyOfText(keyType);
    return East.function([ArrayType(ScheduleReadyEntryType)], ArrayType(EditingReadinessType), ($, batch) => {
        const check = $.const(author);
        const parse = $.const(keyOf);
        return batch.map(($2, item) => {
            const result = $2.let(variant("ready", null), EditingReadinessType);
            $2.try(($3) => {
                $3.assign(result, check(item.entry.decodeBeast(rowType, "v2"), parse(item.id)));
            }).catch(($3, message) => {
                $3.assign(result, variant("invalid", [{ field: "", message: East.str`Readiness check failed: ${message}` }]));
            });
            return result;
        });
    });
}

/**
 * The row with each of a card's field writes applied in order, and every other
 * field as it was (#1390): what an author's card dropped on a row sets — the
 * fields its patch sets, each a field at any depth, its value as bytes at the
 * field's type — through the setter Schedule's kinds write an inspector's edit
 * with (`fieldSetters`).
 *
 * @param rowType - The record's row type
 * @returns `(bytes, writes)` → the row written; `none` when a write names no field of the row
 */
export function rowSetter(rowType: StructType) {
    const setters = fieldSetters(rowType);
    return East.function([BlobType, ArrayType(ScheduleFieldWriteType)], OptionType(BlobType), ($, bytes, writes) => {
        // Each setter's path as East holds it: a field is named by its steps, never by text a dotted name could mimic.
        const fns = setters.map((setter) => ({ path: $.const([...setter.path], ArrayType(StringType)), set: $.const(setter.set) }));
        const row = $.let(bytes.decodeBeast(rowType, "v2") as ExprType<EastType>, rowType);
        const named = $.let(true);
        $.for(writes, ($2, write) => {
            const found = $2.let(false);
            for (const fn of fns) {
                $2.if(East.equal(write.path, fn.path), ($3) => {
                    $3.assign(row, fn.set(row, write.value) as never);
                    $3.assign(found, true);
                });
            }
            $2.if(found.not(), ($3) => { $3.assign(named, false); });
        });
        return named.ifElse(
            (_$2) => East.value(some(East.Blob.encodeBeast(row, "v2")), OptionType(BlobType)),
            (_$2) => East.value(none, OptionType(BlobType)),
        );
    });
}

// ============================================================================
// The record's side
// ============================================================================

/**
 * What every kind declares beside its roles, each typed over the record's
 * row and its key, as Schedule's kinds' are (#1391).
 *
 * @typeParam R - The record's row type
 * @typeParam K - The record's key type
 */
export interface RecordSide<R extends StructType = StructType, K extends EastType = StringType> {
    /** A paged read of the record's own entries, for an editable record read through its source. */
    entries?: unknown;
    /** Hints for the inspector's form over the fields no role writes (`Fields`). */
    fields?: FieldHints<R["fields"]>;
    /** The app's check on a drafted row, over the row and its key: a refusal holds Save, naming the row and its field. */
    ready?: (row: ExprType<R>, key: ExprType<K>) => SubtypeExprOrValue<typeof EditingReadinessType>;
    /** The app's lock on a row, over the row and its key: `some(reason)` or `true` locks it fail-closed. */
    locked?: KindLockedAccessor<R, K>;
    /** The kind's own Details, in place of its form: an East function over the row and its writer. */
    inspector?: KindRowInspector<R>;
}

/**
 * How a new row is keyed, as every kind whose builder adds rows to its record
 * declares it: the same three options in every builder. `rowKey` and `newKey` are
 * the two ways a key is decided, and a kind gives one or neither; `keyField`
 * goes with either. A kind whose builder adds no row — a Schematic's zones, a
 * Flowchart's decisions — declares none.
 *
 * @typeParam R - The record's row type
 * @typeParam K - The record's key type
 */
export interface KindRowKeys<R extends StructType = StructType, K extends EastType = StringType> {
    /**
     * A new row's key, built from its row: what the builder makes a row under, and what a row moves to as an edit
     * changes the fields it reads — refused when another row holds it. It never reads the field `keyField` names.
     * Omitted, with no `newKey`, a String key is made up and an Integer one is one past the largest.
     */
    rowKey?: KindKeyBuilder<R, K>;
    /**
     * A new row's key, in the app's own scheme: an East function given the keys taken — every key the builder knows
     * the record to hold, and every one its drafts hold — to one that is not. A key it gives that is taken, and a rule
     * that fails, add no row. Never beside `rowKey`.
     */
    newKey?: SubtypeExprOrValue<FunctionType<[SetType<K>], K>>;
    /**
     * The field of the record's rows that holds each one's key, for a record whose rows carry their own — racks keyed
     * by their code, each rack's `code` its key. A row the builder adds holds its key there from the first, and is
     * saved with it: where another Save takes the key first and the builder gives the row another, the field follows.
     * A row the record holds already keeps what its field holds. The form shows the field read only, and no role
     * writes it. The field is of the record's key type, and `rowKey` reads another: one keyed by a field a person types
     * takes `rowKey` alone.
     */
    keyField?: RecordKeyField<K, R>;
}

/**
 * A record's side of a kind on the wire ({@link KindSideFields}): whether it
 * is editable, its session and its read by key, its history, its form, its
 * own Details, the app's check, and the setter an author's card writes its
 * fields through.
 *
 * @typeParam R - The record's row type
 * @typeParam K - The record's key type
 * @param bound - The record's binding
 * @param entries - Its `entries`, checked
 * @param byKey - The paged read its rows are read by key through, if any
 * @param config - Its form's hints, its check, its own Details, and how its new rows are keyed
 * @param omitted - The fields its form leaves out: those its roles write, but any a hint holds to its bounds (#1585)
 * @param where - The kind, as a refusal names it
 * @param together - Its fields that are one value, a list for each value; none unless given
 * @returns The fields every kind carries
 * @throws {Error} As `Fields.specs`, `rowInspector` and the patch door's check refuse; for a `keyField` that is no
 *   field of the rows of the record's key type, or that one of the kind's roles writes; for a `newKey` that is no East
 *   function from a Set of the record's keys to one; and for `newKey` beside `rowKey`, naming both
 */
export function recordSide<R extends StructType, K extends EastType>(bound: KindBinding, entries: ExprType<EastType> | undefined, byKey: ExprType<EastType> | undefined,
    config: RecordSide<R, K> & KindRowKeys<R, K>, omitted: readonly (string | undefined)[], where: string,
    together: readonly (readonly (string | undefined)[])[] = []): Record<string, unknown> {
    const rowType = bound.rowType;
    // A new row's key is decided one way: built from the row, or made from the keys taken.
    checkOneKeyRule(where, config);
    const newKey = config.newKey === undefined ? undefined : newKeyOf(bound.keyType, where, config.newKey);
    // A record whose rows hold their own key in a field: the builder keeps a row's key there, so no role writes the
    // field, and the form shows it read only, under the label and the line its hint gives.
    const keyField = config.keyField as string | undefined;
    if (keyField !== undefined) {
        checkRecordKeyField(where, DictType(bound.keyType, rowType), keyField, bound.sources);
        if (omitted.includes(keyField)) {
            throw new Error(`${where}: \`keyField\` names "${keyField}", which one of the kind's roles writes — a row's key is kept in its key field by the builder, and nothing else writes it`);
        }
    }
    const form = Fields.specs(rowType, keyFieldHints((config.fields ?? {}) as Readonly<Record<string, unknown>>, keyField) as never,
        [...new Set(omitted.filter((name): name is string => name !== undefined))] as never);
    const inspector = config.inspector === undefined ? undefined : rowInspector(config.inspector, rowType,
        `${where}: \`inspector\` is the kind's own Details — an East.function over the row and its writer: ` +
        "East.function([RowType, FunctionType([RowType], NullType)], UIComponentType, ($, row, update) => …), RowType the record's row");
    // Typed over the kind's row and key, as its author wrote it: called over the row the check decodes and its key, read back.
    const ready = readyOf(bound.keyType, rowType, config.ready as never);
    const externalSources = bound.form === "record" ? recordExternalSourcesOf(bound.handle) : [];
    const solutionSource = bound.form === "record" ? resolvedSolutionSource(DictType(bound.keyType, rowType), bound.sources)?.name : undefined;
    const userLocked = config.locked === undefined ? undefined : normalizeLockedAccessor(rowType, bound.keyType, where, config.locked);
    const locked = lockedBatchOf(bound.keyType, rowType, externalSources, userLocked);
    let editing: unknown = none;
    let seam: unknown;
    let history: unknown = none;
    if (bound.form === "record") {
        // The shared session over the record (Schedule's `session.ts`): whole-entry drafts, keyed batches, Save through
        // its patch door at the record's key type — its base the record's snapshot, or, read through a source, its revision.
        const session = scheduleRecordSession(bound.handle, bound.keyType, rowType, byKey === undefined ? undefined : entries,
            keyField === undefined ? undefined : { field: keyField, where });
        const built = session.build();
        editing = some(built.editing);
        seam = built.entries;
        history = some(session.history);
    } else if (byKey !== undefined) {
        // Read only through `Data.bindPaged`: the record read by key through that binding itself.
        const solCaseType = solutionSource !== undefined && bound.keyType.type === "Variant"
            ? (bound.keyType.cases as Record<string, EastType>)[solutionSource]
            : undefined;
        const lastKey = solutionSource !== undefined && solCaseType?.type === "Integer"
            ? scheduleLastKeyInCase(byKey, bound.keyType, solutionSource)
            : scheduleLastKey(byKey, bound.keyType);
        seam = scheduleEntriesSeam(byKey, scheduleEntryByKey(byKey, bound.keyType, rowType), lastKey);
    }
    return {
        editable: bound.form === "record",
        editing,
        entries: seam ?? East.value(none, OptionType(ScheduleEntriesType)),
        newKey: newKey === undefined ? none : some(newKey),
        history,
        fields: East.value(form, ArrayType(FieldSpecType)),
        together: East.value(together.map((fields) => fields.filter((name) => name !== undefined)), ArrayType(ArrayType(StringType))),
        inspector: inspector === undefined ? East.value(none, OptionType(RowInspectorType)) : some(inspector),
        ready: ready === undefined ? none : some(ready),
        locked: locked === undefined ? none : some(locked),
        externalSources: East.value([...externalSources], ArrayType(StringType)),
        solutionSource: solutionSource === undefined ? none : some(solutionSource),
        set: rowSetter(rowType),
        rowType: toEastTypeValue(rowType),
    };
}
