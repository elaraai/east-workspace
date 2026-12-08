/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A button cell (`Record.column.button`, east-workspace#1915): the examples
 * (`recordButton`, `recordButtonIcon`) evaluate, read the presses from e3 and
 * declare the one record their Saves commit to; the column's kind on the wire —
 * its label, its icon, what it draws by default in each of the three
 * situations, the 44px an icon alone is given, and the keys of its rule cells,
 * none where the app gave no rule; its cell `Null` and the rule cells each row
 * carries — what the control does, whether the row has one and why it is off —
 * for a row whose control is on, one whose control is off and one without one;
 * its press calling the app with the row's key at the record's key type, read
 * back from the row's id; and every refusal, naming the column. How the
 * control draws, presses and is held is the renderer's (e3-ui-components).
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, East, IntegerType, NullType, OptionType, RefType, StringType, StructType, equalFor, none, printFor, ref, some, variant, type ValueTypeOf,
} from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import { Data, Record, RecordPayloadType, Sheet, SheetButtonKindType, createSheetRootWith, deriveManifest } from "@elaraai/e3-ui/internal";
import { refusingPlatform } from "../refusing-platform.js";
import * as ex from "./record-button.examples.js";
import { PlannedPress, recordHoldPresses } from "./record-hold.examples.js";
import { RowClickBench, recordRowClickBenches } from "./record-row-click.examples.js";

describeEast("Record — a button cell (east-workspace#1915)", test => {
    Assert.examples(test, {
        recordButton: ex.recordButton,
        recordButtonIcon: ex.recordButtonIcon,
    });
}, { platformFns: TestImpl });

// ── Fixtures: three presses — one whose page opens, one with nothing planned yet, and one idle ──

type PressValue = ValueTypeOf<typeof PlannedPress>;
/** A press on the plan, its inks and shifts left empty: none of them is a column here. */
function press(name: string, status: string, planned: boolean): PressValue {
    return {
        name, hall: "Hall 1", lead: "A. Morgan", status,
        inks: { cyan: none, magenta: none, yellow: none, black: none }, shifts: { day: none, night: none }, notes: "",
        plan: planned ? some(variant("planned", null)) : none,
    };
}
const PRESSES: PressValue[] = [press("Press 1", "running", true), press("Press 4", "setup", false), press("Press 6", "idle", true)];

/** What a press calls: nothing, for a check of the payload alone. */
const NO_PRESS = East.function([StringType], NullType, (_$, _key) => null);

/** The Page column of `recordButton`: its icon and label, its tip, a row without one where idle, off where nothing is planned. */
const PAGE = Record.column.button(PlannedPress, {
    header: "Page", label: "Open", icon: "arrow-up-right-from-square",
    tip: (p) => East.str`Opens ${p.name}'s page`,
    when: (p) => East.notEqual(p.status, "idle"),
    disabled: (p) => p.plan.hasTag("none").ifElse(
        () => East.value(some(East.str`${p.name} has no page yet`), OptionType(StringType)),
        () => East.value(none, OptionType(StringType)),
    ),
    onPress: NO_PRESS,
});

const COLUMNS = {
    hall:    Record.column.text(PlannedPress, { header: "Hall" }),
    page:    PAGE,
    // A label alone, and no rule over the row.
    reorder: Record.column.button(PlannedPress, { header: "Inks", label: "Reorder", onPress: NO_PRESS }),
    // An icon alone: 44px wide where no width is given.
    icon:    Record.column.button(PlannedPress, { label: "Open", icon: "arrow-up-right-from-square", shows: "icon", onPress: NO_PRESS }),
    // An icon alone given a width of its own.
    wide:    Record.column.button(PlannedPress, { label: "Open", icon: "arrow-up-right-from-square", shows: "icon", width: "56px", onPress: NO_PRESS }),
};

type Root = ValueTypeOf<typeof Sheet.Types.Root>;
type Cell = ValueTypeOf<typeof Sheet.Types.Cell>;
const sameCell = equalFor(Sheet.Types.Cell);
const printCell = printFor(Sheet.Types.Cell);
const sameWidth = equalFor(OptionType(StringType));

