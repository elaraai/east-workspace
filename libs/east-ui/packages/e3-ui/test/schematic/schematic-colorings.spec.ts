/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Colour by on the Schematic (east-workspace#2172): an item kind lists the ways
 * its items may be coloured, and each item answers every one — stored, as a
 * draft, read a window at a time and with no place yet, as its backlog's cards
 * and the Index's rows read it — a function that throws costing its one item
 * its one answer. Then what the kind carries of them over a record read whole
 * and one read a page at a time; its `color` as a function, as it was; the
 * payload's `initialColor`; and every refusal, in the Schematic's name.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, DictType, East, FloatType, IntegerType, NullType, OptionType, SortedMap, StringType, StructType, VariantType, compareFor, encodeBeast2For,
    equalFor, none, printFor, some, variant, type BlockBuilder, type EastType, type ExprType, type ValueTypeOf,
} from "@elaraai/east";
import { Slice } from "@elaraai/east-ui";
import { Color, ColoringType, Data, ItemColorsType, Record, Schematic, SchematicItemKindType, SchematicPayloadType } from "@elaraai/e3-ui/internal";
import e3 from "@elaraai/e3";
import { dataHandle, recordHandle } from "../record-handles.js";
import { refusingPlatform } from "../refusing-platform.js";

const byText = compareFor(StringType);

/** How hot a rack runs. */
const Alarm = VariantType({ ok: NullType, warm: NullType, hot: NullType });
/** A rack: its place, its box, whose it is and what it draws, and a code that should be a number. */
const Rack = StructType({
    name: StringType, x: FloatType, y: FloatType, w: FloatType, h: FloatType, owner: StringType, kw: OptionType(FloatType), units: IntegerType, code: StringType, alarm: Alarm,
});
type Rack = ValueTypeOf<typeof Rack>;
const Racks = DictType(StringType, Rack);

const RACK: Rack = { name: "A01", x: 2.0, y: 2.0, w: 0.6, h: 1.2, owner: "Harbour Labs", kw: some(2.0), units: 42n, code: "12", alarm: variant("ok", null) };
/** Three racks, the second's `code` no number, the third drawing nothing yet. */
const RACKS = new SortedMap<string, Rack>([
    ["A01", RACK],
    ["A02", { ...RACK, name: "A02", x: 4.0, owner: "Northwind Media", kw: some(8.0), units: 48n, code: "twelve", alarm: variant("hot", null) }],
    ["A03", { ...RACK, name: "A03", x: 6.0, owner: "Granite Mill", kw: none, units: 24n, code: "30", alarm: variant("warm", null) }],
], byText);
const racks = recordHandle(Racks, RACKS, "spec_schematic_color_racks");

/** Four colourings, one of which throws for a rack whose `code` is no number. */
const COLOR = () => ({
    owner: Color.category(Rack, "owner"),
    code: Color.range(Rack, (rack) => rack.code.parse(FloatType), { min: 0, max: 40 }),
    kw: Color.range(Rack, "kw", { label: "Power" }),
    limits: Color.when(Rack, [{ label: "48 units", color: "info", if: (rack) => rack.units.greaterEqual(48n) }]),
});

type Colors = ValueTypeOf<typeof ItemColorsType>;
const said = (text: string) => variant("String", text);
const named = (text: string) => said(printFor(StringType)(text));
const number = (n: number) => variant("Float", n);
const NOTHING = variant("Null", null);
/** What each rack answers: the second all but the one that throws. */
const ANSWERS = new SortedMap<string, Colors>([
    ["A01", [named("Harbour Labs"), number(12), number(2), NOTHING]],
    ["A02", [named("Northwind Media"), NOTHING, number(8), said("48 units")]],
    ["A03", [named("Granite Mill"), number(30), NOTHING, NOTHING]],
], byText);

const Answers = DictType(StringType, ItemColorsType);
/** Every row's answers, by its key, the same as expected. */
function same(actual: Iterable<readonly [string, Colors]>, expected: ValueTypeOf<typeof Answers>, what: string): void {
    const held = new SortedMap<string, Colors>([...actual] as [string, Colors][], byText);
    assert.ok(equalFor(Answers)(held, expected), `${what}\n  is       ${printFor(Answers)(held)}\n  expected ${printFor(Answers)(expected)}`);
}

