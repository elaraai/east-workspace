/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Reactive record binding for e3 UI tasks — read an `e3.record`'s current
 * state and apply its typed mutations from East UI code.
 *
 * `Record.bind` is the record-shaped sibling of `Data.bind` / `Func.bind`,
 * adapting the TanStack query/mutation split to East's reactive,
 * fire-and-forget model: `read` / `status` / `history` observe the record (the
 * read side, served from the shared dataset cache), while `mutate.<name>(…)`
 * launches a typed mutation fire-and-forget (the write side), with
 * `mutate.pending` / `status` / `error` / `cancel` tracking the shared,
 * latest-wins mutation lifecycle. A record's mutations serialize server-side
 * under compare-and-swap, so one shared channel per record is the honest model.
 *
 * `commit.<name>(…)` is the same write awaited: an async closure that resolves
 * to the server's terminal outcome. `Record.onApply` builds on it — an
 * editable collection's `onApply` that commits each batch to the record
 * through its patch door, as one commit.
 *
 * `draft.<name>(…)` is the same write not made: the mutation's call as a
 * draft (`FuncDraftType`), which a bound function that lists the record in
 * its `drafts` takes with its call and reads laid over the record.
 * `Record.toDraft` builds on it as `Record.onApply` builds on `commit` — the
 * batch a Save would commit, as the draft of that commit, its patch built by
 * the Save's own code.
 *
 * @packageDocumentation
 */

import {
    East,
    ArrayType,
    AsyncFunctionType,
    BooleanType,
    DictType,
    Expr,
    FunctionType,
    IntegerType,
    NullType,
    OptionType,
    PatchType,
    StringType,
    SortedMap,
    StructType,
    VariantType,
    compareFor,
    dictPatchOpsType,
    equalFor,
    isTypeEqual,
    none,
    printType,
    some,
    variant,
    type BlockBuilder,
    type EastType,
    type ExprType,
    type SubtypeExprOrValue,
    type ValueTypeOf,
} from '@elaraai/east';
import { DatasetStatusType, NotSavedType, RecordCommitInfoType, SaveEndType, differs, type TreePath } from '@elaraai/e3-types';
import { Editing, IconType, type IconPayload } from '@elaraai/east-ui';
import { EditingSaveTypeFor, EditingToDraftResultTypeFor, refuseNonSolid } from '@elaraai/east-ui/internal';
import type { RecordDef, MutationDef } from '@elaraai/e3';
import { compositeSourceNames, isCompositeRecord } from '@elaraai/e3/browser';
import { FuncDraftType } from './func.js';

const compareString = compareFor(StringType);
const stringEqual = equalFor(StringType);

// ============================================================================
// Status + error + descriptor types
// ============================================================================

/**
 * Shared mutate-lifecycle tag for a bound record. One launch channel per
 * record (mutations serialize via CAS), latest-wins.
 *
 * @remarks
 * Client-defined. `idle` means no mutation has been launched through this
 * binding; `cancelled` means the client stopped waiting (via `cancel()` or a
 * superseding mutation) — the server's CAS reducer still ran to completion.
 *
 * @property idle - No mutation launched
 * @property running - A mutation is in flight
 * @property committed - The most recent mutation committed a new commit
 * @property failed - The most recent mutation failed (see `error`)
 * @property cancelled - The client stopped waiting for the most recent mutation
 */
export const RecordMutateStatusType = VariantType({
    idle:      NullType,
    running:   NullType,
    committed: NullType,
    failed:    NullType,
    cancelled: NullType,
});

/** Type representing the {@link RecordMutateStatusType} structure. */
export type RecordMutateStatusType = typeof RecordMutateStatusType;

/**
 * What stands against a bound mutation — the cases of {@link RecordOutcomeType}
 * that wrote nothing, or may have: the record-side analogue of `FuncError`.
 *
 * @property kind - `invalid` (lookup/arity/signature, or no right to it),
 *   `failed` (the mutation's program failed), `timed_out` (its deadline hit),
 *   `conflict` (the compare-and-swap lost the race, or the write no longer
 *   matched the record), `not_saved` (not in, and nobody refused it: why),
 *   `unknown` (whether it is in isn't known: for good where the status is
 *   `failed`, and for now where it is `running`). One error speaks of all the
 *   writes that were on their way together, whichever handle made them: where
 *   some of them are in, it is `unknown` in place of `not_saved`. What became
 *   of one write is what its `commit.<name>` answers, which an async function
 *   awaits; a `Button`'s `onClick` is none, and has this error alone
 * @property message - One-line human-readable summary, always present. Of a
 *   refused write that had others with it which are in, it says too to look at
 *   the record before pressing again
 * @property stderr - Captured reducer stderr (empty unless the reducer ran)
 */
export const RecordErrorType = StructType({
    kind: VariantType({
        invalid:   StructType({ message: StringType }),
        failed:    StructType({ exitCode: IntegerType }),
        timed_out: StructType({ ms: IntegerType }),
        conflict:  StructType({ attempts: IntegerType }),
        not_saved: NotSavedType,
        unknown:   NullType,
    }),
    message: StringType,
    stderr:  StringType,
});

/** Type representing the {@link RecordErrorType} structure. */
export type RecordErrorType = typeof RecordErrorType;

/**
 * Descriptor for one declared source of a composite record binding.
 *
 * @property name - Source name (a case of the composite key Variant)
 * @property external - `true` for load-driven external sources (read-only to UI/mutations), `false` for solution sources
 */
export const RecordBindingSourceType = StructType({
    name:     StringType,
    external: BooleanType,
});

/** Type representing the {@link RecordBindingSourceType} structure. */
export type RecordBindingSourceType = typeof RecordBindingSourceType;

/** Decoded value of {@link RecordBindingSourceType}. */
export type RecordBindingSource = ValueTypeOf<typeof RecordBindingSourceType>;

/**
 * How a row of one of a composite record's load sources says where it came
 * from: the tag each builder draws on it.
 *
 * @property label - A short name, drawn as text: `ERP`
 * @property icon - An icon of Font Awesome's solid set, drawn alone; hovering it says the source's own name
 */
export const RecordSourceTagType = VariantType({
    label: StringType,
    icon:  IconType,
});

/** Type representing the {@link RecordSourceTagType} structure. */
export type RecordSourceTagType = typeof RecordSourceTagType;

/** Decoded value of {@link RecordSourceTagType}. */
export type RecordSourceTag = ValueTypeOf<typeof RecordSourceTagType>;

/** The tags of a composite record's load sources, by source name: what a binding hands the runtime. */
export const RecordSourceTagsType = DictType(StringType, RecordSourceTagType);

/** Type representing the {@link RecordSourceTagsType} structure. */
export type RecordSourceTagsType = typeof RecordSourceTagsType;

/** Decoded value of {@link RecordSourceTagsType}. */
export type RecordSourceTags = ValueTypeOf<typeof RecordSourceTagsType>;

/**
 * Descriptor for a record binding — carried on the handle's `binding` field
 * for inspector surfaces.
 *
 * @property name - The bound record's name in the deployed package
 * @property mutations - The mutation names this binding exposes
 * @property sources - Declared composite sources in canonical name order (`[]` for plain records)
 */
export const RecordBindingType = StructType({
    name:      StringType,
    mutations: ArrayType(StringType),
    sources:   ArrayType(RecordBindingSourceType),
});

/** Type representing the {@link RecordBindingType} structure. */
export type RecordBindingType = typeof RecordBindingType;

/**
 * The outcome of an awaited write (`commit.<name>`): what became of it, as the
 * record says it.
 *
 * @remarks
 * Only `committed` wrote anything. Where no answer comes the page asks the
 * record by itself, so the promise settles late rather than in doubt.
 * `unknown` is the one outcome that leaves it open whether the write is in:
 * the record has forgotten too much to say. Look at the record before you
 * write it again. A page's writes of one record are made in the order of the
 * calls, and each once.
 *
 * @property committed - It is in, with a commit and a state of the record that
 *   hold it: its own, or, where the page had to ask what became of it, the
 *   newest the record has, which may be somebody else's
 * @property invalid - A lookup, arity or signature error; nothing ran
 * @property failed - The mutation's program failed; see its stderr. An
 *   `exitCode` of 1 is the program's own end. Any other is one that something
 *   else made, as a limit of memory does, and -1 stands where the runner has none
 * @property timed_out - The program ran out of time; nothing was written
 * @property conflict - The compare-and-swap lost the race `attempts` times, or
 *   the write no longer matched the record — then `detail` names the key
 * @property not_saved - It is not in, and never will be, and nobody refused it: why. It may be made again as it was
 * @property unknown - Whether it is in can't be known any more
 */
export const RecordOutcomeType = SaveEndType;

/** Type representing the {@link RecordOutcomeType} structure. */
export type RecordOutcomeType = typeof RecordOutcomeType;

// ============================================================================
// Bind handle — return type of `Record.bind`.
// ============================================================================

/**
 * The struct returned by every {@link Record.bind} call. The read side
 * (`read` / `status` / `history`) is served reactively from the shared dataset
 * cache; the write side lives under `mutate` — one closure per mutation plus
 * the shared lifecycle accessors — under `commit`, the same writes awaited, and
 * under `draft`, the same writes not made.
 *
 * @remarks
 * The handle's shape IS the signature: the runtime recovers the state type
 * from `read`'s output and each mutation's name + arg types from the `mutate`
 * sub-struct's fields, so there are no duplicate signature arguments to drift.
 *
 * @typeParam T - The record's East state type.
 * @typeParam M - Map of mutation name to its extra positional arg types.
 * @param stateType - The record's state East type.
 * @param mutations - Map of mutation name to its arg types.
 * @returns The handle StructType for that record + mutation set.
 *
 * @property read - The record's current committed state. Reactive — re-fires
 *   when a mutation commits (the dataset cache refreshes the record's bytes).
 * @property status - Per-dataset freshness signal — see {@link DatasetStatusType}.
 * @property history - The commit chain, newest first, as far as one request is
 *   answered: all of it, unless the server's host pages a record's history
 *   (e3-api-server's `historyLimit`), when it is the newest page; `none` until
 *   the first load completes, then the cached chain (refreshed after each
 *   commit).
 * @property mutate - The write surface: one fire-and-forget closure per
 *   mutation (typed from its def), plus the shared `pending` / `status` /
 *   `error` / `cancel`.
 * @property commit - The writes awaited: one async closure per mutation,
 *   taking a request id before the mutation's own arguments and resolving to
 *   its {@link RecordOutcomeType}. By the id a page that was loaded again asks
 *   for what became of a write that the one before it made: a call with an id
 *   that this tab has made before makes no second write.
 *   `""` is a write without one. It runs on `mutate`'s channel, so `pending` /
 *   `status` / `error` show it too, and a conflict reads the record and its
 *   history again before the outcome settles — `read` and `history` then show
 *   what the write lost to. A record also bound with `Data.bindPaged` is read
 *   a window at a time and never whole (#1199): its UI task holds no value of
 *   it for `read` to serve, and its windows follow the record's revision.
 * @property draft - The writes not made: one closure per mutation, taking the
 *   arguments `mutate.<name>` takes and answering the call as a draft
 *   ({@link FuncDraftType}), its arguments encoded as a commit sends them. It
 *   commits nothing, reads nothing and changes no status of the handle: a
 *   bound function that lists the record in its `drafts` takes the draft with
 *   its call, and reads the record with it laid over.
 * @property start - Launch the workspace dataflow without mutating, so tasks
 *   that consume this record recompute against its latest committed state.
 *   The standalone "Run" affordance — a mutation refreshes the record's own
 *   bytes but does not propagate downstream until a dataflow run; call this
 *   (e.g. from a Run button) to drive that run. Always returns null.
 * @property binding - Descriptor for this binding — see {@link RecordBindingType}.
 */
