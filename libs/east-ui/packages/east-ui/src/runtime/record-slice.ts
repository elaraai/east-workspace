/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** Record narrowing, shared by the platform handle and its controls. */
import {
    IntegerType, SortedSet, StringType, compareFor, decodeBeast2For, encodeBeast2For, equalFor, isFor, none, parseFor, printFor, some,
    toEastTypeValue, variant,
    type EastType, type StructType, type ValueTypeOf, type option,
} from "@elaraai/east";
import { keyQueryRanges, seekKeyRuns, type DatasetKeyQuery } from "../collections/value-tree/key-search.js";
import {
    recordSliceFieldSchema, recordSliceFieldTypes, recordSliceHeld, recordSliceValueLabel, type RecordSliceFieldSchema,
} from "../platform/slice/record.js";
import {
    RECORD_SLICE_RUNS_REFUSAL, planRecordSlice, recordChoiceWhere, recordChoicesOf, recordEntriesFields, recordIndexDeclaration, recordIndexFields,
    recordIndexGenerated, recordPlanIndex, recordPrefixesExtended, recordRowFieldIndex, recordScopeEmpty, recordScopeSampled, recordScopeSearchIndex,
    recordScopedWhere, type RecordSlicePlan,
} from "../platform/slice/record-plan.js";
import { recordOnPrinters, recordOnTypeOf, recordRangeNormalizer, type RecordOnPrinters } from "../platform/slice/record-on.js";
import {
    RecordSliceChoiceType, RecordSliceConfigType, RecordSliceStateType,
    type RecordSliceAreaType, type RecordSliceWhereType, type RecordSliceCountType, type RecordSliceDomainType, type RecordSliceEndsType,
    type RecordSliceValueType,
} from "../platform/slice/record-types.js";
import {
    RecordSliceSource, type RecordSliceEntryKey, type RecordSlicePlacedSegment, type RecordSlicePlacement, type RecordSliceReader, type RecordSliceRuns,
} from "./record-slice-source.js";
import type { SeekQueryType } from "../contracts/source.js";

type Config = ValueTypeOf<RecordSliceConfigType>;
type State = ValueTypeOf<RecordSliceStateType>;
type Where = ValueTypeOf<RecordSliceWhereType>;
type Choice = ValueTypeOf<RecordSliceChoiceType>;
type Count = ValueTypeOf<RecordSliceCountType>;
type Area = ValueTypeOf<RecordSliceAreaType>;

/** Only the index key is inspected; record rows and covering values stay opaque. */
export interface RecordSliceEntry {
    /** Tagged key of the index that served the entry. */
    ik: variant<string, unknown>;
    /** Original key, inspected only by editing confirmation; Null for a summary index's entry, which names no row. */
    key?: unknown;
    /** The entry's value: the binding's projection, or a summary index's totals, `{ count, ms }` (#1039). */
    value?: option<unknown>;
    /** Joined row, encoded whole only for editing confirmation. */
    row?: option<unknown>;
}
/** Some rows' maintained entries of an index, as a membership read asks them: each entry, and the row it is one of. */
interface RowEntries {
    readonly entries: readonly RecordSliceEntryKey[];
    /** Each entry's row, by its place among the rows. */
    readonly owners: readonly number[];
}

/** How a field is read off the entries of an index that files its rows by it. */
interface IndexedField {
    /** The field's value in an entry's key. */
    readonly valueOf: (entry: RecordSliceEntry) => unknown;
    /** The search of every entry that holds an entry's value under the same values of the fields before it. */
    readonly alike: (entry: RecordSliceEntry) => ValueTypeOf<SeekQueryType>;
}

const stringEqual = equalFor(StringType);
const compareInteger = compareFor(IntegerType);
const printString = printFor(StringType);
const sameChoice = equalFor(RecordSliceChoiceType);
/** East's own `Is` over a narrowing state: the same object, or, the two being frozen, equal ones. */
const sameState = isFor(RecordSliceStateType);
const encodeState = encodeBeast2For(RecordSliceStateType);
const frozenState = decodeBeast2For(RecordSliceStateType, { frozen: true });
const encodeConfig = encodeBeast2For(RecordSliceConfigType);
const frozenConfig = decodeBeast2For(RecordSliceConfigType, { frozen: true });

/** A run of rows, as a seek places one: where it starts, and how many it holds. */
type Range = { found: boolean; row: bigint; count: bigint };

/** One of a page's scope's values that holds rows, as the page's rows hold them (#1621). */
interface ScopeBlock {
    /** Its fields' literals, in the order of the index on exactly the scope's fields. */
    readonly values: readonly string[];
    /** The narrowing that holds it alone: each of the scope's fields held to its one value. */
    readonly where: Where;
    /** Its rows, read alone through that index: in their keys' order. */
    readonly plan: RecordSlicePlan;
    /** Its first row among the page's rows: after the rows of every value before it in the index's order. */
    readonly offset: bigint;
}

/** A primary identity as the record names it: its key's `.east` text, as a search takes it, and the key. */
interface Identity {
    /** The key's `.east` text. */
    readonly text: string;
    /** The key, an East value of the record's key type. */
    readonly key: unknown;
}

/** What a batched membership read made of some rows at one revision ({@link RecordSliceController.containsAll}): each row once, however often the question is asked. */
interface AskedRows {
    /** The revision the rows are the record's at. */
    readonly revision: string;
    /** The index their entries are of. */
    readonly index: string;
    /** The caller's held map reference used to construct this snapshot. */
    readonly held: ReadonlyMap<string, Uint8Array> | undefined;
    /** The identities the record holds a row of, in the order their entries are asked. */
    readonly present: readonly string[];
    /** The identities the record holds no row of. */
    readonly absent: readonly string[];
    /** The present rows' maintained entries. */
    readonly entries: RowEntries;
}

/** The least and the greatest of some keys of a field. */
interface Extent { readonly min: unknown; readonly max: unknown }

/** The least and the greatest of some keys; none of none. */
function extentOf(keys: readonly unknown[], compare: (a: unknown, b: unknown) => number): option<Extent> {
    const sorted = [...keys].sort(compare);
    return sorted.length === 0 ? none : some({ min: sorted[0], max: sorted[sorted.length - 1] });
}

/** Whether a key holds nothing a value or an end of its field is: unset, NaN or infinite. */
function passesOver(schema: RecordSliceFieldSchema, key: unknown): boolean {
    const held = recordSliceHeld(schema, key);
    return held === undefined || (schema.kind === "float" && !Number.isFinite(held as number));
}

/** Indexed reads together with the binding's stable identity and default path. */
export interface RecordSliceBinding extends RecordSliceReader<RecordSliceEntry> {
    /** Binding identity. */
    id: string;
    /** Primary record identity, independent of the listed indexes. */
    recordId: string;
    /** Unfiltered source with one entry per primary row. */
    defaultIndex: string;
    /** Exact maintained entry keys for one row, for indexed membership checks. */
    entryKeys(index: string, key: unknown, row: unknown): string[];
    /** Follow a confirmed record state or the current state. */
    refresh(hash: option<string>): null;
}

/** Wrap a binding so every `range` query flattens Struct-typed key/field literals into `keyLeaves` order (#1979). */
function withRangeFlattening(
    source: RecordSliceBinding,
    normalize: (index: string, query: ValueTypeOf<SeekQueryType>) => ValueTypeOf<SeekQueryType>,
): RecordSliceBinding {
    // Compile-time exhaustiveness guard: adding a method to RecordSliceReader / RecordSliceBinding fails here.
    const all: { [K in keyof Required<RecordSliceBinding>]: RecordSliceBinding[K] | undefined } = {
        get id() { return source.id; },
        get recordId() { return source.recordId; },
        get defaultIndex() { return source.defaultIndex; },
        page: (index, offset, limit) => source.page(index, offset, limit),
        seek: (index, query) => source.seek(index, normalize(index, query)),
        total: (index) => source.total(index),
        revision: () => source.revision(),
        entryKeys: (index, key, row) => source.entryKeys(index, key, row),
        refresh: (hash) => source.refresh(hash),
        seekAll: source.seekAll === undefined ? undefined : (index, queries) => source.seekAll!(index, queries.map((query) => normalize(index, query))),
        runsAll: source.runsAll === undefined ? undefined : (index, runs) => source.runsAll!(index, runs),
        placeAll: source.placeAll === undefined ? undefined : (index, runs) => source.placeAll!(index, runs),
        withinAll: source.withinAll === undefined ? undefined : (index, runs, entries) => source.withinAll!(index, runs, entries),
        rowsAll: source.rowsAll === undefined ? undefined : (keys) => source.rowsAll!(keys),
        joinAll: source.joinAll === undefined ? undefined : (index, runs, dict) => source.joinAll!(index, runs, dict),
    };
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(all)) {
        const desc = Object.getOwnPropertyDescriptor(all, key)!;
        if (desc.get !== undefined || desc.value !== undefined) Object.defineProperty(out, key, desc);
    }
    return out as unknown as RecordSliceBinding;
}

/**
 * Validates all custom-control input and delegates every record query to the
 * indexed binding. It never evaluates a predicate over a record row.
 *
 * A source's scope is a narrowing its page holds (#1621). The store keeps the
 * viewer's own choices, and the state this controller reads is those choices
 * with the scope laid over them: the narrowing every read of the source
 * carries — its count, its narrowed data's pages and seeks, and whatever a
 * reader takes from `read`. A read given a narrowing of its own reads that
 * narrowing as it is given, so one that is to hold the scope names it. No
 * choice changes a scoped field, and a scope whose list is empty reads no row.
 */
