/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** Serializable record Slice handles over the shared UI store. */
import {
    East, StringType, IntegerType, FunctionType, OptionType, RefType, StructType, fromEastTypeValue,
    encodeBeast2For, decodeBeast2For, equalFor, isFor, printFor, printType, ref, some, none, variant,
    type EastType, type EastTypeValue, type ExprType, type ValueTypeOf, type option, type ref as Ref,
} from "@elaraai/east";
import type { PlatformFunction } from "@elaraai/east/internal";
import {
    RecordSliceController, RecordSliceBindType, RecordSliceConfigType, RecordSliceReadType, RecordSliceStateType,
    RecordSliceWhereType, RecordSlicePrimitives, recordSliceBindPlatform, LiveSourceType, isTiledIndex,
    recordSliceReadPlatform, type RecordSliceBinding, type RecordSliceReader, type RecordSliceEntry, type RecordSlicePlacement,
    type RecordSliceCell, type RecordSliceCellRuns, type RecordSliceJoined, type RecordOnPrinter, type DatasetKeyQuery,
} from "@elaraai/east-ui/internal";
import { SeekQueryType, SeekRangeType } from "@elaraai/east-ui";
import { enableSlicePersistence, scheduleSlicePersist, type SlicePersistMode } from "./index.js";
import { decodeStored, getStore, trackKey } from "../state-runtime.js";
import type { UIStoreInterface } from "../state-store.js";
import { getRegisteredPlatformImplementations, registerPlatformImplementation } from "../registry.js";
import { PagedScan } from "../../collections/paged-scan.js";
import { readResource } from "../../reactive/read-scope.js";

type Config = ValueTypeOf<RecordSliceConfigType>;
type State = ValueTypeOf<RecordSliceStateType>;
type Where = ValueTypeOf<RecordSliceWhereType>;
type Read = ValueTypeOf<RecordSliceReadType>;
type Query = ValueTypeOf<typeof SeekQueryType>;
/**
 * What a binding declares, as its type holds it, which a record Slice's handle carries on: each index's metadata
 * (#1432), and its nested part (#1435).
 */
interface BindingDeclarations {
    readonly indexes: unknown;
    readonly nested: unknown;
}
type Descriptor = [string, RecordSliceBinding & BindingDeclarations, Config, State];
/**
 * What a record Slice's narrowed data adds to its binding's id, before the Slice's key (#1354): a reader that holds
 * the narrowed data alone finds the binding by it (#1596).
 */
export const RECORD_SLICE_DATA_MARK = "@slice:";
const encodeState = encodeBeast2For(RecordSliceStateType);
const decodeState = decodeBeast2For(RecordSliceStateType);
/** The store's state as a frozen East value (#1621): what `read` hands a page's East code, which cannot change it in place. */
const decodeFrozenState = decodeBeast2For(RecordSliceStateType, { frozen: true });
/** A narrowing's type, as East prints it: what one kept under another type is told from. */
const STATE_TYPE = printType(RecordSliceStateType);
/** East's own `Is` over a narrowing state: two frozen states compare by value. */
const sameState = isFor(RecordSliceStateType);
const sameConfig = equalFor(RecordSliceConfigType);
const printConfig = printFor(RecordSliceConfigType);
const printWhere = printFor(RecordSliceWhereType);
const printRead = printFor(RecordSliceReadType);
const printState = printFor(RecordSliceStateType);
const typeNames = new WeakMap<object, string>();
const configNames = new WeakMap<Config, string>();
const initialNames = new WeakMap<State, string>();
function name<T extends object>(cache: WeakMap<T, string>, value: T, print: (value: T) => string): string {
    let result = cache.get(value);
    if (result === undefined) { result = print(value); cache.set(value, result); }
    return result;
}

interface BindingEntry {
    controller: RecordSliceController;
    descriptor: Descriptor;
    /** Batched reads attached when the controller was created; a new live handle with a different batches instance replaces a stale entry after runtime teardown. */
    batches: RecordSliceBatches | undefined;
    /** Creation sequence so fallback lookups by `(key, config)` always pick the most recently created binding even after LRU recency reordering. */
    createdSeq: number;
    /** The descriptor every method of the binding captures: one Ref, so a payload writes it once and back-references it from each (#1352). */
    shared: Ref<{ key: string; source: RecordSliceBinding; config: Config; initial: State }>;
    /** The binding's one handle, whatever its narrowing (#1354). */
    handle?: Record<string, unknown>;
    factories: Map<string, (...args: never[]) => unknown>;
}
let nextBindingSeq = 0;
// Store lifetime scopes the cache; visiting many tasks cannot retain unbounded
// compiled handles or source caches. Serialization carries a complete descriptor
// so a decoded handle also works without re-running its original bind.
const bindings = new WeakMap<UIStoreInterface, Map<string, BindingEntry>>();
/**
 * What each store's record Slices were seeded with, by key: the bytes their first binding wrote from the slice's
 * `initial`. The store keeps the bytes it holds until other bytes are written, so a source still holding these holds
 * the author's start, which nothing has written over: not the reader, a host, a link or storage.
 */
const seeds = new WeakMap<UIStoreInterface, Map<string, Uint8Array>>();

