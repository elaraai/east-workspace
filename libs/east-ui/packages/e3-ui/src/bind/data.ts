/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Reactive dataset binding for e3 UI tasks.
 *
 * @packageDocumentation
 */

import {
    East,
    ArrayType,
    NullType,
    BooleanType,
    FunctionType,
    IntegerType,
    StringType,
    StructType,
    VariantType,
    OptionType,
    none,
    some,
    variant,
    type DictType,
    type EastType,
    type ExprType,
} from '@elaraai/east';
import { TreePathType, DatasetStatusType, indexWindowType, type TreePath } from '@elaraai/e3-types';
// The row-source contract is east-ui's (#567): a paged handle IS its
// `PinnedSourceType` — the same fields, in the same order, at the same types —
// so Plan / Table / Sheet recognise it by its East type without either package
// importing the other's data layer. Paged data is bound: this is its producer.
import { SeekQueryType, SeekRangeType } from '@elaraai/east-ui';
import type { DatasetDef, RecordDef, RecordIndexDef, TaskDef } from '@elaraai/e3';
// The browser-safe entry: the components' runtime imports this module (#99).
import { builtIndex } from '@elaraai/e3/browser';
import { bindDataIndexed, type BindPagedIndexesOptions, type FieldIndexes, type IndexedPagedValue } from './data-indexed.js';

// ============================================================================
// Mode + binding descriptor types — what a binding's commit path reads.
// ============================================================================

/**
 * The two operating modes for {@link Data.bind}.
 *
 * @property staged - Edits are buffered locally (in-memory + IndexedDB) and
 *   only flushed on `commit()`. Use for editor flows where the user reviews
 *   pending changes before publishing.
 * @property direct - Every `write()` immediately mutates the destination
 *   (the source dataset, or the patch dataset when `patch` is set). Use for
 *   live shared cursors and other no-staging surfaces.
 */
export const DataBindModeType = VariantType({
    staged: NullType,
    direct: NullType,
});
/** Type alias for {@link DataBindModeType}. */
export type DataBindModeType = typeof DataBindModeType;

/** String literal form of {@link DataBindModeType}. */
export type DataBindModeLiteral = "staged" | "direct";

/**
 * Descriptor for a single binding: where it reads, where it writes, and its
 * mode.
 *
 * Every {@link Data.bind} call exposes this descriptor as its `binding`
 * field, so a component that commits through the binding (the Ontology
 * editor, a decision's judgements) reaches its source and patch paths without
 * re-spelling them.
 *
 * @property source - The dataset path of the source value the binding
 *   reads from.
 * @property patch - When the binding writes through a separate patch
 *   dataset, this is its path. `none` means the binding writes directly to
 *   the source on commit (or to the staging buffer in staged mode).
 * @property mode - The binding's operating mode — see {@link DataBindModeType}.
 */
export const DiffBindingType = StructType({
    source: TreePathType,
    patch:  OptionType(TreePathType),
    mode:   DataBindModeType,
});
/** Type alias for {@link DiffBindingType}. */
export type DiffBindingType = typeof DiffBindingType;

// ============================================================================
// Bind handle — return type of `Data.bind`.
// ============================================================================

/**
 * The struct returned by every {@link Data.bind} call. Every field is
 * present regardless of `mode` / `patch` — the per-mode semantics are
 * captured in the property docs of {@link Data.bind}.
 *
 * @property read - Reactive accessor for the binding's view of the source.
 * @property write - Update the binding (buffer in staged mode, dataset in
 *   direct mode). Always returns null.
 * @property writeAndStart - Like `write`, but kicks the workspace dataflow
 *   so downstream tasks recompute. Only meaningful when `mode = "direct"`
 *   and `patch` is absent — in other modes it falls back to `write`.
 * @property start - Launch the workspace dataflow on its own, without
 *   writing first, so downstream tasks recompute against the current
 *   datasets. The standalone half of `writeAndStart`; queued behind any
 *   pending writes, so `write(v)` then `start()` propagates the new value.
 *   Always returns null.
 * @property source - Read the raw source value with no overlay applied.
 * @property pending - True when there is an in-flight change waiting to be
 *   committed. Always false in `mode = "direct"` without a `patch` dataset.
 * @property commit - Resolve the in-flight change. The destination depends
 *   on `mode` / `patch` — see {@link Data.bind} for the full matrix.
 * @property discard - Drop the in-flight change.
 * @property has - True iff the source dataset has a value.
 * @property status - Per-dataset freshness signal — see
 *   {@link DatasetStatusType}.
 * @property binding - Descriptor for this binding: its source and patch
 *   paths and its mode.
 */