/** Canonical sorted copy of composite source descriptors. */
function canonicalSources(sources: readonly RecordBindingSource[]): RecordBindingSource[] {
    return [...sources]
        .map((s) => ({ name: s.name, external: s.external }))
        .sort((a, b) => compareString(a.name, b.name));
}

export const RecordBindHandleType = <T extends EastType, M extends Record<string, EastType[]>>(
    stateType: T,
    mutations: M,
    sources?: readonly RecordBindingSource[],
) => {
    // The writes' fields as lists, in order: an object would list a mutation named like an integer first (#1574)
    const mutateFields: (readonly [string, EastType])[] = [
        ["pending", FunctionType([], BooleanType)],
        ["status",  FunctionType([], RecordMutateStatusType)],
        ["error",   FunctionType([], OptionType(RecordErrorType))],
        ["cancel",  FunctionType([], NullType)],
    ];
    const reserved = new Set(mutateFields.map(([name]) => name));
    const commitFields: (readonly [string, EastType])[] = [];
    const draftFields: (readonly [string, EastType])[] = [];
    for (const [name, argTypes] of Object.entries(mutations)) {
        if (reserved.has(name)) {
            throw new Error(
                `Record.bind: mutation name "${name}" collides with a reserved mutate ` +
                `field (pending/status/error/cancel). Rename the mutation.`,
            );
        }
        mutateFields.push([name, FunctionType(argTypes, NullType)]);
        commitFields.push([name, AsyncFunctionType([StringType, ...argTypes], RecordOutcomeType)]);
        draftFields.push([name, FunctionType(argTypes, FuncDraftType)]);
    }
    const orderedSources = sources && sources.length > 0 ? canonicalSources(sources) : undefined;
    const sourcesMarker = orderedSources === undefined ? undefined : StructType({
        external: StructType(orderedSources.filter((s) => s.external).map((s): readonly [string, EastType] => [s.name, NullType])),
        solution: StructType(orderedSources.filter((s) => !s.external).map((s): readonly [string, EastType] => [s.name, NullType])),
    });
    return StructType({
        read:    FunctionType([], stateType),
        status:  FunctionType([], DatasetStatusType),
        history: FunctionType([], OptionType(ArrayType(RecordCommitInfoType))),
        mutate:  StructType(mutateFields),
        commit:  StructType(commitFields),
        draft:   StructType(draftFields),
        start:   FunctionType([], NullType),
        binding: RecordBindingType,
        ...(sourcesMarker !== undefined ? { sources: sourcesMarker } : {}),
    });
};

/**
 * Map of each mutation's name (literal) to its extra positional arg types,
 * recovered structurally from a tuple of {@link MutationDef}s.
 */
type MutationsArgMap<Muts extends readonly MutationDef<string, EastType, EastType[]>[]> = {
    [M in Muts[number] as M['name']]: M extends MutationDef<string, EastType, infer A> ? [...A] : never;
};

/**
 * The precise East struct type of a record handle — written as a mapped type
 * (rather than inferred from {@link RecordBindHandleType}'s runtime loop, which
 * TS widens) so each `mutate.<name>` closure keeps its arg types.
 */
type RecordHandle<T extends EastType, M extends Record<string, EastType[]>> = StructType<{
    read:    FunctionType<[], T>;
    status:  FunctionType<[], typeof DatasetStatusType>;
    history: FunctionType<[], OptionType<ArrayType<typeof RecordCommitInfoType>>>;
    mutate:  StructType<
        {
            pending: FunctionType<[], typeof BooleanType>;
            status:  FunctionType<[], RecordMutateStatusType>;
            error:   FunctionType<[], OptionType<RecordErrorType>>;
            cancel:  FunctionType<[], typeof NullType>;
        } & { [K in keyof M]: FunctionType<M[K], typeof NullType> }
    >;
    commit:  StructType<{ [K in keyof M]: AsyncFunctionType<[typeof StringType, ...M[K]], RecordOutcomeType> }>;
    draft:   StructType<{ [K in keyof M]: FunctionType<M[K], FuncDraftType> }>;
    start:   FunctionType<[], typeof NullType>;
    binding: RecordBindingType;
}>;

/**
 * The TypeScript type of a {@link Record.bind} handle bound to a record of
 * state type `T` with mutations `Muts` — i.e. the return of
 * `Record.bind(record)`, or of `Record.bind(record, [...names])`.
 *
 * @remarks
 * The mutation names + arg types live structurally in the `mutate` field's
 * closure signatures (recovered from the bound {@link MutationDef}s), not a
 * phantom TS brand, so they survive `$.let` / `$.const` and ordinary
 * expression plumbing.
 *
 * @typeParam T - The record's East state type.
 * @typeParam Muts - The bound mutation defs (their names + arg types).
 */
export type BoundRecord<
    T extends EastType,
    Muts extends readonly MutationDef<string, T, EastType[]>[],
> = ExprType<RecordHandle<T, MutationsArgMap<Muts>>>;

// ============================================================================
// Platform function — single generic over the instantiated handle type.
// ============================================================================

/**
 * The underlying `Record.bind` platform-function definition. End-users should
 * call {@link Record.bind} (the typed factory in this module); runtime
 * implementations register against this raw definition via
 * `recordBindPlatformFn.implement(...)`.
 *
 * @remarks
 * Generic over `H`, the fully-instantiated handle struct — its shape IS the
 * signature (the runtime recovers the state type from `read` and the mutation
 * names + arg types from `mutate`). Its arguments are literals: the record's
 * name, from which the runtime makes the record's dataset path, and its
 * sources, which are held to the deployed record's as its mutations are. Each
 * load source is drawn by its own name: a binding that gives one another tag
 * calls {@link recordBindTaggedPlatformFn}.
 */
export const recordBindPlatformFn = East.genericPlatform(
    "record_bind",
    ["H"],
    [StringType, ArrayType(RecordBindingSourceType)],
    "H",
    { optional: true },
);

/**
 * The platform function of a `Record.bind` that tags its record's load
 * sources: {@link recordBindPlatformFn} with the tags after the sources.
 *
 * @remarks
 * A function of its own, called only where a tag is given. A platform function
 * is held to the arguments a program passes it, so the tags as a third
 * argument of `record_bind` would refuse every UI exported before them.
 */
export const recordBindTaggedPlatformFn = East.genericPlatform(
    "record_bind_tagged",
    ["H"],
    [StringType, ArrayType(RecordBindingSourceType), RecordSourceTagsType],
    "H",
    { optional: true },
);

// Low-level primitives backing a `Record.bind` handle's methods (issue #106).
//
// The handle's read/status/history/start and the nested mutate.* methods are
// thin `East.function`s over these primitives, capturing only the plain-data
// record name (+ per-mutation name; the state type rides as a type-arg on
// `record_read`). So a `Record.bind` handle — including its nested mutate
// struct — is ordinary serializable East data and re-binds to the decoder's
// runtime. Implemented by `RecordRuntime` in `@elaraai/e3-ui-components`.
//
// `record_mutate` is generic over the per-mutation `ArgsStruct` `A` (the N args
// bundled into one struct, since platform fns are fixed-arity): the impl recovers
// the per-arg types from `A`'s fields and the values from the passed struct.
// `record_commit` is its awaited sibling, which takes the write's request id too,
// and `record_draft` the same call not made: it answers the draft, and writes nothing.
const record_read = East.genericPlatform("record_read", ["T"], [StringType], "T", { optional: true });
const record_status = East.platform("record_status", [StringType], DatasetStatusType, { optional: true });
const record_history = East.platform("record_history", [StringType], OptionType(ArrayType(RecordCommitInfoType)), { optional: true });
const record_start = East.platform("record_start", [StringType], NullType, { optional: true });
const record_mutate_pending = East.platform("record_mutate_pending", [StringType], BooleanType, { optional: true });
const record_mutate_status = East.platform("record_mutate_status", [StringType], RecordMutateStatusType, { optional: true });
const record_mutate_error = East.platform("record_mutate_error", [StringType], OptionType(RecordErrorType), { optional: true });
const record_mutate_cancel = East.platform("record_mutate_cancel", [StringType], NullType, { optional: true });
const record_mutate = East.genericPlatform("record_mutate", ["A"], [StringType, StringType, "A"], NullType, { optional: true });
const record_commit = East.asyncGenericPlatform("record_commit", ["A"], [StringType, StringType, StringType, "A"], RecordOutcomeType, { optional: true });
const record_draft = East.genericPlatform("record_draft", ["A"], [StringType, StringType, "A"], FuncDraftType, { optional: true });

/**
 * Low-level platform primitives that back {@link Record.bind}'s handle methods.
 *
 * @internal Not for direct use — author against {@link Record.bind}. These exist
 * so the handle's methods (incl. the nested `mutate.*`) can be IR-bearing
 * `East.function`s (serializable) rather than raw host closures.
 */
export const RecordBindPrimitives = {
    /** `record_read([T], name) -> T` — reactive dataset-cache read. */
    read: record_read,
    /** `record_status(name) -> DatasetStatus`. */
    status: record_status,
    /** `record_history(name) -> Option(Array(RecordCommitInfo))`. */
    history: record_history,
    /** `record_start(name) -> Null` — drain inflight, then launch dataflow. */
    start: record_start,
    /** `record_mutate_pending(name) -> Bool`. */
    mutatePending: record_mutate_pending,
    /** `record_mutate_status(name) -> RecordMutateStatus`. */
    mutateStatus: record_mutate_status,
    /** `record_mutate_error(name) -> Option(RecordError)`. */
    mutateError: record_mutate_error,
    /** `record_mutate_cancel(name) -> Null`. */
    mutateCancel: record_mutate_cancel,
    /** `record_mutate([ArgsStruct], recordName, mutationName, argsStruct) -> Null`. */
    mutate: record_mutate,
    /** `record_commit([ArgsStruct], recordName, mutationName, requestId, argsStruct) ~> RecordOutcome` — the awaited write. */
    commit: record_commit,
    /** `record_draft([ArgsStruct], recordName, mutationName, argsStruct) -> FuncDraft` — the write not made: its call as a draft. */
    draft: record_draft,
} as const;

// ============================================================================
// User-facing factory.
// ============================================================================

/**
 * A record's mutation names, as its declaration carries them.
 *
 * @typeParam R - The record
 */
export type MutationNameOf<R> = R extends { readonly mutations: infer M } ? keyof M & string : never;

/**
 * The mutations a list of a record's mutation names names, in its order: each
 * the declaration the record holds under the name.
 *
 * @typeParam R - The record
 * @typeParam N - The names
 */
export type MutationsNamed<R, N extends readonly string[]> = R extends { readonly mutations: infer M }
    ? { readonly [K in keyof N]: N[K] extends keyof M ? M[N[K]] : never }
    : never;

/** Every mutation a record declares. */
type AllMutationsOf<R> = R extends { readonly mutations: infer M } ? readonly M[keyof M][] : never;

/** The names of a composite record's sources that loads write; `never` for a record of one source. */
type LoadSourceNameOf<R> = R extends { readonly sources: infer S }
    ? { [K in keyof S & string]: S[K] extends { readonly kind: 'load' } ? K : never }[keyof S & string]
    : never;

/**
 * A load source's tag as `Record.bind` takes it: `variant("label", "ERP")`, or
 * `variant("icon", { prefix: "fas", name: "warehouse" })`, the shorthand every
 * icon slot takes.
 */
export type RecordSourceTagInput = variant<'label', string> | variant<'icon', IconPayload>;