/** The descriptor's East type over a source of type `source`: what one binding's methods share, in a Ref. */
function descriptorType(source: EastType) {
    return StructType({ key: StringType, source, config: RecordSliceConfigType, initial: RecordSliceStateType });
}
// Gestures read the same query outside a tracked evaluation. They may reuse
// an active reader's scan, but these weak references never keep its rows alive
// after that reader changes query or unmounts. Even the lookup keys are bounded.
const scans = new WeakMap<UIStoreInterface, Map<string, WeakRef<PagedScan<unknown, unknown[]>>>>();
function activeScan(key: string): PagedScan<unknown, unknown[]> {
    const store = getStore();
    let held = scans.get(store);
    if (held === undefined) { held = new Map(); scans.set(store, held); }
    let scan = held.get(key)?.deref();
    if (scan === undefined) scan = new PagedScan<unknown, unknown[]>(() => [], (rows, next) => { rows.push(...next); });
    held.delete(key); held.set(key, new WeakRef(scan));
    if (held.size > 64) held.delete(held.keys().next().value!);
    return scan;
}


/**
 * The reads a host's runtime batches for a record Slice's binding (#1351):
 * several searches of one source in one request, the entries of several runs
 * in one, where a narrowing's runs sit in the record and which entries they
 * hold (#1349), the rows of several of the record's own keys (#1039), and
 * another Dict's rows under the keys several runs' entries name (#1393).
 */
export type RecordSliceBatches = Required<Pick<RecordSliceReader<RecordSliceEntry>, "seekAll" | "runsAll" | "placeAll" | "withinAll" | "rowsAll" | "joinAll">> & {
    /** Optional owning runtime identity: handles rebuilt on the same runtime across remounts share cached slice controllers, while handles from a new runtime replace stale ones. */
    readonly runtime?: object;
};

/** How the host's runtime batches a binding's reads, when it does. */
let batchesOf: ((binding: RecordSliceBinding) => RecordSliceBatches | undefined) | undefined;

/**
 * Register how a record Slice's bindings have their reads batched: the host's
 * paged runtime gives a binding it serves its batched searches and runs
 * (#1351), which the Slice reads a plan's searches and its windows through. A
 * binding it gives none reads them one at a time. The binding's East handle is
 * unchanged: the batches are the runtime's.
 *
 * @param resolve - The batches of a binding, by the binding; `undefined` for
 *   one the runtime does not serve
 */
export function registerRecordSliceBatches(resolve: (binding: RecordSliceBinding) => RecordSliceBatches | undefined): void {
    batchesOf = resolve;
}

/** A binding with the reads its runtime batches beside its own. */
function batched(source: RecordSliceBinding): RecordSliceBinding {
    const batches = batchesOf?.(source);
    return batches === undefined ? source : {
        ...source, seekAll: batches.seekAll, runsAll: batches.runsAll, placeAll: batches.placeAll, withinAll: batches.withinAll,
        rowsAll: batches.rowsAll, joinAll: batches.joinAll,
    };
}

function bind(types: EastType[], descriptor: Descriptor): BindingEntry {
    const [key, source, config, initial] = descriptor;
    const store = getStore();
    let entries = bindings.get(store);
    if (entries === undefined) { entries = new Map(); bindings.set(store, entries); }
    const identity = `${key}:${source.id}:${name(typeNames, types[0]!, value => printType(value as EastType))}:${name(configNames, config, printConfig)}:${name(initialNames, initial, printState)}`;
    const currentBatches = batchesOf?.(source);
    let entry = entries.get(identity);
    if (entry !== undefined && (
        currentBatches === undefined
        || Object.is(currentBatches, entry.batches)
        || (currentBatches.runtime !== undefined && Object.is(currentBatches.runtime, entry.batches?.runtime))
    )) {
        // Refresh LRU recency on hit so active mounted slices are never evicted behind older bindings.
        entries.delete(identity);
        entries.set(identity, entry);
        return entry;
    }
    const collection = types[1]!;
    if (collection.type !== "Array" || collection.value.type !== "Struct" || collection.value.fields.row?.type !== "Variant" || collection.value.fields.row.cases.some?.type !== "Struct") {
        throw new Error("Record Slice needs a window of joined record entries");
    }
    const row = collection.value.fields.row.cases.some;
    const seed = decodeFrozenState(encodeState(initial));
    let lastBytes: Uint8Array | undefined;
    let lastState = seed;
    const read = (): State => {
        trackKey(key);
        const bytes = getStore().read(key);
        // The store keeps the buffer it holds until other bytes are written: the same buffer holds the same state.
        if (!Object.is(bytes, lastBytes)) {
            lastBytes = bytes;
            // A narrowing kept under another type — an earlier release's — is nothing kept (#1758): the binding's start.
            const next = bytes === undefined ? seed : decodeStored(key, bytes, STATE_TYPE, decodeFrozenState) ?? seed;
            // Bytes that hold the state already read answer that state, so what reads it is not made again.
            if (!sameState(next, lastState)) lastState = next;
        }
        return lastState;
    };
    const write = (state: State) => { getStore().write(key, encodeState(state)); scheduleSlicePersist(key); };
    const metadata = types[0]?.type === "Struct" ? types[0].fields.indexes : undefined;
    const controller = new RecordSliceController(batched(source), config, row, read, write, collection.value.fields.key!,
        metadata?.type === "Struct" ? metadata : undefined, indexKeysOf(types[0]!));
    // The first binding seeds its start under a key that keeps nothing: one that holds no narrowing, or one an earlier
    // release kept under another type (#1758), which the seed is written over.
    const held = store.read(key);
    if (held === undefined || decodeStored(key, held, STATE_TYPE, decodeFrozenState) === undefined) {
        controller.write(initial);
        let seeded = seeds.get(store);
        if (seeded === undefined) { seeded = new Map(); seeds.set(store, seeded); }
        seeded.set(key, store.read(key)!);
    }
    entry = { controller, descriptor, batches: currentBatches, createdSeq: ++nextBindingSeq, shared: ref({ key, source, config, initial }), factories: new Map() };
    entries.delete(identity);
    entries.set(identity, entry);
    if (entries.size > 64) entries.delete(entries.keys().next().value!);
    return entry;
}

