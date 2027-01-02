/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A record field's ends and first values, read off the index that answers it:
 * which index that is, told from a record Slice's own handle type, and the two
 * reads over it. Both are of the rows the page holds, its scope's, whatever
 * the viewer chooses, and cost the same reads at ten rows and at a million.
 *
 * Every page here is bound by `Slice.bindRecord` itself, so the type a page's
 * build asks and the config its reads hold are the ones an app gets. The
 * source behind it is a simulated record: each index a sorted list of parts
 * found by East's own order, which counts what it is asked and, asked to,
 * answers each read only once it has landed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, BooleanType, DateTimeType, DictType, East, Expr, FloatType, FunctionType, IntegerType, NullType, OptionType, SetType, StringType, StructType,
    VariantType, compareFor, decodeBeast2For, encodeBeast2For, equalFor, isTypeEqual, none, parseFor, printFor, some, variant,
    type EastType, type ExprType, type ValueTypeOf, type option,
} from "@elaraai/east";
import {
    IndexedSourceType, RecordSliceBindType, RecordSliceConfigType, RecordSliceController, RecordSliceEndsType, RecordSliceStateType, RecordSliceValueType,
    areaMarkerFields, bindRecord, intervalMarkerFields, recordFieldIndex, recordScopedFields, recordSliceBindPlatform, tileMarkerFields, totalsMarkerFields,
    type RecordSliceBinding, type RecordSliceEntry, type SeekQueryValue,
} from "@elaraai/east-ui/internal";

const StageType = VariantType({ cutting: NullType, packing: NullType });
const Job = StructType({
    press: StringType, line: StringType, customer: StringType, part: OptionType(StringType), stage: StageType, urgent: BooleanType,
    hours: FloatType, spare: OptionType(FloatType), pieces: IntegerType, lot: OptionType(IntegerType), tags: SetType(StringType),
    start: DateTimeType, end: DateTimeType, x: FloatType, y: FloatType, byService: DictType(StringType, FloatType),
});
type JobValue = ValueTypeOf<typeof Job>;
type Config = ValueTypeOf<RecordSliceConfigType>;
type State = ValueTypeOf<RecordSliceStateType>;
const jobFields = Job.fields as Record<string, EastType>;

// ---------------------------------------------------------------------------
// The record's indexes, as Data.bindPaged describes each in its binding's type
// ---------------------------------------------------------------------------

/** One listed index: its metadata's type, and its key's. */
interface Listed { readonly metadata: StructType; readonly key: EastType }
const marked = (names: readonly string[], type: EastType = NullType) => StructType(names.map(name => [name, type] as const));
const kindOf = (kind: string, names?: readonly string[]) => VariantType({ [kind]: names === undefined ? NullType : marked(names) });
/** A field's type as an index keys it: a Set's element, which the index fans out over. */
const keyed = (field: string): EastType => { const type = jobFields[field]!; return type.type === "Set" ? type.key : type; };
const onType = (fields: readonly string[]) => StructType(fields.map(field => [field, keyed(field)] as const));

/** `index.on([…])`: one field's value itself, or a struct of several. */
const on = (...fields: string[]): Listed => ({
    metadata: StructType({ fields: marked(fields), kind: kindOf("plain") }), key: fields.length === 1 ? keyed(fields[0]!) : onType(fields),
});
/** `index.key(…)` giving a struct of parts named as fields of the rows are. */
const keyOfParts = (...fields: string[]): Listed => ({
    metadata: StructType({ fields: StructType(fields.map(field => [field, ArrayType(keyed(field))] as const)), kind: kindOf("plain"), key: VariantType({ struct: NullType }) }),
    key: onType(fields),
});
/** `index.key(…)` giving one value, which the rail names as the index is. */
const keyOfValue = (name: string, type: EastType): Listed => ({
    metadata: StructType({ fields: StructType([[name, ArrayType(type)]]), kind: kindOf("plain"), key: VariantType({ value: NullType }) }), key: type,
});
/** `index.keys(…)` giving a Set of values, each filing the row. */
const keysOfValue = (name: string, type: EastType): Listed => ({
    metadata: StructType({ fields: StructType([[name, SetType(type)]]), kind: kindOf("plain"), key: VariantType({ value: NullType }) }), key: type,
});
/** An index of e3's own kind, led by some fields: its key nests them under `on`. */
const generated = (fields: readonly string[], kind: string, names: readonly string[]): Listed => ({
    metadata: StructType({ fields: marked(fields), kind: kindOf(kind, names) }), key: StructType({ on: onType(fields), at: NullType }),
});
const interval = (...fields: string[]) => generated(fields, "interval", intervalMarkerFields({ from: "start", to: "end" }));
const area = (...fields: string[]) => generated(fields, "area", areaMarkerFields({ x: "x", y: "y", centre: true, cell: 1 }));
const TILING = { key: "press", from: "start", to: "end", tile: "day", copy: false } as const;
const series = (...fields: string[]) => generated(fields, "series", tileMarkerFields({ ...TILING, summary: false, order: "key" }));
const summary = (...fields: string[]) => generated(fields, "summary", tileMarkerFields({ ...TILING, summary: true, order: "key" }));
const totals = (...fields: string[]) => generated(fields, "summary", totalsMarkerFields({ from: "start", to: "end", tile: "day" }));
const entries: Listed = { metadata: StructType({ fields: StructType([["byService", SetType(StringType)]]), kind: kindOf("entries") }), key: StringType };

/** A scope as `Slice.bindRecord` takes it: each field's values, or an East expression of them. */
type Scope = Readonly<Record<string, readonly unknown[] | Expr>>;