/** What a button column's kind says, but its press: a function, which is called, never compared. */
const ButtonSaysType = StructType({
    label: StringType, icon: OptionType(StringType), shows: SheetButtonKindType.fields.shows,
    tip: OptionType(StringType), when: OptionType(StringType), disabled: OptionType(StringType),
});
type ButtonSays = ValueTypeOf<typeof ButtonSaysType>;
const sameSays = equalFor(ButtonSaysType);
const printSays = printFor(ButtonSaysType);

/** The presses' root, inline — each row identified by its name — with the Record's kinds. */
const ROOT: Root = East.compile(East.function([], Sheet.Types.Root, ($) => {
    const rows = $.const(PRESSES, ArrayType(PlannedPress));
    return createSheetRootWith(rows, COLUMNS, { id: "name" }, { recordKinds: true });
}), [])();

/** A column of the root, by its key. */
function columnOf(key: string): Root["columns"][number] {
    return ROOT.columns.find((c) => equalFor(StringType)(c.key, key)) ?? assert.fail(`no column ${key}`);
}

/** What a button column's kind says, by the column's key. */
function saysOf(key: string): ButtonSays {
    const kind = columnOf(key).kind;
    if (kind.type !== "button") assert.fail(`column ${key} is a ${kind.type} column`);
    const { label, icon, shows, tip, when, disabled } = kind.value;
    return { label, icon, shows, tip, when, disabled };
}

/** A row's cell, by the row's id and the cell's key; `undefined` where the row carries none. */
function cellOf(id: string, key: string): Cell | undefined {
    if (ROOT.rows.type !== "inline") assert.fail(`expected inline rows, got ${ROOT.rows.type}`);
    const row = ROOT.rows.value.find((r) => equalFor(StringType)(r.id, id)) ?? assert.fail(`no row ${id}`);
    return row.cells.get(key);
}

/** Asserts a row's cell. */
function assertCell(id: string, key: string, expected: Cell): void {
    const cell = cellOf(id, key) ?? assert.fail(`${id} carries no ${key}`);
    assert.ok(sameCell(cell, expected), `${id} ${key}: ${printCell(cell)}`);
}

/** What building the presses' root with these columns throws — over a Record, or a Sheet; `""` where it builds. */
function refusal(columns: Record<string, unknown>, recordKinds = true): string {
    try {
        East.function([], Sheet.Types.Root, ($) => {
            const rows = $.const(PRESSES, ArrayType(PlannedPress));
            return createSheetRootWith(rows, { hall: COLUMNS.hall, ...columns }, { id: "name" }, { recordKinds });
        });
        return "";
    } catch (e) {
        return e instanceof Error ? e.message : String(e);
    }
}

describe("the button examples", () => {
    test("each reads its presses from e3, and declares the one record its Saves commit to", () => {
        for (const example of [ex.recordButton, ex.recordButtonIcon]) {
            const manifest = deriveManifest(example.fn);
            assert.deepEqual([...new Set(manifest.records)], [recordHoldPresses.name]);
        }
    });
});