/**
 * A binding's index key types, by index (#1432): the cases of its entries'
 * `ik`, which name a generated index's `on` — what its planners print its
 * leading values at.
 *
 * @param source - The binding's East type (`IndexedSourceType`'s)
 * @returns Each index's key type, by its name; none for a source whose entries name no `ik`
 */
function indexKeysOf(source: EastType): Record<string, EastType> {
    const page = source.type === "Struct" ? source.fields.page : undefined;
    const output = page?.type === "Function" ? page.output : undefined;
    const entries = output?.type === "Variant" ? output.cases.some : undefined;
    const entry = entries?.type === "Array" ? entries.value : undefined;
    const ik = entry?.type === "Struct" ? entry.fields.ik : undefined;
    return ik?.type === "Variant" ? ik.cases as Record<string, EastType> : {};
}

/** A read by area's clause, as the controller takes it: none for any other read. */
function areaOf(read: Read) {
    return read.area.type === "some" ? read.area.value : undefined;
}

type Operation = (controller: RecordSliceController, ...args: unknown[]) => unknown;
const operations: Record<keyof typeof RecordSlicePrimitives, Operation> = {
    read: c => c.readState(),
    write: (c, state) => c.write(state as State),
    choose: (c, field, values) => c.choose(field as string, (values as string[]).length === 0 ? undefined : variant("values", values as string[])),
    range: (c, field, from, to) => c.choose(field as string, variant("range", { from: from as string, to: to as string })),
    prefix: (c, field, text) => c.choose(field as string, variant("prefix", text as string)),
    clear: (c, field) => c.choose(field as string, undefined),
    clearAll: c => c.clearAll(),
    count: c => c.count(),
    countWhere: (c, read) => c.count((read as Read).where, areaOf(read as Read)),
    // The rows the source holds: on a scoped source, those its page's scope holds (#1621).
    total: c => c.total(),
    domain: (c, field) => c.domain(field as string),
    // Over the rows the page holds, whatever is chosen: a field's ends and its first values, off the index that answers it.
    ends: (c, field) => c.ends(field as string),
    firstValues: (c, field, count) => c.firstValues(field as string, count as bigint),
    values: (c, field) => c.values(field as string),
    suggest: (c, field, text) => c.suggest(field as string, text as string),
    replaces: (c, field) => c.replaces(field as string),
    togglePreset: (c, id) => c.togglePreset(id as string),
    setResolution: (c, resolution) => c.write({ ...c.readState(), resolution: resolution as State["resolution"] }),
    pageWhere: (c, read, offset, limit) => c.windows.page(c.plan((read as Read).where, areaOf(read as Read)), offset as bigint, limit as bigint),
    // The rows the page holds of the source, whatever the viewer chooses: on a scoped source, the scope's (#1621).
    pageBase: (c, offset, limit) => c.basePage(offset as bigint, limit as bigint),
    // The narrowed data's reads read the narrowing as it stands, tracked in the evaluation that reads them (#1354).
    dataPage: (c, offset, limit) => c.windows.page(c.plan(c.readState().where), offset as bigint, limit as bigint),
    dataSeek: (c, query) => c.windows.seek(c.plan(c.readState().where), query as Query),
    dataQuery: c => printWhere(c.readState().where),
    revision: c => c.source.revision(),
    refresh: (c, hash) => c.source.refresh(hash as option<string>),
    retry: c => c.source.refresh(none),
    readEntry: (c, id) => c.readEntry(id as string),
    contains: (c, where, id) => c.contains(where as Where, id as string),
    containsRow: (c, where, id, row) => c.containsRow(where as Where, id as string, row as Uint8Array),
};

const primitives: PlatformFunction[] = Object.entries(RecordSlicePrimitives).map(([name, primitive]) => primitive.implement(
    (...values: EastTypeValue[]) => {
        const types = values.map(fromEastTypeValue);
        return (...args: unknown[]) => operations[name as keyof typeof RecordSlicePrimitives](
            bind(types, args.slice(0, 4) as Descriptor).controller, ...args.slice(4));
    },
));

/**
 * Build record Slice operations for a host's platform set.
 * @param platforms - The same implementations used to compile and decode its UI.
 * @returns Serializable bind and operation implementations.
 */