export const DataBindHandleType = <T extends EastType | string>(t: T) => StructType({
    read:          FunctionType([], t),
    write:         FunctionType([t], NullType),
    writeAndStart: FunctionType([t], NullType),
    start:         FunctionType([], NullType),
    source:        FunctionType([], t),
    pending:       FunctionType([], BooleanType),
    commit:        FunctionType([], NullType),
    discard:       FunctionType([], NullType),
    has:           FunctionType([], BooleanType),
    status:        FunctionType([], DatasetStatusType),
    binding:       DiffBindingType,
});

/**
 * The TypeScript type of a {@link Data.bind} handle bound to source type `T`
 * — i.e. the return of `Data.bind(dataset)` for a `DatasetDef<T>`.
 *
 * @remarks
 * Unlike the bare `binding` field (a {@link DiffBindingType} descriptor that is
 * type-erased at the IR level — `{ source, patch, mode }` paths only), this
 * carries `T` **structurally**, in the signatures of its `read` / `write` /
 * `source` fields. Because the type information lives in the East type — not a
 * phantom TS brand — it survives `$.let` / `$.const` and ordinary expression
 * plumbing, so a component that requires `BoundValue<SomeType>` gives the
 * developer a compile error when handed a handle bound to any other type.
 *
 * Type-specific components take a `BoundValue<…>` (e.g. `Ontology` requires
 * `BoundValue<OntologyType>`).
 *
 * @typeParam T - The East type of the bound dataset value.
 */
export type BoundValue<T extends EastType> = ExprType<ReturnType<typeof DataBindHandleType<T>>>;

// ============================================================================
// Platform function — single unified definition.
// ============================================================================

/**
 * The underlying `Data.bind` platform-function definition. End-users
 * should call {@link Data.bind} (the typed factory in this module);
 * runtime implementations register against this raw definition via
 * `bindPlatformFn.implement(...)`.
 */
export const bindPlatformFn = East.genericPlatform(
    "data_bind",
    ["T"],
    [TreePathType, OptionType(TreePathType), DataBindModeType],
    StructType({
        read:          FunctionType([], "T"),
        write:         FunctionType(["T"], NullType),
        writeAndStart: FunctionType(["T"], NullType),
        start:         FunctionType([], NullType),
        source:        FunctionType([], "T"),
        pending:       FunctionType([], BooleanType),
        commit:        FunctionType([], NullType),
        discard:       FunctionType([], NullType),
        has:           FunctionType([], BooleanType),
        status:        FunctionType([], DatasetStatusType),
        binding:       DiffBindingType,
    }),
    { optional: true },
);

// Low-level primitives backing a `Data.bind` handle's methods (issue #106).
//
// Every handle method is a thin `East.function` over one of these primitives,
// capturing only the plain-data {source, patch, mode} descriptor (the source
// type rides as a type-arg). The host work — the mode×patch matrix + the async
// write queue — stays in the primitive impls, which resolve cache/workspace
// LIVE, so a `Data.bind` handle is ordinary serializable East data and re-binds
// to the decoder's cache. Implemented by `BindRuntime` in `@elaraai/e3-ui-components`.
const DESCRIPTOR = [TreePathType, OptionType(TreePathType), DataBindModeType] as const;
const data_read = East.genericPlatform("data_read", ["T"], [...DESCRIPTOR], "T", { optional: true });
const data_source = East.genericPlatform("data_source", ["T"], [...DESCRIPTOR], "T", { optional: true });
const data_write = East.genericPlatform("data_write", ["T"], [...DESCRIPTOR, "T"], NullType, { optional: true });
const data_write_and_start = East.genericPlatform("data_write_and_start", ["T"], [...DESCRIPTOR, "T"], NullType, { optional: true });
const data_start = East.genericPlatform("data_start", ["T"], [...DESCRIPTOR], NullType, { optional: true });
const data_pending = East.genericPlatform("data_pending", ["T"], [...DESCRIPTOR], BooleanType, { optional: true });
const data_commit = East.genericPlatform("data_commit", ["T"], [...DESCRIPTOR], NullType, { optional: true });
const data_discard = East.genericPlatform("data_discard", ["T"], [...DESCRIPTOR], NullType, { optional: true });
const data_has = East.genericPlatform("data_has", ["T"], [...DESCRIPTOR], BooleanType, { optional: true });
const data_status = East.genericPlatform("data_status", ["T"], [...DESCRIPTOR], DatasetStatusType, { optional: true });

/**
 * Low-level platform primitives that back {@link Data.bind}'s handle methods.
 *
 * @internal Not for direct use — author against {@link Data.bind}. These exist
 * so the handle's methods can be IR-bearing `East.function`s (serializable)
 * rather than raw host closures.
 */