const ROLES = { name: "Rack", icon: "server", x: "x", y: "y", width: "w", height: "h", label: "name" } as const;
/** A build of a type, evaluated: every binding in it refuses to read but the records held by hand. */
const built = <T extends EastType>(type: T, build: ($: BlockBuilder<EastType>) => unknown): ValueTypeOf<T> =>
    East.compile(East.function([], type, ($) => build($ as never) as never), refusingPlatform)() as ValueTypeOf<T>;
/** The racks' kind, closed under its slot. */
const kindOf = (config: object, record: () => ExprType<EastType> = racks as never) =>
    built(SchematicItemKindType, ($) => Schematic.items($.let(record()) as never, { ...ROLES, ...config } as never).build("racks"));
/** A Schematic of some item kinds, by slot, each over the racks with a `color`. */
const floorOf = (kinds: Readonly<Record<string, unknown>>, initialColor?: string) => built(SchematicPayloadType, ($) => Schematic.Payload({
    extent: { width: 20, height: 10 },
    items: Object.fromEntries(Object.entries(kinds).map(([slot, color]) => [slot, Schematic.items($.let(racks()) as never, { ...ROLES, color } as never)])),
    ...(initialColor === undefined ? {} : { initialColor }),
}));

/** Rows a reader read by area or by key, as a kind's `rowsOf` takes them. */
const readRows = encodeBeast2For(ArrayType(StructType({ key: StringType, row: Rack })));

describe("every item answers its kind's colourings, one that throws costing its item that answer alone", () => {
    const kind = kindOf({ color: COLOR(), status: { field: "alarm", cases: {
        ok: { label: "OK", tone: variant("success", null), ring: false }, warm: { label: "Warm", tone: variant("warning", null), ring: false },
        hot: { label: "Hot", tone: variant("danger", null), ring: false },
    } } });

    test("stored, as a draft and in a window: one answer, in the order the kind lists them", () => {
        assert.deepEqual(kind.colorings.map(({ key }) => key), ["owner", "code", "kw", "limits"]);
        const rows = kind.rows();
        if (rows.type !== "some") assert.fail("expected the racks read");
        same([...rows.value].map(([key, row]) => [key, row.roles.colors] as const), ANSWERS, "stored");
        same([...RACKS].map(([key, row]) => [key, kind.read(encodeBeast2For(Rack)(row), key).colors] as const), ANSWERS, "drafted");
        same([...kind.rowsOf(readRows([...RACKS].map(([key, row]) => ({ key, row }))))].map(([key, row]) => [key, row.roles.colors] as const), ANSWERS, "a window's");
    });

    test("the item whose function throws keeps its place, its words and its alarm", () => {
        const roles = kind.read(encodeBeast2For(Rack)(RACKS.get("A02")!), "A02");
        assert.deepEqual([roles.label, roles.position, roles.status.type === "some" ? roles.status.value.label : undefined], ["A02", some({ x: 4.0, y: 2.0 }), "Hot"]);
    });

    test("a draft answers for what it holds", () => {
        const draft = kind.read(encodeBeast2For(Rack)({ ...RACK, owner: "Granite Mill", units: 50n, kw: some(NaN) }), "A01");
        same([["A01", draft.colors]], new SortedMap<string, Colors>([["A01", [named("Granite Mill"), number(12), NOTHING, said("48 units")]]], byText), "changed");
    });

    test("one with no place yet, its kind's backlog's, as any other", () => {
        const Loose = StructType({ ...Rack.fields, x: OptionType(FloatType), y: OptionType(FloatType) });
        const loose = recordHandle(DictType(StringType, Loose), new SortedMap([...RACKS].map(([key, row]) => [key, { ...row, x: none, y: none }] as const) as never, byText),
            "spec_schematic_color_loose");
        const backlog = kindOf({ color: {
            owner: Color.category(Loose, "owner"), code: Color.range(Loose, (rack) => rack.code.parse(FloatType), { min: 0, max: 40 }),
        } }, loose as never);
        const rows = backlog.rows();
        if (rows.type !== "some") assert.fail("expected the racks read");
        assert.ok([...rows.value.values()].every((row) => row.roles.position.type === "none"));
        same([...rows.value].map(([key, row]) => [key, row.roles.colors] as const),
            new SortedMap<string, Colors>([...ANSWERS].map(([key, colors]) => [key, colors.slice(0, 2)]), byText), "the backlog's");
    });
});