/**
 * Holds tags to the record's load sources. A name that is none is an error that says so. A check beside the tags
 * rather than their keys' own type, so a tag written in place is read as a tag: its icon's `prefix` stays `"fas"`.
 */
type TagsLoadSources<R, S> = [Exclude<keyof S, LoadSourceNameOf<R>>] extends [never]
    ? unknown
    : `'${Exclude<keyof S, LoadSourceNameOf<R>> & string}' is no source of the record that a load writes`;

/**
 * Options for {@link Record.bind}.
 *
 * @typeParam R - The record
 * @typeParam N - The mutations to expose, by name
 * @typeParam S - The tags, by source: each a source of the record's that loads write
 */
export interface RecordBindOptions<
    R,
    N extends readonly string[] = readonly MutationNameOf<R>[],
    S extends Readonly<Record<string, RecordSourceTagInput>> = Readonly<Record<string, RecordSourceTagInput>>,
> {
    /** The names of the mutations to expose on `handle.mutate`: every one the record declares when omitted, none for `[]`. */
    readonly mutations?: N;
    /**
     * How a row says which source it came from, by source, for a composite record: the tag every builder draws on a row
     * a load writes. A source left out is tagged with its own name, trimmed to fit. Only a source a load writes takes
     * one: the rows of a `source.mutations` source are edited here, and are drawn with no tag. A record with no load
     * source takes none.
     */
    readonly sources?: S & TagsLoadSources<R, S>;
}

/** The options {@link Record.bind} takes, for a caller the compiler does not hold to them. */
const BIND_OPTIONS: readonly string[] = ['mutations', 'sources'];

/** Load sources' tags as the runtime takes them, checked against the sources the record declares. */
function sourceTags(
    record: RecordDef<EastType>,
    sources: readonly RecordBindingSource[],
    tags: Readonly<Record<string, RecordSourceTagInput | undefined>>,
): RecordSourceTags {
    const loaded = sources.filter((s) => s.external).map((s) => s.name);
    const given: [string, RecordSourceTag][] = [];
    for (const [name, tag] of Object.entries(tags)) {
        if (!loaded.some((each) => stringEqual(each, name))) {
            throw new Error(`Record.bind: record '${record.name}' has no source '${name}' a load writes — ` +
                (loaded.length === 0 ? 'loads write none' : `loads write ${loaded.map((each) => `'${each}'`).join(', ')}`));
        }
        if (tag === undefined) continue;
        const what = `Record.bind: the tag of source '${name}'`;
        switch (tag.type) {
            case 'label':
                if (stringEqual(tag.value.trim(), '')) throw new Error(`${what} is a label with no text — leave it out to use the source's own name`);
                given.push([name, variant('label', tag.value)]);
                break;
            case 'icon':
                refuseNonSolid(what, tag.value);
                given.push([name, variant('icon', { name: tag.value.name, prefix: tag.value.prefix, label: none, style: none })]);
                break;
            default:
                throw new Error(`${what} is a label or an icon: variant("label", "ERP"), or variant("icon", { prefix: "fas", name: "warehouse" })`);
        }
    }
    return new SortedMap(given, compareString);
}

/**
 * Bind an `e3.record` and its mutations to a reactive read/mutate handle.
 *
 * Takes the {@link RecordDef} returned by `e3.record` and binds the mutations
 * it declares — every one, or those named — the state type from the record,
 * and each mutation's name and arg types from the declaration the record holds
 * under it, the same way `Func.bind` takes a function's signature from its
 * `FunctionDef`. The binding is correct by construction: it cannot drift from
 * the deployed record's mutations, and a name the record does not declare is a
 * type error.
 *
 * @typeParam R - The record (its state type and its mutations from its declaration).
 * @typeParam N - The mutations to expose, by name; every one the record declares when none are given.
 * @param record - The `e3.record` definition to bind.
 * @param options - The names of the mutations to expose on `handle.mutate` — every one the record declares when
 *   omitted, none for `[]` — or {@link RecordBindOptions}: those names as `mutations`, and as `sources` the tag each
 *   load source of a composite record is drawn with.
 * @returns A handle struct described by {@link RecordBindHandleType} —
 *   `read` / `status` / `history` / `mutate.{<name>,pending,status,error,cancel}`
 *   / `commit.<name>` / `draft.<name>` / `start` / `binding`.
 * @throws {Error} Naming the record and its mutations, for a name it does not declare; naming the sources loads
 *   write, for a tag of another; and for a tag that is a label with no text, or an icon not of the solid set
 *
 * @remarks
 * The launch/observe split is the same shape `Func.bind` uses for `call`:
 * `mutate.<name>` never blocks, and everything you'd want back arrives through
 * `read` / `mutate.status` / `mutate.error` on the next reactive render. A
 * committed mutation auto-refreshes `read()` (the record's dataset bytes are
 * re-fetched) — no manual invalidation. All handles bound to the same record
 * in the same workspace share one mutation channel.
 *
 * `draft.<name>` takes the arguments `mutate.<name>` takes and answers the
 * mutation as a draft ({@link FuncDraftType}): a call of it that is not
 * committed. It commits nothing, reads nothing and changes no status of the
 * handle. A function that lists the record in its `drafts` takes the draft
 * with its call (`Func.bind`), and reads the record with it laid over.
 *
 * A composite record's rows say where they came from: every builder draws a
 * tag on a row a load writes, which takes no edit there. It is the source's
 * own name until `sources` gives it a shorter one, or an icon. Where two
 * bindings on a page tag one source, the first one's tag is drawn.
 *
 * @example
 * ```ts
 * import { East, IntegerType, NullType } from "@elaraai/east";
 * import { Button, Reactive, Stat, UIComponentType, VStack } from "@elaraai/east-ui";
 * import { Record } from "@elaraai/e3-ui";
 * import e3 from "@elaraai/e3";
 *
 * const counter = e3.record("counter", IntegerType, {
 *     initial: 0n,
 *     mutations: (mutation) => ({
 *         increment: mutation.reduce(East.function([IntegerType, IntegerType], IntegerType, ($, state, by) => state.add(by))),
 *     }),
 * });
 *
 * const counterUi = East.function([], UIComponentType, _$ =>
 *     Reactive.Root(East.function([], UIComponentType, $ => {
 *         const r = $.let(Record.bind(counter));
 *         const bump = $.const(East.function([], NullType, $ => { $(r.mutate.increment(1n)); }));
 *         return VStack.Root([
 *             Stat.Root({ label: "Counter", value: East.print(r.read()) }),
 *             Button.Root("Increment", { onClick: bump, loading: r.mutate.pending() }),
 *         ], { gap: "3" });
 *     })));
 * ```
 *
 * @example
 * ```ts
 * // A mutation as a draft: asked about before it is committed, over the counter above.
 * import { BooleanType, East, IntegerType, NullType } from "@elaraai/east";
 * import { Button, Reactive, Stat, UIComponentType, VStack } from "@elaraai/east-ui";
 * import { Func, Record } from "@elaraai/e3-ui";
 * import e3 from "@elaraai/e3";
 *
 * // `drafts: [counter]`: a call may lay drafts of the counter's mutations over what it reads
 * const withinLimitFn = e3.function("within_limit",
 *     { inputs: [counter], drafts: [counter], args: [IntegerType], output: BooleanType },
 *     (_$, count, limit) => East.lessEqual(count, limit));
 *
 * // Mirrors `recordBindDraft` in test/bind/record/record.examples.tsx.
 * const recordBindDraft = East.function([], UIComponentType, _$ =>
 *     Reactive.Root(East.function([], UIComponentType, $ => {
 *         const r = $.let(Record.bind(counter, ["increment"]));
 *         const within = $.let(Func.bind(withinLimitFn));
 *         const ask = $.const(East.function([], NullType, $ => {
 *             // The arguments `r.mutate.increment` takes, not committed: nobody else sees the edit
 *             $(within.call(10n, [r.draft.increment(25n)]));
 *         }));
 *         return VStack.Root([
 *             Stat.Root({ label: "Counter, as saved", value: East.print(r.read()) }),
 *             Stat.Root({ label: "Within 10 after 25 more", value: East.print(within.read()) }),
 *             Button.Root("Ask about 25 more", { onClick: ask, loading: within.pending() }),
 *         ], { gap: "3", align: "stretch" });
 *     })));
 * ```
 */
function bindRecord<R extends RecordDef<EastType, TreePath, object, object>>(
    record: R,
): BoundRecord<R['type'], Extract<AllMutationsOf<R>, readonly MutationDef<string, R['type'], EastType[]>[]>>;
function bindRecord<
    R extends RecordDef<EastType, TreePath, object, object>,
    const N extends readonly MutationNameOf<R>[],
    S extends Readonly<Record<string, RecordSourceTagInput>>,
>(
    record: R,
    options: N | RecordBindOptions<R, N, S>,
): BoundRecord<R['type'], Extract<MutationsNamed<R, N>, readonly MutationDef<string, R['type'], EastType[]>[]>>;
function bindRecord(
    record: RecordDef<EastType>,
    given: readonly string[] | { readonly mutations?: readonly string[]; readonly sources?: Readonly<Record<string, RecordSourceTagInput | undefined>> } = {},
): unknown {
    const options = isNames(given) ? { mutations: given } : given;
    for (const name of Object.keys(options)) {
        if (!BIND_OPTIONS.some((each) => stringEqual(each, name))) {
            throw new Error(`Record.bind: '${name}' is not an option — it takes the names of the mutations to expose, or { mutations, sources }`);
        }
    }
    const names = options.mutations;
    const declared = record.mutations as Readonly<Record<string, MutationDef | undefined>>;
    const declaredNames = Object.keys(declared);
    const listed = () => (declaredNames.length === 0 ? "it declares none" : `it declares ${declaredNames.map((name) => `'${name}'`).join(", ")}`);
    if (names !== undefined && !Array.isArray(names)) throw new Error(`Record.bind: mutations lists the names of record '${record.name}''s mutations — ${listed()}`);
    const mutations = (names ?? declaredNames).map((name) => {
        const mutation = typeof name === "string" ? declared[name] : undefined;
        if (mutation === undefined) {
            throw new Error(typeof name === "string"
                ? `Record.bind: record '${record.name}' declares no mutation '${name}' — ${listed()}`
                : `Record.bind: a mutation is given by its name, as record '${record.name}' declares it — ${listed()}`);
        }
        return mutation;
    });
    const mutMap: Record<string, EastType[]> = {};
    for (const m of mutations) mutMap[m.name] = [...m.argTypes];
    const sources: RecordBindingSource[] = isCompositeRecord(record)
        ? compositeSourceNames(record).map((name) => ({
            name,
            external: record.sources[name]!.kind === "load",
        }))
        : [];
    const tags = sourceTags(record, sources, "sources" in options ? options.sources ?? {} : {});
    const handleType = RecordBindHandleType(record.type, mutMap, sources);
    // The record name and sources must be literal Value IR nodes — the only shape
    // manifest/access derivation (`derive.ts`) handles. Both come from static
    // SDK definitions at IR-build time, so this holds by construction.
    const nameValue = East.value(record.name, StringType);
    const sourcesValue = East.value(sources, ArrayType(RecordBindingSourceType));
    if (tags.size === 0) return recordBindPlatformFn([handleType], nameValue, sourcesValue);
    return recordBindTaggedPlatformFn([handleType], nameValue, sourcesValue, East.value(tags, RecordSourceTagsType));
}

/** Whether `Record.bind` is given the list of names, its options' short form. */
function isNames(given: unknown): given is readonly string[] {
    return Array.isArray(given);
}

// ============================================================================
// Composite record source inspection & fail-closed external refusal helpers
// ============================================================================