export const DataBindPrimitives = {
    /** `data_read([T], source, patch, mode) -> T` — the binding's view (mode×patch). */
    read: data_read,
    /** `data_source([T], source, patch, mode) -> T` — raw source, no overlay. */
    source: data_source,
    /** `data_write([T], source, patch, mode, value) -> Null`. */
    write: data_write,
    /** `data_write_and_start([T], source, patch, mode, value) -> Null`. */
    writeAndStart: data_write_and_start,
    /** `data_start([T], source, patch, mode) -> Null`. */
    start: data_start,
    /** `data_pending([T], source, patch, mode) -> Bool`. */
    pending: data_pending,
    /** `data_commit([T], source, patch, mode) -> Null`. */
    commit: data_commit,
    /** `data_discard([T], source, patch, mode) -> Null`. */
    discard: data_discard,
    /** `data_has([T], source, patch, mode) -> Bool`. */
    has: data_has,
    /** `data_status([T], source, patch, mode) -> DatasetStatus`. */
    status: data_status,
} as const;

// ============================================================================
// User-facing factory.
// ============================================================================

/**
 * Options for {@link Data.bind}.
 *
 * @property mode - Operating mode. `"direct"` (default) writes through
 *   immediately; `"staged"` buffers edits locally and commits on demand
 *   (use it where a user reviews an edit before applying it).
 * @property patch - When supplied, the binding's commit / live writes
 *   target this patch dataset (typed `PatchType(T)`) instead of the
 *   source. Its path comes from the def, so it is statically known for
 *   manifest derivation by construction.
 */
export interface DataBindOptions {
    /** Operating mode — `"direct"` (default) or `"staged"`. */
    mode?:  DataBindModeLiteral;
    /** Optional separate patch dataset (typed `PatchType(T)`) — the
     *  binding's commit / live writes target it instead of the source. */
    patch?: DatasetDef;
}

/**
 * Bind a dataset to a reactive view of its current value, with optional
 * local staging or a separate server-backed patch dataset.
 *
 * Takes the {@link DatasetDef} returned by `e3.input` (or a {@link TaskDef},
 * which binds its output dataset) — the binding's path and value type are
 * both taken from the def, the same way task wiring does.
 *
 * @typeParam T - The East type of the source dataset value (from the def).
 * @param dataset - The dataset (or task) definition to bind.
 * @param options - {@link DataBindOptions}. When omitted, defaults to
 *   `{ mode: "direct" }` (no separate patch dataset, writes go straight to
 *   the source dataset). Pass `{ mode: "staged" }` to buffer edits locally
 *   for review before `commit()`.
 * @returns A handle struct described by {@link DataBindHandleType} —
 *   `read` / `write` / `writeAndStart` / `source` / `pending` /
 *   `commit` / `discard` / `has` / `status` / `binding`.
 *
 * @remarks
 * Per-mode semantics matrix (rows are `mode × patch`, columns are
 * methods):
 *
 * | mode    | patch   | `read()`                            | `write(v)`                              | `commit()`                                          | `discard()`                  | `pending()`         |
 * |---------|---------|-------------------------------------|-----------------------------------------|-----------------------------------------------------|------------------------------|---------------------|
 * | direct  | absent  | source                              | dataset write                           | no-op                                               | no-op                        | always false        |
 * | direct  | present | apply(source, patch dataset)        | write diff(source, v) → patch dataset   | apply patch → source; clear patch dataset           | clear patch dataset          | patch non-trivial   |
 * | staged  | absent  | buffered ?? source                  | update buffer (pin snapshot first time) | apply buffer → source; drop buffer                  | drop buffer                  | buffer non-empty    |
 * | staged  | present | buffered ?? apply(source, patch)    | update buffer                           | write diff(source, buffer) → patch dataset; drop buffer | drop buffer (patch intact) | buffer non-empty  |
 *
 * `writeAndStart(v)` kicks the workspace dataflow after the write — only
 * meaningful for `mode = "direct"` without a `patch` dataset; in other
 * modes it falls back to `write(v)` (the workspace dataflow is triggered
 * on `commit` instead).
 *
 * The `binding` field surfaces this binding's descriptor as a
 * {@link DiffBindingType} value: its source and patch paths and its mode.
 *
 * Use inside `Reactive.Root` so `read` / `pending` / `status` re-fire
 * on every dataset or staging-buffer change.
 *
 * @example
 * ```ts
 * import { East, FloatType, NullType, variant } from "@elaraai/east";
 * import { Reactive, Slider, UIComponentType } from "@elaraai/east-ui";
 * import { Data } from "@elaraai/e3-ui";
 * import * as e3 from "@elaraai/e3";
 *
 * const thresholdInput = e3.input("threshold", FloatType, variant("value", 38.0));
 *
 * // Mirrors `dataBindStaged` in test/data.examples.ts.
 * const dataBindStaged = East.function([], UIComponentType, _$ => {
 *     return Reactive.Root(East.function([], UIComponentType, $ => {
 *         const view = $.let(Data.bind(thresholdInput, { mode: "staged" }));
 *         const value = $.let(view.read(), FloatType);
 *         return Slider.Root(value, {
 *             min: 30.0, max: 60.0, step: 1.0,
 *             onChangeEnd: East.function([FloatType], NullType, ($, v) => {
 *                  $(view.write(v));
 *             }),
 *         });
 *     }));
 * });
 * ```
 */