export function createRecordSliceImplementation(platforms: () => PlatformFunction[] = getRegisteredPlatformImplementations): PlatformFunction[] {
    return [
    recordSliceBindPlatform.implement((...values: EastTypeValue[]) => {
        const types = values.map(fromEastTypeValue);
        return (...args: unknown[]) => {
            const entry = bind(types, args as Descriptor);
            // One handle per binding, whatever its narrowing (#1354): the bind reads no state, so the builder that binds
            // it is not built again when a choice changes. Its narrowed data reads the narrowing when its reads run.
            if (entry.handle !== undefined) return entry.handle;
            const [key, source] = entry.descriptor;
            const compile = (name: keyof typeof RecordSlicePrimitives, inputs: EastType[], output: EastType) => {
                let factory = entry.factories.get(name);
                if (factory === undefined) {
                    // Capture a decoded source as a function argument. East.value
                    // interprets functions as authoring callbacks; it cannot lift
                    // a compiled handle. The returned closure serializes its real
                    // source, so decoding in another host uses that host's runtime.
                    // Every method captures the binding's one descriptor Ref (#1352):
                    // a payload writes it once and back-references it from the
                    // others, and a decode makes one descriptor they all read.
                    const primitive = RecordSlicePrimitives[name] as unknown as (...args: unknown[]) => ExprType<EastType>;
                    factory = East.compile(East.function([RefType(descriptorType(types[0]!))], FunctionType(inputs, output), (_$, shared) =>
                        East.function(inputs, output, ($, ...params) => {
                            const descriptor = $.let((shared as unknown as { get(): ExprType<EastType> }).get()) as unknown as
                                { key: unknown; source: unknown; config: unknown; initial: unknown };
                            // The primitives take the source's type and the window's; the bind's declarations' are the handle's alone (#1435).
                            return primitive(types.slice(0, 2), descriptor.key, descriptor.source, descriptor.config, descriptor.initial, ...params);
                        })), platforms()) as (...args: never[]) => unknown;
                    entry.factories.set(name, factory);
                }
                return factory(entry.shared as never);
            };
            // The controller's config, frozen, its scope's values read and printed once (#1621): what the handle's config is.
            const methods: Record<string, unknown> = { key, config: entry.controller.config, sourceId: source.recordId };
            for (const [name, type] of Object.entries(RecordSliceBindType.fields)) {
                if (type.type === "Function") methods[name] = compile(name as keyof typeof RecordSlicePrimitives, type.inputs, type.output);
            }
            const dataType = LiveSourceType(types[1]!);
            // The scoped fields, as the handle's type names them (#1621): a Null field for each, whose value says nothing.
            const scopedType = types[4];
            const scoped = Object.fromEntries(scopedType?.type === "Struct" ? Object.keys(scopedType.fields).map(field => [field, null]) : []);
            const handle = { ...methods,
                // The binding's declarations, as it gives them (#1435): what the narrowed rows' record declares; and the binding
                // itself (#1438), what a reader of their nested series index reads through.
                indexes: source.indexes, nested: source.nested, source, scoped,
                pageWhere: compile("pageWhere", [RecordSliceReadType, IntegerType, IntegerType], dataType.fields.page.output),
                pageBase: compile("pageBase", [IntegerType, IntegerType], dataType.fields.page.output),
                data: {
                    // The source, never its narrowing: its reads read the narrowing as it stands, and `query` names it,
                    // so a reader keys its windows by it as by the revision. Revision remains the record's real state
                    // hash, so optimistic editing and a confirmed Save still agree.
                    id: `${source.id}${RECORD_SLICE_DATA_MARK}${key}`,
                    page: compile("dataPage", [IntegerType, IntegerType], dataType.fields.page.output),
                    total: methods["count"],
                    seek: some(compile("dataSeek", [SeekQueryType], dataType.fields.seek.cases.some.output)),
                    revision: compile("revision", [], dataType.fields.revision.output),
                    refresh: compile("refresh", [OptionType(StringType)], dataType.fields.refresh.output),
                    query: compile("dataQuery", [], dataType.fields.query.output),
                } };
            entry.handle = handle;
            return handle;
        };
    }),
    ...primitives,
    recordSliceReadPlatform.implement((collection: EastTypeValue) => {
        if (collection.type !== "Array") throw new Error("A record scan requires an array of index entries");
        const typeKey = printType(fromEastTypeValue(collection));
        return (...args: unknown[]) => {
            const [id, revision, total, page, read] = args as [string, () => option<string>,
                (read: Read) => option<bigint>, (read: Read, offset: bigint, limit: bigint) => option<unknown[]>, Read];
            const key = `record-scan:${id}:${typeKey}:${printRead(read)}`;
            const scan = readResource(key, () => activeScan(key));
            return scan.read(revision, () => total(read), (offset, limit) => page(read, offset, limit));
        };
    }),
    ];
}

/** Record arm registered for the standard browser host. */
export const RecordSliceImpl = createRecordSliceImplementation();

registerPlatformImplementation(RecordSliceImpl);

/**
 * Whether a record Slice still holds what its binding seeded it with: its `initial`, which nothing has written over
 * since — not the reader, a host, nor a narrowing a link or storage restored. A builder whose own view a reload keeps
 * reads its window from such a source as the author's start, which the view it restores replaces.
 *
 * @param slice - The record Slice
 * @returns Whether its state is still its seed
 */
export function recordSliceSeeded(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key">): boolean {
    const store = getStore();
    const seed = seeds.get(store)?.get(slice.key);
    // The very bytes the binding wrote: the store keeps them until other bytes are written, however equal.
    return seed !== undefined && Object.is(store.read(slice.key), seed);
}