/**
 * Recovers the declared composite sources from a `Record.bind` handle's East
 * type (surviving `$.const` / `$.let` and helper boundaries). Returns `[]` for
 * plain records.
 *
 * @param handle - A `Record.bind` handle expression
 * @returns Canonical sorted source descriptors, or `[]` for plain records
 * @internal
 */
export function recordSourcesOf(handle: unknown): readonly RecordBindingSource[] {
    if (!(handle instanceof Expr)) return [];
    const type = Expr.type(handle as unknown as Expr) as EastType;
    if (type.type !== "Struct") return [];
    const marker = (type.fields as Record<string, EastType | undefined>)["sources"];
    if (marker?.type !== "Struct") return [];
    const ext = (marker.fields as Record<string, EastType | undefined>)["external"];
    const sol = (marker.fields as Record<string, EastType | undefined>)["solution"];
    if (ext?.type !== "Struct" || sol?.type !== "Struct") return [];
    const result: RecordBindingSource[] = [];
    for (const name of Object.keys(ext.fields)) result.push({ name, external: true });
    for (const name of Object.keys(sol.fields)) result.push({ name, external: false });
    result.sort((a, b) => compareString(a.name, b.name));
    return result;
}

/**
 * External source names of a bound composite record handle, in canonical order
 * (`[]` for plain records).
 *
 * @internal
 */
export function recordExternalSourcesOf(handle: unknown): readonly string[] {
    return recordSourcesOf(handle).filter((s) => s.external).map((s) => s.name);
}

/**
 * The single solution source of a composite record, when it declares exactly
 * one non-external source whose case exists on the record's Variant key.
 *
 * @internal
 */
export interface ResolvedSolutionSource {
    readonly name: string;
    readonly keyType: EastType;
}

/**
 * Resolves the single solution source of a composite record, or `undefined`
 * for plain records or composites with 0 or 2+ solution sources.
 *
 * @internal
 */
export function resolvedSolutionSource(
    recordType: DictType<EastType, EastType>,
    sources: readonly RecordBindingSource[],
): ResolvedSolutionSource | undefined {
    if (sources.length === 0 || recordType.key.type !== "Variant") return undefined;
    const solution = sources.filter((s) => !s.external);
    if (solution.length !== 1) return undefined;
    const name = solution[0]!.name;
    const keyType = (recordType.key.cases as Record<string, EastType | undefined>)[name];
    return keyType !== undefined ? { name, keyType } : undefined;
}

/** Canonical human-readable lock reason for an external composite source. */
export function externalLockMessage(sourceName: string): string {
    return `Managed by external source "${sourceName}"`;
}

/**
 * Builds the pure East function `(key: K) -> Option<String>` returning
 * `some(sourceName)` when `key` belongs to one of `externalSources`, else
 * `none`. Returns `undefined` when `externalSources` is empty (emitting zero
 * extra IR for plain records).
 *
 * @internal
 */
export function externalSourceOf(
    keyType: EastType,
    externalSources: readonly string[],
): ExprType<FunctionType<[EastType], OptionType<StringType>>> | undefined {
    if (externalSources.length === 0 || keyType.type !== "Variant") return undefined;
    const external = new Set(externalSources);
    return East.function([keyType], OptionType(StringType), ($, key) => {
        const found = $.let(none, OptionType(StringType));
        $.match(key as never, Object.fromEntries(
            Object.keys(keyType.cases as Record<string, EastType>).map((name) => [
                name,
                external.has(name)
                    ? ($2: BlockBuilder<EastType>) => { $2.assign(found, some(East.value(name, StringType))); }
                    : () => {},
            ]),
        ) as never);
        return found;
    }) as unknown as ExprType<FunctionType<[EastType], OptionType<StringType>>>;
}

/**
 * Builds the pure East function `(key: K) -> Option<String>` returning
 * `some(externalLockMessage(sourceName))` for external sources and `none` for
 * solution sources. Returns `undefined` when `externalSources` is empty.
 *
 * @internal
 */
export function externalLockReasonOf(
    keyType: EastType,
    externalSources: readonly string[],
): ExprType<FunctionType<[EastType], OptionType<StringType>>> | undefined {
    if (externalSources.length === 0 || keyType.type !== "Variant") return undefined;
    const external = new Set(externalSources);
    return East.function([keyType], OptionType(StringType), ($, key) => {
        const reason = $.let(none, OptionType(StringType));
        $.match(key as never, Object.fromEntries(
            Object.keys(keyType.cases as Record<string, EastType>).map((name) => [
                name,
                external.has(name)
                    ? ($2: BlockBuilder<EastType>) => { $2.assign(reason, some(East.value(externalLockMessage(name), StringType))); }
                    : () => {},
            ]),
        ) as never);
        return reason;
    }) as unknown as ExprType<FunctionType<[EastType], OptionType<StringType>>>;
}

// ============================================================================
// Apply — an editable collection's batches, committed to the record, or
// handed over as the draft of that commit.
// ============================================================================

/**
 * Options for {@link Record.onApply} and {@link Record.toDraft} over the
 * record's own entries — a Sheet or a Plan whose entries are the record's, each
 * named by its key's text.
 */
export interface RecordApplyOptions<F extends string = string> {
    /** The patch mutation each Apply commits through — the name the record
     *  declares its `mutation.patch()` under; `patch` when omitted. */
    mutation?: string;
    /** The collection hands keyed batches, `ChangeSet(V, K)`, as the Plan does;
     *  a Sheet hands `ChangeSet(V)`, the default. */
    keyed?: boolean;
    /**
     * The field of an entry that holds its key, for a record whose entries carry their own — a crew keyed by staff id,
     * each member's `staff` their key. An entry a batch adds is saved with its key there, whatever the batch drafted in
     * the field: a new entry's key is its editing session's to make, and to make again where another Save took it
     * first, so only the Save knows the key the entry is saved under. An entry the record holds already is written as
     * the batch has it. The field is of the record's key type.
     */
    keyField?: F;
}

type VariantCaseTypes<K extends EastType> = K extends VariantType<infer C> ? C[keyof C] : never;

/**
 * The fields of a record's entry that are of its key type (or, for a composite
 * record with a single solution source `s`, its inner key type `K_s`): what
 * `keyField` may name ({@link RecordApplyOptions}).
 *
 * @typeParam K - The record's key type
 * @typeParam V - The record's entry type
 */
export type RecordKeyField<K extends EastType, V extends EastType> = V extends StructType
    ? { [F in keyof V["fields"] & string]: V["fields"][F] extends K | VariantCaseTypes<K> ? F : never }[keyof V["fields"] & string]
    : never;

/**
 * Options for {@link Record.onApply} and {@link Record.toDraft} over a
 * collection inside one entry — the rows of one Array field of one entry,
 * which each Apply's patch reaches and nothing else.
 *
 * @typeParam K - The record's key type
 * @typeParam V - The record's entry type
 * @typeParam C - The collection's row type: a row struct, or the entries of
 *   groups and loose rows a Sheet edits (`Editing.Types.Entry(G, "lines")`),
 *   every arm carrying `idField`
 */
export interface RecordApplyInsideOptions<K extends EastType, V extends EastType, C extends EastType> {
    /** The key of the entry the collection lives in. */
    entry: SubtypeExprOrValue<K>;
    /** The collection, read out of the entry. */
    get: SubtypeExprOrValue<FunctionType<[V], ArrayType<C>>>;
    /** The entry with its collection replaced, and nothing else changed. */
    set: SubtypeExprOrValue<FunctionType<[V, ArrayType<C>], V>>;
    /** The rows' String identity field. */
    idField: string;
    /** The patch mutation each Apply commits through; `patch` when omitted. */
    mutation?: string;
    /**
     * The entry as its surface last read it by key, where the record is read a
     * window at a time and never whole (east-workspace#1892): given, an Apply
     * checks its batch against this entry in place of the record's own read,
     * which it then never calls. Omitted, the record is read.
     */
    current?: SubtypeExprOrValue<FunctionType<[], OptionType<V>>>;
}

/** How a validated `keyField` relates to the record's primary key. */
export type RecordKeyFieldMode =
    | { readonly kind: "whole" }
    | { readonly kind: "case"; readonly source: string; readonly keyType: EastType };

/**
 * Checks a record's key field: the field of its entries that holds each one's
 * key ({@link RecordApplyOptions}), as every builder that takes one checks it.
 *
 * For a composite record with a single solution source `s`, accepts a field
 * matching either the full composite key `K` or the solution source's inner
 * key `K_s` (unwrapping `variant(s, inner) -> inner` on write for `s` rows).
 *
 * @param label - Who is asked, for the refusal (`Record.onApply`, `Sheet`)
 * @param recordType - The record's type
 * @param keyField - The field named
 * @param sources - Declared composite sources, when known from the bound handle
 * @returns Whether the field holds the whole key or the resolved solution source's inner key
 * @throws {Error} Naming the field: the entries are no struct, hold no such field, or hold one of another type than the key
 * @internal
 */
export function checkRecordKeyField(
    label: string,
    recordType: DictType<EastType, EastType>,
    keyField: string,
    sources?: readonly RecordBindingSource[],
): RecordKeyFieldMode {
    const entryType = recordType.value;
    const held = entryType.type === "Struct" ? (entryType.fields as Record<string, EastType | undefined>)[keyField] : undefined;
    if (held !== undefined && isTypeEqual(held, recordType.key)) {
        return { kind: "whole" };
    }
    const solution = sources !== undefined ? resolvedSolutionSource(recordType, sources) : undefined;
    if (held !== undefined && solution !== undefined && isTypeEqual(held, solution.keyType)) {
        return { kind: "case", source: solution.name, keyType: solution.keyType };
    }
    const expected = solution !== undefined
        ? `${printType(recordType.key)} (or ${printType(solution.keyType)} for solution source "${solution.name}")`
        : `${printType(recordType.key)} as the key is`;
    throw new Error(
        `${label}: \`keyField\` names the field of an entry that holds its key, a ${expected} — ` +
        `"${keyField}" is ${held === undefined ? "not a field" : `a ${printType(held)} field`} of ${printType(entryType)}`);
}

/** A bound record whose state is keyed, `Dict<K, V>` — what an Apply writes by key. */
type KeyedRecordHandle<K extends EastType, V extends EastType> =
    ExprType<StructType<{ read: FunctionType<[], DictType<K, V>> }>>;

/** An editable collection's async `onApply`, over the batch type it hands. */
type RecordApplyFunction<B extends EastType> =
    ExprType<AsyncFunctionType<[B], typeof Editing.Types.ApplyResult>>;

/**
 * What {@link Record.toDraft} answers for one batch: the draft of the commit
 * {@link Record.onApply} would make of it, or why there is none.
 *
 * @property draft - The batch as a draft of the record's patch mutation
 *   ({@link FuncDraftType}): what a bound function's call takes among its drafts
 * @property unchanged - The batch changes nothing, so there is no draft
 * @property rejected - Refused as asked, in the words `Record.onApply` refuses
 *   it in before it writes
 * @property conflict - The entry was removed or changed since the edit began,
 *   in the words `Record.onApply` says so in before it writes
 */
export const RecordToDraftResultType = EditingToDraftResultTypeFor(FuncDraftType);

/** Type representing the {@link RecordToDraftResultType} structure. */
export type RecordToDraftResultType = typeof RecordToDraftResultType;

/** An editable collection's batch as a draft, over the batch type it hands. */
type RecordToDraftFunction<B extends EastType> =
    ExprType<FunctionType<[B], RecordToDraftResultType>>;