function bindData<T extends EastType>(
    dataset: DatasetDef<T> | TaskDef<T>,
    options?: DataBindOptions,
): BoundValue<T> {
    // A TaskDef binds its output dataset; a DatasetDef binds itself.
    const def = dataset.kind === 'task' ? dataset.output : dataset;
    // Source / patch paths come from the defs, so they are statically known
    // by construction — manifest derivation (`deriveManifest`) needs each as
    // a single literal `Value` IR node, which `East.value(...)` forces.
    const sourceValue = East.value(def.path, TreePathType);
    const modeValue = East.value(variant(options?.mode ?? "direct", null), DataBindModeType);
    const patchValue = options?.patch === undefined
        ? East.value(none, OptionType(TreePathType))
        : East.value(some(options.patch.path), OptionType(TreePathType));
    return bindPlatformFn([def.type as T], sourceValue, patchValue, modeValue) as BoundValue<T>;
}

// ============================================================================
// Paged binding — read a collection dataset one window at a time.
// ============================================================================

/**
 * The struct returned by every {@link Data.bindPaged} call — a WINDOWED view
 * of a collection dataset, for sources too large to hold whole.
 *
 * @remarks
 * Deliberately read-only: there is no `write` / `commit` / `binding`, because
 * a window is not a value you can diff or stage. Bind the same dataset with
 * {@link Data.bind} when you need to edit it.
 *
 * Every window, the total and every search belong to one snapshot of the
 * dataset, its `revision`, so rows from two snapshots never sit side by side.
 *
 * @property id - The source's identity: its dataset path, and the index it
 *   reads through. A renderer keys its window cache on `id` and `revision`.
 * @property page - Read one window: `(offset, limit)` → the window's elements
 *   as a value of the dataset's own type. `none` means the window is still in
 *   flight — the call re-fires when it lands (use inside `Reactive.Root`). An
 *   EMPTY window means the source is exhausted at that offset, so a reader
 *   that walks offsets terminates on `some([])`, never on `none`. A window
 *   whose fetch failed throws its reason, and a read after a short gap fetches
 *   it again.
 * @property total - The source's total element count, once any window of the
 *   snapshot has landed; `none` until then.
 * @property seek - Key search over the dataset, backed by the server's fence
 *   search (`datasetFindKey`). `none` for an Array-typed dataset: stream order
 *   has nothing to binary-search. Decided at bind time from the dataset's own
 *   type, so a component renders the affordance only where it works.
 * @property revision - The snapshot the source serves: the dataset's content
 *   hash, or, for a read through an index, the record's state hash. `none`
 *   while it is being found, or while the dataset has no value. A reader
 *   re-fires when the source moves to another snapshot.
 * @property refresh - Move the source: `some(hash)` to that snapshot, `none`
 *   to the dataset's current one. Call it from an event handler after a
 *   confirmed write, so the view shows the write without waiting for the
 *   source to notice it. Returns at once.
 */
export const DataPagedHandleType = <T extends EastType | string>(t: T) => StructType({
    id:       StringType,
    page:     FunctionType([IntegerType, IntegerType], OptionType(t)),
    total:    FunctionType([], OptionType(IntegerType)),
    seek:     OptionType(FunctionType([SeekQueryType], OptionType(SeekRangeType))),
    revision: FunctionType([], OptionType(StringType)),
    refresh:  FunctionType([OptionType(StringType)], NullType),
});

/** The window type an index-selected {@link Data.bindPaged} serves, spelled at
 *  the TypeScript level so a component's prop types against it. */
export type IndexWindowType<T extends EastType, IK extends EastType, P extends EastType> =
    T extends DictType<infer K, infer V>
        ? ArrayType<StructType<{ ik: IK; key: K; value: P; row: OptionType<V> }>>
        : never;

/**
 * A record's index names, as its declaration carries them.
 *
 * @typeParam R - The record
 */
export type IndexNameOf<R> = R extends { readonly indexes: infer I } ? keyof I & string : never;