export class RecordSliceController {
    /** Bound indexed reads, with Struct-typed range bounds flattened to `keyLeaves` order. */
    readonly source: RecordSliceBinding;
    /** Bounded, revision-aware windows shared by counts and data. */
    readonly windows: RecordSliceSource<RecordSliceEntry>;
    private readonly encodeRow: ReturnType<typeof encodeBeast2For>;
    private readonly decodeRow: ReturnType<typeof decodeBeast2For>;
    /** A primary key's `.east` text, as a search names it. */
    private readonly printKey: (key: unknown) => string;
    /**
     * A primary identity's key and its text, its parser built once: a String key's identity is its own text, any
     * other's its `.east` literal.
     */
    private readonly identity: (id: string) => Identity;
    private readonly schemas = new Map<string, RecordSliceFieldSchema>();
    private readonly parse = new Map<string, ReturnType<typeof parseFor>>();
    private readonly print = new Map<string, ReturnType<typeof printFor>>();
    /** Each page of the record's own rows' entries, by the page read — the window the source keeps it in — and the index asked of. */
    private readonly pageEntries = new WeakMap<readonly RecordSliceEntry[], Map<string, RowEntries>>();
    /** What a batched membership read made of its rows, by the identities asked and index: the same array while the question stands. */
    private readonly askedRows = new WeakMap<readonly string[], Map<string, AskedRows>>();
    /** Each generated index's `on` printer, by its name, from the binding's index key types (#1432): what a reader's planners name its leading values with. */
    readonly printOn: RecordOnPrinters;
    /** The entries fields (#1522): each a Dict field whose picked keys weigh a reader's rows and narrow none. */
    private readonly weighing: ReadonlySet<string>;
    /** Which listed index answers a row field's values and ends, as `recordFieldIndex` reads it from the handle's type. */
    private readonly fieldIndex: (field: string) => string | undefined;
    /**
     * Author-derived field metadata and paths, and the page's scope as every read carries it (#1621): each scoped
     * field's values read at its type and printed again, each once. Frozen: the handle hands it to a page's East code,
     * which cannot change it in place.
     */
    readonly config: Config;
    /**
     * The narrowing every read of the source carries, tracked as the store's read is: the viewer's choices, as the
     * store keeps them, with the page's scope laid over them (#1621). Frozen, as the store's state is, since `read`
     * hands it to a page's East code, which cannot change it in place; and the same state while the store's is the
     * same, by East's own `Is`, which compares two frozen states by value.
     */
    readonly readState: () => State;
    /** Whether the page's scope holds no value of one of its fields (#1621): the source then reads no rows. */
    readonly unread: boolean;
    /**
     * The narrowing the rows a page holds of its source are (#1621): its scope alone — none on a page with no scope, the
     * record's own rows. What a reader of those rows by their place — a builder's Search Records and its lines — reads.
     */
    readonly base: Where;
    /** The plan {@link base} is read by, made once it is first read. */
    private basePlanned: RecordSlicePlan | undefined;

    /**
     * @param source - Bound indexed reads.
     * @param config - Author-derived field metadata and paths, and the page's scope.
     * @param row - Record row type recovered from the platform's source type.
     * @param readState - Tracked read of the state the store keeps: the viewer's choices, a frozen East value, which a
     *   source with no scope answers a page's East code as it is.
     * @param writeState - Shared store write, including persistence.
     * @param primaryKey - Original key type; String ids stay raw, other ids are East literals.
     * @param indexes - Each index's metadata type, carried by the source: a computed field's type, and which index answers a field's values and ends.
     * @param indexKeys - Each index's key type, by its name (`IndexedSourceType`'s `IK`): a generated index's `on` (#1432).
     * @throws {Error} When the scope names a field neither the record's rows nor its indexes' keys hold, or holds anything but a list of exact
     *   values, a value its field's type does not read, or other than one value of a field that fans out over a Set
     */
    constructor(source: RecordSliceBinding, config: Config, private readonly row: StructType,
        readState: () => State, private readonly writeState: (state: State) => void, private readonly primaryKey: EastType = StringType, indexes?: StructType,
        private readonly indexKeys: Readonly<Record<string, EastType>> = {}) {
        this.source = withRangeFlattening(source, recordRangeNormalizer(indexKeys, primaryKey));
        this.printOn = recordOnPrinters(indexKeys);
        this.weighing = recordEntriesFields(config.indexes);
        this.encodeRow = encodeBeast2For(row);
        this.decodeRow = decodeBeast2For(row);
        this.printKey = printFor(primaryKey);
        const parseKey = parseFor(primaryKey);
        this.identity = (id) => {
            const text = primaryKey.type === "String" ? printString(id) : id;
            const key = parseKey(text);
            if (!key.success) throw new Error("Invalid record identity");
            return { text, key: key.value };
        };
        this.windows = new RecordSliceSource(this.source);
        const fieldTypes = recordSliceFieldTypes(row, indexes);
        for (const field of config.fields) {
            const type = fieldTypes[field.fieldId];
            if (type === undefined) throw new Error(`Unknown field '${field.label}'`);
            const schema = recordSliceFieldSchema(type, field.fieldId);
            this.schemas.set(field.fieldId, schema);
            this.parse.set(field.fieldId, parseFor(schema.key));
            this.print.set(field.fieldId, printFor(schema.key));
        }
        // The page's scope: its values are the page's to give when it runs, so each is read here at its field's type.
        const scope = new Map<string, Choice>();
        for (const [field, clause] of config.scope) {
            const type = fieldTypes[field];
            if (type === undefined) throw new Error(`The page's scope names '${field}', which is no field of the record's rows or of its indexes' keys`);
            if (clause.type !== "values") throw new Error(`The page's scope of '${field}' is a list of exact values, and holds a ${clause.type}`);
            const schema = recordSliceFieldSchema(type, field);
            const parse = parseFor(schema.key);
            const print = printFor(schema.key);
            const values = [...new Set(clause.value.map((text) => {
                const read = parse(text);
                if (!read.success) throw new Error(`The page's scope of '${field}' holds a value its type does not read: ${read.error}`);
                return print(read.value);
            }))];
            if (schema.set && values.length !== 1) {
                throw new Error(`The page's scope of '${field}' holds ${values.length} values, and a field that fans out over a Set is read by exactly one`);
            }
            // A search through an index the scope leads prints the scoped fields of its key as it does any other's.
            this.parse.set(field, parse);
            this.print.set(field, print);
            scope.set(field, variant("values", values));
        }
        this.config = frozenConfig(encodeConfig(scope.size === 0 ? config : { ...config, scope }));
        const scoped = [...scope.keys()];
        this.fieldIndex = (field) => indexes === undefined ? undefined : recordRowFieldIndex(row, indexes, scoped, field);
        this.unread = [...scope.values()].some(clause => clause.type === "values" && clause.value.length === 0);
        this.base = recordScopedWhere(scope, new Map());
        if (scope.size === 0) {
            this.readState = readState;
        } else {
            let kept: State | undefined;
            let carried: State | undefined;
            this.readState = () => {
                const state = readState();
                if (kept === undefined || carried === undefined || !sameState(state, kept)) {
                    kept = state;
                    carried = frozenState(encodeState({ ...state, where: recordScopedWhere(scope, state.where) }));
                }
                return carried;
            };
        }
    }

    /** A field the rail offers, as a choice of it is read. A scoped field is none: the page holds it (#1621). */
    private schema(field: string): RecordSliceFieldSchema {
        if (this.config.scope.has(field)) throw new Error(`'${field}' is held by the page's scope, which no choice changes`);
        const schema = this.schemas.get(field);
        if (schema === undefined) throw new Error(`Unknown field '${field}'`);
        return schema;
    }

    private readValue(field: string, text: string): unknown {
        this.schema(field);
        const result = this.parse.get(field)!(text);
        if (!result.success) throw new Error(`Invalid value for ${this.config.fields.find(f => f.fieldId === field)!.label}: ${result.error}`);
        return result.value;
    }

    private validate(field: string, choice: Choice): Choice {
        const schema = this.schema(field);
        const print = this.print.get(field)!;
        if (choice.type === "values") {
            const values = [...new Set(choice.value.map(text => print(this.readValue(field, text))))];
            // An entries field takes several keys, which weigh the rows (#1522); a Set field one, which narrows them.
            const one = schema.set && !this.weighing.has(field);
            if (values.length === 0 || (one && values.length !== 1)) throw new Error(one ? "Choose one value" : "Choose at least one value");
            return variant("values", values);
        }
        if (choice.type === "prefix") {
            if (schema.kind !== "string" || schema.set) throw new Error("Choose an exact value for this field");
            return choice;
        }
        if (schema.set || !["datetime", "integer", "float"].includes(schema.kind)) throw new Error("This field does not support a range");
        const from = this.readValue(field, choice.value.from);
        const to = this.readValue(field, choice.value.to);
        if (schema.optional && ((from as option<unknown>).type === "none" || (to as option<unknown>).type === "none")) throw new Error("Choose two range endpoints");
        if (compareFor(schema.key)(from, to) >= 0) throw new Error("The range end must be after its start");
        return variant("range", { from: print(from), to: print(to) });
    }