describe("what a kind carries of its colourings", () => {
    test("read whole, a field's values and its ends are every row's, and its status's words and tones its colouring's own", () => {
        const { colorings } = kindOf({
            color: { owner: Color.category(Rack, "owner"), kw: Color.range(Rack, "kw"), alarm: Color.category(Rack, "alarm") },
            status: { field: "alarm", cases: {
                ok: { label: "OK", tone: variant("success", null), ring: false }, warm: { label: "Warm", tone: variant("warning", null), ring: false },
                hot: { label: "Too hot", tone: variant("danger", null), ring: false },
            } },
        });
        const [owner, kw, alarm] = colorings;
        const printed = printFor(StringType);
        assert.ok(equalFor(ColoringType)(owner!, {
            key: "owner", label: "Owner", field: some("owner"), column: none,
            by: variant("category", {
                values: ["Granite Mill", "Harbour Labs", "Northwind Media"].map((value) => ({ value: printed(value), label: "" })), more: false,
                colors: new SortedMap([], byText) as never, unset: false,
            }),
        }));
        if (kw!.by.type !== "range" || alarm!.by.type !== "category") assert.fail("expected a range, and a category");
        assert.deepEqual([kw!.by.value.min, kw!.by.value.max, kw!.by.value.unset], [some(2), some(8), true]);
        assert.deepEqual(alarm!.by.value.values.map(({ value, label }) => [value, label]), [[".hot", "Too hot"], [".ok", "OK"], [".warm", "Warm"]]);
        assert.deepEqual([...alarm!.by.value.colors].map(([value, color]) => [value, color.type]), [[".hot", "danger"], [".ok", "success"], [".warm", "warning"]]);
    });

    test("the same read only, bound Data.bind", () => {
        const color = { owner: Color.category(Rack, "owner"), kw: Color.range(Rack, "kw") };
        assert.ok(equalFor(ArrayType(ColoringType))(kindOf({ color }, dataHandle(Racks, RACKS, "spec_schematic_color_racks") as never).colorings, kindOf({ color }).colorings));
    });

    test("one whose `color` is a function is as it was: each item's own colour, and no colouring", () => {
        const kind = kindOf({ color: (rack: ExprType<typeof Rack>, key: ExprType<StringType>) => key.equal("A02").ifElse(
            () => some("status.warn"), () => East.value(some(rack.name), OptionType(StringType))) });
        assert.deepEqual(kind.colorings, []);
        assert.deepEqual([...RACKS].map(([key, row]) => { const { color, colors } = kind.read(encodeBeast2For(Rack)(row), key); return [color, colors]; }),
            [[some("A01"), []], [some("status.warn"), []], [some("A03"), []]]);
    });

    test("one that lists none has none, its items none of their own colour and no answer", () => {
        for (const config of [{}, { color: undefined }, { color: {} }]) {
            const kind = kindOf(config);
            const { color, colors } = kind.read(encodeBeast2For(Rack)(RACK), "A01");
            assert.deepEqual([kind.colorings, color, colors], [[], none, []]);
        }
    });
});

// ============================================================================
// A record read a page at a time
// ============================================================================