/**
 * The names of a record's summaries with no key (#1732), the record's totals a
 * tile: what a binding's `totals` lists. A summary by key, and an index of any
 * other kind, is none of them.
 *
 * @typeParam R - The record
 */
export type TotalsNameOf<R> = R extends { readonly indexes: infer I }
    ? { [K in keyof I & string]: I[K] extends { readonly summary: { readonly key?: undefined } } ? K : never }[keyof I & string]
    : never;

/**
 * The indexes a list of a record's index names names, in its order: each the
 * declaration the record holds under the name.
 *
 * @typeParam R - The record
 * @typeParam N - The names
 */
export type IndexesNamed<R, N extends readonly string[]> = R extends { readonly indexes: infer I }
    ? { readonly [K in keyof N]: N[K] extends keyof I ? I[N[K]] : never }
    : never;

/** The window a record's index serves, by the index's name: its key and what its entries carry, from its declaration. */
type IndexWindowOf<R extends { readonly type: EastType; readonly indexes: object }, N> =
    R['indexes'] extends infer I ? N extends keyof I
        ? I[N] extends RecordIndexDef<string, EastType, infer IK, infer P> ? IndexWindowType<R['type'], IK, P> : never
        : never : never;

/** Reading a record through one of its secondary indexes. */
export interface BindPagedIndexOptions<N extends string> {
    /**
     * The index to read through, by the name the record declares it under.
     *
     * @remarks
     * The window's type — the index key and the covering projection — comes
     * from the declaration the record holds under the name, so a component
     * binding an index gets the row shape it will actually render, checked at
     * compile time. Only the name travels in the IR.
     */
    index: N;
    /**
     * Read each entry's row from the record too.
     *
     * @remarks
     * Off by default, which is what a covering projection is for: a queue view
     * that renders from `value` alone touches the index's segments and none of
     * the record's. Turn it on when the view needs fields the projection does
     * not carry, and accept a read per entry's segment.
     */
    join?: boolean;
}

/**
 * The TypeScript type of a {@link Data.bindPaged} handle bound to source type
 * `T` — the paged sibling of {@link BoundValue}.
 *
 * @remarks
 * As with `BoundValue`, `T` rides **structurally** in the handle's method
 * signatures, so a component requiring `PagedValue<ArrayType<OpsRow>>` rejects
 * a handle bound to any other type at compile time. Components recognise a
 * paged source by its East type (east-ui's `resolveRowSource`, which must
 * never import e3-ui): this handle is east-ui's `PinnedSourceType` over `T`,
 * the row-source contract, so they build the arm that follows its revision.
 *
 * @typeParam T - The East type of the bound dataset value (a collection type).
 */
export type PagedValue<T extends EastType> = ExprType<ReturnType<typeof DataPagedHandleType<T>>>;

/**
 * The handle `data_bind_paged` returns, exactly as it was released. Every UI
 * package exported before pinned reads names this return type in its IR, and
 * a platform call's return type is checked against its implementation's
 * exactly, so it never changes.
 */
const RELEASED_PAGED_HANDLE = StructType({
    id:    StringType,
    page:  FunctionType([IntegerType, IntegerType], OptionType("T")),
    total: FunctionType([], OptionType(IntegerType)),
    seek:  OptionType(FunctionType([SeekQueryType], OptionType(SeekRangeType))),
});

/**
 * The platform function a UI exported before pinned reads calls: a paged bind
 * of the dataset's own rows, whose handle has no `revision` or `refresh`. Its
 * reads are pinned, follow the dataset and fail visibly all the same, since the
 * runtime serves both binds alike. End-users call {@link Data.bindPaged}, which
 * emits {@link bindPagedPinnedPlatformFn}.
 */
export const bindPagedPlatformFn = East.genericPlatform(
    "data_bind_paged",
    ["T"],
    [TreePathType],
    RELEASED_PAGED_HANDLE,
    { optional: true },
);

/**
 * The underlying `Data.bindPaged` platform-function definition: the source
 * path, the index to read through (`none` for the dataset's own rows), and
 * whether each index entry is joined to its row. Runtime implementations
 * register against it via `bindPagedPinnedPlatformFn.implement(...)`.
 *
 * @remarks
 * A function of its own rather than a wider `data_bind_paged`: that call and
 * the handle it returns are baked into every UI package already exported, and
 * a platform call is checked against its implementation's arity and return
 * type exactly, so widening either would refuse every one of them.
 */
export const bindPagedPinnedPlatformFn = East.genericPlatform(
    "data_bind_paged_pinned",
    ["T"],
    [TreePathType, OptionType(StringType), BooleanType],
    DataPagedHandleType("T"),
    { optional: true },
);