/**
 * The controller a record Slice's handle reads through, in the page's store:
 * the one its binding made, by the handle's key and its config — the latest,
 * should a redeployed binding have made another. The config holds the page's
 * scope (#1621), so a page whose scope's values change, and change back, reads
 * through the binding of the scope it holds, though the key is the same.
 *
 * @param slice - The record Slice
 * @returns Its controller; `undefined` when no binding of it lives in the page's store
 */
function boundController(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config"> & { readonly source?: object }): RecordSliceController | undefined {
    const entries = bindings.get(getStore());
    if (entries === undefined) return undefined;
    let foundKey: string | undefined;
    let foundEntry: BindingEntry | undefined;
    const handleSource = typeof slice.source === "object" && slice.source !== null ? slice.source : undefined;
    for (const [id, entry] of entries) {
        // Compared by value: a handle decoded from a payload holds a copy of its controller's config.
        if (entry.descriptor[0] !== slice.key || !sameConfig(entry.controller.config, slice.config)) continue;
        if (handleSource !== undefined && Object.is(entry.descriptor[1], handleSource)) {
            foundKey = id;
            foundEntry = entry;
            break;
        }
        if (foundEntry === undefined || entry.createdSeq > foundEntry.createdSeq) {
            foundKey = id;
            foundEntry = entry;
        }
    }
    if (foundKey !== undefined && foundEntry !== undefined) {
        // Refresh LRU recency on lookup so actively queried slices remain resident.
        entries.delete(foundKey);
        entries.set(foundKey, foundEntry);
        return foundEntry.controller;
    }
    return undefined;
}

/**
 * {@link boundController}, for a read only a binding can answer.
 *
 * @param slice - The record Slice
 * @returns Its controller
 * @throws {Error} When no binding of it lives in the page's store
 */
function controllerOf(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">): RecordSliceController {
    const found = boundController(slice);
    if (found === undefined) throw new Error(`The record Slice '${slice.key}' is bound in no store this page holds`);
    return found;
}

/**
 * A generated index's `on` printer (#1432): its leading values as one `.east`
 * literal of its key's `on`, at the types the binding's index key types give
 * them — what a reader's searches of its key's own fields name them with
 * (a Plan's cells, a Schematic's window).
 *
 * @param slice - The record Slice
 * @param index - The generated index's name
 * @returns Its printer
 * @throws {Error} When no binding of the slice lives in the page's store, or the index's key holds no `on`
 */
export function recordSliceOnPrinter(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, index: string): RecordOnPrinter {
    return controllerOf(slice).printOn(index);
}

/**
 * Where a record Slice's narrowing sits in its record (#1349): how many of the
 * narrowing's rows each record segment holds, read from the index alone, as far
 * as they are placed — what a renderer lays a narrowing out over the record by
 * (the Sheet's lens). A tracked read: the evaluation that reads it runs again as
 * each window of the placement lands, and when the narrowing or the record moves.
 * The handle's East type is unchanged; this is the runtime's.
 *
 * @param slice - The record Slice
 * @param where - The narrowing; the one the Slice holds when absent
 * @returns The placement so far; none while its bounds or its first window are pending
 * @throws {Error} With no narrowing, or when its binding reads no placements
 */
export function recordSlicePlace(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, where?: Where): option<RecordSlicePlacement> {
    return controllerOf(slice).place(where);
}

/**
 * Which of some rows a record Slice's narrowing holds (#1349): each row's
 * maintained entry keys asked of the narrowing's runs in one read, the server
 * deciding by the runs. A tracked read, as {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param where - The narrowing
 * @param rows - The rows, each its primary key and row, as the record holds them at its current revision
 * @returns Whether the narrowing holds each row, in order; none while pending
 * @throws {Error} When its binding reads no memberships
 */
export function recordSliceWithin(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, where: Where, rows: readonly { key: unknown; row: unknown }[]): option<boolean[]> {
    return controllerOf(slice).within(where, rows);
}

/**
 * Which of some entries a record Slice's narrowing holds, by their identities,
 * in one read (#1596): what a Save's view check asks of every entry it wrote.
 * A tracked read, as {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param where - The narrowing
 * @param ids - The entries' primary identities: the same array while the question stands
 * @param held - The rows the caller holds at the record's current revision, beast2 of the record's row type, by identity
 * @returns Whether the narrowing holds each, by identity; none while pending; `undefined` for a binding whose runtime
 *   batches none of its reads, or a Slice no binding in the page's store made, whose entries are asked one at a time
 */
export function recordSliceContainsAll(
    slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, where: Where, ids: readonly string[], held: ReadonlyMap<string, Uint8Array> | undefined,
): option<ReadonlyMap<string, boolean>> | undefined {
    return boundController(slice)?.containsAll(where, ids, held);
}

/**
 * Several entries of a record Slice's record by their identities, in one read
 * (#1596): what a Save's read-back reads every entry it wrote by. A tracked
 * read, as {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param ids - The entries' primary identities
 * @returns Each entry's row, a value of the record's row type, `none` for one the record does not hold, by identity;
 *   none while pending; `undefined` for a binding whose runtime batches none of its reads, or a Slice no binding in the
 *   page's store made, whose entries are read one at a time
 */