/** What a page's bind gives: its handle's type, and what the runtime is handed to read through. */
function bound(indexes: Readonly<Record<string, Listed>>, options: { readonly scope?: Scope; readonly fields?: object; readonly range?: string } = {}) {
    const names = Object.keys(indexes);
    const Metadata = StructType(names.map(name => [name, indexes[name]!.metadata] as const));
    const Nothing = OptionType(NullType);
    const Source = IndexedSourceType(StringType, Job, NullType, Metadata,
        VariantType({ primary: StringType, ...Object.fromEntries(names.map(name => [name, indexes[name]!.key])) }), Nothing, Nothing, Nothing);
    const bind = bindRecord as unknown as (key: string, source: unknown, options: object) => ExprType<StructType>;
    let handle: EastType | undefined;
    const program = East.function([Source], NullType, ($, source) => {
        const slice = $.let(bind("jobs", source, { fields: {}, ...options }));
        handle = Expr.type(slice);
        return null;
    });
    let config: Config | undefined;
    const capture = recordSliceBindPlatform.implement(() => (...given: unknown[]) => { config = given[2] as Config; return null as never; });
    (East.compile(program, [capture]) as (source: unknown) => null)({});
    assert.ok(handle?.type === "Struct" && config !== undefined);
    return { type: handle as StructType, config, metadata: Metadata, keys: Object.fromEntries(names.map(name => [name, indexes[name]!.key])) };
}

// ---------------------------------------------------------------------------
// The record behind them, simulated
// ---------------------------------------------------------------------------

/** Some rows alike in what the indexes hold of them: as many as `rows` says, one unless it does. */
type Rows = Partial<JobValue> & { readonly rows?: bigint };
/** An index's entries in its order: how many, and the parts of its key at one. */
interface Filed { readonly size: bigint; readonly at: (row: bigint) => readonly unknown[] }
const BLANK: JobValue = {
    press: "P-1", line: "L-1", customer: "A", part: none, stage: variant("cutting", null), urgent: false, hours: 0, spare: none, pieces: 0n, lot: none, tags: new Set(),
    start: new Date("2026-10-05T08:00:00Z"), end: new Date("2026-10-05T09:00:00Z"), x: 0, y: 0, byService: new Map(),
};

/** Some rows filed by an index on some of their fields: in East's order, a stretch of entries for each group alike. */
function file(fields: readonly string[], groups: readonly Rows[]): Filed {
    const order = fields.map(field => compareFor(jobFields[field]!) as (a: unknown, b: unknown) => number);
    const sorted = groups.map(group => ({ parts: fields.map(field => ({ ...BLANK, ...group })[field as keyof JobValue] as unknown), rows: group.rows ?? 1n }))
        .sort((a, b) => { for (const [i, compare] of order.entries()) { const by = compare(a.parts[i], b.parts[i]); if (by !== 0) return by; } return 0; });
    return {
        size: sorted.reduce((sum, { rows }) => sum + rows, 0n),
        at: (row) => { let end = 0n; for (const { parts, rows } of sorted) { end += rows; if (row < end) return parts; } throw new Error(`no row ${row}`); },
    };
}

/** What a simulated record was asked: each search it answered, and each request once. */
interface Asked { readonly searches: string[]; readonly requests: string[] }

/**
 * A page over a simulated record: its controller, what it asks, and its bind.
 * `batched` gives it a runtime's batched reads. `lands` has each read answer
 * `none` until what was asked has landed, as a real one does: {@link settle}
 * then counts the trips.
 */