    /**
     * Validate the whole state before a custom control or saved view writes it. The store keeps the viewer's choices
     * (#1621): a scoped field's clause is the page's, so a state that holds the scope's own — one made from what
     * `readState` answers — is kept without it, and one that holds another clause for it is refused. The choices are
     * planned with the scope, as every read of them will be — where a scoped field's list is empty as the page runs, as
     * a page whose scope holds a value of it plans them ({@link recordScopeSampled}), since the store keeps them under
     * the Slice's key whatever the page's scope holds next.
     * @param state - The state: its choices, with or without the scope's clauses.
     * @returns Null.
     * @throws {Error} When a choice is invalid, a scoped field holds another clause than the scope's, no index answers
     *   the choices and the scope together, or the preset is unknown
     */
    write(state: State): null {
        const where = new Map<string, Choice>();
        for (const [field, choice] of state.where) {
            const held = this.config.scope.get(field);
            if (held === undefined) where.set(field, this.validate(field, choice));
            else if (!sameChoice(held, choice)) throw new Error(`'${field}' is held by the page's scope, which no choice changes`);
        }
        const kept = recordScopedWhere(this.config.scope, where);
        if (!recordScopeEmpty(this.config.scope, kept)) this.plan(kept);
        else if (recordPlanIndex(this.config.indexes, recordScopeSampled(this.config.scope, kept)) === undefined) {
            throw new Error("These choices cannot be combined; clear a field and try again");
        }
        if (state.preset.type === "some" && !this.config.presets.some(preset => preset.id === state.preset.value)) throw new Error("Unknown preset");
        this.writeState({ ...state, where });
        return null;
    }

    /**
     * Compile a supported narrowing, refusing an incompatible saved/custom state. The narrowing is planned as it is
     * given: the one `readState` answers holds the page's scope, and one a reader makes holds it where the reader put
     * it there. A narrowing whose scoped field holds no value holds no row (#1621), and its plan searches nothing.
     * @param where - The narrowing.
     * @param area - A read by area's clause, beside it (#1432).
     * @returns The plan.
     */
    plan(where: Where, area?: Area): RecordSlicePlan {
        if (recordScopeEmpty(this.config.scope, where)) return { index: this.source.defaultIndex, queries: [], empty: true };
        const plan = planRecordSlice(this.config.indexes, where, this.source.defaultIndex, area, this.printOn);
        if (plan === null) throw new Error("These choices cannot be combined; clear a field and try again");
        return plan;
    }

    /** The next valid state for one choice, the page's scope with it; shared with prospective counts. */
    proposed(field: string, choice: Choice | undefined): Where {
        this.schema(field);
        const next = recordChoiceWhere(this.config, this.readState().where, field,
            choice === undefined ? undefined : this.validate(field, choice));
        if (next === null) throw new Error("Choose the preceding fields before this field");
        this.plan(next);
        return next;
    }

    /** Apply one choice, clearing incompatible trailing clauses together. */
    choose(field: string, choice: Choice | undefined): null {
        return this.write({ ...this.readState(), where: this.proposed(field, choice), preset: none });
    }

    /** Clear the viewer's choices while preserving presentation resolution; the page's scope stays (#1621). */
    clearAll(): null { return this.write({ ...this.readState(), where: new Map(), preset: none }); }

    /** Set or clear a named narrowing; the page's scope stays beside either (#1621). */
    togglePreset(id: string): null {
        const state = this.readState();
        if (state.preset.type === "some" && state.preset.value === id) return this.clearAll();
        const preset = this.config.presets.find(value => value.id === id);
        if (preset === undefined) throw new Error("Unknown preset");
        return this.write({ ...state, where: preset.where, preset: some(id) });
    }

    /**
     * Exact count, never a partial sum while another query is pending.
     * @param where - The narrowing; the Slice's own when absent.
     * @param area - A read by area's clause, beside it (#1432).
     * @returns The count, none while pending.
     */
    count(where: Where = this.readState().where, area?: Area): option<bigint> {
        const result = this.windows.resolve(this.plan(where, area));
        return result.type === "some" ? some(result.value.total) : none;
    }

    /**
     * The rows the source holds, what a narrowed count is out of: the record's primary rows, or on a scoped source the
     * rows its page's scope holds (#1621), since every read of the source carries the scope. A viewer of a scoped page
     * is told no count of the rows beyond it.
     * @returns The count, none while pending.
     */
    total(): option<bigint> {
        return this.config.scope.size === 0 ? this.source.total("primary") : this.count(this.config.scope);
    }

    /**
     * Measure a numeric/date field using only boundary index entries. Leading
     * choices remain applied; this field's own range is ignored. Unset entries
     * and NaN are each skipped with one exact search, never by walking their rows.
     */
    domain(field: string): option<ValueTypeOf<RecordSliceDomainType>> {
        const schema = this.schema(field);
        if (schema.set || !["datetime", "integer", "float"].includes(schema.kind)) throw new Error("This field has no range");
        // A scope that holds no value holds no row, and so no extent.
        if (this.unread) return none;
        const proposal = recordChoiceWhere(this.config, this.readState().where, field,
            variant("range", { from: "", to: "" }));
        if (proposal === null) return none;
        const index = recordPlanIndex(this.config.indexes, proposal);
        if (index === undefined) return none;
        const path = recordIndexFields(index);
        const position = path.indexOf(field);
        // The choices on the index's path before the field: an entries field's picks, which weigh and narrow nothing, are on none.
        const leading = new Map([...proposal].filter(([name]) => { const at = path.indexOf(name); return at >= 0 && at < position; }));
        const bounds = this.windows.resolve(planRecordSlice([index], leading, index.name, undefined, this.printOn)!);
        if (bounds.type === "none") return none;
        const print = this.print.get(field)!;
        const extent = this.extent(bounds.value, this.indexedField(index, field, print), compareFor(schema.key), (key) => {
            const held = recordSliceHeld(schema, key);
            return held === undefined || (schema.kind === "float" && Number.isNaN(held as number));
        });
        if (extent.type === "none" || extent.value.type === "none") return none;
        return some({ from: print(extent.value.value.min), to: print(extent.value.value.max) });
    }

    /**
     * The lowest and the highest number the rows the page holds have of a
     * field: its scope's rows, whatever the viewer chooses. Two one-entry reads
     * under each of the scope's values, off the index that answers the field
     * (`recordFieldIndex`), however many rows it files; unset, NaN and infinite
     * numbers are each passed over with one search. A field the page is scoped
     * by has the scope's own values' ends, and reads nothing.
     *
     * @param field - A number field of the record's rows, whether or not the rail offers it
     * @returns Its ends, the inner none where no row holds a number of it; none while pending
     * @throws {Error} When the field holds no number, no listed index answers it, or a read fails
     */
    ends(field: string): option<option<ValueTypeOf<RecordSliceEndsType>>> {
        const schema = this.rowSchema(field);
        if (!["integer", "float"].includes(schema.kind)) throw new Error(`'${field}' holds no number, and so has no ends`);
        const compare = compareFor(schema.key);
        const own = this.scopeKeys(field);
        let extent: option<option<Extent>>;
        if (own !== undefined) {
            extent = some(extentOf(own.filter(key => !passesOver(schema, key)), compare));
        } else {
            const { runs, indexed } = this.fieldRuns(field, schema);
            extent = runs.type === "none" ? none : this.extent(runs.value, indexed, compare, key => passesOver(schema, key));
        }
        if (extent.type === "none") return none;
        if (extent.value.type === "none") return some(none);
        const numberOf = (key: unknown) => Number(recordSliceHeld(schema, key) as number | bigint);
        return some(some({ min: numberOf(extent.value.value.min), max: numberOf(extent.value.value.max) }));
    }

    /**
     * A field's first values in their own order, each once, over the rows the
     * page holds: its scope's, whatever the viewer chooses. Read off the index
     * that answers the field (`recordFieldIndex`), one entry a value and one
     * search for where the next begins, however many rows hold it; under
     * several of the scope's values every run is asked in the one request, and
     * their values put in one order. Unset, NaN and infinite numbers are each
     * passed over with one search. A field the page is scoped by has the
     * scope's own values, and reads nothing.
     *
     * @param field - A field of the record's rows, whether or not the rail offers it
     * @param count - The most values wanted
     * @returns The values, an Option's what it holds, each as its `.east` literal and its own words; none while pending
     * @throws {Error} When the field takes no exact choice, no listed index answers it, or a read fails
     */
    firstValues(field: string, count: bigint): option<ValueTypeOf<RecordSliceValueType>[]> {
        const schema = this.rowSchema(field);
        const most = Number(count);
        const print = printFor(schema.inner);
        const first = (keys: readonly unknown[]) => some([...new SortedSet(keys.filter(key => !passesOver(schema, key)), compareFor(schema.key))]
            .slice(0, most).map(key => ({ value: print(recordSliceHeld(schema, key)), label: recordSliceValueLabel(schema, key) })));
        const own = this.scopeKeys(field);
        if (own !== undefined) return first(own);
        const { runs, indexed } = this.fieldRuns(field, schema);
        if (runs.type === "none") return none;
        // Each run's own first values hold every one of the first across them.
        const walked = this.walk(runs.value, indexed, most, key => passesOver(schema, key));
        return walked.complete && this.stands(runs.value) ? first(walked.found.flat()) : none;
    }

    /** A field of the record's rows as an index keys it, whether or not the rail offers it. */
    private rowSchema(field: string): RecordSliceFieldSchema {
        const type = (this.row.fields as Record<string, EastType>)[field];
        if (type === undefined) throw new Error(`'${field}' is no field of the record's rows`);
        const schema = recordSliceFieldSchema(type, field);
        if (schema.set) throw new Error(`'${field}' is a Set, several values a row, and has neither ends nor first values`);
        return schema;
    }