describe("a button column on the wire", () => {
    test("its kind carries its label, its icon, what it draws and the keys of its rule cells", () => {
        const expected: ButtonSays = {
            label: "Open", icon: some("arrow-up-right-from-square"), shows: variant("both", null),
            tip: some("$tip:page"), when: some("$when:page"), disabled: some("$disabled:page"),
        };
        assert.ok(sameSays(saysOf("page"), expected), printSays(saysOf("page")));
    });

    test("it draws both where it gives an icon, its label alone where it gives none, and an icon alone where it says so", () => {
        const shows = (key: string) => printFor(SheetButtonKindType.fields.shows)(saysOf(key).shows);
        assert.ok(equalFor(SheetButtonKindType.fields.shows)(saysOf("page").shows, variant("both", null)), shows("page"));
        assert.ok(equalFor(SheetButtonKindType.fields.shows)(saysOf("reorder").shows, variant("label", null)), shows("reorder"));
        assert.ok(equalFor(SheetButtonKindType.fields.shows)(saysOf("icon").shows, variant("icon", null)), shows("icon"));
    });

    test("a rule it was given none of has no cell: its key is none", () => {
        const expected: ButtonSays = { label: "Reorder", icon: none, shows: variant("label", null), tip: none, when: none, disabled: none };
        assert.ok(sameSays(saysOf("reorder"), expected), printSays(saysOf("reorder")));
    });

    test("an icon alone is 44px wide where no width is given, and keeps one it is given", () => {
        assert.ok(sameWidth(columnOf("icon").width, some("44px")));
        assert.ok(sameWidth(columnOf("wide").width, some("56px")));
        assert.ok(sameWidth(columnOf("reorder").width, none));
    });

    test("it sits on no field and is never written", () => {
        for (const key of ["page", "reorder", "icon"]) {
            assert.equal(columnOf(key).editable, false, `${key} is written`);
            assert.ok(equalFor(Sheet.Types.Column.fields.from)(columnOf(key).from, none));
        }
    });
});

describe("a button column's cells", () => {
    test("its cell is Null in every row", () => {
        for (const name of ["Press 1", "Press 4", "Press 6"]) assertCell(name, "page", variant("Null", null));
    });

    test("a row whose control is on carries what it does, that it has one, and no reason", () => {
        assertCell("Press 1", "$tip:page", variant("String", "Opens Press 1's page"));
        assertCell("Press 1", "$when:page", variant("Boolean", true));
        assertCell("Press 1", "$disabled:page", variant("Null", null));
    });

    test("a row whose control is off carries why", () => {
        assertCell("Press 4", "$when:page", variant("Boolean", true));
        assertCell("Press 4", "$disabled:page", variant("String", "Press 4 has no page yet"));
    });

    test("a row without one carries that it has none", () => {
        assertCell("Press 6", "$when:page", variant("Boolean", false));
    });

    test("a column with no rules carries no rule cell", () => {
        for (const rule of ["tip", "when", "disabled"]) {
            assert.equal(cellOf("Press 1", `$${rule}:reorder`), undefined, `Press 1 carries $${rule}:reorder`);
        }
    });
});

describe("a button column's press", () => {
    test("calls the app with the row's key at the record's key type: an Integer-keyed bench's key arrives as the Integer its row's id is the text of", () => {
        // Over a window, the payload is built — and the press heard — without reading the record.
        const heard = East.compile(East.function([], IntegerType, ($) => {
            const key = $.let(ref(0n), RefType(IntegerType));
            const onPress = $.const(East.function([IntegerType], NullType, ($2, bench) => { $2(key.update(bench)); }));
            const payload = $.const(Record.Payload({
                record: Record.bind(recordRowClickBenches), window: Data.bindPaged(recordRowClickBenches), edits: { insertRows: false },
                columns: {
                    name: Record.column.title(RowClickBench, { header: "Bench" }),
                    open: Record.column.button(RowClickBench, { header: "Bench page", label: "Open", onPress }),
                },
            }));
            // The columns in the map's order: the press is the second's.
            $(payload.sheet.columns.get(1n).kind.unwrap("button").press("7"));
            return key.get();
        }), refusingPlatform)();
        assert.ok(equalFor(IntegerType)(heard, 7n), `heard bench ${printFor(IntegerType)(heard)}`);
    });

    test("calls the app with a String key as the row's id is", () => {
        const heard = East.compile(East.function([], StringType, ($) => {
            const key = $.let(ref(""), RefType(StringType));
            const onPress = $.const(East.function([StringType], NullType, ($2, name) => { $2(key.update(name)); }));
            const rows = $.const(PRESSES, ArrayType(PlannedPress));
            const root = $.const(createSheetRootWith(rows, { page: Record.column.button(PlannedPress, { label: "Open", onPress }) }, { id: "name" }, { recordKinds: true }));
            $(root.columns.get(0n).kind.unwrap("button").press("Press 4"));
            return key.get();
        }), [])();
        assert.ok(equalFor(StringType)(heard, "Press 4"), `heard ${heard}`);
    });
});