/**
 * Constructs what {@link Record.onApply} answers over a handle that makes
 * drafts, as every `Record.bind` handle does: the Save, and beside it the same
 * batch as a draft.
 *
 * @remarks
 * A Sheet, a Plan or a SnapGrid takes the struct as its `onApply`, and a
 * Sheet or a Plan handed it can hand its pending Save over as a draft, with
 * nothing more written on the tag. It is one value: a copy bound with
 * `$.const` or `$.let` keeps both.
 *
 * @typeParam B - The batch type the collection hands
 * @param batchType - The batch type: `Editing.Types.ChangeSet(V)`, or `ChangeSet(V, K)` for keyed batches
 * @returns The struct: `apply`, an async East function over the batch that
 *   commits it, answering `Editing.Types.ApplyResult`; `toDraft`, an East
 *   function over the batch that answers the draft of that commit
 *   ({@link RecordToDraftResultType}), as {@link Record.toDraft} does
 */
export function RecordSaveTypeFor<B extends EastType>(batchType: B) {
    return EditingSaveTypeFor(batchType, FuncDraftType);
}

/** What {@link Record.onApply} answers for handle `H`: a Save that carries its draft form where the handle makes drafts, the Save alone where it makes none. */
type RecordSaveOf<H, B extends EastType> =
    H extends { draft: unknown } ? ExprType<ReturnType<typeof RecordSaveTypeFor<B>>> : RecordApplyFunction<B>;

/**
 * Whether a program that failed refused what its write changes: it ran to its
 * end, and failed there. Then the change has to be made another way before it
 * is saved.
 *
 * @remarks
 * A runner exits 1 where its program failed (`unitExitCode`). Any other code is
 * an end that the program didn't make: -1 where the runner has none, as a
 * signal or a limit of memory ends it, or where it never began. That, a program
 * out of time, and a request that e3 refused (no access, a mutation deployed
 * anew) say nothing of the change: the same write may be made again.
 *
 * It is the one place that says so. A Save writes it in place, for a page
 * carries a Save for each record it writes ({@link saveOver}).
 */
const endedItself = (ended: { readonly exitCode: ExprType<IntegerType> }): ExprType<BooleanType> => ended.exitCode.equal(1n);

/**
 * Whether a write was refused for what it changes ({@link endedItself}), for a
 * host that settles a write's outcome itself, as the Query builder does.
 *
 * @internal
 */
export const changeRefused = East.function(
    [RecordOutcomeType], BooleanType,
    (_$, outcome) => outcome.match({ failed: (_$2, ended) => endedItself(ended) }, (_$2) => false),
);

/**
 * What a batch's write comes to before it is made: refused, or the patch to
 * make. `Record.onApply` commits that patch and `Record.toDraft` answers it as
 * a draft, so the two hold one patch for one batch.
 *
 * @param recordType - The record's type
 * @returns `rejected` and `conflict`, each with the issues a Save answers it
 *   with; `write`, with the patch and whether it changes the record
 */
function writePlanType(recordType: EastType): WritePlanType {
    return VariantType({
        rejected: ArrayType(Editing.Types.Issue),
        conflict: ArrayType(Editing.Types.Issue),
        write: StructType({ patch: PatchType(recordType), changes: BooleanType }),
    }) as unknown as WritePlanType;
}

/** {@link writePlanType}'s type, its patch opaque: the record's patch type is the handle's, known as the plan is built. */
type WritePlanType = VariantType<{
    rejected: ArrayType<typeof Editing.Types.Issue>;
    conflict: ArrayType<typeof Editing.Types.Issue>;
    write: StructType<{ patch: EastType; changes: BooleanType }>;
}>;

/** A record's read, whole. Entries are opaque here, as in `Editing.apply`, and their runtime types are exact. */
type RecordRead = ExprType<FunctionType<[], DictType<EastType, StructType<Record<never, never>>>>>;

/** Who changed a record last, for a conflict's words. */
type RecordLastChange = ExprType<FunctionType<[], StringType>>;

/** A batch's write, planned: refused, or its patch ({@link writePlanType}). */
type RecordPlan = ExprType<FunctionType<[EastType], WritePlanType>>;

/** A batch's write to a record, checked ({@link checkWrite}). */
interface CheckedWrite {
    /** The patch mutation's name. */
    readonly mutation: string;
    /** The batch the collection hands. */
    readonly batchType: EastType;
    /** Whether the handle makes drafts: it holds its draft doors, the patch mutation's among them. */
    readonly drafts: boolean;
    /** A change's key from its id, over the record's own entries; `undefined` over one entry's rows. */
    readonly keyOf: ExprType<FunctionType<[StringType], EastType>> | undefined;
    /**
     * The one East function that turns a batch into its patch, or into the
     * refusal that comes before any write.
     *
     * @param read - The record, read whole
     * @param lastChange - Who changed the record last
     * @returns The function, over the two as they are bound where the write is built
     */
    plan(read: RecordRead, lastChange: RecordLastChange): RecordPlan;
}

/**
 * Checks an editable collection's write to a record: what
 * {@link Record.onApply} and {@link Record.toDraft} refuse where they are
 * built, and the plan the two share.
 *
 * @param what - Which of the two is built: it names a refusal, and the doors the handle must hold
 * @param handle - The record, bound with its patch mutation
 * @param options - The entries form's options, or the form over one entry's rows
 * @returns The write, checked
 * @throws {Error} When the record is not a Dict, the mutation is not bound as
 *   its patch door, `keyField` names no field of the entries that is of the
 *   key's type, or `get` / `set` do not fit the entry
 */
function checkWrite(
    what: "onApply" | "toDraft",
    handle: KeyedRecordHandle<EastType, EastType>,
    options: RecordApplyOptions | RecordApplyInsideOptions<EastType, EastType, EastType>,
): CheckedWrite {
    const fields = (Expr.type(handle as unknown as Expr) as StructType).fields;
    const recordType = (fields["read"] as FunctionType).output as EastType;
    if (recordType.type !== "Dict") {
        throw new Error(
            `Record.${what}: an Apply writes a record's entries by key, so the record must be a Dict — ` +
            `this one holds ${printType(recordType)}`);
    }
    const mutation = options.mutation ?? "patch";
    // The doors the patch goes through: the awaited commit, and the draft of it.
    const doorTypes = {
        commit: AsyncFunctionType([StringType, PatchType(recordType)], RecordOutcomeType),
        draft: FunctionType([PatchType(recordType)], FuncDraftType),
    };
    const holds = (kind: "commit" | "draft"): boolean => {
        const doors = fields[kind];
        const door = doors?.type === "Struct" ? doors.fields[mutation] : undefined;
        return door !== undefined && isTypeEqual(door, doorTypes[kind]);
    };
    // A Save needs the commit door. A handle that makes drafts makes this mutation's, and its Save carries the draft
    // form; one that makes none — a handle typed by hand, with its read, its history and its commit — gives the Save alone.
    const drafts = what === "toDraft" || fields["draft"] !== undefined;
    if ((what === "onApply" && !holds("commit")) || (drafts && !holds("draft"))) {
        throw new Error(
            `Record.${what}: "${mutation}" is not bound as this record's patch door — bind the record with ` +
            `${mutation}: mutation.patch() among the mutations it declares`);
    }
    const planType = writePlanType(recordType);
    const sources = recordSourcesOf(handle as unknown as ExprType<EastType>);
    const externalNames = sources.filter((s) => s.external).map((s) => s.name);
    const extFn = externalSourceOf(recordType.key, externalNames);

    if ("entry" in options) {
        const entryType = recordType.value;
        const get = East.value(options.get as SubtypeExprOrValue<EastType>) as ExprType<EastType>;
        const read = Expr.type(get as unknown as Expr) as EastType;
        // The rows are structs, or entries whose every arm is one — a Sheet's
        // groups and loose rows — as `Editing.apply` addresses them.
        const element = read.type === "Function" && read.output.type === "Array" ? read.output.value as EastType : undefined;
        if (read.type !== "Function" || read.inputs.length !== 1 || !isTypeEqual(read.inputs[0]!, entryType) || element === undefined
            || !(element.type === "Struct" || (element.type === "Variant"
                && Object.values(element.cases as Record<string, EastType>).every((arm) => arm.type === "Struct")))) {
            throw new Error(`Record.${what}: \`get\` must be an East function from the record's entry to an Array of rows — row structs, or entries of groups and loose rows`);
        }
        const rowType = element;
        const rowsType = ArrayType(rowType);
        const set = East.value(options.set as SubtypeExprOrValue<EastType>) as ExprType<EastType>;
        const replace = Expr.type(set as unknown as Expr) as EastType;
        if (replace.type !== "Function" || replace.inputs.length !== 2 || !isTypeEqual(replace.inputs[0]!, entryType)
            || !isTypeEqual(replace.inputs[1]!, rowsType) || !isTypeEqual(replace.output, entryType)) {
            throw new Error(`Record.${what}: \`set\` must be an East function from the record's entry and its new rows to the entry`);
        }
        const entryKey = East.value(options.entry as SubtypeExprOrValue<EastType>, recordType.key);
        // The entry as its surface last read it by key, where the record is read a window at a time (#1892): read in
        // place of the record, which the plan then never reads.
        const currentType = FunctionType([], OptionType(entryType));
        const current = options.current === undefined ? undefined
            : typeof options.current === "function" && !(options.current instanceof Expr)
                ? East.value(options.current as SubtypeExprOrValue<typeof currentType>, currentType)
                : East.value(options.current as SubtypeExprOrValue<EastType>);
        if (current !== undefined) {
            const currentRead = (current instanceof Expr ? Expr.type(current) : undefined) as EastType | undefined;
            if (currentRead?.type !== "Function" || currentRead.inputs.length !== 0 || !isTypeEqual(currentRead.output, OptionType(entryType))) {
                throw new Error(`Record.${what}: \`current\` must be an East function of no inputs answering the entry as it was last read by key — ` +
                    `an Option of the record's entry, ${printType(OptionType(entryType))}`);
            }
        }
        const apply = Editing.apply(rowType, options.idField);
        const batchType = Editing.Types.ChangeSet(rowType);
        const plan = (read: RecordRead, changedBy: RecordLastChange) => East.function([batchType], planType, ($, batch) => {
            const rowsOf = $.const(get as ExprType<FunctionType<[EastType], typeof rowsType>>);
            const withRows = $.const(set as ExprType<FunctionType<[EastType, typeof rowsType], EastType>>);
            const applyRows = $.const(apply);
            const key = $.const(entryKey);
            const lastRead = current === undefined ? undefined : $.const(current as ExprType<FunctionType<[], OptionType<EastType>>>);
            const planned = $.let(variant("conflict", []), planType);
            const applyInside = ($b: BlockBuilder<WritePlanType>) => {
                $b.match(batch.base, {
                    revision: ($r) => {
                        $r.assign(planned, variant("rejected", [{ entry: "", row: none, field: none,
                            message: "Rows inside a record entry are checked against the rows the edit began from — a snapshot, never a revision" }]));
                    },
                    snapshot: ($s, rows) => {
                        $s.match(lastRead === undefined ? read().tryGet(key) : lastRead(), {
                            none: ($n) => {
                                $n.assign(planned, variant("conflict", [{ entry: "", row: none, field: none,
                                    message: East.str`The entry was removed since this edit began${changedBy()}` }]));
                            },
                            some: ($c, current) => {
                                $c.match(applyRows(rows, batch, none), {
                                    conflict: ($cf, issues) => { $cf.assign(planned, variant("conflict", issues)); },
                                    applied: ($a, next) => {
                                        const now = $a.const(rowsOf(current));
                                        // Moved since the edit began — unless to this very edit's
                                        // rows, which one pressed again after a "not known" finds.
                                        $a.if(differs(now, rows).and(() => differs(now, next)), ($m) => {
                                            $m.assign(planned, variant("conflict", [{ entry: "", row: none, field: none,
                                                message: East.str`The entry changed since this edit began${changedBy()}` }]));
                                        }).else(($w) => {
                                            // The entry before and after the edit, each alone in a record:
                                            // their diff reaches the entry's rows and nothing else.
                                            const before = $w.let(new Map(), recordType);
                                            $w(before.insert(key, withRows(current, rows)));
                                            const after = $w.let(new Map(), recordType);
                                            $w(after.insert(key, withRows(current, next)));
                                            // It changes the record unless the entry holds these rows already:
                                            // a batch of no change, or one a write before this has landed.
                                            $w.assign(planned, variant("write", { patch: East.diff(before, after), changes: differs(now, next) }));
                                        });
                                    },
                                });
                            },
                        });
                    },
                });
            };
            if (extFn !== undefined) {
                const ext = $.const(extFn);
                $.match(ext(key), {
                    some: ($e, src) => {
                        $e.assign(planned, variant("rejected", [{ entry: "", row: none, field: none,
                            message: East.str`Cannot edit external source '${src}'` }]));
                    },
                    none: ($e) => { applyInside($e); },
                });
            } else {
                applyInside($);
            }
            return planned;
        }) as unknown as RecordPlan;
        return { mutation, batchType, drafts, keyOf: undefined, plan };
    }

    const keyType = recordType.key;
    const entryType = recordType.value as StructType<Record<never, never>>;
    const keyField = "keyField" in options ? options.keyField : undefined;
    const keyFieldMode = keyField === undefined ? undefined : checkRecordKeyField(`Record.${what}`, recordType, keyField, sources);
    // An entry as it is saved under a key: its key field holding that key
    // (or, for a composite's single solution source `s`, the unwrapped inner key `K_s`).
    const underKey = keyField === undefined || keyFieldMode === undefined ? undefined
        : keyFieldMode.kind === "whole"
            ? East.function([keyType, entryType], entryType, (_$, key, entry) => {
                const drafted = entry as unknown as Record<string, ExprType<EastType>>;
                return Object.fromEntries(Object.keys(entryType.fields).map((field) => [field, field === keyField ? key : drafted[field]!])) as never;
            })
            : East.function([keyType, entryType], entryType, ($, key, entry) => {
                const drafted = entry as unknown as Record<string, ExprType<EastType>>;
                const out = $.let(entry, entryType);
                $.match(key as never, Object.fromEntries(
                    Object.keys((keyType as VariantType).cases as Record<string, EastType>).map((name) => [
                        name,
                        stringEqual(name, keyFieldMode.source)
                            ? ($2: BlockBuilder<EastType>, inner: ExprType<EastType>) => {
                                $2.assign(out, Object.fromEntries(
                                    Object.keys(entryType.fields).map((field) => [field, field === keyField ? inner : drafted[field]!]),
                                ) as never);
                            }
                            : () => {},
                    ]),
                ) as never);
                return out;
            });
    const batchType = "keyed" in options && options.keyed === true
        ? Editing.Types.ChangeSet(entryType, keyType)
        : Editing.Types.ChangeSet(entryType);
    // A change names its entry by the key's text: a String key is its own
    // text, any other key its `.east` printing, read back here.
    const keyOf = (keyType.type === "String"
        ? East.function([StringType], StringType, (_$, id) => id)
        : East.function([StringType], keyType, (_$, id) => id.parse(keyType))) as ExprType<FunctionType<[StringType], EastType>>;
    const plan = East.function([batchType], planType, ($, batch) => {
        const keyFrom = $.const(keyOf);
        const keyed = underKey === undefined ? undefined : $.const(underKey);
        const ext = extFn === undefined ? undefined : $.const(extFn);
        // Each change is its entry's insert, update or delete, restated by key.
        // The values and entry patches are the batch's own, carrying what each
        // entry was when the edit began, which the record checks.
        const ops = $.let(new Map(), DictType(keyType, dictPatchOpsType(entryType)));
        const refused = ext === undefined ? undefined : $.let([], ArrayType(Editing.Types.Issue));
        const applyChange = ($c: BlockBuilder<WritePlanType>, key: ExprType<EastType>, change: typeof batch.changes extends ExprType<ArrayType<infer E>> ? ExprType<E> : never) => {
            $c.match(change.patch, {
                replace: ($r, swap) => {
                    $r.match(swap.after, {
                        some: ($a, after) => {
                            $a.match(swap.before, {
                                // A new entry holds the key it is saved under, which its session may have made again since it was drafted.
                                none: ($n) => { $n(ops.insert(key, variant("insert", keyed === undefined ? after : keyed(key, after)))); },
                                some: ($u, before) => { $u(ops.insert(key, variant("update", East.diff(before, after)))); },
                            });
                        },
                        none: ($d) => {
                            $d.match(swap.before, { some: ($b, before) => { $b(ops.insert(key, variant("delete", before))); } });
                        },
                    });
                },
                patch: ($p, entry) => {
                    $p.match(entry, { some: ($u, update) => { $u(ops.insert(key, variant("update", update))); } });
                },
            });
        };
        $.for(batch.changes, ($, change) => {
            const key = $.const(keyFrom(change.id));
            if (ext !== undefined && refused !== undefined) {
                $.match(ext(key), {
                    some: ($e, src) => {
                        $e(refused.pushLast({ entry: change.id, row: none, field: none, message: East.str`Cannot edit external source '${src}'` }));
                    },
                    none: ($e) => { applyChange($e, key, change); },
                });
            } else {
                applyChange($, key, change);
            }
        });
        if (refused !== undefined) {
            const planned = $.let(variant("write", { patch: variant("patch", ops), changes: ops.size().greater(0n) }), planType);
            $.if(refused.size().greater(0n), ($r) => {
                $r.assign(planned, variant("rejected", refused));
            });
            return planned;
        }
        return $.let(variant("write", { patch: variant("patch", ops), changes: ops.size().greater(0n) }), planType);
    }) as unknown as RecordPlan;
    // Over the record's own entries the patch is the batch's alone: the record is not read.
    return { mutation, batchType, drafts, keyOf, plan: () => plan };
}