    /**
     * The values of a field the page's scope says without a read: a scoped field's own, read at its type, and none of any
     * field where the scope holds no row. `undefined` for a field the record's index is read for.
     */
    private scopeKeys(field: string): unknown[] | undefined {
        if (this.unread) return [];
        const clause = this.config.scope.get(field);
        if (clause?.type !== "values") return undefined;
        const parse = this.parse.get(field)!;
        return clause.value.map((text) => {
            const read = parse(text);
            if (!read.success) throw new Error(`The page's scope of '${field}' holds a value its type does not read: ${read.error}`);
            return read.value;
        });
    }

    /** The runs of the rows the page holds in the index that answers a field, one under each of the scope's values, and how the field is read off them. */
    private fieldRuns(field: string, schema: RecordSliceFieldSchema): { runs: option<RecordSliceRuns>; indexed: IndexedField } {
        const name = this.fieldIndex(field);
        const index = this.config.indexes.find(candidate => candidate.name === name);
        if (index === undefined) {
            const scoped = [...this.config.scope.keys()];
            throw new Error(`The values of '${field}' are read off an index led by ${scoped.length === 0 ? "it" : "the page's scope, then it"} — ${recordIndexDeclaration([...scoped, field])}`);
        }
        return { runs: this.windows.resolve(planRecordSlice([index], this.base, index.name)!), indexed: this.indexedField(index, field, printFor(schema.key)) };
    }

    /** How a field is read off an index's entries: one of its leading fields, or an interval index's start. */
    private indexedField(index: Config["indexes"][number], field: string, print: (key: unknown) => string): IndexedField {
        const keyOf = (entry: RecordSliceEntry): unknown => {
            if (entry.ik.type !== index.name) throw new Error("The source returned a different ordering");
            return entry.ik.value;
        };
        if (!index.structured) return { valueOf: keyOf, alike: entry => variant("key", print(keyOf(entry))) };
        const position = index.fields.indexOf(field);
        if (position < 0) {
            // An interval's starts sit at its tree's root, `[on, 0, at]`, the unset ones with no instant (#1432).
            const printOn = printFor(recordOnTypeOf(this.indexKeys[index.name])!) as (on: unknown) => string;
            const partsOf = (entry: RecordSliceEntry) => keyOf(entry) as { readonly on: unknown; readonly at: unknown };
            return {
                valueOf: entry => partsOf(entry).at,
                alike: (entry) => { const { on, at } = partsOf(entry); return variant("fields", { values: [printOn(on), "0", print(at)], prefix: none }); },
            };
        }
        const before = index.fields.slice(0, position).map(name => [name, this.print.get(name)!] as const);
        const partsOf = (entry: RecordSliceEntry) => keyOf(entry) as Record<string, unknown>;
        return {
            valueOf: entry => partsOf(entry)[field],
            alike: (entry) => {
                const parts = partsOf(entry);
                return variant("fields", { values: [...before.map(([name, printed]) => printed(parts[name])), print(parts[field])], prefix: none });
            },
        };
    }

    /** Whether the record is still at the revision some runs were found at. */
    private stands(runs: RecordSliceRuns): boolean {
        const revision = this.source.revision();
        return revision.type === "some" && stringEqual(revision.value, runs.revision);
    }

    /**
     * The entries at some rows of an index, by their rows. One run's are the
     * one-entry pages they are, asked together; several runs' are asked in one
     * request where the binding batches its reads.
     */
    private entriesAt(runs: RecordSliceRuns, rows: readonly bigint[]): option<ReadonlyMap<bigint, RecordSliceEntry>> {
        const asked = [...new Set(rows)].sort(compareInteger);
        if (runs.runs.length > 1) {
            const read = this.windows.runEntries(runs.index, asked.map(row => ({ found: true, row, count: 1n })));
            return read.type === "none" ? none : some(new Map(asked.map((row, i) => [row, read.value[i]!] as const)));
        }
        const entries = new Map<bigint, RecordSliceEntry>();
        for (const row of asked) {
            const page = this.source.page(runs.index, row, 1n);
            if (page.type === "none") continue;
            if (page.value[0] === undefined) throw new Error("The results changed while reading the index; retry");
            entries.set(row, page.value[0]);
        }
        return entries.size === asked.length ? some(entries) : none;
    }

    /** Where the entries alike some entries, each at its row, run in an index: every search in one request. */
    private alikeAt(runs: RecordSliceRuns, indexed: IndexedField, entries: readonly { readonly row: bigint; readonly entry: RecordSliceEntry }[]): option<Range[]> {
        const found = this.windows.bounds(runs.index, entries.map(({ entry }) => indexed.alike(entry)));
        if (found.type === "some" && !entries.every(({ row }, i) => found.value[i]!.row <= row && row < found.value[i]!.row + found.value[i]!.count)) {
            throw new Error("The index's search did not find the entry it read; retry");
        }
        return found;
    }

    /**
     * The least and the greatest value some runs of an index hold of a field:
     * each run's first entry and its last, past the values passed over, each of
     * those with one search of the entries alike. Every step asks every run
     * together.
     *
     * @param runs - The runs, each in the field's order
     * @param indexed - How the field is read off an entry
     * @param compare - The field's key order
     * @param passes - Whether a value is passed over
     * @returns The two, the inner none where the runs hold none; none while pending
     */
    private extent(runs: RecordSliceRuns, indexed: IndexedField, compare: (a: unknown, b: unknown) => number, passes: (key: unknown) => boolean,
    ): option<option<Extent>> {
        // Each run's rows still to look among, from its first to the one past its last, and the ends found of it.
        const spans = runs.runs.map(run => ({ from: run.row, to: run.row + run.count, ends: new Map<"first" | "last", unknown>() }));
        for (;;) {
            const asked = spans.filter(span => span.from < span.to).flatMap(span => (["first", "last"] as const).filter(end => !span.ends.has(end))
                .map(end => ({ span, end, row: end === "first" ? span.from : span.to - 1n })));
            if (asked.length === 0) break;
            const read = this.entriesAt(runs, asked.map(({ row }) => row));
            if (read.type === "none") return none;
            const passed: { span: (typeof spans)[number]; end: "first" | "last"; row: bigint; entry: RecordSliceEntry }[] = [];
            for (const { span, end, row } of asked) {
                const entry = read.value.get(row)!;
                const key = indexed.valueOf(entry);
                if (passes(key)) passed.push({ span, end, row, entry });
                else span.ends.set(end, key);
            }
            const alike = this.alikeAt(runs, indexed, passed);
            if (alike.type === "none") return none;
            for (const [i, { span, end }] of passed.entries()) {
                if (end === "first") span.from = alike.value[i]!.row + alike.value[i]!.count;
                else span.to = alike.value[i]!.row;
            }
        }
        return this.stands(runs) ? some(extentOf(spans.flatMap(span => [...span.ends.values()]), compare)) : none;
    }

    /**
     * The distinct values some runs of an index hold of a field, each run's in
     * its order: an entry read a value, then one search for where the next
     * begins. Every step asks every run together.
     *
     * @param runs - The runs, each in the field's order
     * @param indexed - How the field is read off an entry
     * @param most - The most values wanted of a run
     * @param passes - Whether a value is passed over, counting for nothing
     * @returns Each run's values, and whether they are all found: until then, those found so far
     */
    private walk(runs: RecordSliceRuns, indexed: IndexedField, most: number, passes: (key: unknown) => boolean): { found: unknown[][]; complete: boolean } {
        const walks = runs.runs.map(run => ({ at: run.row, end: run.row + run.count, found: [] as unknown[] }));
        const answer = (complete: boolean) => ({ found: walks.map(walk => walk.found), complete });
        const open = () => walks.filter(walk => walk.at < walk.end && walk.found.length < most);
        for (let asked = open(); asked.length > 0; asked = open()) {
            const read = this.entriesAt(runs, asked.map(walk => walk.at));
            if (read.type === "none") return answer(false);
            for (const walk of asked) {
                const key = indexed.valueOf(read.value.get(walk.at)!);
                if (!passes(key)) walk.found.push(key);
            }
            const onward = open();
            const alike = this.alikeAt(runs, indexed, onward.map(walk => ({ row: walk.at, entry: read.value.get(walk.at)! })));
            if (alike.type === "none") return answer(false);
            for (const [i, walk] of onward.entries()) walk.at = alike.value[i]!.row + alike.value[i]!.count;
        }
        return answer(true);
    }

    /** Confirm a saved entry without confusing a filtered-out row with a deletion. */
    readEntry(id: string): option<option<Uint8Array>> {
        const { text, key } = this.identity(id);
        return this.entryAt(text, key);
    }

    /**
     * Confirm several saved entries in one read (#1596), each as
     * {@link RecordSliceController.readEntry} answers it — its row as the read
     * decoded it, never encoded again — without confusing a filtered-out row
     * with a deletion.
     *
     * @param ids - The entries' primary identities
     * @returns Each entry's row, a value of the record's row type, `none` for one the record does not hold, by identity;
     *   none while the read is pending; `undefined` for a binding that does not batch its reads, whose entries are read
     *   one at a time
     */
    readEntries(ids: readonly string[]): option<ReadonlyMap<string, option<unknown>>> | undefined {
        if (this.source.rowsAll === undefined) return undefined;
        const read = this.rows(ids.map(id => this.identity(id).key));
        if (read.type === "none") return none;
        return some(new Map(ids.map((id, i) => [id, read.value[i]!] as const)));
    }