function page(indexes: Readonly<Record<string, Listed>>, groups: readonly Rows[], options: {
    readonly scope?: Scope; readonly fields?: object; readonly batched?: boolean; readonly lands?: boolean; readonly files?: Readonly<Record<string, Filed>>;
    readonly binding?: ReturnType<typeof bound>;
} = {}) {
    const binding = options.binding ?? bound(indexes, { ...(options.scope !== undefined && { scope: options.scope }), ...(options.fields !== undefined && { fields: options.fields }) });
    const files = new Map<string, Filed>();
    const filed = (index: string): Filed => {
        let known = files.get(index);
        if (known === undefined) files.set(index, known = options.files?.[index] ?? file(binding.config.indexes.find(one => one.name === index)!.fields, groups));
        return known;
    };
    const asked: Asked = { searches: [], requests: [] };
    const landed = new Set<string>();
    const coming = new Set<string>();
    let failure: string | undefined;
    /** One request of the record: counted once, answered at once or once it has landed. */
    const request = <T>(key: string, answer: () => T): option<T> => {
        if (failure !== undefined) throw new Error(failure);
        if (!asked.requests.includes(key)) asked.requests.push(key);
        if (options.lands === true && !landed.has(key)) { coming.add(key); return none; }
        return some(answer());
    };
    const entryAt = (index: string, row: bigint): RecordSliceEntry => {
        const { fields, structured } = binding.config.indexes.find(one => one.name === index)!;
        const parts = filed(index).at(row);
        return { ik: variant(index, structured ? Object.fromEntries(fields.map((field, i) => [field, parts[i]])) : parts[0]) };
    };
    /** Where the entries a query names run: two halvings over the index's own order. */
    const search = (index: string, query: SeekQueryValue) => {
        asked.searches.push(`${index} ${query.type === "fields" ? query.value.values.join(" ") : query.type === "range" ? "range" : query.value}`);
        const fields = binding.config.indexes.find(one => one.name === index)!.fields;
        const given = query.type === "key" ? { values: [query.value], prefix: none } : query.type === "prefix" ? { values: [], prefix: some(query.value) }
            : query.type === "fields" ? query.value : undefined;
        assert.ok(given !== undefined, "a field's reads search by exact values, or a prefix");
        const exact = given.values.map((text, i) => {
            const read = parseFor(jobFields[fields[i]!]!)(text);
            assert.ok(read.success, `${text} is a value of ${fields[i]}`);
            return { compare: compareFor(jobFields[fields[i]!]!) as (a: unknown, b: unknown) => number, value: read.value };
        });
        const { size, at } = filed(index);
        /** How an entry stands to the query: before it, in it or after it. */
        const stands = (row: bigint): number => {
            const parts = at(row);
            for (const [i, { compare, value }] of exact.entries()) { const by = compare(parts[i], value); if (by !== 0) return by; }
            if (given.prefix.type === "none") return 0;
            const text = parts[exact.length] as string;
            return text.startsWith(given.prefix.value) ? 0 : compareFor(StringType)(text, given.prefix.value);
        };
        const first = (held: (by: number) => boolean) => { let low = 0n, high = size; while (low < high) { const middle = (low + high) / 2n; if (held(stands(middle))) high = middle; else low = middle + 1n; } return low; };
        const row = first(by => by >= 0);
        const count = first(by => by > 0) - row;
        return { found: count > 0n, row, count };
    };
    const printQuery = (query: SeekQueryValue) => `${query.type} ${query.type === "fields" ? `${query.value.values.join(" ")}|${query.value.prefix.type === "some" ? query.value.prefix.value : ""}` : query.type === "range" ? "" : query.value}`;
    const firstPage = (index: string) => request(`page ${index} 0+1`, () => null);
    const source: RecordSliceBinding = {
        id: "jobs", recordId: "jobs", defaultIndex: "primary", entryKeys: () => [],
        revision: () => some("A"),
        refresh: () => { failure = undefined; return null; },
        // As the paging runtime counts an index: its first page says its size, and is kept for the read of it.
        total: index => (firstPage(index).type === "none" ? none : some(filed(index).size)),
        seek: (index, query) => request(`seek ${index} ${printQuery(query)}`, () => search(index, query)),
        page: (index, offset, limit) => {
            assert.equal(limit, 1n, "a field's reads take one entry at a time");
            return request(`page ${index} ${offset}+1`, () => [entryAt(index, offset)]);
        },
        ...(options.batched === true && {
            seekAll: (index: string, queries: readonly SeekQueryValue[]) => queries.length === 0 ? some([])
                : request(`seekAll ${index} ${queries.map(printQuery).join(";")}`, () => queries.map(query => search(index, query))),
            runsAll: (index: string, runs: readonly { readonly row: bigint; readonly count: bigint }[]) => {
                assert.ok(runs.every(run => run.count === 1n), "one entry of each run");
                return request(`runsAll ${index} ${runs.map(run => run.row).join(",")}`, () => runs.map(run => entryAt(index, run.row)));
            },
        }),
    };
    const encode = encodeBeast2For(RecordSliceStateType);
    const decode = decodeBeast2For(RecordSliceStateType, { frozen: true });
    const kept = (state: State) => decode(encode(state));
    let state = kept({ where: new Map(), preset: none, resolution: none });
    const controller = new RecordSliceController(source, binding.config, Job, () => state, (next) => { state = kept(next); }, StringType, binding.metadata, binding.keys);
    /** Reads until the answer has landed, and how many trips it took: what is asked in one pass lands together. */
    const settle = <T>(read: () => option<T>): { value: T; trips: number } => {
        for (let trips = 0; ; trips++) {
            const answer = read();
            if (answer.type === "some") return { value: answer.value, trips };
            assert.ok(coming.size > 0, "a pending read asks for something");
            for (const key of coming) landed.add(key);
            coming.clear();
        }
    };
    return {
        ...binding, controller, asked, settle,
        /** The one-entry reads and the searches asked since the last count, each once. */
        counted: () => { const made = [...asked.requests]; asked.requests.length = 0; return made; },
        /** Every read fails, until the record is refreshed. */
        fail: (reason: string) => { failure = reason; },
    };
}

const Ends = OptionType(OptionType(RecordSliceEndsType));
const Values = OptionType(ArrayType(RecordSliceValueType));
const sameEnds = equalFor(Ends);
const sameValues = equalFor(Values);
const printEnds = printFor(Ends);
const printValues = printFor(Values);
const isEnds = (actual: ValueTypeOf<typeof Ends>, expected: ValueTypeOf<typeof Ends>, said = "") =>
    assert.ok(sameEnds(actual, expected), `${said} ${printEnds(actual)}, expected ${printEnds(expected)}`);
const isValues = (actual: ValueTypeOf<typeof Values>, expected: ValueTypeOf<typeof Values>, said = "") =>
    assert.ok(sameValues(actual, expected), `${said} ${printValues(actual)}, expected ${printValues(expected)}`);
const ends = (min: number, max: number) => some(some({ min, max }));
const NO_ENDS: ValueTypeOf<typeof Ends> = some(none);
/** Values of a String field, each its own words. */
const texts = (...values: string[]) => some(values.map(value => ({ value: printFor(StringType)(value), label: value })));
const wholes = (...values: bigint[]) => some(values.map(value => ({ value: printFor(IntegerType)(value), label: printFor(IntegerType)(value) })));
/** Seven: a colouring's six colours, and one more to know there are Others. */
const SEVEN = 7n;

// ---------------------------------------------------------------------------
// Which index answers a field
// ---------------------------------------------------------------------------

test("a plain index that starts with a field answers it, told from the handle's own type; no other kind of index does, nor one a function keys", () => {
    const answers = (indexes: Record<string, Listed>, field: string, options?: Parameters<typeof bound>[1]) => recordFieldIndex(bound(indexes, options).type, field);
    assert.equal(answers({ by_hours: on("hours") }, "hours"), "by_hours");
    assert.equal(answers({ by_customer_due: on("customer", "start") }, "customer"), "by_customer_due", "whatever follows it");
    assert.equal(answers({ by_customer_due: on("customer", "start") }, "start"), undefined, "a field after another runs in order under each of its values alone");
    assert.equal(answers({ by_hours: on("hours") }, "pieces"), undefined);
    assert.equal(answers({ by_hours: on("hours") }, "nothing"), undefined, "no field of the rows");
    // The first listed of several.
    assert.equal(answers({ by_press: on("press"), by_hours_press: on("hours", "press"), by_hours: on("hours") }, "hours"), "by_hours_press");
    // Every other kind files its rows by parts of its own, though the field leads it.
    for (const [kind, index] of Object.entries({ interval: interval("customer"), area: area("customer"), series: series("customer"), summary: summary("customer") })) {
        assert.equal(answers({ generated: index }, "customer"), undefined, kind);
        assert.equal(answers({ generated: index, by_customer: on("customer") }, "customer"), "by_customer", `${kind}, beside a plain one`);
    }
    const ranged = { range: "start", fields: { start: {}, customer: { hints: ["A"] } } };
    const timed = { totals: totals("customer"), by_time: interval(), by_customer_time: interval("customer") };
    assert.equal(answers(timed, "customer", ranged), undefined, "the record's totals");
    assert.equal(answers({ ...timed, by_customer: on("customer") }, "customer", ranged), "by_customer");
    assert.equal(answers({ by_service: entries }, "byService"), undefined, "an entries index");
    // A function's key may take a row field's name and say something else of the row: its type alone tells it.
    const computed = bound({ by_customer: keyOfParts("customer") });
    assert.equal(recordFieldIndex(computed.type, "customer"), undefined);
    assert.deepEqual(computed.config.indexes.map(index => [index.fields, index.interval, index.series, index.entries]), [[["customer"], none, none, false]],
        "its config reads as a plain index's does");
    assert.equal(answers({ hours: keyOfValue("hours", FloatType) }, "hours"), undefined);
    assert.equal(answers({ tag: keysOfValue("tag", StringType) }, "tag"), undefined);
});