export function recordSliceReadEntries(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, ids: readonly string[]): option<ReadonlyMap<string, option<unknown>>> | undefined {
    return boundController(slice)?.readEntries(ids);
}

/**
 * Which of a record Slice's record's own rows `[offset, offset + limit)`, in
 * the record's order, its narrowing holds (#1349): the rows read from the
 * record's own pages — the window a view of the record reads them in, so a
 * view drawing them reads nothing more — and asked of the narrowing's runs in
 * one read. What the Sheet's lens asks of each record segment it draws. A
 * tracked read, as {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param where - The narrowing
 * @param offset - The first row, in the record's order
 * @param limit - How many rows: a page's, at most 2,048 of them read
 * @returns Whether the narrowing holds each row read, in order; none while the rows or the read are pending
 * @throws {Error} When its binding reads no memberships, or reads its record's own rows without joining them
 */
export function recordSliceWithinAt(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, where: Where, offset: bigint, limit: bigint): option<boolean[]> {
    return controllerOf(slice).withinAt(where, offset, limit);
}

/**
 * The rows a record Slice's record holds under several of its own keys
 * (#1039): in one request when the binding's runtime batches its reads — each
 * key's row, or `none` for a key the record does not hold. What a reader asks
 * of rows it names by key and has not read: the Plan's link ends and its
 * drafts outside the cells it draws. A tracked read, as
 * {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param keys - The keys, East values of the record's key type
 * @returns Each key's row, in order; none while the read is pending
 */
export function recordSliceRows(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, keys: readonly unknown[]): option<option<unknown>[]> {
    return controllerOf(slice).rows(keys);
}

/**
 * Where a key query lands in a record Slice's narrowing of its record — with
 * no narrowing, in the record's own order (#1349): the rows a view over the
 * whole record addresses, which the Sheet's key search seeks over its record.
 * A tracked read, as {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param where - The narrowing; empty, the record's own rows
 * @param query - The key query, in the narrowing's index's order — its primary key's with no narrowing
 * @returns Where it lands, in the narrowing's rows; none while pending
 */
export function recordSliceSeek(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, where: Where, query: Query): option<ValueTypeOf<typeof SeekRangeType>> {
    const controller = controllerOf(slice);
    return controller.windows.seek(controller.plan(where), query);
}

/**
 * Where a key query over a record Slice's record's primary key lands among
 * the rows its page holds (#1621): what each builder's Search Records seeks.
 * With no scope, in the record's own order, one block; on a scoped page, among
 * the scope's rows, in their keys' order under each of its values — one block
 * for each value that holds a match. A tracked read, as
 * {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param query - The key query, over the record's primary key, as a Search Records box makes it
 * @returns Each block of matches, in the page's rows' order; none while pending
 */
export function recordSliceKeySearch(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, query: DatasetKeyQuery): option<ValueTypeOf<typeof SeekRangeType>[]> {
    return controllerOf(slice).keySearch(query);
}

/**
 * A window of the rows a record Slice's page holds (#1621), in their order:
 * the record's own, with no scope; the scope's, in their keys' order under each
 * of its values. What a Search Records box lists the matches
 * {@link recordSliceKeySearch} placed by. A tracked read, as
 * {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param offset - The window's first row, among the page's rows
 * @param limit - How many rows it holds at most
 * @returns The window's entries, each its key and its row joined; none while pending
 */
export function recordSliceBasePage(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, offset: bigint, limit: bigint): option<RecordSliceEntry[]> {
    return controllerOf(slice).basePage(offset, limit);
}

/**
 * Whether a Set String field of a record Slice supports base-scoped prefix search
 * over a fan-out `index.keys(...)` index (#1904): led by the page's scope (if any)
 * and ending in `field`, so each `(value, key)` entry in the prefix range is unique.
 *
 * @param slice - The record Slice
 * @param field - The field id
 * @returns Whether `field` can be prefix-searched across the page's scope
 */
export function recordSliceSetPrefixCanSearch(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, field: string): boolean {
    return controllerOf(slice).setPrefixCanSearch(field);
}

/**
 * Count fan-out index entries matching a prefix of Set String `field` within the
 * page's scope (ignoring viewer rail choices, #1904). A tracked read, as
 * {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param field - The Set String field id
 * @param text - The prefix text
 * @returns The number of matching `(value, key)` entries; none while pending
 */
export function recordSliceSetPrefixCount(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, field: string, text: string): option<bigint> {
    return controllerOf(slice).setPrefixCount(field, text);
}

/**
 * Read a window `[offset, offset + limit)` of fan-out index entries matching a
 * prefix of Set String `field` within the page's scope (#1904). Each entry carries
 * its matched index key in `entry.ik`, owning top-level primary key in `entry.key`,
 * and joined top-level row in `entry.row`. A tracked read, as {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param field - The Set String field id
 * @param text - The prefix text
 * @param offset - The first entry offset within the prefix matches
 * @param limit - How many entries to read at most
 * @returns The matching entries; none while pending
 */
export function recordSliceSetPrefixPage(
    slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, field: string, text: string, offset: bigint, limit: bigint,
): option<RecordSliceEntry[]> {
    return controllerOf(slice).setPrefixPage(field, text, offset, limit);
}