    /**
     * One entry of the record by its key, read at one revision: its key sought,
     * then a one-row page at its row.
     *
     * @param text - The key's `.east` text, as a search names it
     * @param key - The key, an East value of the record's key type
     * @returns Its row as bytes, `none` for a key the record does not hold; none while either read is pending
     * @throws {Error} When the row found is another key's: the record changed between the two reads
     */
    private entryAt(text: string, key: unknown): option<option<Uint8Array>> {
        const revision = this.source.revision();
        if (revision.type === "none") return none;
        const found = this.source.seek("primary", variant("key", text));
        if (found.type === "none") return none;
        let result: option<Uint8Array> = none;
        if (found.value.found) {
            const page = this.source.page("primary", found.value.row, 1n);
            if (page.type === "none") return none;
            const entry = page.value[0];
            if (entry === undefined || entry.row?.type !== "some" || compareFor(this.primaryKey)(entry.key, key) !== 0) {
                throw new Error("The record changed while confirming the edit; retry");
            }
            result = some(this.encodeRow(entry.row.value));
        }
        const current = this.source.revision();
        return current.type === "some" && current.value === revision.value ? some(result) : none;
    }

    /**
     * The rows the record holds under several of its own keys, at its current
     * revision (#1039): in one request when the binding batches its reads, else
     * each read by its key, all started together — what a reader asks of rows
     * it names by key and has not read, as the Plan does of the events a link
     * names and those drafted outside the cells it draws.
     *
     * @param keys - The keys, East values of the record's key type
     * @returns Each key's row, `none` for a key the record does not hold, in order; none while any read is pending
     */
    rows(keys: readonly unknown[]): option<option<unknown>[]> {
        const revision = this.source.revision();
        if (revision.type === "none") return none;
        if (keys.length === 0) return some([]);
        let read: option<option<unknown>[]>;
        if (this.source.rowsAll !== undefined) {
            read = this.source.rowsAll(keys);
        } else {
            const rows: option<unknown>[] = [];
            let pending = false;
            for (const key of keys) {
                const entry = this.entryAt(this.printKey(key), key);
                if (entry.type === "none") pending = true;
                else rows.push(entry.value.type === "some" ? some(this.decodeRow(entry.value.value)) : none);
            }
            read = pending ? none : some(rows);
        }
        if (read.type === "some" && read.value.length !== keys.length) throw new Error("The record answered a different number of rows than it was asked");
        const current = this.source.revision();
        return read.type === "some" && current.type === "some" && current.value === revision.value ? read : none;
    }

    /**
     * Exact membership of one primary identity, independent of loaded pages.
     * Reads that row once, then seeks its maintained keys against the selected
     * server bounds. Interval fan-out and Set indexes keep primary identity;
     * no predicate is evaluated over the row or a fetched run.
     */
    contains(where: Where, id: string): option<boolean> {
        return this.membership(where, id, () => this.readEntry(id));
    }

    /**
     * Exact membership of an entry whose row the caller holds at the record's
     * current revision — a Save's: the row its request began from, or the one
     * its confirmation read back — its maintained keys sought against the
     * selected server bounds, as {@link RecordSliceController.contains} seeks
     * them, without reading the row again.
     *
     * @param where - The narrowing
     * @param id - The entry's primary identity
     * @param row - Its row as the record holds it now: beast2 of the record's row type
     * @returns Whether the narrowing holds it; none while its bounds or a seek are pending
     */
    containsRow(where: Where, id: string, row: Uint8Array): option<boolean> {
        return this.membership(where, id, () => some(some(row)));
    }

    /**
     * Exact membership of several entries in one read (#1596): the rows the
     * caller does not hold read by their keys in one request, and every row's
     * maintained keys asked of the narrowing's runs in one more, as
     * {@link RecordSliceController.within} asks them — what a Save's view check
     * asks of every entry it wrote, however many, and however many different
     * index keys they have. An entry the record does not hold is outside it.
     *
     * @param where - The narrowing
     * @param ids - The entries' primary identities: the same array while the question stands, so each row is read and its entries made once
     * @param held - The rows the caller holds at the record's current revision, each beast2 of the record's row type, by identity
     * @returns Whether the narrowing holds each, by identity; none while a read is pending; `undefined` for a binding that
     *   does not batch its reads, whose entries are asked one at a time ({@link RecordSliceController.containsRow})
     */
    containsAll(where: Where, ids: readonly string[], held: ReadonlyMap<string, Uint8Array> | undefined): option<ReadonlyMap<string, boolean>> | undefined {
        if (this.source.withinAll === undefined || this.source.rowsAll === undefined) return undefined;
        if (ids.length === 0) return some(new Map());
        const plan = this.plan(where);
        // A narrowing that holds no row holds none of these.
        if (plan.empty === true) return some(new Map(ids.map(id => [id, false] as const)));
        // The runs and the rows are asked in the one pass, never one after the other.
        const runs = this.windows.resolve(plan);
        const asked = this.rowsAsked(plan.index, ids, held);
        if (runs.type === "none" || asked.type === "none") return none;
        if (!stringEqual(asked.value.revision, runs.value.revision)) return none;
        const answers = new Map<string, boolean>(asked.value.absent.map(id => [id, false] as const));
        if (plan.index === "primary" || plan.queries.length === 0) {
            for (const id of asked.value.present) answers.set(id, true);
            return some(answers);
        }
        const inside = this.held(plan, asked.value.entries, asked.value.present.length);
        if (inside.type === "none") return none;
        asked.value.present.forEach((id, i) => answers.set(id, inside.value[i]!));
        return some(answers);
    }

    /** Some entries' rows and maintained entries of an index, at the record's current revision: made once, by the identities asked. */
    private rowsAsked(index: string, ids: readonly string[], held: ReadonlyMap<string, Uint8Array> | undefined): option<AskedRows> {
        const revision = this.source.revision();
        if (revision.type === "none") return none;
        let byIndex = this.askedRows.get(ids);
        const known = byIndex?.get(index);
        if (known !== undefined && stringEqual(known.revision, revision.value) && Object.is(known.held, held)) return some(known);
        const unheld = ids.filter(id => held?.has(id) !== true);
        const read = this.rows(unheld.map(id => this.identity(id).key));
        if (read.type === "none") return none;
        const current = this.source.revision();
        if (current.type === "none" || !stringEqual(current.value, revision.value)) return none;
        const stored = new Map(unheld.map((id, i) => [id, read.value[i]!] as const));
        const present: string[] = [];
        const absent: string[] = [];
        const rows: { key: unknown; row: unknown }[] = [];
        for (const id of ids) {
            const bytes = held?.get(id);
            const row = bytes !== undefined ? some(this.decodeRow(bytes)) : stored.get(id)!;
            if (row.type === "none") { absent.push(id); continue; }
            present.push(id);
            rows.push({ key: this.identity(id).key, row: row.value });
        }
        const made: AskedRows = { revision: revision.value, index, held, present, absent, entries: index === "primary" ? { entries: [], owners: [] } : this.entriesOf(index, rows) };
        if (byIndex === undefined) {
            byIndex = new Map();
            this.askedRows.set(ids, byIndex);
        } else {
            // Drop stale entries from earlier revisions for this array.
            for (const [k, entry] of byIndex) if (!stringEqual(entry.revision, revision.value)) byIndex.delete(k);
        }
        byIndex.set(index, made);
        return some(made);
    }

    /** An entry's membership, its row read or held: the row read once, its maintained keys sought. */
    private membership(where: Where, id: string, readRow: () => option<option<Uint8Array>>): option<boolean> {
        const plan = this.plan(where);
        // A narrowing that holds no row holds no entry, whatever the record holds.
        if (plan.empty === true) return some(false);
        const runs = this.windows.resolve(plan);
        const row = readRow();
        if (runs.type === "none" || row.type === "none") return none;
        const current = this.source.revision();
        if (current.type === "none" || current.value !== runs.value.revision) return none;
        if (row.value.type === "none") return some(false);
        if (plan.index === "primary") return some(true);
        const keys = this.source.entryKeys(plan.index, this.identity(id).key, this.decodeRow(row.value.value));
        let pending = false;
        let included = false;
        for (const key of keys) {
            const found = this.windows.seek(plan, variant("key", key));
            if (found.type === "none") pending = true;
            else included ||= found.value.found;
        }
        const revision = this.source.revision();
        if (revision.type === "none" || revision.value !== runs.value.revision || (pending && !included)) return none;
        return some(included);
    }

    /**
     * Where a narrowing's rows sit in the record (#1349): how many of them each
     * record segment holds, read from the index alone, as far as they are
     * placed. With no narrowing every row is the record's own, and there is
     * nothing to place. A narrowing that holds no row (#1621) places none.
     *
     * @param where - The narrowing; the one the Slice holds when absent
     * @returns The placement so far, or none while the narrowing's bounds or its first window are pending
     * @throws {Error} With no narrowing, or when the binding reads no placements
     */
    place(where: Where = this.readState().where): option<RecordSlicePlacement> {
        const plan = this.plan(where);
        if (plan.queries.length === 0 && plan.empty !== true) throw new Error("A placement places a narrowing's rows, and nothing narrows this record");
        return this.windows.place(plan);
    }