test("an index that fans out over a Set answers none of its fields: a row is filed under each of its members, or under none", () => {
    for (const field of ["customer", "tags", "hours"]) {
        assert.equal(recordFieldIndex(bound({ by_customer_tag: on("customer", "tags") }).type, field), undefined, field);
        assert.equal(recordFieldIndex(bound({ by_tag_customer: on("tags", "customer") }).type, field), undefined, field);
    }
    assert.equal(recordFieldIndex(bound({ by_tag: on("tags") }).type, "tags"), undefined);
    assert.equal(recordFieldIndex(bound({ by_customer_tag: on("customer", "tags"), by_customer: on("customer") }).type, "customer"), "by_customer");
});

test("on a scoped page the index starts with the scope's fields, in any order, and then the field; a field the page is scoped by has none, and its type names it", () => {
    const one = bound({ by_press: on("press"), by_hours: on("hours"), by_press_hours: on("press", "hours"), by_customer_press: on("customer", "press") }, { scope: { press: ["P-1"] } });
    assert.deepEqual(recordScopedFields(one.type), ["press"]);
    assert.equal(recordFieldIndex(one.type, "hours"), "by_press_hours", "never the one the scope does not lead: its ends are another press's too");
    assert.equal(recordFieldIndex(one.type, "customer"), undefined, "the scope after the field");
    assert.equal(recordFieldIndex(one.type, "press"), undefined);
    for (const path of [["press", "line", "hours"], ["line", "press", "hours"]]) {
        const two = bound({ by_both: on("line", "press"), by_path: on(...path) }, { scope: { press: ["P-1"], line: ["L-1", "L-2"] } });
        assert.deepEqual([...recordScopedFields(two.type)].sort(), ["line", "press"]);
        assert.equal(recordFieldIndex(two.type, "hours"), "by_path", path.join());
    }
    const part = bound({ by_both: on("line", "press"), by_press_hours: on("press", "hours"), by_press_hours_line: on("press", "hours", "line") }, { scope: { press: ["P-1"], line: ["L-1"] } });
    assert.equal(recordFieldIndex(part.type, "hours"), undefined, "led by some of the scope's fields, or holding one after the field");
    const whole = bound({ by_hours: on("hours") });
    assert.deepEqual(recordScopedFields(whole.type), []);
});

test("a type that is no Slice.bindRecord handle's answers no field and names no scope", () => {
    for (const type of [StructType({}), StructType({ indexes: StructType({ by_hours: on("hours").metadata }) }), RecordSliceBindType]) {
        assert.equal(recordFieldIndex(type, "hours"), undefined);
        assert.deepEqual(recordScopedFields(type), []);
    }
});

test("the reads go to the index the handle's type names, and are refused, naming the one to declare, wherever it names none", () => {
    const groups: Rows[] = ["A", "B"].flatMap(customer => ["P-1", "P-2"].map(press => ({ customer, press, hours: press === "P-1" ? 1 : 2, tags: new Set(["t"]) })));
    const pages: readonly (readonly [Record<string, Listed>, Scope | undefined])[] = [
        [{ by_hours: on("hours"), by_customer: on("customer") }, undefined],
        [{ by_customer_hours: on("customer", "hours") }, undefined],
        [{ by_customer: keyOfParts("customer"), hours: keyOfValue("hours", FloatType) }, undefined],
        [{ by_customer_tag: on("customer", "tags"), by_hours: on("hours", "press") }, undefined],
        [{ by_time: interval("customer"), by_place: area("hours"), by_day: series("hours"), sums: summary("customer"), by_service: entries }, undefined],
        [{ by_press: on("press"), by_press_hours: on("press", "hours"), by_customer: on("customer") }, { press: ["P-1", "P-2"] }],
        [{ by_press: on("press"), by_press_customer_hours: on("press", "customer", "hours") }, { press: ["P-2"] }],
        [{ by_both: on("line", "press"), by_press_line_hours: on("press", "line", "hours"), by_line_press_customer: on("line", "press", "customer") }, { press: ["P-1"], line: ["L-1"] }],
    ];
    let named = 0, refused = 0;
    for (const [indexes, scope] of pages) {
        for (const field of ["customer", "hours", "pieces", "press"] as const) {
            const { controller, type, asked, config } = page(indexes, groups, scope === undefined ? {} : { scope });
            const index = recordFieldIndex(type, field);
            const reads = [() => controller.firstValues(field, SEVEN), ...(field === "customer" || field === "press" ? [] : [() => controller.ends(field)])];
            for (const read of reads) {
                if (recordScopedFields(type).includes(field)) {
                    assert.equal(read().type, "some");
                    assert.deepEqual(asked.requests, [], "the scope's own values read nothing");
                } else if (index === undefined) {
                    refused += 1;
                    const path = [...config.scope.keys(), field];
                    assert.throws(read, new RegExp(`The values of '${field}' are read off an index led by .* — by_${path.join("_")}: index\\.on\\(\\[${path.map(name => `"${name}"`).join(", ")}\\]\\) among the record's indexes`));
                    assert.deepEqual(asked.requests, []);
                } else {
                    named += 1;
                    assert.equal(read().type, "some");
                    assert.ok(asked.requests.length > 0 && asked.requests.every(request => request.split(" ")[1] === index), `${field} reads ${index}: ${asked.requests.join("; ")}`);
                }
            }
        }
    }
    assert.ok(named > 8 && refused > 8, `${named} read and ${refused} refused`);
});

