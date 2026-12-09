/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { describe, expect, test } from "vitest";
import { none } from "@elaraai/east";
import type { SheetEntryHold } from "../sheet/index.js";
import type { SheetRowValue } from "../sheet/values.js";
import { createRecordTicks } from "./ticks.js";

/** A row as the Sheet reads it, and what it holds of it. */
function heldOf(id: string): SheetEntryHold {
    const wire: SheetRowValue = { id, owned: false, locked: none, cells: new Map(), lines: [], band: none, subRows: [] };
    return { draft: { id }, wire, place: none };
}

describe("a Record's ticks (#1579)", () => {
    test("a tick holds what the Sheet held of its row as it was ticked, and keeps it once the row is read no more", () => {
        const ticks = createRecordTicks();
        const read = new Map([["a", heldOf("a")], ["b", heldOf("b")]]);
        const a = read.get("a")!;
        ticks.holdWith((id) => read.get(id));
        ticks.toggle("a");
        // A scrolled away: the Sheet holds nothing of it, and its tick holds what it held.
        read.delete("a");
        ticks.toggle("c");
        expect([...ticks.held().keys()]).toEqual(["a", "c"]);
        expect(ticks.held().get("a")).toBe(a);
        expect(ticks.held().get("c")).toBeUndefined();
        expect(ticks.size()).toBe(2);
        // Ticked again among others, a row keeps what it held; unticked, it holds nothing.
        ticks.set(["a", "b"]);
        expect(ticks.held().get("a")).toBe(a);
        expect(ticks.held().get("b")).toBe(read.get("b"));
        ticks.toggle("a");
        expect([...ticks.held().keys()]).toEqual(["b"]);
        ticks.clear();
        expect(ticks.size()).toBe(0);
    });
});

/** Ten rows drawn in order, `r1` to `r10`: the run between two of them, as the grid draws them. */
const ROWS = Array.from({ length: 10 }, (_, i) => `r${i + 1}`);
function runOver(rows: readonly string[]) {
    return (from: string, to: string): readonly string[] | undefined => {
        const a = rows.indexOf(from);
        const b = rows.indexOf(to);
        if (a < 0 || b < 0) return undefined;
        const run = rows.slice(Math.min(a, b), Math.max(a, b) + 1);
        return a <= b ? run : run.reverse();
    };
}