// Low-level primitives backing a `Data.bindPaged` handle's methods — the same
// shape as the `Data.bind` primitives (issue #106): each handle method is a
// thin `East.function` over one of these, capturing only the plain-data source
// path (the value type rides as a type-arg), so a paged handle is ordinary
// serializable East data. Implemented by `PagedRuntime` in
// `@elaraai/e3-ui-components`.
// The index selector rides the descriptor as plain data — a name, not a
// handle — so a paged handle stays ordinary serializable East data and the
// runtime reads it back from the call's own arguments.
const PAGED_DESCRIPTOR = [TreePathType, OptionType(StringType), BooleanType] as const;
const data_page = East.genericPlatform(
    "data_page", ["T"], [...PAGED_DESCRIPTOR, IntegerType, IntegerType], OptionType("T"), { optional: true });
const data_page_total = East.genericPlatform(
    "data_page_total", ["T"], [...PAGED_DESCRIPTOR], OptionType(IntegerType), { optional: true });
// Key search rides the SAME in-flight convention as a window: `none` while the
// server's fence search is running, `some(range)` when it lands. The row it
// returns is a global element index in the row space `data_page` windows serve.
const data_page_seek = East.genericPlatform(
    "data_page_seek", ["T"], [...PAGED_DESCRIPTOR, SeekQueryType], OptionType(SeekRangeType), { optional: true });
// The snapshot a source serves, and a move to another, ride the same
// descriptor, so every bind of one dataset shares them.
const data_page_revision = East.genericPlatform(
    "data_page_revision", ["T"], [...PAGED_DESCRIPTOR], OptionType(StringType), { optional: true });
const data_page_refresh = East.genericPlatform(
    "data_page_refresh", ["T"], [...PAGED_DESCRIPTOR, OptionType(StringType)], NullType, { optional: true });

/**
 * Low-level platform primitives that back {@link Data.bindPaged}'s handle
 * methods.
 *
 * @internal Not for direct use — author against {@link Data.bindPaged}.
 */
export const DataPagedPrimitives = {
    /** `data_page([T], source, index, join, offset, limit) -> Option<T>` — one
     *  window (`none` = in flight). */
    page: data_page,
    /** `data_page_total([T], source, index, join) -> Option<Integer>` — total
     *  elements, once known. */
    total: data_page_total,
    /** `data_page_seek([T], source, index, join, query) -> Option<SeekRange>` —
     *  where a key query lands in the source's row order (`none` = search in
     *  flight). */
    seek: data_page_seek,
    /** `data_page_revision([T], source, index, join) -> Option<String>` — the
     *  snapshot the source serves (`none` while it is found). */
    revision: data_page_revision,
    /** `data_page_refresh([T], source, index, join, target) -> Null` — move
     *  the source to `target`, or to the dataset's current snapshot. */
    refresh: data_page_refresh,
} as const;

