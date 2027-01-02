/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the Sheet's modules load east-ui-components' entry,
 * which needs one as it loads (#1179).
 *
 * Where a Sheet's and a Record's rows show a colouring (east-workspace#2172):
 * in the cell of the column it names, for the kinds of column whose cells take
 * a colour; and, for every other kind, a column folded away, one the
 * grid does not draw and a colouring of none, beside the row's number — or,
 * on a grid that draws no numbers, before the first words of the row; and on a
 * phone, over every window of its columns, in view. Then what
 * the cell wears: a value's swatch, a number's fill, and a state's own.
 */

import { describe, expect, test } from "vitest";
import type { ItemLook } from "../shared/color/look.js";
import { category, range } from "../shared/color/color-slice.test-utils.js";
import { cellColorOf, groupColorPlace, rowColorPlace, sameColorPlace, withColorWords, type SheetColorPlace } from "./colors.js";
import { holdsData } from "./RowSource.js";
import type { SheetColumnIndex, SheetColumnMeta, SheetKind } from "./model.js";
import type { SheetGroupValue } from "./values.js";

/** Columns drawn, by their kinds: one to a kind, its key the kind's own name. */
function drawn(kinds: readonly SheetKind[], over: Partial<SheetColumnMeta> = {}): SheetColumnIndex {
    const list = kinds.map((kind) => ({ key: kind, kind, ...over }) as unknown as SheetColumnMeta);
    return { list, byKey: new Map(list.map((meta) => [meta.key, meta])), totalWidth: 0 };
}
const BY_NUMBER: SheetColorPlace = { c: undefined, own: false, number: false };
const own = (c: number, number = false): SheetColorPlace => ({ c, own: true, number });

const WORDS: readonly SheetKind[] = ["text", "date", "stamped", "reference", "lookup", "boolean", "custom"];
const NUMBERS: readonly SheetKind[] = ["quantity", "integer"];
/** The kinds whose cells draw colours or parts of their own. */
const PARTS: readonly SheetKind[] = ["title", "enum", "set", "link", "action", "variant", "cycle", "toggle", "person", "age", "audit", "trace", "sparkline", "meter", "button"];

describe("where a row shows a colouring", () => {
    test("in its column's cell, for words, dates, ticks and numbers", () => {
        const columns = drawn(["enum", ...WORDS, ...NUMBERS]);
        expect(WORDS.map((kind) => rowColorPlace(category("by", { column: kind }), columns, true))).toEqual(WORDS.map((_kind, i) => own(i + 1)));
        expect(NUMBERS.map((kind) => rowColorPlace(range("by", { column: kind }), columns, true))).toEqual(NUMBERS.map((_kind, i) => own(WORDS.length + 1 + i, true)));
    });

    test("beside its number, for a column whose cells draw colours or parts of their own", () => {
        const columns = drawn(["text", ...PARTS]);
        expect(PARTS.map((kind) => [kind, rowColorPlace(category("by", { column: kind }), columns, true)])).toEqual(PARTS.map((kind) => [kind, BY_NUMBER]));
    });

    test("in the column it names, whatever field it is by; beside the number for one not drawn, one folded away, and a function that names none", () => {
        const columns = drawn(["text", "quantity"]);
        expect(rowColorPlace(category("by", { field: "text", column: "quantity" }), columns, true)).toEqual(own(1, true));
        expect(rowColorPlace(category("by", { column: "quantity" }), columns, true)).toEqual(own(1, true));
        expect([rowColorPlace(category("by", { column: "zone" }), columns, true), rowColorPlace(category("by"), columns, true)]).toEqual([BY_NUMBER, BY_NUMBER]);
        const folded = drawn(["text", "quantity"], { fold: { id: "f" } as never });
        expect(rowColorPlace(category("by", { column: "text" }), folded, true)).toEqual(BY_NUMBER);
    });

    test("with no numbers drawn, before the words of the first cell that holds data", () => {
        const columns = drawn(["button", "text", "quantity"]);
        expect(rowColorPlace(category("by"), columns, false)).toEqual({ c: 1, own: false, number: false });
        expect(rowColorPlace(category("by", { column: "quantity" }), columns, false)).toEqual(own(2, true));
    });

    test("on a phone, in its column while that is in view, else before the first words in view: over every window, each column pinned in turn and none", () => {
        const columns = drawn(["button", "text", "quantity", "enum", "action", "date"]), all = columns.list.map((_meta, c) => c);
        const colorings = [...columns.list.map((meta) => category("by", { column: meta.key })), category("by")];
        let own = 0, alone = 0;
        for (const pin of [undefined, 0]) for (const size of [1, 2, 3]) for (let first = pin === undefined ? 0 : 1; first + size <= all.length; first++) {
            const view = [...(pin === undefined ? [] : [pin]), ...all.slice(first, first + size)];
            for (const [at, coloring] of colorings.entries()) {
                const place = rowColorPlace(coloring, columns, false, view), whole = rowColorPlace(coloring, columns, false);
                const said = `${coloring.key} at ${String(at)} over ${view.join(", ")}`;
                expect(view, said).toContain(place.c);
                if (whole.own && view.includes(at)) { own += 1; expect(place, said).toEqual(whole); continue; }
                alone += 1;
                // The first in view that holds data; with none, the first in view.
                expect(place, said).toEqual({ c: view.find((c) => holdsData(columns.list[c]!)) ?? view[0], own: false, number: false });
            }
        }
        expect([own, alone].every((n) => n > 20)).toBe(true);
        // A grid that draws its rows' numbers keeps them in view: its columns are in no window.
        expect(rowColorPlace(category("by", { column: "date" }), columns, true)).toEqual({ c: 5, own: true, number: false });
    });

    test("one place is one, whatever object says it", () => {
        const places = [undefined, BY_NUMBER, own(0), own(1), own(1, true), { c: 1, own: false, number: false }];
        for (const [i, a] of places.entries()) for (const [j, b] of places.entries()) expect(sameColorPlace(a, b === undefined ? undefined : { ...b }), `${i}, ${j}`).toBe(i === j);
    });

    test("a group's own row: in the cell of its band that shows the field, else beside its number, or before its title", () => {
        const columns = drawn(["text", "quantity", "enum"]);
        const band = new Map([["quantity", { key: "quantity", kind: "quantity" }], ["enum", { key: "enum", kind: "enum" }]] as never) as ReadonlyMap<string, SheetColumnMeta>;
        const group = { cells: [{ key: "quantity", field: "load" }, { key: "enum", field: "status" }] } as unknown as SheetGroupValue;
        const at = (column: string | undefined, numbered = true) => groupColorPlace(category("by", column === undefined ? {} : { column }), group, band, columns, numbered);
        expect([at("load"), at("status"), at("name"), at(undefined)]).toEqual([own(1, true), BY_NUMBER, BY_NUMBER, BY_NUMBER]);
        expect([at("load", false), at("status", false)]).toEqual([own(1, true), { c: 0, own: false, number: false }]);
    });
});

describe("what its cell wears", () => {
    const look = (mark: "value" | "step" | "held" | "unset", swatch = mark === "value" || mark === "held") =>
        ({ props: { "data-item-color": mark }, swatch: swatch ? { "data-item-swatch": "" } : undefined, said: undefined }) as unknown as ItemLook;
    const wears = (mark: "value" | "step" | "unset", place: SheetColorPlace, filled = false) => {
        const held = look(mark === "unset" ? "unset" : "held"), plain = look(mark);
        const worn = cellColorOf({ mark: plain.props, look: plain, held, place }, filled)!;
        return [worn.look.props["data-item-color"], worn.fills, worn.swatch !== undefined];
    };

    test("a value's swatch before words; a step's fill, and a value's over a number", () => {
        expect([wears("value", own(0)), wears("step", own(0)), wears("step", own(0, true)), wears("value", own(0, true))])
            .toEqual([["value", false, true], ["step", true, false], ["step", true, false], ["value", true, false]]);
    });

    test("where a state fills the cell, the swatch alone; of no value, nothing", () => {
        expect([wears("value", own(0), true), wears("step", own(0, true), true), wears("value", own(0, true), true)]).toEqual([["held", false, true], ["held", false, true], ["held", false, true]]);
        expect([wears("unset", own(0)), wears("unset", own(0, true)), wears("unset", own(0), true), wears("unset", BY_NUMBER)]).toEqual([["unset", false, false], ["unset", false, false], ["unset", false, false], ["unset", false, false]]);
    });

    test("beside the number, a value's swatch, and a step's, whatever fills the row", () => {
        for (const filled of [false, true]) expect([wears("value", BY_NUMBER, filled), wears("step", BY_NUMBER, filled)]).toEqual([["value", false, true], ["held", false, true]]);
    });

    test("none of its own on, nothing", () => {
        expect([cellColorOf(undefined, false), cellColorOf({ mark: look("unset").props, look: undefined, held: undefined, place: BY_NUMBER }, false)]).toEqual([undefined, undefined]);
    });

    test("its words are the title's last line", () => {
        expect([withColorWords("Late", "Zone · North"), withColorWords(undefined, "Zone · North"), withColorWords("Late", undefined), withColorWords(undefined, undefined)])
            .toEqual(["Late\nZone · North", "Zone · North", "Late", undefined]);
    });
});