    /**
     * Which of some rows a narrowing holds (#1349), each row's maintained entry
     * keys asked of the narrowing's runs in one read: the server decides by the
     * runs, and no predicate runs over a row here. A row is held when any of its
     * entries is, as {@link RecordSliceController.contains} decides it one row at a time.
     *
     * @param where - The narrowing
     * @param rows - The rows asked of, each its primary key and its row as the record holds them at its current revision
     * @returns Whether the narrowing holds each row, in order; none while its bounds or the read are pending
     * @throws {Error} When the binding reads no memberships
     */
    within(where: Where, rows: readonly { key: unknown; row: unknown }[]): option<boolean[]> {
        const plan = this.plan(where);
        // A narrowing that holds no row holds none of these; no narrowing holds every row.
        if (plan.empty === true) return some(rows.map(() => false));
        if (plan.queries.length === 0) return some(rows.map(() => true));
        return this.held(plan, this.entriesOf(plan.index, rows), rows.length);
    }

    /**
     * Where a row stands among a narrowing's rows, in their order (#1513): its
     * maintained keys sought in the narrowing, the first that holds it; where
     * several rows share that key — every row of a status, under a status's
     * narrowing — the run's rows, which an index keeps in their primary keys'
     * order, read a row at a time by halves. What a reader that pages the
     * narrowing's rows goes to a row by, where a row's place in the record says
     * nothing of its place there.
     *
     * @param where - The narrowing
     * @param key - The row's primary key, an East value of the record's key type
     * @param row - The row, as the record holds it at its current revision
     * @returns Its place, `null` where the narrowing does not hold it; none while a read is pending
     * @throws {Error} When the rows read run out inside the run: the record changed between the reads
     */
    position(where: Where, key: unknown, row: unknown): option<bigint | null> {
        const plan = this.plan(where);
        // A narrowing that holds no row holds this one nowhere.
        if (plan.empty === true) return some(null);
        const resolved = this.windows.resolve(plan);
        if (resolved.type === "none") return none;
        const revision = resolved.value.revision;
        const keys = plan.index === "primary" ? [this.printKey(key)] : this.source.entryKeys(plan.index, key, row);
        const matched: { row: bigint; count: bigint }[] = [];
        let pending = false;
        for (const ik of keys) {
            const found = this.windows.seek(plan, variant("key", ik));
            if (found.type === "none") pending = true;
            else if (found.value.found && found.value.count > 0n) matched.push(found.value);
        }
        const afterSeek = this.source.revision();
        if (pending || afterSeek.type === "none" || !stringEqual(afterSeek.value, revision)) return none;
        if (matched.length === 0) return some(null);
        matched.sort((a, b) => (a.row < b.row ? -1 : a.row > b.row ? 1 : 0));
        const compare = compareFor(this.primaryKey);
        for (let i = 0; i < matched.length; i++) {
            const run = matched[i]!;
            if (i > 0 && run.row === matched[i - 1]!.row && run.count === matched[i - 1]!.count) continue;
            let low = run.row;
            let high = run.row + run.count - 1n;
            while (low <= high) {
                const middle = (low + high) / 2n;
                const page = this.windows.page(plan, middle, 1n);
                const current = this.source.revision();
                if (page.type === "none" || current.type === "none" || !stringEqual(current.value, revision)) return none;
                const entry = page.value[0];
                if (entry === undefined) throw new Error("The results changed while finding the row; retry");
                const order = compare(entry.key, key);
                if (order === 0) return some(middle);
                if (order < 0) low = middle + 1n;
                else high = middle - 1n;
            }
        }
        return some(null);
    }

    /**
     * The index a scoped source's rows are read in their keys' order through (#1621): the one on exactly the scope's
     * fields ({@link recordScopeSearchIndex}), which the record Slice's bind requires of a scoped source.
     * @returns The index; `undefined` on a page with no scope
     * @throws {Error} When the source lists none, naming the one to declare
     */
    private scopeIndex(): Config["indexes"][number] | undefined {
        const scoped = [...this.config.scope.keys()];
        if (scoped.length === 0) return undefined;
        const index = recordScopeSearchIndex(this.config.indexes, scoped);
        if (index === undefined) {
            throw new Error(`Search Records finds a row among the page's scope by its key, through an index on exactly the scope's fields — ${recordIndexDeclaration(scoped)}`);
        }
        return index;
    }

    /**
     * The plan the rows a page holds of its source are read by (#1621): with no scope, the record's own, in its order;
     * on a scoped page, the scope's, through the index on exactly its fields, so they run in their keys' order under
     * each of the scope's values — the order its Search Records seeks them in.
     */
    private basePlan(): RecordSlicePlan {
        if (this.basePlanned !== undefined) return this.basePlanned;
        const index = this.scopeIndex();
        const plan = index === undefined ? this.plan(new Map())
            : this.unread ? { index: index.name, queries: [], empty: true as const }
                : planRecordSlice([index], this.base, this.source.defaultIndex, undefined, this.printOn)!;
        this.basePlanned = plan;
        return plan;
    }

    /**
     * A window of the rows a page holds of its source, in their order (#1621): the record's own, with no scope; the
     * scope's, in their keys' order under each of its values. What a builder's Search Records lists its matches from,
     * by the places {@link keySearch} gives them.
     * @param offset - The window's first row, among the page's rows
     * @param limit - How many rows it holds at most
     * @returns The window's entries, in order; none while pending
     */
    basePage(offset: bigint, limit: bigint): option<RecordSliceEntry[]> {
        return this.windows.page(this.basePlan(), offset, limit);
    }

    /**
     * Which of the rows a page holds of its source `[offset, offset + limit)`, in their order, a narrowing holds
     * (#1621): {@link withinAt} over those rows — the scope's, on a scoped page — rather than the record's own.
     * @param where - The narrowing
     * @param offset - The first row, among the page's rows
     * @param limit - How many rows
     * @returns Whether the narrowing holds each row read, in order; none while the rows or the read are pending
     * @throws {Error} When the binding reads the rows without joining them, or reads no memberships
     */
    baseWithinAt(where: Where, offset: bigint, limit: bigint): option<boolean[]> {
        return this.withinOver(this.basePlan(), where, offset, limit);
    }

    /**
     * Where a narrowing's rows sit among the rows a page holds of its source (#1621), as far as they are placed: what a
     * reader that lays them out among the page's rows reads — the Sheet's lens — as {@link place} places them in the
     * record. With no scope the page's rows are the record's own, and this is {@link place}. On a scoped page they run
     * value by value of the scope, each value's in their keys' order, which is the record's: each value's rows are
     * placed in the record, and the narrowing's rows of that value beside them, so each record segment that holds some
     * of the narrowing's is one stretch of the page's rows — the value's rows it holds, after those the segments before
     * it hold. A value's stretches are given once its own rows are all placed; until then its matches are unplaced.
     *
     * @param where - The narrowing, the page's scope with it; the one the Slice holds when absent
     * @returns The placement so far, its segments and its row count the page's rows'; none while a read is pending
     * @throws {Error} When nothing but the page's scope narrows its rows, or the binding reads no placements
     */
    basePlace(where: Where = this.readState().where): option<RecordSlicePlacement> {
        const index = this.scopeIndex();
        if (index === undefined) return this.place(where);
        const choices = recordChoicesOf(this.config.scope, where);
        if (choices.size === 0) throw new Error("A placement places a narrowing's rows among the page's, and nothing but the page's scope narrows them");
        const base = this.basePlan();
        // A scope that holds no value holds no row of the page's to place a narrowing's among.
        if (base.empty === true) return some({ segments: [], placed: 0n, total: 0n, records: 0n, complete: true });
        const runs = this.windows.resolve(base);
        if (runs.type === "none") return none;
        const { blocks, pending: unbound } = this.scopeBlocks(index, runs.value.runs);
        const segments: RecordSlicePlacedSegment[] = [];
        let pending = unbound;
        let complete = true;
        let placed = 0n;
        let total = 0n;
        for (const block of blocks) {
            const own = this.windows.place(block.plan);
            const chosen = this.place(recordScopedWhere(block.where, choices));
            if (own.type === "none" || chosen.type === "none") { pending = true; continue; }
            total += chosen.value.total;
            // Where the value's stretches start is the rows of it each record segment before them holds: all of them placed.
            if (!own.value.complete) { complete = false; continue; }
            complete &&= chosen.value.complete;
            placed += chosen.value.placed;
            const matches = new Map(chosen.value.segments.map((segment) => [segment.offset, segment.rows] as const));
            let at = block.offset;
            for (const segment of own.value.segments) {
                const rows = matches.get(segment.offset) ?? 0n;
                if (rows > 0n) segments.push({ offset: at, count: segment.rows, rows });
                at += segment.rows;
            }
        }
        if (pending) return none;
        const current = this.source.revision();
        if (current.type === "none" || !stringEqual(current.value, runs.value.revision)) return none;
        segments.sort((a, b) => (a.offset < b.offset ? -1 : a.offset > b.offset ? 1 : 0));
        return some({ segments, placed, total, records: runs.value.total, complete });
    }