/**
 * Bind a collection dataset (Array / Set / Dict) to a WINDOWED reactive view
 * of its contents — the paged sibling of {@link Data.bind}, for sources too
 * large to fetch whole.
 *
 * Takes the {@link DatasetDef} returned by `e3.input` (or a {@link TaskDef},
 * which binds its output dataset), exactly like {@link Data.bind}: the path
 * and the value type both come from the def.
 *
 * @typeParam T - The East type of the source dataset value (a collection type).
 * @param dataset - The dataset (or task) definition to bind.
 * @returns A handle struct described by {@link DataPagedHandleType} — `page`,
 *   `total`, `seek`, `revision` and `refresh`.
 *
 * @remarks
 * Each `page(offset, limit)` fetches exactly that window and decodes it
 * against the dataset's own type — no blobs, no beast2, no manual fetch in
 * user code. A window still in flight reads `none` and the call re-fires when
 * it lands, so use it inside `Reactive.Root`; an empty window means the source
 * is exhausted, which is how a walking reader terminates. A window whose fetch
 * failed throws its reason, so a view shows the failure rather than waiting;
 * a read after a short gap fetches it again.
 *
 * Every window and search is pinned to the source's `revision`, the dataset's
 * content hash, so rows from two snapshots never sit side by side. The source
 * follows its dataset: when the content changes — a dataflow run, another
 * user's write — it moves to the new snapshot, drops what it held, and fetches
 * again only the windows and searches being read. `refresh` moves it at once,
 * after a write the view itself confirmed.
 *
 * Unlike {@link Data.bind}, a paged source is never preloaded or fetched
 * whole: it is declared in the UI task's manifest under `pages`, and follows
 * its dataset by content hash alone, which is the point of binding it paged.
 *
 * A record bound with its indexes, by the names it declares them under —
 * `Data.bindPaged(record, { indexes: ["by_status", "by_due"] })` — pages its
 * rows in each index's order (#1378, #1432). Beside a record's nested series
 * index (`index.nestedSeries({ collections, tile, summary })` among its indexes,
 * #1434), e3 builds each of its other indexes to carry the
 * row without the collections the nested index declares, and a binding lists
 * the nested index with them (#1435): it pages those lean rows, never joining
 * a row whole (`join: true` is refused, and so is an index carrying a value of
 * its own, which is bound apart), reads a row whole by its key, and carries
 * how each collection is declared — what it holds, its times and its rollups
 * — in its type, for a Plan's series to be held to. The nested index's own
 * entries are items, totals and subtotals, read a cell at a time, never paged.
 *
 * The record's totals a tile — summaries with no key, `index.totals({ from,
 * to, tile })` — are listed apart, in `totals` (#1732): a horizon's bars read
 * them over the source's range, under its narrowing, while nothing reads rows
 * through them. They are named, never inferred from `indexes`, so a source
 * says which totals play that part: each one listed is described beside the
 * indexes as the record's totals, searched by its own key, and has no
 * maintenance of its own — the bars count what is saved.
 *
 * @example
 * ```ts
 * import { ArrayType, DictType, East, StringType, variant } from "@elaraai/east";
 * import { Reactive, UIComponentType } from "@elaraai/east-ui";
 * import { Data, Plan } from "@elaraai/e3-ui";
 * import * as e3 from "@elaraai/e3";
 *
 * // KEYED, because the Plan's canvas rows inherit the dataset's keys — the
 * // same key space `page` windows and `seek` searches.
 * const ops = e3.input("ops", DictType(StringType, OpsRow), variant("value", new Map()));
 *
 * // Mirrors `dataBindPagedPlan` in test/bind/data/data.examples.tsx.
 * const dataBindPagedPlan = East.function([], UIComponentType, _$ => {
 *     return Reactive.Root(East.function([], UIComponentType, $ => {
 *         const paged = $.let(Data.bindPaged(ops));
 *         const series = $.const([…], ArrayType(Plan.Types.Series(OpsRow)));
 *         // A paged canvas DECLARES its window: fitting the axis to whatever
 *         // prefix has landed re-fits it on every window (#567 D8).
 *         const axis = $.const(Plan.axis({
 *             window: { min: week(24n), max: week(42n) }, resolution: "week",
 *         }));
 *         return Plan({ axis, data: paged, series });
 *     }));
 * });
 * ```
 */