describe("a button column's refusals", () => {
    test("an icon alone, or an icon and its label, with no icon", () => {
        assert.equal(refusal({ page: Record.column.button(PlannedPress, { label: "Open", shows: "icon", onPress: NO_PRESS }) }),
            "Sheet: button column \"page\" shows an icon alone, and gives no `icon` — give it a Font Awesome solid icon's name, or show its label alone (`shows: \"label\"`)");
        assert.equal(refusal({ page: Record.column.button(PlannedPress, { label: "Open", shows: "both", onPress: NO_PRESS }) }),
            "Sheet: button column \"page\" shows an icon and its label, and gives no `icon` — give it a Font Awesome solid icon's name, or show its label alone (`shows: \"label\"`)");
    });

    test("`each`: it makes no columns from data", () => {
        assert.equal(refusal({ page: Record.column.button(PlannedPress, { label: "Open", onPress: NO_PRESS, each: "presses" } as never) }),
            "Sheet: column \"page\" is a button column, which draws one control in each row and holds no value — it makes no columns from data, so give it no `each`");
    });

    test("`editable`, and every option of a column that holds a value", () => {
        const given = (extra: object) => refusal({ page: Record.column.button(PlannedPress, { label: "Open", onPress: NO_PRESS, ...extra } as never) });
        assert.equal(given({ editable: true }),
            "Sheet: button column \"page\" draws a control in each row and takes no `editable` — it edits nothing, in a read-only Record too — turn a row's control off with `disabled`");
        assert.equal(given({ value: (p: { name: unknown }) => p.name }),
            "Sheet: button column \"page\" draws a control in each row and takes no `value` — it holds no value to project — what its control does for a row is its `tip`");
        assert.equal(given({ fill: [] }), "Sheet: button column \"page\" draws a control in each row and takes no `fill` — it holds no value to fill");
        assert.equal(given({ detail: (p: { name: unknown }) => p.name }),
            "Sheet: button column \"page\" draws a control in each row and takes no `detail` — what its control does for a row is its `tip`");
    });

    test("a Sheet given the kind refuses it, as it does the Record's other kinds", () => {
        assert.equal(refusal({ page: PAGE }, false),
            "Sheet: column \"page\" is a button column, which a Record draws and a Sheet does not — show a system of records' rows with <Record>");
    });

    test("keyed by a field of the row", () => {
        assert.equal(refusal({ notes: Record.column.button(PlannedPress, { label: "Open", onPress: NO_PRESS }) as never }),
            "Sheet: button column \"notes\" shows no field — key it by a name of its own (\"open\"), not the row's \"notes\" field");
    });

    test("a rule over the row returning another type", () => {
        assert.equal(refusal({ page: Record.column.button(PlannedPress, { label: "Open", onPress: NO_PRESS, disabled: ((p: { name: unknown }) => p.name) as never }) }),
            "Sheet: button column \"page\" has a `disabled` returning String — it says why the row's control is off: Option<String>, `none` where it is on");
        assert.equal(refusal({ page: Record.column.button(PlannedPress, { label: "Open", onPress: NO_PRESS, when: ((p: { name: unknown }) => p.name) as never }) }),
            "Sheet: button column \"page\" has a `when` returning String — it says whether the row has a control: Boolean");
    });

    test("an `onPress` over another key type than the record's, naming the record's", () => {
        assert.throws(() => East.function([], RecordPayloadType, ($) => {
            const overText = $.const(East.function([StringType], NullType, (_$2, _key) => null));
            return Record.Payload({
                record: Record.bind(recordRowClickBenches), window: Data.bindPaged(recordRowClickBenches), edits: { insertRows: false },
                columns: {
                    name: Record.column.title(RowClickBench, { header: "Bench" }),
                    open: Record.column.button(RowClickBench, { label: "Open", onPress: overText }),
                },
            });
        }), /^Error: Record: button column "open"'s `onPress` is called with the row's key — East\.function\(\[K\], NullType, …\), K the rows' key type, here \.Integer$/);
    });
});