    /**
     * Where a key query over the record's primary key lands among the rows a page holds of its source (#1621): what
     * each builder's Search Records seeks. With no scope, in the record's own order: a block a run the one search of a
     * paged source finds ({@link seekKeyRuns}). On a scoped page, among the scope's rows ({@link basePage}): through the index on exactly
     * the scope's fields, the query restated as one range of the primary key's leaves ({@link keyQueryRange}) after
     * the literals of each of the scope's values — one block a value that holds a match, each placed after the rows
     * of the values before it. A scope's field is one a narrowing chooses (a primitive, a variant of unit cases, or
     * an Option of one, held whole or in a Set), so each of its values is one leaf of the index's key.
     * @param query - The key query, as a Search Records box makes it: over the record's primary key
     * @returns Each block of matches, in the page's rows' order; none while a read is pending
     * @throws {Error} When the source lists no index on exactly its scope's fields, or the query's leading parts are
     *   exact and East writes no value after the last of them, naming the part ({@link keyQueryRange})
     */
    keySearch(query: DatasetKeyQuery): option<Range[]> {
        const primaryTypeValue = toEastTypeValue(this.primaryKey);
        const index = this.scopeIndex();
        if (index === undefined) {
            const plan = this.plan(new Map());
            // A covering-only binding's defaultIndex is a secondary index ordered by `ik`,
            // not by `this.primaryKey`: primary-key queries cannot be posed against it.
            if (plan.index !== "primary") return some([]);
            const found = seekKeyRuns(primaryTypeValue, query, { seek: asked => this.windows.seek(plan, asked), revision: () => this.source.revision() });
            return found.type === "none" ? none : some(found.value.runs.map(run => ({ found: true, ...run })));
        }
        const base = this.basePlan();
        if (base.empty === true) return some([]);
        const runs = this.windows.resolve(base);
        if (runs.type === "none") return none;
        const ranges = keyQueryRanges(primaryTypeValue, query);
        if (ranges === null) return some([]);
        const { blocks: values, pending: unbound } = this.scopeBlocks(index, runs.value.runs);
        const blocks: Range[] = [];
        let pending = unbound;
        for (const value of values) {
            for (const range of ranges) {
                // Sought among the value's own rows: a range open at its end is held to them.
                const to = range.to === undefined ? [] : [...value.values, ...range.to];
                const found = this.windows.seek(value.plan, variant("range", { from: [...value.values, ...range.from], to }));
                if (found.type === "none") { pending = true; continue; }
                let at = found.value;
                if (range.exact !== undefined && at.count > 0n) {
                    // A key with no value after it to write: the first row at or past it is it, or no row is.
                    const first = this.windows.page(value.plan, at.row, 1n);
                    if (first.type === "none") { pending = true; continue; }
                    const entry = first.value[0];
                    at = entry !== undefined && equalFor(this.primaryKey)(entry.key, range.exact) ? { found: true, row: at.row, count: 1n } : { found: false, row: at.row, count: 0n };
                }
                if (at.count === 0n) continue;
                blocks.push({ found: true, row: value.offset + at.row, count: at.count });
            }
        }
        if (pending) return none;
        const current = this.source.revision();
        if (current.type === "none" || !stringEqual(current.value, runs.value.revision)) return none;
        blocks.sort((a, b) => compareInteger(a.row, b.row));
        return some(blocks);
    }

    /**
     * Each of the scope's values that holds rows, as the page's rows hold them (#1621): its rows read alone, through the
     * index on exactly the scope's fields, and placed after the rows of every value before it in the index's order.
     * What {@link keySearch} seeks within and {@link basePlace} places by.
     * @param index - The index on exactly the scope's fields
     * @param runs - The page's rows' runs of that index: one a value that holds rows
     * @returns The values whose bounds have landed, and whether any value's are still pending
     */
    private scopeBlocks(index: Config["indexes"][number], runs: readonly Range[]): { blocks: ScopeBlock[]; pending: boolean } {
        const blocks: ScopeBlock[] = [];
        let pending = false;
        for (const values of this.scopeValues(index)) {
            const where: Where = new Map(index.fields.map((field, i) => [field, variant("values", [values[i]!])] as const));
            const plan = planRecordSlice([index], where, this.source.defaultIndex, undefined, this.printOn)!;
            const own = this.windows.resolve(plan);
            if (own.type === "none") { pending = true; continue; }
            const run = own.value.runs[0];
            if (run === undefined) continue;
            let offset = 0n;
            for (const other of runs) if (other.row < run.row) offset += other.count;
            blocks.push({ values, where, plan, offset });
        }
        return { blocks, pending };
    }

    /** Each of the scope's values, as the index on exactly its fields keys a run of it: its fields' literals, in their order. */
    private scopeValues(index: Config["indexes"][number]): string[][] {
        let combinations: string[][] = [[]];
        for (const field of index.fields) {
            const clause = this.config.scope.get(field);
            // The scope's rows are planned before they are read value by value (`basePlan`), which refuses more of them.
            const extended = recordPrefixesExtended(combinations, clause?.type === "values" ? clause.value : []);
            if (extended === undefined) throw new Error(RECORD_SLICE_RUNS_REFUSAL);
            combinations = extended;
        }
        return combinations;
    }

    /**
     * Some rows' maintained entries of an index, each beside the row it is one of: each row's keys, as the binding
     * maintains them — an East function of the row, evaluated row by row.
     */
    private entriesOf(index: string, rows: readonly { key: unknown; row: unknown }[]): RowEntries {
        const entries: RecordSliceEntryKey[] = [];
        const owners: number[] = [];
        for (const [i, { key, row }] of rows.entries()) {
            for (const ik of this.source.entryKeys(index, key, row)) {
                entries.push({ ik, key });
                owners.push(i);
            }
        }
        return { entries, owners };
    }

    /** Which of `count` rows a narrowing holds, their entries asked of its runs: a row is held when any of its entries is. */
    private held(plan: RecordSlicePlan, asked: RowEntries, count: number): option<boolean[]> {
        const answers = this.windows.within(plan, asked.entries);
        if (answers.type === "none") return none;
        const held: boolean[] = new Array<boolean>(count).fill(false);
        for (const [j, inside] of answers.value.entries()) if (inside) held[asked.owners[j]!] = true;
        return some(held);
    }

    /**
     * Which of the record's own rows `[offset, offset + limit)`, in its order,
     * a narrowing holds (#1349): those rows read from the record's own pages —
     * the very window a view over the record reads them in, so a view that
     * draws them asks for nothing more — and their maintained keys asked of the
     * narrowing's runs, as {@link RecordSliceController.within} asks them.
     *
     * @param where - The narrowing
     * @param offset - The first row, in the record's order
     * @param limit - How many rows: a page's, at most 2,048 of them read
     * @returns Whether the narrowing holds each row read, in order; none while the rows or the read are pending
     * @throws {Error} When the binding reads its own rows without joining them, or reads no memberships
     */
    withinAt(where: Where, offset: bigint, limit: bigint): option<boolean[]> {
        return this.withinOver(this.plan(new Map()), where, offset, limit);
    }

    /**
     * {@link withinAt} over the rows a plan reads, `[offset, offset + limit)` in its order: the record's own, or the rows a
     * page holds of its source ({@link baseWithinAt}).
     */
    private withinOver(rows: RecordSlicePlan, where: Where, offset: bigint, limit: bigint): option<boolean[]> {
        const page = this.windows.page(rows, offset, limit);
        if (page.type === "none") return none;
        const plan = this.plan(where);
        // A narrowing that holds no row holds none of these; no narrowing holds every row.
        if (plan.empty === true) return some(page.value.map(() => false));
        if (plan.queries.length === 0) return some(page.value.map(() => true));
        // The page's entries are made once, by the page read and the index: a membership asked again — every
        // evaluation that reads it while its answer is in flight — evaluates no row's maintained keys again.
        let byIndex = this.pageEntries.get(page.value);
        if (byIndex === undefined) {
            byIndex = new Map();
            this.pageEntries.set(page.value, byIndex);
        }
        let asked = byIndex.get(plan.index);
        if (asked === undefined) {
            asked = this.entriesOf(plan.index, page.value.map((entry) => {
                if (entry.row?.type !== "some") throw new Error("Asking which of a record's own rows a narrowing holds reads them with their rows: bind the record with its rows joined");
                return { key: entry.key, row: entry.row.value };
            }));
            byIndex.set(plan.index, asked);
        }
        return this.held(plan, asked, page.value.length);
    }

    /** Labels a typical exact choice would replace, for advance explanation. */
    replaces(field: string): string[] {
        const state = this.readState();
        const where = recordChoiceWhere(this.config, state.where, field, variant("values", [""]));
        if (where === null) return [];
        return this.config.fields.filter(value => state.where.has(value.fieldId) && !where.has(value.fieldId)).map(value => value.label);
    }

    /**
     * A value's own count under the other fields' choices — the rows the
     * narrowing holds with that value alone chosen for its field, as a faceted
     * search counts (#1393, ruled 23 Oct 2026) — and whether it is chosen; or
     * why the narrowing cannot take it. A key of an entries field counts the
     * rows holding it, whatever else is chosen ({@link holding}).
     */
    private counted(field: string, value: string, label: string): Count {
        const selected = this.readState().where.get(field);
        const base = { value, label, selected: selected?.type === "values" && selected.value.includes(value) };
        try {
            const count = this.weighing.has(field) ? this.holding(field, value) : this.count(this.proposed(field, variant("values", [value])));
            return { ...base, count, error: none };
        } catch (error) {
            return { ...base, count: none, error: some(error instanceof Error ? error.message : "Could not load the count") };
        }
    }

    /**
     * How many rows hold one key of an entries field (#1522): the key's range
     * of the entries index, which files each row's entry under it once, read
     * from the index alone. Its picks weigh the rows and narrow none, so the
     * count is the record's, whatever else is chosen.
     *
     * @param field - The entries field
     * @param value - The key, as a `.east` literal of the Dict's key type
     * @returns The count; none while its search is pending
     */
    private holding(field: string, value: string): option<bigint> {
        const index = this.config.indexes.find(candidate => candidate.entries && candidate.fields[0] === field);
        if (index === undefined) throw new Error(`No entries index files '${field}'`);
        const result = this.windows.resolve({ index: index.name, queries: [variant("key", value)] });
        return result.type === "some" ? some(result.value.total) : none;
    }