const paged = e3.record("spec_schematic_color_paged", Racks, {
    initial: new Map(),
    indexes: (index) => ({
        schematic_color_paged_by_area: index.area({ x: "x", y: "y", width: "w", height: "h", at: "centre", cell: 0.01 }),
        schematic_color_paged_by_owner: index.on(["owner"]),
        schematic_color_paged_by_kw: index.on(["kw"]),
        schematic_color_paged_by_owner_area: index.area({ on: ["owner"], x: "x", y: "y", width: "w", height: "h", at: "centre", cell: 0.01 }),
        schematic_color_paged_by_owner_kw: index.on(["owner", "kw"]),
    }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** The colourings of a Schematic over the paged record, its source listing `indexes`, scoped as the page is. */
const pagedOf = (color: object, indexes: readonly string[], scope?: object) => built(SchematicPayloadType, ($) => {
    const bound = $.let(Record.bind(paged));
    const entries = $.let(Data.bindPaged(paged));
    const slice = Slice.bindRecords("spec.schematic.color.paged", {
        racks: { source: Data.bindPaged(paged, { indexes: indexes as never }), ...(scope === undefined ? {} : { scope }) },
    } as never);
    return Schematic.Payload({ extent: { width: 20, height: 10 }, slice: { slice }, items: { racks: Schematic.items(bound, { ...ROLES, entries, color } as never) } });
}).items[0]!.colorings;

describe("a record read a page at a time", () => {
    const AREA = "schematic_color_paged_by_area", OWNER = "schematic_color_paged_by_owner", KW = "schematic_color_paged_by_kw";

    test("a field a listed index starts with is left to the slice: the wire names it, and holds no values and no ends", () => {
        const [owner, kw] = pagedOf({ owner: Color.category(Rack, "owner"), kw: Color.range(Rack, "kw") }, [AREA, OWNER, KW]);
        if (owner!.by.type !== "category" || kw!.by.type !== "range") assert.fail("expected a category, and a range");
        assert.deepEqual([owner!.field, owner!.by.value.values, owner!.by.value.more], [some("owner"), [], false]);
        assert.deepEqual([kw!.field, kw!.by.value.min, kw!.by.value.max, kw!.by.value.unset], [some("kw"), none, none, true]);
    });

    test("with no such index it is refused, naming the one to list, or what to give; an area index led by the field is none", () => {
        assert.throws(() => pagedOf({ owner: Color.category(Rack, "owner") }, [AREA, "schematic_color_paged_by_owner_area"]),
            { message: "Schematic: color 'owner' has no values — list an index that starts with 'owner' in Data.bindPaged's indexes, or give it values" });
        assert.throws(() => pagedOf({ kw: Color.range(Rack, "kw") }, [AREA, OWNER]),
            { message: "Schematic: color 'kw' has no ends — list an index that starts with 'kw' in Data.bindPaged's indexes, or give it min and max" });
        assert.throws(() => pagedOf({ twice: Color.range(Rack, (rack) => rack.units.multiply(2n)) }, [AREA, OWNER, KW]),
            { message: "Schematic: color 'twice' has no ends — give it min and max" });
        assert.doesNotThrow(() => pagedOf({ owner: Color.category(Rack, "owner", { values: ["Harbour Labs"] }), kw: Color.range(Rack, "kw", { min: 0, max: 12 }) }, [AREA]));
    });

    test("on a scoped page the index starts with the scope's fields, and a field of the scope is the scope's own", () => {
        const scope = { owner: ["Harbour Labs"] };
        const scoped = ["schematic_color_paged_by_owner_area", OWNER];
        const [kw, owner] = pagedOf({ kw: Color.range(Rack, "kw"), owner: Color.category(Rack, "owner") }, [...scoped, "schematic_color_paged_by_owner_kw"], scope);
        assert.deepEqual([kw!.field, owner!.field], [some("kw"), some("owner")]);
        assert.throws(() => pagedOf({ kw: Color.range(Rack, "kw") }, scoped, scope), {
            message: "Schematic: color 'kw' has no ends — beside the scope ('owner') it needs one index led by the scope's fields, then 'kw' — " +
                "by_owner_kw: index.on([\"owner\", \"kw\"]) among the record's indexes, listed in Data.bindPaged's indexes, or give it min and max",
        });
    });
});

// ============================================================================
// The payload, and every refusal
// ============================================================================

describe("the Schematic's `initialColor`, and a name two of its item kinds share", () => {
    test("it carries the one it starts with, and none where it names none", () => {
        assert.ok(equalFor(OptionType(StringType))(floorOf({ racks: COLOR() }, "owner").initialColor, some("owner")));
        assert.equal(floorOf({ racks: COLOR() }).initialColor.type, "none");
    });

    test("one name over two kinds is carried by both, where the one helper made them over the one type", () => {
        const payload = floorOf({ racks: { by: Color.category(Rack, "owner") }, frames: { by: Color.category(Rack, "code") }, pumps: () => none }, "by");
        assert.deepEqual(payload.items.map((kind) => kind.colorings.map(({ key, field }) => [key, field])), [[["by", some("owner")]], [["by", some("code")]], []]);
    });

    test("else, and for a name none of its kinds lists, it is refused", () => {
        assert.throws(() => floorOf({ racks: { by: Color.category(Rack, "owner") }, frames: { by: Color.range(Rack, "kw") } }),
            { message: "Schematic: color 'by' is a category of text on 'racks' and a range on 'frames' — give one another name" });
        assert.throws(() => floorOf({ racks: COLOR() }, "power"), { message: "Schematic: initialColor 'power' is none of its colourings (owner, code, kw, limits)" });
        assert.throws(() => floorOf({ racks: () => none }, "owner"), { message: "Schematic: initialColor 'owner' is none of its colourings (none)" });
    });
});

describe("a colouring is refused as the Schematic is built, naming it and what to change", () => {
    const refused = (color: unknown, message: string) => assert.throws(() => floorOf({ racks: color }), { message });

    test("one no Color helper made, one named with a whole number, and one over other rows", () => {
        refused({ owner: "owner" }, "Schematic: color 'owner' is made by no Color helper — give it Color.category, Color.range or Color.when");
        refused({ 1: Color.category(Rack, "owner") }, "Schematic: color '1' is named with a whole number — name it in words");
        const Other = StructType({ owner: StringType });
        assert.throws(() => floorOf({ racks: { owner: Color.category(Other, "owner") } }),
            /^Error: Schematic: color 'owner' is over rows of \.Struct .*, and the kind's are of \.Struct .* — give the helper the kind's row type$/);
    });

    test("a function with no values and one with no ends, ends that draw no scale, a middle past them, and conditions that say nothing", () => {
        refused({ first: Color.category(Rack, (rack) => rack.owner.substring(0n, 1n)) }, "Schematic: color 'first' has no values — give it values");
        refused({ twice: Color.range(Rack, (rack) => rack.units.multiply(2n)) }, "Schematic: color 'twice' has no ends — give it min and max");
        refused({ kw: Color.range(Rack, "kw", { min: 4, max: 0 }) }, "Schematic: color 'kw' runs from 4 to 0 — min is below max, both finite");
        refused({ kw: Color.range(Rack, "kw", { min: 0, max: 4, middle: 9 }) }, "Schematic: color 'kw' runs from 0 to 4, and its middle is 9 — middle is between min and max");
        refused({ limits: Color.when(Rack, []) }, "Schematic: color 'limits' has no conditions");
        const twice = { label: "48 units", color: "info", if: (rack: ExprType<typeof Rack>) => rack.units.greaterEqual(48n) } as const;
        refused({ limits: Color.when(Rack, [twice, twice]) }, "Schematic: color 'limits' has two conditions with the words '48 units' — give each its own");
    });

    test("a `color` that is neither a function nor an object, and a function giving another type", () => {
        assert.throws(() => floorOf({ racks: "owner" }),
            { message: "Schematic.items: \"Rack\": `color` is an accessor giving an item's own colour, (row, key) => an Option of a String, a theme colour token, " +
                "or the ways its items may be coloured, by name: { owner: Color.category(RowType, \"owner\") }" });
        assert.throws(() => floorOf({ racks: (rack: ExprType<typeof Rack>) => rack.kw }), /^Error: Schematic\.items: "Rack": `color` returns an Option of a String, a theme colour token — and this one returns /);
    });
});

/** What `Schematic.items` takes as its `color`, and what is refused as it is typed: never run. */
export function colorTyped($: BlockBuilder<NullType>): void {
    const bound = $.let(Record.bind(paged));
    Schematic.items(bound, { ...ROLES, color: (rack, key) => key.equal("A01").ifElse(() => some("status.warn"), () => some(rack.name)) });
    Schematic.items(bound, { ...ROLES, color: { owner: Color.category(Rack, "owner"), twice: Color.range(Rack, (rack) => rack.units.multiply(2n), { min: 0, max: 96 }) } });
    const Other = StructType({ owner: StringType });
    // @ts-expect-error — a colouring over rows of another type
    Schematic.items(bound, { ...ROLES, color: { owner: Color.category(Other, "owner") } });
    // @ts-expect-error — a plain object in a helper's place
    Schematic.items(bound, { ...ROLES, color: { owner: { field: "owner" } } });
    // @ts-expect-error — a field's name, which is neither
    Schematic.items(bound, { ...ROLES, color: "owner" });
}