/** What a record's write is built from, each bound once in the block the write is built in ({@link inWriteBlock}). */
interface WriteParts {
    /** The record, read whole. */
    readonly read: RecordRead;
    /** Who changed the record last. A conflict reads the history again before the write settles, so it is current. */
    readonly lastChange: RecordLastChange;
    /** The batch's write, planned. */
    readonly plan: RecordPlan;
}

/**
 * Builds a record's write in a block of its own, which binds what its
 * functions call once: the record's read, who changed it last, and the plan
 * of the write.
 *
 * @remarks
 * A function holds what it reads, and beast2 writes a held value wherever the
 * function is written. The functions built here hold the plan and the doors
 * they call, each bound once in this block, never the handle, whose every
 * door would be written out with each of them. A Save and its draft form
 * call the one plan.
 *
 * @typeParam T - The write's type
 * @param checked - The write, checked
 * @param handle - The record's handle
 * @param type - The write's type: a Save, its draft form, or a struct of the two
 * @param build - Builds the write from the parts, in the block that binds them
 * @returns The write
 */
function inWriteBlock<T extends EastType>(
    checked: CheckedWrite,
    handle: KeyedRecordHandle<EastType, EastType>,
    type: T,
    build: ($: BlockBuilder<T>, parts: WriteParts) => unknown,
): ExprType<T> {
    const bound = handle as unknown as {
        read: RecordRead;
        history: ExprType<FunctionType<[], OptionType<ArrayType<typeof RecordCommitInfoType>>>>;
    };
    const made = East.function([], type, ($) => {
        const read = $.const(bound.read) as RecordRead;
        const history = $.const(bound.history) as typeof bound.history;
        const lastChange = $.const(East.function([], StringType, (_$) => history().match({
            some: (_$2, commits) => commits.tryGet(0n).match({
                some: (_$3, head) => East.str` — last changed by ${head.actor}`,
                none: (_$3) => East.str``,
            }),
            none: (_$2) => East.str``,
        }))) as RecordLastChange;
        const plan = $.const(checked.plan(read, lastChange)) as RecordPlan;
        return build($ as unknown as BlockBuilder<T>, { read, lastChange, plan }) as never;
    });
    return made() as ExprType<T>;
}

/** A record's commit door for one patch mutation: the write awaited, under a request id. */
type RecordCommitDoor = ExprType<AsyncFunctionType<[StringType, EastType], RecordOutcomeType>>;

/** A record's draft door for one patch mutation: the write not made. */
type RecordDraftDoor = ExprType<FunctionType<[EastType], FuncDraftType>>;

/**
 * The Save over a checked write: the plan's refusal, or its patch committed
 * through the record's door and the outcome settled.
 *
 * @remarks
 * A commit is applied at the record state it is answered with, which holds it
 * and which a pinned source installs; a conflict carries the issues naming what
 * went stale; a change that its program refused ({@link endedItself}) is
 * rejected. Whatever else kept it out is `not_saved`, in its own words, and so
 * is one that is not in though nobody refused it; one of which the record can't
 * tell is handed on.
 *
 * A page holds a Save for each record it writes, so this is written out as
 * often: the outcome is settled where it is matched, in no function of its own.
 *
 * @param checked - The write, checked
 * @param parts - The write's parts, bound in the block it is built in
 * @param commit - The record's commit door, bound there too
 * @returns An async East function over the collection's batch, answering `Editing.Types.ApplyResult`
 */
function saveOver(checked: CheckedWrite, parts: WriteParts, commit: RecordCommitDoor): ExprType<AsyncFunctionType> {
    const { keyOf } = checked;
    const { plan, read, lastChange } = parts;
    return East.asyncFunction([checked.batchType], Editing.Types.ApplyResult, ($, input) => {
        // Either form's batch: its id, its base and its changes are read alike.
        const batch = input as unknown as ExprType<ReturnType<typeof Editing.Types.ChangeSet<StructType<Record<never, never>>>>>;
        const result = $.let(variant("conflict", []), Editing.Types.ApplyResult);
        $.match(plan(batch), {
            // Refused before any write, in the plan's words.
            rejected: ($, issues) => { $.assign(result, variant("rejected", issues)); },
            conflict: ($, issues) => { $.assign(result, variant("conflict", issues)); },
            write: ($, made) => {
                $.match(commit(batch.requestId, made.patch), {
                    committed: ($, done) => { $.assign(result, variant("applied", { revision: some(done.stateHash) })); },
                    invalid: ($, refused) => { $.assign(result, variant("not_saved", variant("other", refused.message))); },
                    failed: ($, ended) => {
                        const said = $.const(East.str`The write failed: ${ended.stderr}`);
                        $.if(endedItself(ended), ($) => {
                            $.assign(result, variant("rejected", [{ entry: "", row: none, field: none, message: said }]));
                        }).else(($) => { $.assign(result, variant("not_saved", variant("other", said))); });
                    },
                    timed_out: ($, ended) => {
                        $.assign(result, variant("not_saved", variant("other", East.str`The write ran out of time after ${ended.ms} ms and wrote nothing`)));
                    },
                    not_saved: ($, why) => { $.assign(result, variant("not_saved", why)); },
                    unknown: ($) => { $.assign(result, variant("unknown", null)); },
                    conflict: ($, lost) => {
                        const by = $.const(lastChange());
                        if (keyOf === undefined) {
                            // One entry's rows: the entry is what moved.
                            $.assign(result, variant("conflict", [{ entry: "", row: none, field: none, message: East.str`The entry changed since this edit began${by}` }]));
                            return;
                        }
                        const conflicts = $.let([], ArrayType(Editing.Types.Issue));
                        const keyFrom = $.const(keyOf);
                        // Either batch's base, a snapshot of the record or a revision of it: its arm alone is read.
                        const base = batch.base as unknown as ExprType<VariantType<{ revision: StringType; snapshot: EastType }>>;
                        $.match(base, {
                            // A session over the record read whole: the entries whose change no
                            // longer applies to the record as it stands are the ones another write moved.
                            snapshot: ($) => {
                                const current = $.const(read());
                                $.for(batch.changes, ($, change) => {
                                    const key = $.const(keyFrom(change.id));
                                    $.try(($) => {
                                        $(East.applyPatch(current.tryGet(key), change.patch));
                                    }).catch(($) => {
                                        $(conflicts.pushLast({ entry: change.id, row: none, field: none, message: East.str`Changed since this edit began${by}` }));
                                    });
                                });
                                $.if(conflicts.size().equal(0n), ($) => {
                                    $(conflicts.pushLast({ entry: "", row: none, field: none, message: East.str`The record changed since this edit began${by}` }));
                                });
                            },
                            // A session over the record a window at a time (#1199): it is never read
                            // here. The record's own issue — what it said of the write, and who changed
                            // it last — and each entry the batch changed in the words one another write
                            // moved is named in: the session reads them at the record's new revision,
                            // and names those it finds moved.
                            revision: ($) => {
                                const said = $.const(lost.detail.match({
                                    some: (_$2, detail) => East.str`: ${detail}`,
                                    none: (_$2) => East.str``,
                                }));
                                $(conflicts.pushLast({ entry: "", row: none, field: none, message: East.str`The record changed since this edit began${said}${by}` }));
                                $.for(batch.changes, ($, change) => {
                                    $(conflicts.pushLast({ entry: change.id, row: none, field: none, message: East.str`Changed since this edit began${by}` }));
                                });
                            },
                        });
                        $.assign(result, variant("conflict", conflicts));
                    },
                });
            },
        });
        return result;
    }) as unknown as ExprType<AsyncFunctionType>;
}