    /**
     * Known choices, each with its own exact count under the other fields'
     * choices, the chosen marked — never what a click on it would show; one
     * failure does not hide others.
     */
    values(field: string): Count[] {
        this.schema(field);
        return this.config.fields.find(value => value.fieldId === field)!.values.map(value => this.counted(field, value.value, value.label));
    }

    /**
     * Find up to eight distinct String values by jumping over each value's exact
     * bounds. At most one entry is read for a visited value, even if that value
     * appears millions of times. Set searches only suggest exact membership;
     * they never turn their potentially duplicated prefix ranges into rows.
     */
    suggest(field: string, text: string): option<Count[]> {
        const schema = this.schema(field);
        if (schema.kind !== "string" || this.weighing.has(field)) throw new Error("This field does not support text search");
        const exact = this.print.get(field)!(schema.optional ? some(text) : text);
        const proposal = this.proposed(field, variant("values", [exact]));
        // A scope that holds no value holds no row, and so no value to suggest.
        if (this.unread) return some([]);
        // The values found are the page's (#1621): the search reads an index that takes every scoped field before the field.
        const scoped = [...this.config.scope.keys()];
        const led = this.config.indexes.filter(candidate => scoped.every((name) => {
            const at = candidate.fields.indexOf(name);
            return at >= 0 && at < candidate.fields.indexOf(field);
        }));
        // A prefix searches a plain index's key, where one takes the field; else a generated one's, whose leading
        // values are its key's `on` (#1432).
        const index = recordPlanIndex(led.filter(candidate => !recordIndexGenerated(candidate)), proposal);
        if (index === undefined) {
            const generated = recordPlanIndex(led, proposal);
            if (generated === undefined || !generated.fields.includes(field)) {
                throw new Error(`Searching '${field}' reads an index led by ${scoped.length === 0 ? "it" : "the page's scope, then it"} — ${recordIndexDeclaration([...scoped, field])}`);
            }
            return this.suggestOn(generated, field, text, proposal, schema.optional);
        }
        const position = index.fields.indexOf(field);
        // The choices on the index's path before the field: an entries field's picks, which weigh and narrow nothing, are on none.
        const leading = new Map([...proposal].filter(([name]) => { const at = index.fields.indexOf(name); return at >= 0 && at < position; }));
        leading.set(field, variant("prefix", text));
        // Suggestion bounds may include fan-out entries; each displayed value
        // gets its count from a separately validated exact-membership path.
        const searchPlan = planRecordSlice([{ ...index, sets: new Set(), interval: none, area: none }], leading, this.source.defaultIndex)!;
        const ranges = this.windows.resolve(searchPlan);
        if (ranges.type === "none") return none;
        const print = this.print.get(field)!;
        const indexed = this.indexedField(index, field, print);
        const values: Count[] = [];
        const seen = new Set<string>();
        for (const run of ranges.value.runs) {
            if (values.length === 8) break;
            const walked = this.walk({ ...ranges.value, runs: [run] }, indexed, 8 - values.length, key => seen.has(print(key)));
            // Each value's count is asked as it is found, whatever is still to find.
            for (const key of walked.found[0]!) {
                const literal = print(key);
                seen.add(literal);
                values.push(this.counted(field, literal, recordSliceValueLabel(schema, key)));
            }
            if (!walked.complete) return none;
        }
        return this.stands(ranges.value) ? some(values) : none;
    }

    /**
     * {@link suggest} through a generated index (#1432), whose key nests the row's leading fields under `on`: the
     * values starting with the text are read from where the leading fields chosen before the field and the text bound
     * its flattened key — one run for each combination of their values — an entry a value, each value's own run passed
     * over by its bounds, from it to the String just after it, `value + "\u0000"`, which no other value lies between.
     * A run ends at the first entry whose leading values, or whose field, no longer match.
     */
    private suggestOn(index: Config["indexes"][number], field: string, text: string, proposal: Where, optional: boolean): option<Count[]> {
        const revision = this.source.revision();
        if (revision.type === "none") return none;
        const print = this.print.get(field)!;
        const before = index.fields.slice(0, index.fields.indexOf(field));
        let combinations: string[][] = [[]];
        for (const name of before) {
            const choice = proposal.get(name);
            if (choice?.type !== "values") throw new Error(`Searching '${field}' through '${index.name}' needs an exact choice of '${name}' first`);
            const extended = recordPrefixesExtended(combinations, [...new Set(choice.value)]);
            if (extended === undefined) throw new Error(RECORD_SLICE_RUNS_REFUSAL);
            combinations = extended;
        }
        const values: Count[] = [];
        const seen = new Set<string>();
        for (const leading of combinations) {
            const first = this.source.seek(index.name, variant("range", { from: [...leading, print(optional ? some(text) : text)], to: [] }));
            if (first.type === "none") return none;
            let offset = first.value.row;
            const end = first.value.row + first.value.count;
            while (offset < end && values.length < 8) {
                const page = this.source.page(index.name, offset, 1n);
                if (page.type === "none") return none;
                const entry = page.value[0];
                if (entry === undefined) throw new Error("The results changed while searching; retry");
                if (entry.ik.type !== index.name) throw new Error("The source returned a different ordering");
                const on = (entry.ik.value as Record<string, unknown>).on as Record<string, unknown>;
                if (before.some((name, at) => this.print.get(name)!(on[name]) !== leading[at])) break;
                const found = optional ? on[field] as option<string> : some(on[field] as string);
                if (found.type === "none" || !found.value.startsWith(text)) break;
                const literal = print(on[field]);
                if (!seen.has(literal)) {
                    seen.add(literal);
                    values.push(this.counted(field, literal, found.value));
                }
                const after = found.value + "\u0000";
                const own = this.source.seek(index.name, variant("range", { from: [...leading, literal], to: [...leading, print(optional ? some(after) : after)] }));
                if (own.type === "none") return none;
                const next = own.value.row + own.value.count;
                if (next <= offset) throw new Error("Search did not advance; retry");
                offset = next;
            }
            if (values.length === 8) break;
        }
        const current = this.source.revision();
        if (current.type === "none" || current.value !== revision.value) return none;
        return some(values);
    }

    /**
     * The plain fan-out index that answers a base-scoped prefix search over a Set
     * String field (#1904): led by every scoped field of the page before `field`,
     * with `field` as its final field so `SetType` guarantees each `(value, key)`
     * pair is unique across the prefix range. Returns `undefined` when no such
     * index exists, or when the field is not an unscoped, non-weighing Set String.
     */
    private setPrefixIndex(field: string): Config["indexes"][number] | undefined {
        if (this.config.scope.has(field) || this.weighing.has(field)) return undefined;
        const schema = this.schemas.get(field);
        if (schema === undefined || schema.kind !== "string" || !schema.set) return undefined;
        const scoped = [...this.config.scope.keys()];
        const candidates = this.config.indexes
            .filter(candidate => !recordIndexGenerated(candidate)
                && !candidate.entries
                && candidate.fields.length === scoped.length + 1
                && candidate.fields[candidate.fields.length - 1] === field
                && scoped.every((name) => {
                    const at = candidate.fields.indexOf(name);
                    return at >= 0 && at < candidate.fields.length - 1;
                }))
            .map(candidate => ({ ...candidate, sets: new Set([...candidate.sets].filter(s => s !== field)), interval: none, area: none }));
        if (candidates.length === 0) return undefined;
        const sampled = recordScopeSampled(this.config.scope, this.base);
        const probe = new Map<string, Choice>([...sampled, [field, variant("prefix", "")]]);
        return recordPlanIndex(candidates, probe);
    }

    /**
     * Plan a base-scoped prefix search over a Set String field (#1904): searches
     * the page's scope (ignoring viewer rail choices) over the fan-out index
     * selected by {@link setPrefixIndex}.
     */
    private setPrefixPlan(field: string, text: string): RecordSlicePlan | undefined {
        const index = this.setPrefixIndex(field);
        if (index === undefined) return undefined;
        if (this.unread) return { index: this.source.defaultIndex, queries: [], empty: true };
        const where = new Map<string, Choice>([...this.base, [field, variant("prefix", text)]]);
        return planRecordSlice([index], where, this.source.defaultIndex, undefined, this.printOn) ?? undefined;
    }

    /** Whether `field` supports base-scoped prefix search over its fan-out Set index (#1904). */
    setPrefixCanSearch(field: string): boolean {
        return this.setPrefixIndex(field) !== undefined;
    }

    /** Count fan-out index entries matching a prefix of Set String `field` within the page's scope (#1904). */
    setPrefixCount(field: string, text: string): option<bigint> {
        const plan = this.setPrefixPlan(field, text);
        if (plan === undefined || plan.empty === true) return some(0n);
        const resolved = this.windows.resolve(plan);
        return resolved.type === "none" ? none : some(resolved.value.total);
    }

    /** Read a page of fan-out index entries matching a prefix of Set String `field` within the page's scope (#1904). */
    setPrefixPage(field: string, text: string, offset: bigint, limit: bigint): option<RecordSliceEntry[]> {
        const plan = this.setPrefixPlan(field, text);
        if (plan === undefined || plan.empty === true) return some([]);
        return this.windows.page(plan, offset, limit);
    }
}