// ---------------------------------------------------------------------------
// A number field's ends
// ---------------------------------------------------------------------------

const HOURS = { by_stage: on("stage"), by_hours: on("hours"), by_stage_hours: on("stage", "hours") };
const STAGED = { fields: { stage: {}, hours: {} } };

test("a field's ends are the whole record's: the same with a filter on as with none, where the filters' own extent follows them; and a field the rail does not offer has them", () => {
    const groups: Rows[] = [{ hours: 3, stage: variant("cutting", null) }, { hours: 1, stage: variant("packing", null) }, { hours: 9.5, stage: variant("packing", null) }];
    const { controller, counted } = page(HOURS, groups, STAGED);
    isEnds(controller.ends("hours"), ends(1, 9.5));
    assert.deepEqual(counted(), ["page by_hours 0+1", "page by_hours 2+1"], "two one-entry reads");
    controller.choose("stage", variant("values", [".cutting"]));
    controller.choose("hours", variant("range", { from: "2.0", to: "4.0" }));
    isEnds(controller.ends("hours"), ends(1, 9.5), "under filters");
    assert.deepEqual(controller.domain("hours"), some({ from: "3.0", to: "3.0" }), "the filters' extent is of what they leave");
    const unoffered = page(HOURS, groups, { fields: { stage: {} } });
    assert.throws(() => unoffered.controller.domain("hours"), /Unknown field 'hours'/);
    isEnds(unoffered.controller.ends("hours"), ends(1, 9.5), "off the rail");
});

test("two one-entry reads at ten rows and at a million, with a filter on and with none", () => {
    for (const rows of [1n, 100_000n]) {
        const groups: Rows[] = Array.from({ length: 10 }, (_, i) => ({ hours: i / 4, stage: variant(i % 2 === 0 ? "cutting" : "packing", null), rows }));
        for (const filtered of [false, true]) {
            const { controller, settle, counted } = page(HOURS, groups, { ...STAGED, lands: true });
            if (filtered) { controller.choose("stage", variant("values", [".packing"])); counted(); }
            const read = settle(() => controller.ends("hours"));
            isEnds(some(read.value), ends(0, 2.25));
            assert.deepEqual(counted(), ["page by_hours 0+1", `page by_hours ${10n * rows - 1n}+1`], `${10n * rows} rows`);
            assert.equal(read.trips, 2, "its first entry says how many there are, and then its last");
        }
    }
});

test("unset, NaN and infinite numbers are passed over, each with one search, however many rows hold them", () => {
    const passed: Rows[] = [none, some(-Infinity), some(Infinity), some(NaN)].map(spare => ({ spare, rows: 250_000n }));
    const { controller, counted, asked } = page({ by_spare: on("spare") }, [...passed, { spare: some(-2.5) }, { spare: some(0) }, { spare: some(4) }]);
    isEnds(controller.ends("spare"), ends(-2.5, 4));
    assert.deepEqual([...asked.searches].sort(), ["by_spare .none", "by_spare .some -Infinity", "by_spare .some Infinity", "by_spare .some NaN"]);
    assert.equal(counted().filter(request => request.startsWith("page")).length, 6, "the first and last, and one more past each passed over");
    // A plain Float's, and an Integer's, which holds no such number.
    isEnds(page({ by_hours: on("hours") }, [{ hours: NaN }, { hours: 2 }, { hours: -Infinity }]).controller.ends("hours"), ends(2, 2));
    isEnds(page({ by_lot: on("lot") }, [{ lot: none, rows: 9n }, { lot: some(-3n) }, { lot: some(40n) }]).controller.ends("lot"), ends(-3, 40), "an Option of a whole number");
    isEnds(page({ by_pieces: on("pieces") }, [{ pieces: 7n }, { pieces: 120_000n }]).controller.ends("pieces"), ends(7, 120_000), "a whole number, as a Float");
});

test("ends that are one number are that number twice; a field no row holds a number of has none, which is no read on its way", () => {
    isEnds(page({ by_hours: on("hours") }, [{ hours: 7, rows: 1_000_000n }]).controller.ends("hours"), ends(7, 7));
    isEnds(page({ by_hours: on("hours") }, []).controller.ends("hours"), NO_ENDS, "an empty record");
    isEnds(page({ by_spare: on("spare") }, [{ spare: none, rows: 1_000_000n }]).controller.ends("spare"), NO_ENDS, "every row unset");
    isEnds(page({ by_spare: on("spare") }, [{ spare: none }, { spare: some(NaN) }, { spare: some(Infinity) }]).controller.ends("spare"), NO_ENDS, "none finite");
    const reading = page({ by_hours: on("hours") }, [], { lands: true });
    isEnds(reading.controller.ends("hours"), none, "still being read");
    isEnds(some(reading.settle(() => reading.controller.ends("hours")).value), NO_ENDS);
});

test("on a scoped page the ends are the scope's, every run asked in one request a step: the same trips for one value as for many", () => {
    const presses = Array.from({ length: 12 }, (_, i) => `P-${10 + i}`);
    const groups: Rows[] = presses.flatMap((press, i) => [{ press, spare: none, rows: 1000n }, { press, spare: some(i) }, { press, spare: some(50 - i) }, { press, spare: some(NaN) }]);
    const indexes = { by_press: on("press"), by_press_spare: on("press", "spare") };
    const over = (scope: string[], batched = true) => {
        const read = page(indexes, groups, { scope: { press: scope }, batched, lands: true });
        const { value, trips } = read.settle(() => read.controller.ends("spare"));
        return { value: some(value), trips, requests: read.counted() };
    };
    const one = over(["P-13"]);
    isEnds(one.value, ends(3, 47), "the one press's");
    const many = over(presses.slice(2, 9));
    isEnds(many.value, ends(2, 48), "the lowest and the highest of the seven presses'");
    assert.equal(many.requests.length, 4, `the runs, their ends, one search past each passed over, and the ends past them: ${many.requests.join("\n")}`);
    assert.deepEqual([one.trips, many.trips], [4, 4]);
    isEnds(over(presses.slice(2, 9), false).value, ends(2, 48), "through a binding that does not batch its reads");
    isEnds(over(["P-13", "nowhere"]).value, ends(3, 47), "a value no row holds");
    isEnds(over(["nowhere"]).value, NO_ENDS);
});