/**
 * The draft form over a checked write: the plan's refusal, no change, or its
 * patch as a draft of the record's door.
 *
 * @param checked - The write, checked
 * @param parts - The write's parts, bound in the block it is built in
 * @param draft - The record's draft door, bound there too
 * @returns An East function over the collection's batch, answering {@link RecordToDraftResultType}
 */
function draftOver(checked: CheckedWrite, parts: WriteParts, draft: RecordDraftDoor): ExprType<FunctionType> {
    const { plan } = parts;
    return East.function([checked.batchType], RecordToDraftResultType, ($, batch) => {
        const result = $.let(variant("unchanged", null), RecordToDraftResultType);
        $.match(plan(batch), {
            // Refused where the Save is refused before it writes, in its words.
            rejected: ($, issues) => { $.assign(result, variant("rejected", issues)); },
            conflict: ($, issues) => { $.assign(result, variant("conflict", issues)); },
            write: ($, made) => {
                $.if(made.changes, ($) => { $.assign(result, variant("draft", draft(made.patch))); });
            },
        });
        return result;
    }) as unknown as ExprType<FunctionType>;
}

/** A handle's doors for its mutations, as a write binds the patch mutation's. */
type RecordDoors = {
    commit: Record<string, RecordCommitDoor>;
    draft: Record<string, RecordDraftDoor>;
};

/**
 * Commit an editable collection's batches to an `e3.record` — the `onApply` a
 * Sheet, a Plan or a SnapGrid takes, each Apply one commit through the record's
 * patch door (`mutation.patch()`).
 *
 * @remarks
 * Two forms:
 * - **Over the record's own entries** (`Record.onApply(handle)`): the
 *   collection's entries are the record's, each change naming its entry by
 *   the key's text — a String key as it is, any other its `.east` printing.
 *   Each change is its entry's insert, update or delete: the batch's own
 *   entry patches, restated by key. Where the entries hold their own key in
 *   a field, `keyField` names it, and an entry the batch adds is saved with
 *   its key there.
 * - **Over a collection inside one entry** (`{ entry, get, set, idField }`):
 *   the rows of one entry's Array field — row structs, or a Sheet's entries of
 *   groups and loose rows, as `Editing.apply` takes them. The batch is applied
 *   to the rows it began from, and the patch is the diff of that entry before
 *   and after — it reaches the rows and nothing else. Where the record is read
 *   a window at a time and never whole, `current` hands the entry as its
 *   surface last read it by key, which the Apply checks against in place of
 *   the record's read (#1892).
 *
 * Every patch carries what the entries were when the edit began, and the
 * record checks it: an entry another write moved is a `conflict` naming it
 * and who changed the record last, and nothing is overwritten. A batch drafted
 * over the record read a window at a time — at a revision, not a snapshot
 * (#1199) — never reads the record whole: its conflict names the record, with
 * what the record said of the write, and each entry the batch changed in the
 * words a moved one takes; the editing session reads them at the record's new
 * revision and keeps those another write moved. A commit is `applied` at a
 * state that holds it; one that the mutation's program refused is `rejected`,
 * and has to be changed before it is saved; one that is not in for any other
 * cause — no connection, no access, out of time — is `not_saved`, with why, and
 * may be saved as it is; and where the record can't tell any more whether it is
 * in, `unknown`: the session's Retry then compares each entry with the record,
 * and writes what is not there.
 *
 * The record must declare the patch mutation and the handle be bound with it —
 * `Record.bind(record)` binds every mutation the record declares — and the
 * record must be a `Dict`.
 *
 * What it answers is the Save with its draft form: a struct of `apply`, the
 * commit above, and `toDraft`, the same batch as a draft of that commit
 * ({@link Record.toDraft}) — {@link RecordSaveTypeFor}. A Sheet, a Plan or a
 * SnapGrid takes the struct as its `onApply`, and a Sheet or a Plan handed it
 * can hand its pending Save over as a draft, with nothing more written on the
 * tag. The two are one value, so a copy bound with `$.let` or `$.const` keeps
 * both, and they call one plan of the write. To commit a batch yourself, call
 * `apply`.
 *
 * Over a handle that makes no drafts — one typed by hand with its `read`, its
 * `history` and its `commit` alone — it answers the Save alone, the function.
 *
 * @typeParam K - The record's key type
 * @typeParam V - The record's entry type
 * @typeParam H - The handle: whether it makes drafts decides what is answered
 * @param handle - The record, bound with its patch mutation
 * @param options - {@link RecordApplyOptions} for the entries form, or
 *   {@link RecordApplyInsideOptions} for a collection inside one entry
 * @returns The Save with its draft form ({@link RecordSaveTypeFor}), over the
 *   collection's batch; over a handle that makes no drafts, the Save alone, an
 *   async East function over the batch answering `Editing.Types.ApplyResult`
 * @throws {Error} When the record is not a Dict, the mutation is not bound as
 *   its patch door, `keyField` names no field of the entries that is of the
 *   key's type, or `get` / `set` do not fit the entry
 *
 * @example
 * ```tsx
 * import { DictType, East, IntegerType, StringType, StructType } from "@elaraai/east";
 * import { Box, Reactive, UIComponentType } from "@elaraai/east-ui";
 * import { Data, Record, Sheet } from "@elaraai/e3-ui";
 * import e3 from "@elaraai/e3";
 *
 * const JobType = StructType({ task: StringType, qty: IntegerType });
 * const jobs = e3.record("jobs", DictType(StringType, JobType), {
 *     initial: new Map(),
 *     mutations: (mutation) => ({
 *         patch: mutation.patch(),
 *     }),
 * });
 *
 * // Mirrors `recordSheetApply` in test/bind/record/record.examples.tsx.
 * const jobSheet = East.function([], UIComponentType, (_$) => (
 *     <Reactive>{$ => {
 *         const rows = $.let(Data.bindPaged(jobs));
 *         const record = $.let(Record.bind(jobs));
 *         return (
 *             <Box height="360px">
 *                 <Sheet
 *                     data={rows}
 *                     columns={{
 *                         task: Sheet.column.text(JobType, { header: "Task", width: "220px" }),
 *                         qty:  Sheet.column.integer(JobType, { header: "Qty", width: "96px" }),
 *                     }}
 *                     onApply={Record.onApply(record)}
 *                 />
 *             </Box>
 *         );
 *     }}</Reactive>
 * ));
 * ```
 *
 * @example
 * ```ts
 * // The Save with its draft form, held in a block: over the bindery's jobs of Record.toDraft's example.
 * import { East, OptionType, StringType, none, some, variant } from "@elaraai/east";
 * import { Editing } from "@elaraai/east-ui";
 * import { Record } from "@elaraai/e3-ui";
 *
 * // Mirrors `recordSaveDraft` in test/bind/record/record-draft.examples.ts.
 * const recordSaveDraft = East.function([], StringType, ($) => {
 *     const board = $.let(Record.bind(binderyJobs));
 *     // One value, held in a block: a Sheet or a Plan takes it as its onApply
 *     const save = $.const(Record.onApply(board, { keyed: true }));
 *     const folded = $.const(some({ task: "Fold", qty: 200n }), OptionType(BinderyJobType));
 *     const refolded = $.const(some({ task: "Fold", qty: 250n }), OptionType(BinderyJobType));
 *     const pending = $.const({
 *         requestId: "", base: variant("revision", "a41c09d2"), label: "Fold 250",
 *         changes: [{ id: "b1", patch: East.diff(folded, refolded), place: none }],
 *     }, Editing.Types.ChangeSet(BinderyJobType, StringType));
 *     // `save.apply(pending)` would commit the batch; `save.toDraft(pending)` answers it as a draft of that commit
 *     return save.toDraft(pending).match({
 *         draft: (_$, draft) => East.str`a draft of ${draft.record}.${draft.mutation}, of ${East.print(draft.args.size())} argument`,
 *         unchanged: _$ => East.str`nothing to send`,
 *         rejected: (_$, issues) => East.str`refused: ${issues.map((_$, issue) => issue.message).stringJoin("; ")}`,
 *         conflict: (_$, issues) => East.str`changed since the edit began: ${issues.map((_$, issue) => issue.message).stringJoin("; ")}`,
 *     });
 * });
 * // a draft of bindery_jobs.patch, of 1 argument
 * ```
 *
 * @example
 * ```ts
 * // A record whose rows hold their own key in a field: a new row is saved with its key there.
 * import { DictType, East, OptionType, PatchType, StringType, StructType, none, some, variant } from "@elaraai/east";
 * import { Editing } from "@elaraai/east-ui";
 * import { Record } from "@elaraai/e3-ui";
 * import e3 from "@elaraai/e3";
 *
 * const CrewMemberType = StructType({ staff: StringType, name: StringType });
 * const crew = e3.record("crew", DictType(StringType, CrewMemberType), {
 *     initial: new Map(),
 *     mutations: (mutation) => ({
 *         patch: mutation.patch(),
 *     }),
 * });
 *
 * // Mirrors `recordKeyField` in test/bind/record/record-draft.examples.ts.
 * const recordKeyField = East.function([], StringType, ($) => {
 *     const members = $.let(Record.bind(crew));
 *     // `staff` holds a member's key: `Record.onApply(members, { keyed: true, keyField: "staff" })` saves the same way
 *     const toDraft = $.const(Record.toDraft(members, { keyed: true, keyField: "staff" }));
 *     const absent = $.const(none, OptionType(CrewMemberType));
 *     // A member added under the key S-1, their `staff` as the editing surface drafted it
 *     const added = $.const(some({ staff: "", name: "Ada" }), OptionType(CrewMemberType));
 *     const pending = $.const({
 *         requestId: "", base: variant("revision", "a41c09d2"), label: "Add a member",
 *         changes: [{ id: "S-1", patch: East.diff(absent, added), place: some(variant("keyOrder", null)) }],
 *     }, Editing.Types.ChangeSet(CrewMemberType, StringType));
 *     return toDraft(pending).match({
 *         draft: ($, draft) => {
 *             // The patch that Save commits, laid over a crew of nobody
 *             const patch = $.const(draft.args.get(0n).decodeBeast(PatchType(crew.type), "v2"));
 *             const saved = $.const(East.applyPatch(East.value(new Map(), crew.type), patch));
 *             return East.str`${saved.get("S-1").name} is saved under S-1 with staff ${saved.get("S-1").staff}`;
 *         },
 *         unchanged: _$ => East.str`nothing to send`,
 *         rejected: (_$, issues) => East.str`refused: ${issues.map((_$, issue) => issue.message).stringJoin("; ")}`,
 *         conflict: (_$, issues) => East.str`changed since the edit began: ${issues.map((_$, issue) => issue.message).stringJoin("; ")}`,
 *     });
 * });
 * // Ada is saved under S-1 with staff S-1
 * ```
 */