/**
 * Which of the rows a record Slice's page holds `[offset, offset + limit)`, in
 * their order, a narrowing holds (#1621): {@link recordSliceWithinAt} over those
 * rows — the scope's, on a scoped page. A tracked read, as
 * {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param where - The narrowing
 * @param offset - The first row, among the page's rows
 * @param limit - How many rows
 * @returns Whether the narrowing holds each row, in order; none while pending
 */
export function recordSliceBaseWithinAt(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, where: Where, offset: bigint, limit: bigint): option<boolean[]> {
    return controllerOf(slice).baseWithinAt(where, offset, limit);
}

/**
 * Where a record Slice's narrowing sits among the rows its page holds
 * (#1621), as far as it is placed: {@link recordSlicePlace} over those rows.
 * With no scope they are the record's own, in its order; on a scoped page the
 * scope's, in their keys' order under each of its values, so each stretch
 * that holds some of the narrowing's rows is the rows of one value one record
 * segment holds. What the Sheet's lens lays a narrowing out by over a `rows`
 * source, which its {@link recordSliceBasePage} pages and
 * {@link recordSliceBaseWithinAt} asks of. A tracked read, as
 * {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param where - The narrowing, the page's scope with it; the one the Slice holds when absent
 * @returns The placement so far, its segments and its row count the page's rows'; none while a read is pending
 * @throws {Error} When nothing but the page's scope narrows its rows, or its binding reads no placements
 */
export function recordSliceBasePlace(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, where?: Where): option<RecordSlicePlacement> {
    return controllerOf(slice).basePlace(where);
}

/**
 * Where a row stands among a record Slice's narrowing's rows, in their order
 * (#1513): what a reader that pages the narrowing's rows goes to a row by — the
 * Plan's Search Records, once a pick has cleared what hid it. A tracked read, as
 * {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param where - The narrowing
 * @param key - The row's primary key
 * @param row - The row, as the record holds it at its current revision
 * @returns Its place, `null` where the narrowing does not hold it; none while pending
 */
export function recordSlicePosition(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, where: Where, key: unknown, row: unknown): option<bigint | null> {
    return controllerOf(slice).position(where, key, row);
}

/**
 * A window of what a read of a record Slice's record holds — with no
 * narrowing, of the record's own rows in their order (#1404): the entries
 * `[offset, offset + limit)`, each as its binding reads it, its key and its row
 * joined. The read is `pageWhere`'s: a narrowing, and a read by area's clause
 * beside it (#1432). What a key search over a whole record lists the matches
 * {@link recordSliceSeek} placed by — the Schematic's Find — and a kind's rows
 * with no position its Backlog lists. A tracked read, as
 * {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param read - The read: its narrowing — empty, the record's own rows — and its area clause, none for any other read
 * @param offset - The window's first row, in the read's order
 * @param limit - How many rows it holds at most
 * @returns The window's entries, in order; none while pending
 */
export function recordSlicePage(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, read: Read, offset: bigint, limit: bigint): option<unknown[]> {
    const controller = controllerOf(slice);
    return controller.windows.page(controller.plan(read.where, areaOf(read)), offset, limit);
}

/**
 * The revision a record Slice's record is read at now (#1039): what a reader
 * keeps what it read under, so a commit — a Save's, another session's — reads
 * it again. A tracked read, as {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @returns The record's revision; none while it is not yet known
 */
export function recordSliceRevision(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">): option<string> {
    return controllerOf(slice).source.revision();
}

/**
 * A record Slice's controller, refusing a series, a summary or an area index its binding does not list (#1039, #1393) —
 * a summary with no key among them, the record's totals its `totals` lists (#1732).
 *
 * @param slice - The record Slice
 * @param index - The index a reader reads cells of
 * @returns The controller
 * @throws {Error} When the binding lists no series, summary or area index of that name
 */
function cellsOf(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, index: string): RecordSliceController {
    const controller = controllerOf(slice);
    const listed = controller.config.indexes.find(candidate => candidate.name === index);
    if (listed === undefined || (!isTiledIndex(listed) && listed.area.type !== "some")) {
        throw new Error(`The record Slice '${slice.key}' lists no series, summary or area index '${index}' to read cells of: list it in Data.bindPaged's ` +
            "indexes, or the record's totals in its totals");
    }
    return controller;
}

/**
 * Find some cells of a series, a summary or an area index a record Slice's
 * binding lists (#1039, #1393): each cell's searches' bounds, and how many
 * entries they hold, exact before one is read — every cell not yet found asked
 * in one request, and one found kept for its revision. What a reader of cells
 * decides by whether to read them: the Plan's events, and the Schematic's
 * window, a cell a search of `areaQueries`. A tracked read, as
 * {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param index - The series, summary or area index
 * @param cells - The cells, each its searches (`levelCellQueries`, `summaryCellQueries`, `areaQueries`) under the reader's name for it
 * @returns Each cell's runs, by its name; none while any is pending
 * @throws {Error} When the binding lists no such index, or two cells share a name
 */
export function recordSliceCellRuns(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, index: string, cells: readonly RecordSliceCell[]): option<Map<string, RecordSliceCellRuns>> {
    return cellsOf(slice, index).windows.cellRuns(index, cells);
}