describe("a run of ticks (east-workspace#1915, B5-11)", () => {
    test("⇧ on a box ticks every row from the box last pressed to it, as one change, and the box pressed keeps the ring", () => {
        const ticks = createRecordTicks();
        ticks.runWith(runOver(ROWS));
        let heard = 0;
        ticks.subscribe(() => { heard += 1; });
        ticks.press("r2", false);
        expect([...ticks.held().keys()]).toEqual(["r2"]);
        expect(ticks.rings("r2")).toBe(true);
        const before = ticks.version();
        heard = 0;
        ticks.press("r6", true);
        expect([...ticks.held().keys()]).toEqual(["r2", "r3", "r4", "r5", "r6"]);
        // One change: the rows take the look together.
        expect(ticks.version()).toBe(before + 1);
        expect(heard).toBe(1);
        expect(ticks.rings("r6")).toBe(true);
        expect(ticks.rings("r2")).toBe(false);
        // The next run starts from the box last pressed: upwards, the rows above it join.
        ticks.press("r8", true);
        expect(ticks.count(ROWS)).toBe(7);
    });

    test("⇧ on a ticked box unticks the run, leaving the rows outside it ticked", () => {
        const ticks = createRecordTicks();
        ticks.runWith(runOver(ROWS));
        ticks.set(["r1", "r2", "r3", "r4", "r5", "r6"]);
        ticks.press("r6", false);
        // r6 unticked by the plain press; a ⇧ press on ticked r3 unticks r3 to r6.
        ticks.press("r6", false);
        ticks.press("r3", true);
        expect([...ticks.held().keys()]).toEqual(["r1", "r2"]);
    });

    test("where the grid cannot say which rows stand between, or no box was pressed, ⇧ ticks the box alone", () => {
        const ticks = createRecordTicks();
        ticks.runWith(runOver(["r1", "r2", "r3"]));
        ticks.press("r5", true);
        expect([...ticks.held().keys()]).toEqual(["r5"]);
        // r5 is not drawn: the run from it cannot be known.
        ticks.press("r2", true);
        expect([...ticks.held().keys()]).toEqual(["r5", "r2"]);
        // A ⇧ press on the box last pressed is a plain press.
        ticks.press("r2", true);
        expect([...ticks.held().keys()]).toEqual(["r5"]);
    });

    test("the ring goes as asked, and with Clear; the run's start goes with Clear and follows its row", () => {
        const ticks = createRecordTicks();
        ticks.runWith(runOver(ROWS));
        let heard = 0;
        ticks.subscribe(() => { heard += 1; });
        ticks.press("r3", false);
        const version = ticks.version();
        heard = 0;
        ticks.unring();
        // The ring alone moves no tick: the header and the app hear nothing of it.
        expect(ticks.rings("r3")).toBe(false);
        expect(ticks.version()).toBe(version);
        expect(heard).toBe(1);
        ticks.unring();
        expect(heard).toBe(1);
        // The run still starts from the box last pressed.
        ticks.press("r5", true);
        expect(ticks.count(ROWS)).toBe(3);
        // A row moved under another key takes its box's ring and the run's start with it.
        ticks.follow(new Map([["r5", "r5b"]]));
        expect(ticks.rings("r5b")).toBe(true);
        ticks.runWith(runOver(ROWS.map((id) => (id === "r5" ? "r5b" : id))));
        ticks.press("r7", true);
        expect(ticks.count(ROWS)).toBe(4);
        ticks.clear();
        expect(ticks.size()).toBe(0);
        expect(ticks.rings("r7")).toBe(false);
        ticks.press("r9", true);
        expect([...ticks.held().keys()]).toEqual(["r9"]);
    });

    test("a box pressed that ticks its row puts the grid's ring on it — a run's too, at the box pressed; one that unticks, and every other change of the ticks, ring nothing (ruled 8 Dec 2026)", () => {
        const ticks = createRecordTicks();
        ticks.runWith(runOver(ROWS));
        const rung: string[] = [];
        ticks.ringWith((id) => { rung.push(id); });
        ticks.press("r2", false);
        expect(rung).toEqual(["r2"]);
        // A run ticked from r2 to r5: the ring goes to the box pressed, the row last ticked.
        ticks.press("r5", true);
        expect(rung).toEqual(["r2", "r5"]);
        // r5 pressed again unticks it, and a run unticked from it: the ring stays where it is.
        ticks.press("r5", false);
        ticks.press("r3", true);
        expect([[...ticks.held().keys()], rung]).toEqual([["r2"], ["r2", "r5"]]);
        // The header's box, a toggle, Untick and Clear ring nothing.
        ticks.set(ROWS);
        ticks.toggle("r9");
        ticks.untick(["r1"]);
        ticks.clear();
        expect(rung).toEqual(["r2", "r5"]);
    });

    test("a row an Undo took away takes the ring and the run's start with it; Untick takes exactly the rows given", () => {
        const ticks = createRecordTicks();
        ticks.runWith(runOver(ROWS));
        ticks.press("r4", false);
        ticks.drop((id) => id === "r4");
        expect(ticks.size()).toBe(0);
        expect(ticks.rings("r4")).toBe(false);
        ticks.press("r6", true);
        expect([...ticks.held().keys()]).toEqual(["r6"]);
        ticks.set(["r1", "r2", "r3", "r6"]);
        const version = ticks.version();
        ticks.untick(["r2", "r6", "r9"]);
        expect([...ticks.held().keys()]).toEqual(["r1", "r3"]);
        expect(ticks.version()).toBe(version + 1);
        ticks.untick(["r9"]);
        expect(ticks.version()).toBe(version + 1);
    });
});