function applyToRecord<K extends EastType, V extends EastType, H>(
    handle: KeyedRecordHandle<K, V> & H,
    options?: RecordApplyOptions<RecordKeyField<K, V>> & { keyed?: false },
): RecordSaveOf<H, ReturnType<typeof Editing.Types.ChangeSet<V>>>;
/**
 * The entries form for a collection that hands keyed batches — the Plan.
 *
 * @typeParam K - The record's key type
 * @typeParam V - The record's entry type
 * @typeParam H - The handle: whether it makes drafts decides what is answered
 * @param handle - The record, bound with its patch mutation
 * @param options - `{ keyed: true }`, and the patch mutation's name when it has one
 * @returns The Save with its draft form, or the Save alone, over `Editing.Types.ChangeSet(V, K)`
 */
function applyToRecord<K extends EastType, V extends EastType, H>(
    handle: KeyedRecordHandle<K, V> & H,
    options: RecordApplyOptions<RecordKeyField<K, V>> & { keyed: true },
): RecordSaveOf<H, ReturnType<typeof Editing.Types.ChangeSet<V, K>>>;
/**
 * The form over a collection inside one entry.
 *
 * @typeParam K - The record's key type
 * @typeParam V - The record's entry type
 * @typeParam C - The collection's row type: a row struct, or entries of groups and loose rows
 * @typeParam H - The handle: whether it makes drafts decides what is answered
 * @param handle - The record, bound with its patch mutation
 * @param options - The entry, how its rows are read and replaced, and their identity field
 * @returns The Save with its draft form, or the Save alone, over `Editing.Types.ChangeSet(C)`
 */
function applyToRecord<K extends EastType, V extends EastType, C extends EastType, H>(
    handle: KeyedRecordHandle<K, V> & H,
    options: RecordApplyInsideOptions<K, V, C>,
): RecordSaveOf<H, ReturnType<typeof Editing.Types.ChangeSet<C>>>;
function applyToRecord(
    handle: KeyedRecordHandle<EastType, EastType>,
    options: RecordApplyOptions | RecordApplyInsideOptions<EastType, EastType, EastType> = {},
): unknown {
    const checked = checkWrite("onApply", handle, options);
    const doors = handle as unknown as RecordDoors;
    if (!checked.drafts) {
        // A handle that makes no drafts: the Save alone.
        return inWriteBlock(checked, handle, AsyncFunctionType([checked.batchType], Editing.Types.ApplyResult),
            ($, parts) => saveOver(checked, parts, $.const(doors.commit[checked.mutation]!) as RecordCommitDoor));
    }
    const saveType = RecordSaveTypeFor(checked.batchType);
    return inWriteBlock(checked, handle, saveType, ($, parts) => {
        const commit = $.const(doors.commit[checked.mutation]!) as RecordCommitDoor;
        const draft = $.const(doors.draft[checked.mutation]!) as RecordDraftDoor;
        return East.value({ apply: saveOver(checked, parts, commit), toDraft: draftOver(checked, parts, draft) } as never, saveType);
    });
}

/**
 * An editable collection's batch as a draft of an `e3.record`'s patch
 * mutation — {@link Record.onApply}'s twin: the same options, the same batch,
 * and the commit that Save would make answered as a draft, with nothing
 * committed. It is the `toDraft` of what `Record.onApply` answers, alone: for
 * where no Save is made. A bound function that lists the record in its `drafts` takes the
 * draft with its call, and reads the record with the batch laid over it.
 *
 * @remarks
 * The patch is built by the code `Record.onApply` builds its commit's patch
 * with, in each of its forms, so for one batch the draft's patch equals the
 * patch that Save commits. It carries what each entry was when the edit began,
 * which the record checks as it lays the draft: a record that changed under
 * the edit ends the function's call `conflict`, as it would have refused the
 * Save.
 *
 * - A batch that changes nothing answers `unchanged`, and there is no draft.
 * - Over one entry's rows, where `Record.onApply` refuses before it writes —
 *   a batch drafted at a revision, an entry removed or changed since the edit
 *   began — it answers that refusal, and there is no draft. An entry that
 *   holds the batch's rows already answers `unchanged`.
 * - Over the record's own entries the record is not read: a draft is built
 *   from the batch alone.
 *
 * It commits nothing and waits on nothing.
 *
 * @typeParam K - The record's key type
 * @typeParam V - The record's entry type
 * @param handle - The record, bound with its patch mutation
 * @param options - {@link RecordApplyOptions} for the entries form, or
 *   {@link RecordApplyInsideOptions} for a collection inside one entry: the
 *   options `Record.onApply` takes
 * @returns An East function over the collection's batch, answering with
 *   {@link RecordToDraftResultType}
 * @throws {Error} When the record is not a Dict, the mutation is not bound as
 *   its patch door, `keyField` names no field of the entries that is of the
 *   key's type, or `get` / `set` do not fit the entry
 *
 * @example
 * ```ts
 * import { DictType, East, IntegerType, OptionType, StringType, StructType, none, some, variant } from "@elaraai/east";
 * import { Editing } from "@elaraai/east-ui";
 * import { Record } from "@elaraai/e3-ui";
 * import e3 from "@elaraai/e3";
 *
 * const BinderyJobType = StructType({ task: StringType, qty: IntegerType });
 * const binderyJobs = e3.record("bindery_jobs", DictType(StringType, BinderyJobType), {
 *     initial: new Map(),
 *     mutations: (mutation) => ({
 *         patch: mutation.patch(),
 *     }),
 * });
 *
 * // Mirrors `recordToDraft` in test/bind/record/record-draft.examples.ts.
 * const recordToDraft = East.function([], StringType, ($) => {
 *     const board = $.let(Record.bind(binderyJobs));
 *     // The twin of `Record.onApply(board, { keyed: true })`: the same options, the same batch
 *     const toDraft = $.const(Record.toDraft(board, { keyed: true }));
 *     // What an editing surface hands its Save: each entry's change from what it was as the edit began
 *     const folded = $.const(some({ task: "Fold", qty: 200n }), OptionType(BinderyJobType));
 *     const refolded = $.const(some({ task: "Fold", qty: 250n }), OptionType(BinderyJobType));
 *     const absent = $.const(none, OptionType(BinderyJobType));
 *     const stitched = $.const(some({ task: "Stitch", qty: 250n }), OptionType(BinderyJobType));
 *     const pending = $.const({
 *         requestId: "", base: variant("revision", "a41c09d2"), label: "Fold and stitch 250",
 *         changes: [
 *             { id: "b1", patch: East.diff(folded, refolded), place: none },
 *             { id: "b2", patch: East.diff(absent, stitched), place: some(variant("keyOrder", null)) },
 *         ],
 *     }, Editing.Types.ChangeSet(BinderyJobType, StringType));
 *     return toDraft(pending).match({
 *         // The draft a bound function that lists the record takes with its call
 *         draft: (_$, draft) => East.str`a draft of ${draft.record}.${draft.mutation}`,
 *         unchanged: _$ => East.str`nothing to send`,
 *         rejected: (_$, issues) => East.str`refused: ${issues.map((_$, issue) => issue.message).stringJoin("; ")}`,
 *         conflict: (_$, issues) => East.str`changed since the edit began: ${issues.map((_$, issue) => issue.message).stringJoin("; ")}`,
 *     });
 * });
 * // a draft of bindery_jobs.patch
 * ```
 */
function draftOfRecord<K extends EastType, V extends EastType>(
    handle: KeyedRecordHandle<K, V>,
    options?: RecordApplyOptions<RecordKeyField<K, V>> & { keyed?: false },
): RecordToDraftFunction<ReturnType<typeof Editing.Types.ChangeSet<V>>>;
/**
 * The entries form for a collection that hands keyed batches — the Plan.
 *
 * @typeParam K - The record's key type
 * @typeParam V - The record's entry type
 * @param handle - The record, bound with its patch mutation
 * @param options - `{ keyed: true }`, and the patch mutation's name when it has one
 * @returns An East function over `Editing.Types.ChangeSet(V, K)`
 */
function draftOfRecord<K extends EastType, V extends EastType>(
    handle: KeyedRecordHandle<K, V>,
    options: RecordApplyOptions<RecordKeyField<K, V>> & { keyed: true },
): RecordToDraftFunction<ReturnType<typeof Editing.Types.ChangeSet<V, K>>>;
/**
 * The form over a collection inside one entry.
 *
 * @typeParam K - The record's key type
 * @typeParam V - The record's entry type
 * @typeParam C - The collection's row type: a row struct, or entries of groups and loose rows
 * @param handle - The record, bound with its patch mutation
 * @param options - The entry, how its rows are read and replaced, and their identity field
 * @returns An East function over `Editing.Types.ChangeSet(C)`
 */
function draftOfRecord<K extends EastType, V extends EastType, C extends EastType>(
    handle: KeyedRecordHandle<K, V>,
    options: RecordApplyInsideOptions<K, V, C>,
): RecordToDraftFunction<ReturnType<typeof Editing.Types.ChangeSet<C>>>;
function draftOfRecord(
    handle: KeyedRecordHandle<EastType, EastType>,
    options: RecordApplyOptions | RecordApplyInsideOptions<EastType, EastType, EastType> = {},
): ExprType<FunctionType> {
    const checked = checkWrite("toDraft", handle, options);
    const doors = handle as unknown as RecordDoors;
    return inWriteBlock(checked, handle, FunctionType([checked.batchType], RecordToDraftResultType),
        ($, parts) => draftOver(checked, parts, $.const(doors.draft[checked.mutation]!) as RecordDraftDoor)) as unknown as ExprType<FunctionType>;
}

/**
 * The Record namespace — reactive record (read + mutate + history) binding for
 * e3 UI tasks, the Apply that commits an editable collection to a record, and
 * the draft of that Apply.
 *
 * @remarks
 * `Record.bind` binds an `e3.record` and its mutations to a handle: `read` /
 * `status` / `history` observe the record's current state (served from the
 * shared dataset cache), and `mutate.<name>` applies a typed mutation
 * fire-and-forget under compare-and-swap, refreshing `read()` on commit;
 * `commit.<name>` is the same write awaited, and `draft.<name>` the same write
 * not made. `Record.onApply` commits a Sheet's, a Plan's or a SnapGrid's
 * batches to the record, each Apply one commit through its patch door, and
 * what it answers carries the draft form of that Save beside it;
 * `Record.toDraft` answers the same batch as the draft of that commit alone,
 * for a bound function's call.
 *
 * Use inside `Reactive.Root` for reactive re-rendering as the record and the
 * mutation lifecycle change.
 */
export const Record = {
    bind: bindRecord,
    onApply: applyToRecord,
    toDraft: draftOfRecord,
} as const;