test("a field the page is scoped by has the scope's own values and ends, and a scope that holds no value has none: neither reads anything", () => {
    const indexes = { by_lot: on("lot"), by_lot_hours: on("lot", "hours") };
    const scoped = page(indexes, [{ lot: some(4n) }], { scope: { lot: [9n, null, 2n, 9n, 30n] } });
    isEnds(scoped.controller.ends("lot"), ends(2, 30));
    isValues(scoped.controller.firstValues("lot", SEVEN), wholes(2n, 9n, 30n), "in order, each once, unset passed over");
    isValues(scoped.controller.firstValues("lot", 2n), wholes(2n, 9n));
    const unset = page(indexes, [{ lot: none }], { scope: { lot: [null] } });
    isEnds(unset.controller.ends("lot"), NO_ENDS);
    isValues(unset.controller.firstValues("lot", SEVEN), some([]));
    const empty = page(indexes, [{ lot: some(4n), hours: 3 }], { scope: { lot: East.value([], ArrayType(OptionType(IntegerType))) as Expr } });
    for (const field of ["lot", "hours"]) {
        isEnds(empty.controller.ends(field), NO_ENDS, field);
        isValues(empty.controller.firstValues(field, SEVEN), some([]), field);
    }
    const measured = page({ by_hours: on("hours") }, [], { scope: { hours: [3, NaN, 1.5, Infinity] } });
    isEnds(measured.controller.ends("hours"), ends(1.5, 3));
    for (const { asked } of [scoped, unset, empty, measured]) assert.deepEqual(asked.requests, []);
});