function bindDataPaged<R extends RecordDef<EastType, TreePath, object, object>, const N extends readonly IndexNameOf<R>[],
    const X extends readonly TotalsNameOf<R>[] = readonly []>(
    record: R,
    options: BindPagedIndexesOptions<N, X>,
): IndexedPagedValue<R['type'], Extract<IndexesNamed<R, N>, FieldIndexes<R['type']>>, Extract<IndexesNamed<R, X>, FieldIndexes<R['type']>>>;
function bindDataPaged<T extends EastType>(
    dataset: DatasetDef<T> | TaskDef<T>,
): PagedValue<T>;
function bindDataPaged<R extends RecordDef<EastType, TreePath, object, object>, const N extends IndexNameOf<R>>(
    record: R,
    options: BindPagedIndexOptions<N>,
): PagedValue<IndexWindowOf<R, N>>;
// The implementation's return is erased: an index window's TS type is a
// conditional over the record's Dict, which TypeScript cannot resolve against
// an unbound `T`. The overloads above carry the precise types.
function bindDataPaged(
    dataset: DatasetDef<EastType> | TaskDef<EastType>,
    options?: BindPagedIndexOptions<string> | BindPagedIndexesOptions<readonly string[], readonly string[]>,
): unknown {
    if (options !== undefined && "indexes" in options) {
        if (!("recordKind" in dataset) || dataset.recordKind !== "record") throw new Error("Data.bindPaged with indexes requires an e3.record");
        const rec = dataset as RecordDef<EastType>;
        if (!Array.isArray(options.indexes)) throw new Error(`Data.bindPaged: indexes lists the names of record '${rec.name}''s indexes — ${indexNames(rec)}`);
        if (options.totals !== undefined && !Array.isArray(options.totals)) {
            throw new Error(`Data.bindPaged: totals lists the names of record '${rec.name}''s summaries with no key, the record's totals a tile — ${totalsNames(rec)}`);
        }
        return bindDataIndexed(rec, {
            indexes: options.indexes.map((name) => indexNamed(rec, name)),
            ...(options.totals !== undefined && { totals: options.totals.map((name) => indexNamed(rec, name)) }),
            ...(options.join !== undefined && { join: options.join }),
        });
    }
    // A TaskDef binds its output dataset; a DatasetDef binds itself.
    const def = dataset.kind === 'task' ? dataset.output : dataset;
    // The source path comes from the def, so it is statically known by
    // construction — `deriveManifest` reads it back as a single literal
    // `Value` IR node, which `East.value(...)` forces.
    const sourceValue = East.value(def.path, TreePathType);
    const indexName = options?.index;
    if (indexName === undefined) {
        return bindPagedPinnedPlatformFn(
            [def.type], sourceValue, East.value(none, OptionType(StringType)), East.value(false, BooleanType),
        ) as unknown as PagedValue<EastType>;
    }
    // An index window is the index's OWN order: ORDERED rows, each carrying
    // what a view needs to render without the record — the index key, the
    // row's own key and the covering projection, plus the row itself when the
    // read joins. A Dict would re-sort by its own key and throw that order
    // away, which is the whole reason the window is positional. The server
    // encodes the window with the same `indexWindowType`.
    const record = def.type;
    if (record.type !== 'Dict') {
        throw new Error(
            `Data.bindPaged: an index reads a Dict record; this one holds ${record.type}`,
        );
    }
    if (!("recordKind" in dataset) || dataset.recordKind !== "record") throw new Error("Data.bindPaged with an index requires an e3.record");
    const rec = dataset as RecordDef<EastType>;
    const index = indexNamed(rec, indexName);
    // Beside a record's nested series index, e3 builds its other indexes to carry each row without its collections
    // (#1434): a window of one is read through a binding listing the nested index too, and the nested index's own
    // entries a cell at a time (#1435).
    const nested = Object.values(rec.indexes).find((declared) => declared.nested !== undefined);
    if (nested !== undefined && index.nested !== undefined) {
        throw new Error(`Data.bindPaged: '${index.name}' is a nested series index, whose entries are items, totals and subtotals: a reader reads its ` +
            `cells — list it in Data.bindPaged(${rec.name}, { indexes })`);
    }
    if (nested !== undefined && builtIndex(rec, index) !== index) {
        throw new Error(`Data.bindPaged: record '${rec.name}' has a nested series index, '${nested.name}', and '${index.name}' carries each row ` +
            `without the collections it declares — bind them together: Data.bindPaged(${rec.name}, { indexes: ["${index.name}", "${nested.name}"] })`);
    }
    return bindPagedPinnedPlatformFn(
        [indexWindowType(record.key, index.keyType, index.valueType, record.value)],
        sourceValue,
        East.value(some(index.name), OptionType(StringType)),
        East.value(options?.join === true, BooleanType),
    ) as unknown as PagedValue<EastType>;
}

/** A record's index names, for a refusal: each quoted, or none. */
function indexNames(rec: RecordDef<EastType>): string {
    const names = Object.keys(rec.indexes);
    return names.length === 0 ? "it declares none" : `it declares ${names.map((name) => `'${name}'`).join(", ")}`;
}

/** The names of a record's summaries with no key (#1732), for a refusal: each quoted, or none. */
function totalsNames(rec: RecordDef<EastType>): string {
    const names = Object.entries(rec.indexes as Readonly<Record<string, RecordIndexDef>>)
        .filter(([, index]) => index.summary !== undefined && index.summary.key === undefined).map(([name]) => name);
    return names.length === 0 ? "it declares none" : `it declares ${names.map((name) => `'${name}'`).join(", ")}`;
}

/**
 * A record's index by the name it declares it under.
 *
 * @param rec - The record
 * @param name - The index's name
 * @returns The record's declaration of it
 * @throws {Error} Naming the record and its indexes, for a name it does not declare, or an index given as other than a name
 */
function indexNamed(rec: RecordDef<EastType>, name: unknown): RecordIndexDef {
    if (typeof name !== "string") throw new Error(`Data.bindPaged: an index is given by its name, as record '${rec.name}' declares it — ${indexNames(rec)}`);
    const index = (rec.indexes as Readonly<Record<string, RecordIndexDef | undefined>>)[name];
    if (index === undefined) throw new Error(`Data.bindPaged: record '${rec.name}' declares no index '${name}' — ${indexNames(rec)}`);
    return index;
}

/**
 * The Data namespace — reactive dataset binding for e3 UI tasks.
 *
 * @remarks
 * `Data.bind` exposes a single binding handle that adapts to four
 * combinations of `mode` (staged | direct) and `patch` (absent | present).
 * The full per-mode semantics matrix is documented on {@link Data.bind}.
 *
 * `Data.bindPaged` is its read-only, windowed sibling for collection datasets
 * too large to hold whole — see {@link Data.bindPaged}.
 *
 * Use inside `Reactive.Root` for reactive re-rendering when the underlying
 * datasets change.
 */
export const Data = {
    bind: bindData,
    bindPaged: bindDataPaged,
} as const;