/**
 * Read some cells' entries of a series, a summary or an area index a record
 * Slice's binding lists (#1039, #1393): every cell's runs in one request, each
 * run once, handed back cell by cell — a series or an area index's entries
 * carrying their rows, a summary index's their totals. A tracked read, as
 * {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param index - The series, summary or area index
 * @param cells - The cells, as {@link recordSliceCellRuns} takes them
 * @returns Each cell's entries, by its name, in its searches' order; none while pending
 * @throws {Error} As {@link recordSliceCellRuns} does, and when the entries read disagree with their bounds
 */
export function recordSliceCellEntries(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, index: string, cells: readonly RecordSliceCell[]): option<Map<string, RecordSliceEntry[]>> {
    return cellsOf(slice, index).windows.cellEntries(index, cells);
}

/**
 * Read the rows another Dict holds under the keys some cells' entries of a
 * series or an area index a record Slice's binding lists name (#1393): every
 * cell's runs in one request, each run once, the keys read by the server
 * where the index keeps them — none sent — handed back cell by cell, each
 * entry's key and the Dict's row under it: a Schematic's details, for the
 * cells its window reads. A tracked read, as {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param index - The series or area index
 * @param cells - The cells, as {@link recordSliceCellRuns} takes them
 * @param dict - The Dict read: the `id` of its paged read, `Data.bindPaged` over it
 * @returns Each cell's rows of the Dict, by its name, in its searches' order; none while pending
 * @throws {Error} As {@link recordSliceCellEntries} does, and when the binding's runtime reads no Dict by runs
 */
export function recordSliceCellJoins(
    slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, index: string, cells: readonly RecordSliceCell[], dict: string,
): option<Map<string, RecordSliceJoined[]>> {
    return cellsOf(slice, index).windows.cellJoins(index, cells, dict);
}

/**
 * A record Slice's controller, refusing an index its binding does not list (#1393).
 *
 * @param slice - The record Slice
 * @param index - The index a reader searches or reads
 * @returns The controller
 * @throws {Error} When the binding lists no index of that name
 */
function listing(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, index: string): RecordSliceController {
    const controller = controllerOf(slice);
    if (!controller.config.indexes.some(candidate => candidate.name === index)) {
        throw new Error(`The record Slice '${slice.key}' lists no index '${index}' to read: list it in Data.bindPaged's indexes`);
    }
    return controller;
}

/**
 * Find the bounds of some searches of an index a record Slice's binding lists
 * (#1393): where each one's entries sit and how many it holds, every search in
 * one request when the binding's runtime batches its reads, no entry read and
 * nothing kept — the Schematic's density raster, the counted ranges of an area
 * index's cells and the coarser levels' keys (`areaRaster`). A tracked read, as
 * {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param index - The index searched
 * @param queries - The searches
 * @returns Each search's bounds, in order; none while any is pending
 * @throws {Error} When the binding lists no index of that name, or the source answers a search with bounds no search has
 */
export function recordSliceBounds(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, index: string, queries: readonly ValueTypeOf<typeof SeekQueryType>[]): option<ValueTypeOf<typeof SeekRangeType>[]> {
    return listing(slice, index).windows.bounds(index, queries);
}

/**
 * Read the entries of some runs of an index a record Slice's binding lists
 * (#1393): the runs as {@link recordSliceBounds} found them at the record's
 * revision now — ascending, disjoint and none empty — in one read however many
 * there are, nothing kept: the rows of the coarser levels of the Schematic's
 * density raster, while they are few. A tracked read, as
 * {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param index - The index read
 * @param runs - The runs
 * @returns Their entries, run after run; none while the read is pending
 * @throws {Error} When the binding lists no index of that name, the runs are not ascending, disjoint and each non-empty, or
 *   the entries read disagree with them
 */
export function recordSliceRunEntries(slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, index: string, runs: readonly ValueTypeOf<typeof SeekRangeType>[]): option<RecordSliceEntry[]> {
    return listing(slice, index).windows.runEntries(index, runs);
}

/**
 * Read the rows another Dict holds under the keys the entries of some runs of
 * an index a record Slice's binding lists name (#1393): the runs as
 * {@link recordSliceRunEntries} takes them, in one request however many there
 * are, the keys read by the server where the index keeps them — none sent —
 * each entry's key and the Dict's row under it, run after run: the details of
 * the coarser levels' rows of the Schematic's density raster. A tracked read,
 * as {@link recordSlicePlace} is.
 *
 * @param slice - The record Slice
 * @param index - The index read
 * @param runs - The runs
 * @param dict - The Dict read: the `id` of its paged read, `Data.bindPaged` over it
 * @returns Each entry's key and its row there, run after run; none while the read is pending
 * @throws {Error} As {@link recordSliceRunEntries} does, and when the binding's runtime reads no Dict by runs
 */
export function recordSliceRunJoins(
    slice: Pick<ValueTypeOf<RecordSliceBindType>, "key" | "config">, index: string, runs: readonly ValueTypeOf<typeof SeekRangeType>[], dict: string,
): option<RecordSliceJoined[]> {
    return listing(slice, index).windows.runJoins(index, runs, dict);
}

/** Persist through the same store-key mechanism as local Slice, validating
 * the record's complete narrowing before replacing its seed. */
export function enableRecordSlicePersistence(slice: ValueTypeOf<RecordSliceBindType>, mode: SlicePersistMode): void {
    enableSlicePersistence(slice.key, mode, bytes => { slice.write(decodeState(bytes)); });
}