test("ends are asked of a number, and either read of one value a row: any other field is refused by name", () => {
    const { controller } = page({ by_customer: on("customer"), by_start: on("start"), by_tag: on("tags") }, []);
    assert.throws(() => controller.ends("customer"), /'customer' holds no number, and so has no ends/);
    assert.throws(() => controller.ends("start"), /'start' holds no number/);
    assert.throws(() => controller.ends("nothing"), /'nothing' is no field of the record's rows/);
    assert.throws(() => controller.firstValues("nothing", SEVEN), /'nothing' is no field of the record's rows/);
    assert.throws(() => controller.ends("tags"), /'tags' is a Set/);
    assert.throws(() => controller.firstValues("tags", SEVEN), /'tags' is a Set/);
});

// ---------------------------------------------------------------------------
// A field's first values
// ---------------------------------------------------------------------------

const CUSTOMERS = ["Awl", "Bolt", "Chuck", "Easel", "File", "Hammer", "Level", "Mallet", "Oiler"];
const BY_CUSTOMER = { by_customer: on("customer"), by_stage: on("stage"), by_stage_customer: on("stage", "customer") };

test("a field's first values come in the index's order, each once: none, one, six, seven, more than are asked for, and a million", () => {
    for (const held of [0, 1, 6, 7, 9]) {
        const names = CUSTOMERS.slice(0, held);
        const { controller } = page(BY_CUSTOMER, [...names].reverse().map((customer, i) => ({ customer, rows: BigInt(i + 1) })));
        isValues(controller.firstValues("customer", SEVEN), texts(...names.slice(0, 7)), `${held} held`);
        isValues(controller.firstValues("customer", 2n), texts(...names.slice(0, 2)), `${held} held, two asked`);
        isValues(controller.firstValues("customer", 0n), some([]), "none asked");
    }
    // A million different customers, a row each.
    const name = (row: bigint) => `C${printFor(IntegerType)(row).padStart(7, "0")}`;
    const million = page(BY_CUSTOMER, [], { files: { by_customer: { size: 1_000_000n, at: row => [name(row)] } } });
    isValues(million.controller.firstValues("customer", SEVEN), texts(...[0n, 1n, 2n, 3n, 4n, 5n, 6n].map(name)));
    assert.equal(million.counted().length, 13);
});

test("seven values are thirteen small reads, one after another, at ten rows and at a million; two more past unset rows", () => {
    for (const rows of [1n, 100_000n]) {
        const groups: Rows[] = Array.from({ length: 10 }, (_, i) => ({ customer: CUSTOMERS[i % 9]!, part: some(CUSTOMERS[i % 9]!), rows }));
        const plain = page(BY_CUSTOMER, groups, { lands: true });
        const read = plain.settle(() => plain.controller.firstValues("customer", SEVEN));
        isValues(some(read.value), texts(...CUSTOMERS.slice(0, 7)));
        const made = plain.counted();
        assert.deepEqual([made.filter(request => request.startsWith("page")).length, made.filter(request => request.startsWith("seek")).length, read.trips], [7, 6, 13], `${10n * rows} rows`);
        const part = page({ by_part: on("part") }, [...groups, { part: none, rows: 5n * rows }], { lands: true });
        const past = part.settle(() => part.controller.firstValues("part", SEVEN));
        isValues(some(past.value), texts(...CUSTOMERS.slice(0, 7)), "an Option's values are what it holds");
        assert.deepEqual([part.counted().length, past.trips], [15, 15]);
    }
});

test("a field's first values are the whole record's: the same with a filter on as with none, and a field the rail does not offer has them", () => {
    const groups: Rows[] = CUSTOMERS.map((customer, i) => ({ customer, stage: variant(i < 4 ? "cutting" : "packing", null) }));
    const offered = page(BY_CUSTOMER, groups, { fields: { stage: {}, customer: { hints: ["Awl"] } } });
    isValues(offered.controller.firstValues("customer", SEVEN), texts(...CUSTOMERS.slice(0, 7)));
    const without = offered.counted();
    offered.controller.choose("stage", variant("values", [".packing"]));
    offered.controller.choose("customer", variant("values", [printFor(StringType)("Oiler")]));
    offered.counted();
    isValues(offered.controller.firstValues("customer", SEVEN), texts(...CUSTOMERS.slice(0, 7)), "under filters");
    assert.ok(offered.counted().every(request => without.includes(request)), "the very reads, and no other");
    const unoffered = page(BY_CUSTOMER, groups, { fields: { stage: {} } });
    isValues(unoffered.controller.firstValues("customer", SEVEN), texts(...CUSTOMERS.slice(0, 7)), "off the rail");
});

test("whole numbers, Options of them, and the cases a field may hold, each as its literal and in its own words", () => {
    isValues(page({ by_pieces: on("pieces") }, [10n, 2n, -4n, 2n].map(pieces => ({ pieces }))).controller.firstValues("pieces", SEVEN), wholes(-4n, 2n, 10n), "in number order, never their text's");
    isValues(page({ by_lot: on("lot") }, [{ lot: none, rows: 20n }, { lot: some(10n) }, { lot: some(9n) }]).controller.firstValues("lot", SEVEN), wholes(9n, 10n));
    isValues(page({ by_lot: on("lot") }, [{ lot: none, rows: 20n }]).controller.firstValues("lot", SEVEN), some([]), "every row unset");
    const stages: Rows[] = [{ stage: variant("packing", null), urgent: true }, { stage: variant("cutting", null) }];
    isValues(page({ by_stage: on("stage") }, stages).controller.firstValues("stage", SEVEN), some([{ value: ".cutting", label: "Cutting" }, { value: ".packing", label: "Packing" }]));
    isValues(page({ by_urgent: on("urgent") }, stages).controller.firstValues("urgent", SEVEN), some([{ value: "false", label: "No" }, { value: "true", label: "Yes" }]));
    // A number's first values pass over what is no number, and none of those counts as one asked for.
    const hours: Rows[] = [-Infinity, NaN, Infinity, 1, 2.5].map(value => ({ hours: value, rows: 30n }));
    isValues(page({ by_hours: on("hours") }, hours).controller.firstValues("hours", 2n), some([{ value: "1.0", label: "1.0" }, { value: "2.5", label: "2.5" }]));
});

test("over a scope of several values each step asks every run in one request, and the values come back in their own order across them, each once", () => {
    // P-1 holds the later customers and P-2 the earlier, two of them both's.
    const held: Record<string, string[]> = { "P-1": CUSTOMERS.slice(2), "P-2": CUSTOMERS.slice(0, 4), "P-3": ["Yew"] };
    const groups: Rows[] = Object.entries(held).flatMap(([press, names]) => names.map(customer => ({ press, customer, part: some(customer), rows: 100_000n })));
    const indexes = { by_press: on("press"), by_press_customer: on("press", "customer"), by_press_part: on("press", "part") };
    const over = (scope: string[], field = "customer", batched = true, more: Rows[] = []) => {
        const read = page(indexes, [...groups, ...more], { scope: { press: scope }, batched, lands: true });
        const { value, trips } = read.settle(() => read.controller.firstValues(field, SEVEN));
        return { value: some(value), trips, requests: read.counted().length };
    };
    const one = over(["P-1"]);
    isValues(one.value, texts(...CUSTOMERS.slice(2)));
    assert.deepEqual([one.trips, one.requests], [14, 14], "the scope's run placed, then the thirteen");
    const two = over(["P-1", "P-2"]);
    isValues(two.value, texts(...CUSTOMERS.slice(0, 7)), "P-2's own come first, though P-1 is the first run");
    assert.deepEqual([two.trips, two.requests], [14, 14], "as many trips, and as many requests, as one run's");
    isValues(over(["P-3", "P-2", "P-1"]).value, texts(...CUSTOMERS.slice(0, 7)), "whatever order the scope lists them in");
    isValues(over(["P-3"]).value, texts("Yew"));
    isValues(over(["P-2", "P-1"], "customer", false).value, texts(...CUSTOMERS.slice(0, 7)), "through a binding that does not batch its reads");
    const unset = over(["P-1", "P-2"], "part", true, [{ press: "P-1", part: none, rows: 9n }, { press: "P-2", part: none, rows: 9n }]);
    isValues(unset.value, texts(...CUSTOMERS.slice(0, 7)));
    assert.deepEqual([unset.trips, unset.requests], [16, 16], "two more past the unset rows of both");
});

test("a scope of more values than a narrowing searches is refused as a narrowing of them is", () => {
    const scope = { press: Array.from({ length: 65 }, (_, i) => `P-${i}`) };
    const { controller } = page({ by_press: on("press"), by_press_hours: on("press", "hours") }, [], { scope });
    assert.throws(() => controller.ends("hours"), /more than 64 searches/);
    assert.throws(() => controller.firstValues("hours", SEVEN), /more than 64 searches/);
});

// ---------------------------------------------------------------------------
// Both, over every small record
// ---------------------------------------------------------------------------

test("over every record of up to three rows a press, both reads answer what reading its rows would, batched or not", () => {
    const spares: option<number>[] = [none, some(-Infinity), some(-1.5), some(0), some(2), some(Infinity), some(NaN)];
    const order = compareFor(OptionType(FloatType));
    const few: option<number>[][] = [[]];
    for (const [i, a] of spares.entries()) for (const [j, b] of [undefined, ...spares].entries()) {
        if (b === undefined) few.push([a]);
        else if (j > i) few.push([a, b], [a, b, b]);
    }
    const print = printFor(FloatType);
    const say = printFor(ArrayType(OptionType(FloatType)));
    const indexes = { by_press: on("press"), by_press_spare: on("press", "spare") };
    const binding = bound(indexes, { scope: { press: ["P-1", "P-2"] } });
    for (const first of few) for (const second of few) {
        const rows: Rows[] = [...first.map(spare => ({ press: "P-1", spare })), ...second.map(spare => ({ press: "P-2", spare })), { press: "P-3", spare: some(99) }];
        const finite = [...first, ...second].sort(order).flatMap(spare => (spare.type === "some" && Number.isFinite(spare.value) ? [spare.value] : []));
        const expected = { ends: finite.length === 0 ? NO_ENDS : ends(finite[0]!, finite[finite.length - 1]!), values: [...new Set(finite)].slice(0, 2).map(value => ({ value: print(value), label: print(value) })) };
        for (const batched of [true, false]) {
            const { controller } = page(indexes, rows, { binding, batched });
            const held = `${say(first)} and ${say(second)}:`;
            isEnds(controller.ends("spare"), expected.ends, held);
            isValues(controller.firstValues("spare", 2n), some(expected.values), held);
        }
    }
});

// ---------------------------------------------------------------------------
// While reading, and a read that fails
// ---------------------------------------------------------------------------

test("a read on its way is none, never part of an answer; one that fails throws its reason; asked again once the record is refreshed, it answers", () => {
    const groups: Rows[] = CUSTOMERS.map((customer, i) => ({ customer, hours: i }));
    const { controller, fail, settle } = page({ by_customer: on("customer"), by_hours: on("hours") }, groups, { lands: true });
    isEnds(controller.ends("hours"), none);
    isValues(controller.firstValues("customer", SEVEN), none);
    fail("offline");
    assert.throws(() => controller.ends("hours"), /offline/);
    assert.throws(() => controller.firstValues("customer", SEVEN), /offline/);
    controller.source.refresh(none);
    isEnds(some(settle(() => controller.ends("hours")).value), ends(0, 8));
    isValues(some(settle(() => controller.firstValues("customer", SEVEN)).value), texts(...CUSTOMERS.slice(0, 7)));
});

test("a record that moves while it is read answers nothing of two revisions, and then its new one", () => {
    for (const batched of [true, false]) {
        const indexes = { by_press: on("press"), by_press_hours: on("press", "hours") };
        const { controller } = page(indexes, [{ press: "P-1", hours: 1 }, { press: "P-2", hours: 5 }], { scope: { press: ["P-1", "P-2"] }, batched });
        const { source } = controller;
        // The record moves between the entries read and the answer.
        const revision = source.revision;
        let asks = 0;
        Object.defineProperty(source, "revision", { configurable: true, value: () => { asks += 1; return asks > 3 ? some("B") : some("A"); } });
        isEnds(controller.ends("hours"), none);
        asks = 0;
        isValues(controller.firstValues("hours", SEVEN), none);
        Object.defineProperty(source, "revision", { configurable: true, value: revision });
        isEnds(controller.ends("hours"), ends(1, 5));
    }
});

// ---------------------------------------------------------------------------
// The filters' extent, and their search, which share the steps
// ---------------------------------------------------------------------------

test("the filters' extent passes over NaN as it does unset, with one search, and keeps an infinite number, which a range can name", () => {
    const groups: Rows[] = [{ spare: none, rows: 9n }, { spare: some(3) }, { spare: some(8) }, { spare: some(NaN), rows: 1_000_000n }];
    const offered = { fields: { spare: {} } };
    const { controller, asked, counted } = page({ by_spare: on("spare") }, groups, offered);
    assert.deepEqual(controller.domain("spare"), some({ from: ".some 3.0", to: ".some 8.0" }));
    assert.deepEqual([...asked.searches].sort(), ["by_spare .none", "by_spare .some NaN"]);
    assert.equal(counted().filter(request => request.startsWith("page")).length, 4);
    assert.deepEqual(page({ by_hours: on("hours") }, [{ hours: NaN }, { hours: 2 }], { fields: { hours: {} } }).controller.domain("hours"), some({ from: "2.0", to: "2.0" }));
    assert.deepEqual(page({ by_hours: on("hours") }, [{ hours: NaN }], { fields: { hours: {} } }).controller.domain("hours"), none, "nothing but NaN has no extent");
    assert.deepEqual(page({ by_spare: on("spare") }, [{ spare: some(Infinity) }, { spare: some(1) }], offered).controller.domain("spare"), some({ from: ".some 1.0", to: ".some Infinity" }));
});

test("a search suggests eight values at most, each once across the runs it reads, and asks no more once it has them", () => {
    const names = Array.from({ length: 12 }, (_, i) => `Mill ${10 + i}`);
    const { controller, counted } = page(BY_CUSTOMER, names.map(customer => ({ customer, rows: 1000n })), { fields: { customer: {} } });
    const found = controller.suggest("customer", "Mill");
    assert.ok(found.type === "some");
    assert.deepEqual(found.value.map(value => [value.label, value.count]), names.slice(0, 8).map(name => [name, some(1000n)]));
    assert.equal(counted().filter(request => request.startsWith("page")).length, 8, "one entry a value");
    // Two stages chosen are two runs, and a customer both hold is suggested once.
    const staged = page(BY_CUSTOMER, names.flatMap((customer, i) => (i < 3 ? ["cutting", "packing"] as const : ["packing"] as const)
        .map(stage => ({ customer, stage: variant(stage, null) }))), { fields: { customer: {}, stage: {} } });
    staged.controller.choose("stage", variant("values", [".cutting", ".packing"]));
    const across = staged.controller.suggest("customer", "Mill");
    assert.ok(across.type === "some");
    assert.deepEqual(across.value.map(value => value.label), names.slice(0, 8));
});

// ---------------------------------------------------------------------------
// The handle
// ---------------------------------------------------------------------------

test("a record Slice's handle has the two reads, as a colouring asks them", () => {
    const fields = RecordSliceBindType.fields;
    assert.ok(isTypeEqual(fields.ends, FunctionType([StringType], OptionType(OptionType(StructType({ min: FloatType, max: FloatType }))))));
    assert.ok(isTypeEqual(fields.firstValues, FunctionType([StringType, IntegerType], OptionType(ArrayType(RecordSliceValueType)))));
    const { type } = bound({ by_hours: on("hours") });
    assert.ok(isTypeEqual((type.fields as Record<string, EastType>).ends!, fields.ends));
    assert.ok(isTypeEqual((type.fields as Record<string, EastType>).firstValues!, fields.firstValues));
});
