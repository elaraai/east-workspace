/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the Sheet's modules load east-ui-components' entry,
 * which needs one as it loads (#1179).
 *
 * The state machine's transition table (Sheet Spec §6.1, §5 rows 13–14):
 * the esc ladder, the commit directions, retained invalid draft input, the printable seed, whole-row deletion, a
 * fill — a paste over a range, the fill handle's drag, ⌘D (east-workspace#1915) — and an edit a lock refuses, said at
 * its cell (east-workspace#2079).
 */

import { describe, test, expect } from "vitest";
import { variant } from "@elaraai/east";
import { editUnchanged, initialSheetState, sheetStoreReducer, initialSheetStore, type SheetMachineCtx, type SheetUiState, type SheetEvent, type SheetEffect } from "./sheet-state.js";
import type { SheetCellValue } from "./values.js";
import { fillRows, fillTargets, type SheetNotice } from "./sheet-types.js";
import { noticeText, SHEET_WORDS, sheetWords } from "./words.js";
import { sheetMessages } from "./messages.js";
import { cell, ctxOf, ekey, key, run } from "./sheet-state.test-utils.js";

/** The footer's line for the message a transition left — the machine leaves data, worded in English here (#861). */
const said = (msg: SheetNotice | null): string => (msg === null ? "" : noticeText(msg, SHEET_WORDS));

describe("movement", () => {
    test("arrows move the ring and report; shift extends a range", () => {
        const { state, effects } = run(initialSheetState(), [key("ArrowDown"), key("ArrowRight"), key("ArrowRight", { shift: true })]);
        expect(state.sel).toEqual({ r: 1, c: 1 });
        expect(state.selEnd).toEqual({ r: 1, c: 2 });
        expect(effects.filter((e) => e.t === "emit.select")).toHaveLength(2);
    });

    test("↓ on the last row appends — unless a lens is active or the source is unexhausted", () => {
        const at = initialSheetState({ r: 3, c: 0 });
        expect(run(at, [key("ArrowDown")]).state).toMatchObject({ sel: { r: 4, c: 0 }, appended: 1 });
        expect(run(at, [key("ArrowDown")], ctxOf({ lensActive: true })).state.sel).toEqual({ r: 3, c: 0 });
        expect(run(at, [key("ArrowDown")], ctxOf({ canAppend: false })).state.sel).toEqual({ r: 3, c: 0 });
    });

    test("esc clears a range — one rung per press", () => {
        const { state } = run(initialSheetState(), [key("ArrowRight", { shift: true }), key("Escape")]);
        expect(state.selEnd).toBeNull();
    });
});

describe("the key map (#860)", () => {
    type Mods = Partial<{ shift: boolean; meta: boolean }>;
    /** Rows 0–3 of 3 columns, the last blank padding; a page is two rows. */
    const inline = ctxOf({ rowKindAt: (r) => (r === 3 ? "blank" : "row"), pageRows: () => 2 });
    /** A paged sheet's resident run, the source going on above and below it. */
    const midRun = ctxOf({ canAppend: false, edges: { atStart: false, atEnd: false }, rowKindAt: () => "row", pageRows: () => 2 });
    /** A paged sheet with both of its ends resident. */
    const wholeRun = ctxOf({ canAppend: false, edges: { atStart: true, atEnd: true }, rowKindAt: () => "row", pageRows: () => 2 });
    const moved = (r: number, c: number): SheetEffect[] => [{ t: "emit.select", r, c }, { t: "scroll.to", r }];
    const cases: [string, { r: number; c: number }, string, Mods, SheetMachineCtx, { r: number; c: number }, { r: number; c: number } | null, SheetEffect[]][] = [
        ["Home goes to the row's first column", { r: 2, c: 2 }, "Home", {}, inline, { r: 2, c: 0 }, null, moved(2, 0)],
        ["End goes to the row's last column", { r: 2, c: 0 }, "End", {}, inline, { r: 2, c: 2 }, null, moved(2, 2)],
        ["⇧End stretches a range to the row's last column", { r: 2, c: 0 }, "End", { shift: true }, inline, { r: 2, c: 0 }, { r: 2, c: 2 }, []],
        ["⌘Home goes to the sheet's first cell", { r: 2, c: 2 }, "Home", { meta: true }, inline, { r: 0, c: 0 }, null, moved(0, 0)],
        ["⌘End goes to the last cell of the last row that is not blank padding", { r: 0, c: 0 }, "End", { meta: true }, inline, { r: 2, c: 2 }, null, moved(2, 2)],
        ["⇧⌘End stretches a range to that cell", { r: 0, c: 0 }, "End", { meta: true, shift: true }, inline, { r: 0, c: 0 }, { r: 2, c: 2 }, []],
        ["PageDown moves a page of rows", { r: 0, c: 1 }, "PageDown", {}, inline, { r: 2, c: 1 }, null, moved(2, 1)],
        ["PageDown stops at the last row", { r: 2, c: 1 }, "PageDown", {}, inline, { r: 3, c: 1 }, null, moved(3, 1)],
        ["PageUp moves a page back", { r: 3, c: 1 }, "PageUp", {}, inline, { r: 1, c: 1 }, null, moved(1, 1)],
        ["⇧PageDown stretches a range a page down", { r: 0, c: 1 }, "PageDown", { shift: true }, inline, { r: 0, c: 1 }, { r: 2, c: 1 }, []],
        ["a frame not yet measured pages by ten rows", { r: 0, c: 1 }, "PageDown", {}, ctxOf(), { r: 3, c: 1 }, null, moved(3, 1)],
        ["↓ on the last resident row asks for the window below", { r: 3, c: 1 }, "ArrowDown", {}, midRun, { r: 3, c: 1 }, null, [{ t: "seek.step", dir: 1, c: 1 }]],
        ["↑ on the first resident row asks for the window above", { r: 0, c: 1 }, "ArrowUp", {}, midRun, { r: 0, c: 1 }, null, [{ t: "seek.step", dir: -1, c: 1 }]],
        ["⌘End toward an end not resident jumps there, landing on its last column", { r: 1, c: 0 }, "End", { meta: true }, midRun, { r: 1, c: 0 }, null, [{ t: "seek.edge", edge: "last", c: 2 }]],
        ["⌘Home toward an end not resident jumps there, landing on its first column", { r: 1, c: 2 }, "Home", { meta: true }, midRun, { r: 1, c: 2 }, null, [{ t: "seek.edge", edge: "first", c: 0 }]],
        // A page past the resident rows (#1398, CL10): the window a page on is asked for — fetch, then move — never the loaded edge.
        ["PageDown past the last resident row asks for the window a page on", { r: 3, c: 1 }, "PageDown", {}, midRun, { r: 3, c: 1 }, null, [{ t: "seek.step", dir: 1, c: 1, page: { from: 3, rows: 2 } }]],
        ["PageDown that would end past it asks too, from where the ring is", { r: 2, c: 1 }, "PageDown", {}, midRun, { r: 2, c: 1 }, null, [{ t: "seek.step", dir: 1, c: 1, page: { from: 2, rows: 2 } }]],
        ["PageDown inside the resident rows moves a page", { r: 0, c: 1 }, "PageDown", {}, midRun, { r: 2, c: 1 }, null, moved(2, 1)],
        ["PageUp above the first resident row asks for the window a page back", { r: 1, c: 1 }, "PageUp", {}, midRun, { r: 1, c: 1 }, null, [{ t: "seek.step", dir: -1, c: 1, page: { from: 1, rows: 2 } }]],
        ["⇧PageDown stretches over the resident rows only", { r: 2, c: 1 }, "PageDown", { shift: true }, midRun, { r: 2, c: 1 }, { r: 3, c: 1 }, []],
        ["PageDown on a source wholly resident stops at its last row", { r: 2, c: 1 }, "PageDown", {}, wholeRun, { r: 3, c: 1 }, null, moved(3, 1)],
        ["⇧⌘End stretches over the resident rows only", { r: 1, c: 0 }, "End", { meta: true, shift: true }, midRun, { r: 1, c: 0 }, { r: 3, c: 2 }, []],
        ["⇧↓ on the last resident row stretches, and asks for nothing", { r: 3, c: 1 }, "ArrowDown", { shift: true }, midRun, { r: 3, c: 1 }, { r: 3, c: 1 }, []],
        ["↓ on the last row of a source wholly resident stays", { r: 3, c: 1 }, "ArrowDown", {}, wholeRun, { r: 3, c: 1 }, null, []],
        ["↑ on its first row stays", { r: 0, c: 1 }, "ArrowUp", {}, wholeRun, { r: 0, c: 1 }, null, []],
        ["⌘End on it lands on its last row", { r: 0, c: 0 }, "End", { meta: true }, wholeRun, { r: 3, c: 2 }, null, moved(3, 2)],
    ];
    test.each(cases)("%s", (_what, from, k, mods, ctx, sel, selEnd, effects) => {
        const t = run(initialSheetState(from), [key(k, mods)], ctx);
        expect(t.state.sel).toEqual(sel);
        expect(t.state.selEnd).toEqual(selEnd);
        expect(t.effects).toEqual(effects);
    });

    test("a key's move asking for a window drops the range; the move landing once it arrives reports, scrolls and drops a picked proposal — never while an editor is open", () => {
        const ranged = { ...initialSheetState({ r: 3, c: 1 }), selEnd: { r: 2, c: 1 } };
        const asked = run(ranged, [key("ArrowDown")], midRun);
        expect(asked.state.selEnd).toBeNull();
        expect(asked.effects).toEqual([{ t: "seek.step", dir: 1, c: 1 }]);
        const landed = run({ ...initialSheetState({ r: 3, c: 1 }), gsel: 0 }, [{ t: "select.move", r: 1, c: 2 }], midRun);
        expect(landed.state.sel).toEqual({ r: 1, c: 2 });
        expect(landed.state.gsel).toBeNull();
        expect(landed.effects).toEqual(moved(1, 2));
        const editing = run(initialSheetState({ r: 3, c: 1 }), [key("x")], midRun).state;
        expect(run(editing, [{ t: "select.move", r: 1, c: 2 }], midRun).state).toBe(editing);
    });
});

describe("editing", () => {
    test("a printable key seeds a fresh edit; ⏎ and F2 open with the value selected", () => {
        const seeded = run(initialSheetState(), [key("x")]);
        expect(seeded.state.edit).toMatchObject({ r: 0, c: 0, val: "x", seeded: true, hi: 0 });
        expect(seeded.effects).toContainEqual({ t: "focus.editor", selectAll: false });
        const opened = run(initialSheetState(), [key("Enter")]);
        expect(opened.state.edit).toMatchObject({ val: "v00", seeded: false, hi: -1 });
        expect(opened.effects).toContainEqual({ t: "focus.editor", selectAll: true });
        expect(run(initialSheetState(), [key("F2")]).state.edit).not.toBeNull();
    });

    test("a stamped column never opens", () => {
        expect(run(initialSheetState({ r: 0, c: 2 }), [key("Enter")]).state.edit).toBeNull();
        expect(run(initialSheetState({ r: 0, c: 2 }), [key("x")]).state.edit).toBeNull();
    });

    test("commit directions: ⏎ / ↓ down, ⇥ right, ⇧⇥ left, ↑ stay, blur stay", () => {
        const open = run(initialSheetState({ r: 1, c: 1 }), [key("x")]).state;
        const after = (e: SheetEvent) => run(open, [e]);
        expect(after(ekey("Enter")).state.sel).toEqual({ r: 2, c: 1 });
        expect(after(ekey("ArrowDown")).state.sel).toEqual({ r: 2, c: 1 });
        expect(after(ekey("Tab")).state.sel).toEqual({ r: 1, c: 2 });
        expect(after(ekey("Tab", { shift: true })).state.sel).toEqual({ r: 1, c: 0 });
        expect(after(ekey("ArrowUp")).state.sel).toEqual({ r: 1, c: 1 });
        const blur = after({ t: "editor.blur" });
        expect(blur.state.sel).toEqual({ r: 1, c: 1 });
        expect(blur.state.edit).toBeNull();
        for (const t of [after(ekey("Enter")), blur]) {
            expect(t.effects).toContainEqual({ t: "write", r: 1, c: 1, cell: cell("String", "x"), text: "x" });
        }
    });

    test("an unparseable value is retained verbatim on Enter, Tab and blur; Escape still cancels", () => {
        const open = run(initialSheetState(), [key("b"), { t: "editor.change", val: "bad" }]).state;
        for (const event of [ekey("Enter"), ekey("Tab"), { t: "editor.blur" } as SheetEvent]) {
            const committed = run(open, [event]);
            expect(committed.state.edit).toBeNull();
            expect(committed.effects).toContainEqual({ t: "write", r: 0, c: 0, cell: variant("Invalid", "bad"), text: "bad" });
        }
        expect(run(open, [ekey("Escape")]).effects.some(effect => effect.t === "write")).toBe(false);
    });

    test("an editor closed on the text it opened with writes nothing, however it closes; a change or a seed writes (#852)", () => {
        const wrote = (t: { effects: SheetEffect[] }) => t.effects.some((e) => e.t === "write");
        const opened = run(initialSheetState({ r: 1, c: 1 }), [key("Enter")]).state;
        expect(opened.edit).toMatchObject({ val: "v11", opened: "v11" });
        for (const event of [ekey("Enter"), ekey("Tab"), ekey("ArrowUp"), { t: "editor.blur" } as SheetEvent, { t: "cell.down", r: 2, c: 0, shift: false } as SheetEvent]) {
            const closed = run(opened, [event]);
            expect(closed.state.edit).toBeNull();
            expect(wrote(closed)).toBe(false);
        }
        // It still moves the way a commit does.
        expect(run(opened, [ekey("Enter")]).state.sel).toEqual({ r: 2, c: 1 });
        // Typed away and back: the same text, nothing to write.
        expect(wrote(run(opened, [{ t: "editor.change", val: "v1" }, { t: "editor.change", val: "v11" }, ekey("Enter")]))).toBe(false);
        expect(run(opened, [{ t: "editor.change", val: "w" }, ekey("Enter")]).effects).toContainEqual({ t: "write", r: 1, c: 1, cell: cell("String", "w"), text: "w" });
        // A printable key replaced the cell: its commit always writes.
        expect(run(initialSheetState({ r: 1, c: 1 }), [key("v"), { t: "editor.change", val: "v11" }]).state.edit?.opened).toBeUndefined();
        expect(wrote(run(initialSheetState({ r: 1, c: 1 }), [key("v"), { t: "editor.change", val: "v11" }, ekey("Enter")]))).toBe(true);
    });

    test("an untouched register cell never takes the ghost its own value shows; a cycled candidate or a taken ghost writes (#852)", () => {
        // The cell holds `ro`, which the candidates complete to Routing.
        const ctx = ctxOf({ editTextAt: () => "ro" });
        const opened = run(initialSheetState(), [key("Enter")], ctx).state;
        expect(run(opened, [ekey("Enter")], ctx).effects.some((e) => e.t === "write")).toBe(false);
        const cycled = run(opened, [ekey("]", { alt: true }), ekey("Enter")], ctx);
        expect(cycled.effects).toContainEqual({ t: "write", r: 0, c: 0, cell: cell("String", "Routing - Nesting"), text: "Routing - Nesting" });
        expect(run(opened, [ekey("Tab"), ekey("Enter")], ctx).effects.some((e) => e.t === "write")).toBe(true);
    });

    test("esc cancels and refocuses the sheet; an empty buffer commits a blank", () => {
        const open = run(initialSheetState(), [key("x")]).state;
        const cancelled = run(open, [ekey("Escape")]);
        expect(cancelled.state.edit).toBeNull();
        expect(cancelled.effects).toContainEqual({ t: "focus.sheet" });
        const blank = run(open, [{ t: "editor.change", val: "" }, ekey("Enter")]);
        expect(blank.effects).toContainEqual({ t: "write", r: 0, c: 0, cell: null, text: "" });
    });

    test("⇥ takes the ghost before it commits; ⌥] cycles the armed candidate", () => {
        const open = run(initialSheetState(), [key("r"), { t: "editor.change", val: "ro" }]).state;
        // The ghost's suffix joins the typed prefix as typed; the commit's parse resolves the case.
        const took = run(open, [ekey("Tab")]);
        expect(took.state.edit).toMatchObject({ val: "routing" });
        const cycled = run(open, [ekey("]", { alt: true })]);
        expect(cycled.state.edit).toMatchObject({ hi: 1 });
        // A commit with the second candidate armed writes it.
        const committed = run(cycled.state, [ekey("Enter")]);
        expect(committed.effects).toContainEqual({ t: "write", r: 0, c: 0, cell: cell("String", "Routing - Nesting"), text: "Routing - Nesting" });
    });

    test("a click elsewhere commits in place and moves; a strip pick replaces the buffer", () => {
        const open = run(initialSheetState(), [key("x")]).state;
        const clicked = run(open, [{ t: "cell.down", r: 2, c: 1, shift: false }]);
        expect(clicked.state.edit).toBeNull();
        expect(clicked.state.sel).toEqual({ r: 2, c: 1 });
        // The commit's write follows the press (east-workspace#1727's review): the ring stands where the press put it, on its row.
        expect(clicked.effects).toContainEqual({ t: "write", r: 0, c: 0, cell: cell("String", "x"), text: "x", follow: true });
        const picked = run(open, [{ t: "strip.pick", label: "Routing", i: 0 }]);
        expect(picked.state.edit).toMatchObject({ val: "Routing", hi: 0 });
    });

    test("a double press on the cell its editor is open on keeps the edit as it stands; on a closed cell it opens the editor", () => {
        const open = run(initialSheetState({ r: 1, c: 1 }), [key("Enter"), { t: "editor.change", val: "6" }]).state;
        const pressed = run(open, [{ t: "cell.dbl", r: 1, c: 1 }]);
        expect(pressed.state).toBe(open);
        expect(pressed.effects).toEqual([]);
        expect(run(pressed.state, [ekey("Enter")]).effects).toContainEqual({ t: "write", r: 1, c: 1, cell: cell("String", "6"), text: "6" });
        expect(run(initialSheetState({ r: 1, c: 1 }), [{ t: "cell.dbl", r: 1, c: 1 }]).state.edit).toMatchObject({ r: 1, c: 1, val: "v11" });
    });

    test("a click never scrolls — the cell is under the pointer; a keyboard move does", () => {
        const clicked = run(initialSheetState(), [{ t: "cell.down", r: 2, c: 1, shift: false }]);
        expect(clicked.effects.map((e) => e.t)).toEqual(["emit.select", "focus.sheet"]);
        expect(run(initialSheetState(), [key("ArrowDown")]).effects.map((e) => e.t)).toEqual(["emit.select", "scroll.to"]);
    });
});

describe("a register member is typed in the words its cell shows (#1536)", () => {
    // Two people who show one name; the cell at (0, 0) holds the second.
    const SMITHS = [{ key: "P-7", label: "J. Smith" }, { key: "P-9", label: "J. Smith" }];
    const listOf = (text: string) => (text.trim() === "" || "j. smith".startsWith(text.trim().toLowerCase()) ? SMITHS : []);
    const memberCtx = (kind: "lookup" | "reference" | "enum" | "person"): SheetMachineCtx => ctxOf({
        kindAt: (_r, c) => (c === 0 ? kind : "date"),
        // The parse as the sheet's: a key names its member, words the first who shows them.
        parse: (_r, _c, text) => {
            const t = text.trim().toLowerCase();
            if (t === "") return { kind: "blank" };
            const m = SMITHS.find((x) => x.key.toLowerCase() === t) ?? SMITHS.find((x) => x.label.toLowerCase() === t);
            return m === undefined ? { kind: "unrecognised" } : { kind: "cell", cell: cell("String", m.key) };
        },
        candidates: (_r, _c, text) => listOf(text),
        candidateAt: (_r, _c, text, hi) => {
            const l = listOf(text);
            return (text.trim() === "" && hi < 0) || l.length === 0 ? undefined : l[Math.min(Math.max(hi, 0), l.length - 1)];
        },
        editTextAt: () => "J. Smith",
        memberAt: (r, c) => (r === 0 && c === 0 ? "P-9" : undefined),
    });
    const KINDS = ["lookup", "reference", "enum", "person"] as const;
    const writes = (t: { effects: SheetEffect[] }) => t.effects.filter((e) => e.t === "write");

    test.each(KINDS)("%s: opened on the cell's own member, the editor holds that member in its words; closed as it opened, nothing is written", (kind) => {
        const ctx = memberCtx(kind);
        const open = run(initialSheetState(), [key("Enter")], ctx).state;
        expect(open.edit).toMatchObject({ val: "J. Smith", opened: "J. Smith", pick: "P-9", hi: 1 });
        expect(writes(run(open, [ekey("Enter")], ctx))).toEqual([]);
        expect(writes(run(open, [{ t: "editor.blur" }], ctx))).toEqual([]);
    });

    test.each(KINDS)("%s: a namesake chosen in the menu or the strip writes that member; chosen back to the cell's own, nothing", (kind) => {
        const ctx = memberCtx(kind);
        const open = run(initialSheetState(), [key("Enter")], ctx).state;
        const p7 = { t: "write", r: 0, c: 0, cell: cell("String", "P-7"), text: "P-7" };
        expect(writes(run(open, [{ t: "editor.pick", label: "J. Smith", key: "P-7" }, ekey("Enter")], ctx))).toEqual([p7]);
        expect(writes(run(open, [{ t: "strip.pick", label: "J. Smith", key: "P-7", i: 0 }, ekey("Enter")], ctx))).toEqual([p7]);
        expect(writes(run(open, [{ t: "editor.pick", label: "J. Smith", key: "P-7" }, { t: "editor.pick", label: "J. Smith", key: "P-9" }, ekey("Enter")], ctx))).toEqual([]);
        // The member chosen is the one armed, so the strip, the menu and the badge show it.
        expect(run(open, [{ t: "editor.pick", label: "J. Smith", key: "P-7" }], ctx).state.edit).toMatchObject({ val: "J. Smith", pick: "P-7", hi: 0 });
    });

    test.each(KINDS)("%s: typed words commit to the member they name, the first who shows them; typed back to the cell's own words, nothing is written", (kind) => {
        const ctx = memberCtx(kind);
        const open = run(initialSheetState(), [key("Enter")], ctx).state;
        expect(writes(run(open, [{ t: "editor.change", val: "J. Smit" }, { t: "editor.change", val: "J. Smith" }, ekey("Enter")], ctx))).toEqual([]);
        expect(writes(run(open, [{ t: "editor.change", val: "j. smith" }, ekey("Enter")], ctx))).toEqual([{ t: "write", r: 0, c: 0, cell: cell("String", "P-7"), text: "j. smith" }]);
        // Typing, or stepping the candidates, lets the chosen member go.
        expect(run(open, [{ t: "editor.change", val: "J" }], ctx).state.edit?.pick).toBeUndefined();
        expect(run(open, [ekey("]", { alt: true })], ctx).state.edit?.pick).toBeUndefined();
    });

    test.each(KINDS)("%s: a candidate ⇥ or ⌘→ takes carries its member", (kind) => {
        const ctx = memberCtx(kind);
        // `j`, then the second candidate armed: the ghost completes its words, and the commit writes it.
        const stepped = run(initialSheetState({ r: 1, c: 0 }), [key("j"), ekey("]", { alt: true })], ctx).state;
        const p9 = { t: "write", r: 1, c: 0, cell: cell("String", "P-9"), text: "P-9" };
        const tabbed = run(stepped, [ekey("Tab")], ctx);
        expect(tabbed.state.edit).toMatchObject({ val: "j. Smith", pick: "P-9" });
        expect(writes(run(tabbed.state, [ekey("Enter")], ctx))).toEqual([p9]);
        expect(writes(run(stepped, [ekey("ArrowRight", { meta: true, atEnd: true }), ekey("Enter")], ctx))).toEqual([p9]);
    });
});

describe("rows", () => {
    test("whole rows selected + ⌫ deletes them; ⌫ on cells clears; ⌘⌫ deletes the rect's rows", () => {
        const picked = run(initialSheetState(), [{ t: "row.pick", r: 1, shift: false }, { t: "row.pick", r: 2, shift: true }]);
        expect(picked.state.sel).toEqual({ r: 1, c: 0 });
        expect(picked.state.selEnd).toEqual({ r: 2, c: 2 });
        const deleted = run(picked.state, [key("Backspace")]);
        expect(deleted.effects).toContainEqual({ t: "delete.rows", r0: 1, r1: 2 });
        expect(deleted.state.selEnd).toBeNull();
        const cleared = run(initialSheetState(), [key("ArrowRight", { shift: true }), key("Delete")]);
        expect(cleared.effects).toContainEqual({ t: "clear", r0: 0, r1: 0, c0: 0, c1: 1 });
        const meta = run(initialSheetState({ r: 2, c: 1 }), [key("Delete", { meta: true })]);
        expect(meta.effects).toContainEqual({ t: "delete.rows", r0: 2, r1: 2 });
    });

    test("a controlled move follows without an echo; a shrink clamps the ring and drops a stranded editor", () => {
        const set = run(initialSheetState(), [{ t: "select.set", r: 2, c: 1 }]);
        expect(set.state.sel).toEqual({ r: 2, c: 1 });
        expect(set.effects.some((e) => e.t === "emit.select")).toBe(false);
        const open = run(initialSheetState({ r: 3, c: 0 }), [key("x")]).state;
        const shrunk = run(open, [{ t: "rows.changed" }], ctxOf({ rowCount: 2 }));
        expect(shrunk.state.sel).toEqual({ r: 1, c: 0 });
        expect(shrunk.state.edit).toBeNull();
    });

    test("a run that moved under the ring: the ring, a range, the editor, the hover and the armed fill follow their rows; a row that left keeps its index (#854)", () => {
        const open = { ...run(initialSheetState({ r: 1, c: 1 }), [key("x")]).state, selEnd: { r: 2, c: 1 }, hover: { r: 2, c: 0 }, armed: { r: 1, c: 2 } };
        // Two rows landed above: every row sits two further down; the row at 3 left.
        const moved = (r: number): number | null => (r === 3 ? null : r + 2);
        const after = run(open, [{ t: "rows.changed", moved }], ctxOf({ rowCount: 6 }));
        expect(after.state.sel).toEqual({ r: 3, c: 1 });
        expect(after.state.selEnd).toEqual({ r: 4, c: 1 });
        expect(after.state.edit).toMatchObject({ r: 3, c: 1, val: "x" });
        expect(after.state.hover).toEqual({ r: 4, c: 0 });
        expect(after.state.armed).toEqual({ r: 3, c: 2 });
        // A ring whose row left keeps its index, clamped as before.
        expect(run(initialSheetState({ r: 3, c: 0 }), [{ t: "rows.changed", moved }], ctxOf({ rowCount: 6 })).state.sel).toEqual({ r: 3, c: 0 });
        // Nothing moved: the same state.
        expect(run(open, [{ t: "rows.changed", moved: (r) => r }]).state).toBe(open);
    });

    test("an open editor whose row left closes, uncommitted, and the footer says why; the ring keeps its index (#877)", () => {
        const open = run(initialSheetState({ r: 3, c: 0 }), [key("x")]).state;
        const moved = (r: number): number | null => (r === 3 ? null : r);
        const left = run(open, [{ t: "rows.changed", moved }], ctxOf({ rowCount: 6 }));
        expect(left.state.edit).toBeNull();
        expect(left.state.sel).toEqual({ r: 3, c: 0 });
        expect(said(left.state.msg)).toBe("The edited row left the sheet — its edit was not kept");
        expect(left.effects).toEqual([{ t: "focus.sheet" }]);
        // Nothing known of the row: the editor stays where it is.
        expect(run(open, [{ t: "rows.changed", moved: () => undefined }], ctxOf({ rowCount: 6 })).state.edit).toMatchObject({ r: 3, c: 0, val: "x" });
    });
});

describe("columns", () => {
    test("the columns moved under the ring — the last pinned first, as a phone's frame does: the ring, a range, the editor, the hover and the armed fill follow their columns, and the editor writes its own", () => {
        const open = { ...run(initialSheetState({ r: 1, c: 1 }), [key("x")]).state, selEnd: { r: 2, c: 0 }, hover: { r: 2, c: 2 }, armed: { r: 1, c: 2 } };
        const moved = (c: number): number | null => (c === 2 ? 0 : c + 1);
        const after = run(open, [{ t: "columns.changed", moved }]);
        expect(after.state.sel).toEqual({ r: 1, c: 2 });
        expect(after.state.selEnd).toEqual({ r: 2, c: 1 });
        expect(after.state.edit).toMatchObject({ r: 1, c: 2, val: "x" });
        expect(after.state.hover).toEqual({ r: 2, c: 0 });
        expect(after.state.armed).toEqual({ r: 1, c: 0 });
        expect(after.effects).toEqual([]);
        expect(run(after.state, [ekey("Enter")]).effects).toContainEqual({ t: "write", r: 1, c: 2, cell: cell("String", "x"), text: "x" });
        // Nothing moved: the same state.
        expect(run(open, [{ t: "columns.changed", moved: (c) => c }]).state).toBe(open);
    });

    test("an open editor whose column the grid no longer draws closes, uncommitted, and the footer says why; the ring keeps its index", () => {
        const open = run(initialSheetState({ r: 1, c: 1 }), [key("x")]).state;
        const left = run(open, [{ t: "columns.changed", moved: (c) => (c === 1 ? null : c === 2 ? 1 : c) }], ctxOf({ colCount: 2 }));
        expect(left.state.edit).toBeNull();
        expect(left.state.sel).toEqual({ r: 1, c: 1 });
        expect(said(left.state.msg)).toBe("The edited column is no longer shown — its edit was not kept");
        expect(left.effects).toEqual([{ t: "focus.sheet" }]);
    });
});

describe("the store", () => {
    /** Each batch the store holds: its place, and its effects' kinds. */
    const batches = (store: ReturnType<typeof initialSheetStore>) => store.fx.map((batch) => [batch.seq, batch.effects.map((e) => e.t)]);

    test("effects ride the returned store as the event's batch and bump the sequence; a no-op keeps identity", () => {
        const ctx = ctxOf();
        const s0 = initialSheetStore();
        const s1 = sheetStoreReducer(s0, { t: "event", e: key("ArrowDown"), ctx, drained: 0 });
        expect(s1.fxSeq).toBe(1);
        expect(batches(s1)).toEqual([[1, ["emit.select", "scroll.to"]]]);
        const s2 = sheetStoreReducer(s1, { t: "event", e: key("Escape"), ctx, drained: 0 });
        expect(s2).toBe(s1);
        const s3 = sheetStoreReducer(s2, { t: "patch", patch: { msg: { id: "text", text: "hi" } } });
        expect(said(s3.ui.msg)).toBe("hi");
        expect(s3.fxSeq).toBe(1);
    });

    test("each effectful event's batch stands until the drain has run it: a press and its release dispatched before a drain keep both, in order (east-workspace#1727)", () => {
        const ctx = ctxOf();
        const pressed = sheetStoreReducer(initialSheetStore(), { t: "event", e: { t: "cell.down", r: 1, c: 1, shift: false, click: true }, ctx, drained: 0 });
        const released = sheetStoreReducer(pressed, { t: "event", e: { t: "cell.up", inside: true }, ctx, drained: 0 });
        expect(batches(released)).toEqual([[1, ["emit.select", "focus.sheet"]], [2, ["emit.rowClick"]]]);
        // An event dispatched once the drain has run both lets them go; one dispatched after it ran the first alone keeps the second.
        expect(batches(sheetStoreReducer(released, { t: "event", e: key("ArrowDown"), ctx, drained: 2 })).map(([seq]) => seq)).toEqual([3]);
        expect(batches(sheetStoreReducer(released, { t: "event", e: key("ArrowDown"), ctx, drained: 1 })).map(([seq]) => seq)).toEqual([2, 3]);
        // An event with no effects keeps every batch the drain may not have run.
        expect(sheetStoreReducer(released, { t: "event", e: { t: "cell.enter", r: 2, c: 2, dragging: false }, ctx, drained: 0 }).fx).toBe(released.fx);
    });
});

// ── The link editor (B§4.4 — Sheet Spec §5 row 7) ─────────────────────────

import type { LinkEditCtx, LinkGroups } from "./sheet-state.js";
import { sameHalves } from "./link/context.js";
import type { LinkCandidate } from "./link/predict.js";
import type { SheetMemberValue } from "./values.js";

const id = (key: string): SheetMemberValue => variant("identified", { key });
const txt = (s: string): SheetMemberValue => variant("text", s);
const KEYS = ["R2140", "R2141", "R2145", "A7301"];

/** A link column at c = 0 over four machine codes, with the driver's sides. */
function linkCtxOf(sides: "both" | "from" | "to" | "in", initial: LinkGroups = [[], []]): SheetMachineCtx {
    const halves = {
        from: { live: sides === "both" || sides === "from", lock: sides === "both" || sides === "from" ? "" : sides === "in" ? "in place" : "external" },
        to: { live: sides !== "from", lock: sides !== "from" ? "" : "external" },
        isIn: sides === "in",
        sides,
    };
    const candidates = (text: string, groups: LinkGroups): LinkCandidate[] => {
        const used = new Set([...groups[0], ...groups[1]].map((m) => (m.type === "identified" ? m.value.key : "")));
        const t = text.trim().toLowerCase();
        if (t === "") return [];
        return KEYS.filter((k) => !used.has(k) && k.toLowerCase().startsWith(t)).map((k) => ({ label: k, meta: "", members: [id(k)] }));
    };
    const resolve = (text: string, cand: LinkCandidate | undefined): SheetMemberValue[] => {
        if (cand !== undefined && cand.label.toLowerCase().startsWith(text.trim().toLowerCase())) return cand.members;
        return text.split(",").map((x) => x.trim()).filter((x) => x !== "").map((x) => (KEYS.includes(x.toUpperCase()) ? id(x.toUpperCase()) : txt(x)));
    };
    const link: LinkEditCtx = {
        halves,
        initial,
        candidates,
        candidateAt: (text, hi, groups) => { const l = candidates(text, groups); return l.length === 0 ? undefined : l[Math.min(Math.max(hi, 0), l.length - 1)]; },
        offered: () => [],
        resolve,
        predicted: () => [],
        cell: (groups) => (groups[0].length + groups[1].length === 0 ? null : cell("Link", { from: groups[0], to: groups[1] })),
        unchanged: (groups) => sameHalves(groups, initial),
        driverName: "Routing",
    };
    return ctxOf({
        colCount: 2,
        kindAt: (_r, c) => (c === 0 ? "link" : "text"),
        linkAt: (_r, c) => (c === 0 ? link : undefined),
    });
}

const labels = (g: readonly SheetMemberValue[]) => g.map((m) => (m.type === "identified" ? m.value.key : m.type === "text" ? `~${m.value}` : m.type));

describe("the link editor", () => {
    test("opens with the cell's chips, the caret in the first live empty half; a seed replaces the content", () => {
        const ctx = linkCtxOf("both", [[id("R2140")], []]);
        const opened = run(initialSheetState(), [key("Enter")], ctx);
        expect(opened.state.edit?.link).toMatchObject({ side: 1, chipSel: null });
        expect(labels(opened.state.edit!.link!.groups[0])).toEqual(["R2140"]);
        expect(opened.effects).toContainEqual({ t: "focus.editor", selectAll: false });
        const seeded = run(initialSheetState(), [key("r")], ctx);
        expect(seeded.state.edit?.link?.groups).toEqual([[], []]);
        expect(seeded.state.edit?.link?.side).toBe(0);
        // A destination-only driver opens in To; an in-place one too.
        expect(run(initialSheetState(), [key("Enter")], linkCtxOf("to")).state.edit?.link?.side).toBe(1);
        expect(run(initialSheetState(), [key("Enter")], linkCtxOf("in")).state.edit?.link?.side).toBe(1);
    });

    test("`,` resolves the buffer; `>` hops From → To; in To an arrow is dropped; hopping into a locked half flags", () => {
        const ctx = linkCtxOf("both");
        const typed = run(initialSheetState(), [key("r"), { t: "editor.change", val: "r2140, a7301 > r21" }], ctx);
        const link = typed.state.edit!.link!;
        expect(labels(link.groups[0])).toEqual(["R2140", "A7301"]);
        expect(link.side).toBe(1);
        expect(typed.state.edit!.val).toBe("r21");
        expect(link.hop).toBe(1);
        expect(typed.effects.filter((e) => e.t === "focus.editor")).toHaveLength(2);   // the seed, then the hop
        const arrowInTo = run(typed.state, [{ t: "editor.change", val: "r21 > " }], ctx);
        expect(arrowInTo.state.edit!.link!.side).toBe(1);
        expect(labels(arrowInTo.state.edit!.link!.groups[1])).toEqual(["R2141"]);   // `r21` resolved to its top FREE candidate — R2140 is already in From
        const locked = run(initialSheetState(), [key("r"), { t: "editor.change", val: "R2140 >" }], linkCtxOf("from"));
        expect(locked.state.edit!.link!.side).toBe(1);
        expect(said(locked.state.msg)).toMatch(/has no destination — kept, but flagged/);
    });

    test("⇥ ladder: the armed candidate → a hop (a locked half skipped) → commit right", () => {
        const ctx = linkCtxOf("both");
        const open = run(initialSheetState(), [key("r"), { t: "editor.change", val: "r21" }], ctx).state;
        const took = run(open, [ekey("Tab")], ctx);
        expect(took.state.edit!.val).toBe("R2140");
        const hopped = run(took.state, [ekey("Tab")], ctx);
        expect(hopped.state.edit!.link!.side).toBe(1);
        expect(labels(hopped.state.edit!.link!.groups[0])).toEqual(["R2140"]);
        expect(hopped.state.edit!.val).toBe("");
        const committed = run(hopped.state, [{ t: "editor.change", val: "A7301" }, ekey("Tab")], ctx);
        expect(committed.state.edit).toBeNull();
        expect(committed.state.sel).toEqual({ r: 0, c: 1 });
        expect(committed.effects).toContainEqual({ t: "write", r: 0, c: 0, cell: cell("Link", { from: [id("R2140")], to: [id("A7301")] }), text: "" });
        // From-only driver: Tab in From commits right instead of hopping into the locked To.
        const fromOnly = run(initialSheetState(), [key("R"), { t: "editor.change", val: "R2140" }, ekey("Tab")], linkCtxOf("from"));
        expect(fromOnly.state.edit).toBeNull();
        expect(fromOnly.state.sel.c).toBe(1);
        // ⇧⇥ in To hops back to From.
        const back = run(hopped.state, [ekey("Tab", { shift: true })], ctx);
        expect(back.state.edit!.link!.side).toBe(0);
    });

    test("⏎ with text resolves and stays; ⏎ empty commits down; esc cancels; blur commits", () => {
        const ctx = linkCtxOf("both");
        const open = run(initialSheetState(), [key("r"), { t: "editor.change", val: "r2140, mystery" }], ctx).state;
        const resolved = run(open, [ekey("Enter")], ctx);
        expect(labels(resolved.state.edit!.link!.groups[0])).toEqual(["R2140", "~mystery"]);
        expect(resolved.state.edit!.val).toBe("");
        const down = run(resolved.state, [ekey("Enter")], ctx);
        expect(down.state.edit).toBeNull();
        expect(down.state.sel).toEqual({ r: 1, c: 0 });
        expect(down.effects.some((e) => e.t === "write")).toBe(true);
        expect(run(resolved.state, [ekey("Escape")], ctx).state.edit).toBeNull();
        const blurred = run(resolved.state, [{ t: "editor.blur" }], ctx);
        expect(blurred.state.edit).toBeNull();
        expect(blurred.effects).toContainEqual({ t: "write", r: 0, c: 0, cell: cell("Link", { from: [id("R2140"), txt("mystery")], to: [] }), text: "" });
    });

    test("a link editor closed as it opened writes nothing, however it closes, and reads unchanged; a member out, in or typed reads changed, and put back as it was, unchanged again", () => {
        const ctx = linkCtxOf("both", [[id("R2140")], [id("A7301")]]);
        const writes = (t: { effects: SheetEffect[] }) => t.effects.filter((e) => e.t === "write");
        const open = run(initialSheetState(), [key("Enter")], ctx).state;
        expect(editUnchanged(open.edit!, ctx)).toBe(true);
        for (const event of [ekey("Enter"), ekey("Tab"), { t: "editor.blur" } as SheetEvent, { t: "cell.down", r: 2, c: 1, shift: false } as SheetEvent]) {
            const closed = run(open, [event], ctx);
            expect(closed.state.edit).toBeNull();
            expect(writes(closed)).toEqual([]);
        }
        // It still moves the way a commit does.
        expect(run(open, [ekey("Enter")], ctx).state.sel).toEqual({ r: 1, c: 0 });
        // A member out: changed, and its commit writes what is left.
        const removed = run(open, [{ t: "chip.remove", i: 1 }], ctx).state;
        expect(editUnchanged(removed.edit!, ctx)).toBe(false);
        expect(writes(run(removed, [ekey("Enter")], ctx))).toEqual([{ t: "write", r: 0, c: 0, cell: cell("Link", { from: [id("R2140")], to: [] }), text: "" }]);
        // Typed, not yet a chip: what a commit would write is what counts.
        expect(editUnchanged(run(open, [{ t: "editor.change", val: "r2145" }], ctx).state.edit!, ctx)).toBe(false);
        // Taken out and put back as it was: the cell's own again.
        const back = run(removed, [{ t: "editor.change", val: "A7301, " }], ctx).state;
        expect(editUnchanged(back.edit!, ctx)).toBe(true);
        expect(writes(run(back, [ekey("Enter")], ctx))).toEqual([]);
        // The same members in another order are another cell.
        const swapped = linkCtxOf("to", [[], [id("R2140"), id("A7301")]]);
        const reordered = run(initialSheetState(), [key("Enter"), { t: "chip.remove", i: 0 }, { t: "editor.change", val: "R2140, " }], swapped).state;
        expect(editUnchanged(reordered.edit!, swapped)).toBe(false);
        // An empty cell's editor, opened and closed: nothing to write, as an empty text cell's.
        expect(writes(run(initialSheetState(), [key("Enter"), ekey("Tab"), ekey("Tab")], linkCtxOf("both")))).toEqual([]);
    });

    test("⌫ with nothing typed picks the half's last chip, and a second ⌫ removes it whole — never back into the buffer (east-workspace#1741); an empty To crosses back to From; an empty link commits a blank", () => {
        const ctx = linkCtxOf("both", [[id("R2140")], [id("A7301")]]);
        const open = run(initialSheetState(), [key("Enter")], ctx).state;   // opens in To (the first live EMPTY half is none ⇒ destination)
        expect(open.edit!.link!.side).toBe(1);
        const picked = run(open, [ekey("Backspace")], ctx);
        expect([picked.state.edit!.val, picked.state.edit!.link!.chipSel, labels(picked.state.edit!.link!.groups[1])]).toEqual(["", { anchor: 1, focus: 1 }, ["A7301"]]);
        const removed = run(picked.state, [ekey("Backspace")], ctx);
        expect([removed.state.edit!.val, labels(removed.state.edit!.link!.groups[1]), said(removed.state.msg)]).toEqual(["", [], "1 member removed"]);
        const crossed = run(removed.state, [ekey("Backspace")], ctx);
        expect(crossed.state.edit!.link!.side).toBe(0);
        // From's chip picked, removed, and the empty link committed.
        const emptied = run(crossed.state, [ekey("Backspace"), ekey("Backspace"), ekey("Enter")], ctx);
        expect(emptied.effects).toContainEqual({ t: "write", r: 0, c: 0, cell: null, text: "" });
    });

    test("⌫ and ← never cross into a half that is not live: a set's editor, which draws its destination alone, keeps its input once it holds no member", () => {
        const ctx = linkCtxOf("to", [[], [id("A7301")]]);
        const open = run(initialSheetState(), [key("Enter")], ctx).state;
        expect(open.edit!.link!.side).toBe(1);
        const emptied = run(open, [ekey("Backspace"), ekey("Backspace")], ctx);
        expect(labels(emptied.state.edit!.link!.groups[1])).toEqual([]);
        // A third ⌫, as a held key gives: the caret stays in the half it is in.
        const stayed = run(emptied.state, [ekey("Backspace")], ctx);
        expect([stayed.state.edit!.link!.side, stayed.effects]).toEqual([1, []]);
        expect(run(emptied.state, [ekey("ArrowLeft")], ctx).state.edit!.link!.side).toBe(1);
    });

    test("a chip's × takes its member out whole, wherever it stands, the caret back in the active half; past the chips, nothing (east-workspace#1741)", () => {
        const ctx = linkCtxOf("both", [[id("R2140"), id("R2141")], [id("A7301")]]);
        const open = run(initialSheetState(), [key("Enter")], ctx).state;
        const removed = run(open, [{ t: "chip.remove", i: 1 }], ctx);
        expect([labels(removed.state.edit!.link!.groups[0]), labels(removed.state.edit!.link!.groups[1]), said(removed.state.msg)]).toEqual([["R2140"], ["A7301"], "1 member removed"]);
        expect(removed.effects).toEqual([{ t: "focus.editor", selectAll: false }]);
        expect(labels(run(open, [{ t: "chip.remove", i: 2 }], ctx).state.edit!.link!.groups[1])).toEqual([]);
        expect(run(open, [{ t: "chip.remove", i: 3 }], ctx).state).toBe(open);
    });

    test("⇧← / ⇧→ select whole chips; ⌫ removes them; esc drops the selection first", () => {
        const ctx = linkCtxOf("both", [[id("R2140"), id("R2141")], [id("A7301")]]);
        const open = run(initialSheetState(), [key("Enter")], ctx).state;
        const one = run(open, [ekey("ArrowLeft", { shift: true })], ctx);
        expect(one.state.edit!.link!.chipSel).toEqual({ anchor: 2, focus: 2 });
        const two = run(one.state, [ekey("ArrowLeft", { shift: true })], ctx);
        expect(two.state.edit!.link!.chipSel).toEqual({ anchor: 2, focus: 1 });
        const dropped = run(two.state, [ekey("Escape")], ctx);
        expect(dropped.state.edit!.link!.chipSel).toBeNull();
        expect(dropped.state.edit).not.toBeNull();
        const removed = run(two.state, [ekey("Backspace")], ctx);
        expect(labels(removed.state.edit!.link!.groups[0])).toEqual(["R2140"]);
        expect(removed.state.edit!.link!.groups[1]).toEqual([]);
        expect(said(removed.state.msg)).toBe("2 members removed");
        const shrunk = run(one.state, [ekey("ArrowRight", { shift: true })], ctx);
        expect(shrunk.state.edit!.link!.chipSel).toBeNull();
    });

    test("arrows at the edge of an empty buffer cross the divider; a click in a half moves the caret; a strip chip adds members", () => {
        const ctx = linkCtxOf("both");
        const open = run(initialSheetState(), [key("Enter")], ctx).state;
        expect(open.edit!.link!.side).toBe(0);
        const right = run(open, [ekey("ArrowRight")], ctx);
        expect(right.state.edit!.link!.side).toBe(1);
        const left = run(right.state, [ekey("ArrowLeft")], ctx);
        expect(left.state.edit!.link!.side).toBe(0);
        const clicked = run(left.state, [{ t: "half.down", side: 1 }], ctx);
        expect(clicked.state.edit!.link!.side).toBe(1);
        expect(clicked.effects).toContainEqual({ t: "focus.editor", selectAll: false });
        const picked = run(clicked.state, [{ t: "strip.pick", label: "R2145", i: -1, members: [id("R2145")] }], ctx);
        expect(labels(picked.state.edit!.link!.groups[1])).toEqual(["R2145"]);
        expect(picked.state.edit!.val).toBe("");
        // → at the end of the buffer takes one ghost word.
        const ghosted = run(picked.state, [{ t: "editor.change", val: "a7" }, ekey("ArrowRight", { atEnd: true })], ctx);
        expect(ghosted.state.edit!.val).toBe("a7301");
    });
});

// ── The copilot (B§5 / B§6 — Sheet Spec §5 rows 10–13) ────────────────────

import type { PendingFill, PendingRow, Suggestions } from "./sheet-state.js";

/** Three real rows a · b · c and a blank at position 3; columns activity (the driver) · start · qty. */
function suggestCtxOf(over: Partial<SheetMachineCtx> = {}): SheetMachineCtx {
    const ids: Record<string, number> = { a: 0, b: 1, c: 2, " blank:3": 3 };
    const cols: Record<string, number> = { activity: 0, start: 1, qty: 2 };
    return ctxOf({
        colCount: 3,
        kindAt: (_r, c) => (c === 0 ? "lookup" : c === 1 ? "date" : "quantity"),
        editableAt: () => true,
        rowOf: (id) => ids[id],
        idAt: (r) => ["a", "b", "c", " blank:3"][r],
        columnOf: (k) => cols[k],
        driverKeyAt: (r) => (r === 1 ? "Routing" : undefined),
        driverColumn: "activity",
        numberAt: (r) => r + 1,
        ...over,
    });
}
const fillOf = (c: SheetCellValue, meta = "", index = 0): PendingFill => ({ cell: c, meta, index });
const suggOn = (anchorId: string, fill: Record<string, PendingFill>, rows: PendingRow[] = [], pending: string[] = []): Suggestions =>
    ({ anchorId, fill: new Map(Object.entries(fill)), rows, pending });
const proposal = (activity: string, meta = "pattern"): PendingRow => ({ cells: new Map([["activity", cell("String", activity)]]), meta });
const START = fillOf(cell("DateTime", new Date("2026-02-23T00:00:00Z")), "week after a");
const QTY = fillOf(cell("Float", 1200), "like a", 1);

describe("the copilot", () => {
    test("the runner's result lands for an anchor on the sheet; ⇥ arms the next target, ⇥ again writes it and arms the following; ⇧⇥ walks back", () => {
        const ctx = suggestCtxOf();
        const at = initialSheetState({ r: 1, c: 0 });
        const ready = run(at, [{ t: "suggest.ready", anchorId: "b", sugg: suggOn("b", { start: START, qty: QTY }) }], ctx);
        expect(ready.state.sugg?.fill.size).toBe(2);
        // A result for an anchor that left the sheet is ignored.
        expect(run(at, [{ t: "suggest.ready", anchorId: "zzz", sugg: suggOn("zzz", { start: START }) }], ctx).state.sugg).toBeNull();
        const armed = run(ready.state, [key("Tab")], ctx);
        expect(armed.state.sel).toEqual({ r: 1, c: 1 });
        expect(armed.state.armed).toEqual({ r: 1, c: 1 });
        expect(armed.effects.some((e) => e.t === "write.many")).toBe(false);
        const took = run(armed.state, [key("Tab")], ctx);
        expect(took.effects).toContainEqual({ t: "write.many", r: 1, writes: [{ c: 1, cell: START.cell }], source: "fill" });
        expect(said(took.state.msg)).toBe("Took start — week after a");
        expect(took.state.sel).toEqual({ r: 1, c: 2 });
        expect(took.state.armed).toEqual({ r: 1, c: 2 });
        expect(took.state.sugg?.fill.has("start")).toBe(false);
        const last = run(took.state, [key("Tab")], ctx);
        expect(last.effects).toContainEqual({ t: "write.many", r: 1, writes: [{ c: 2, cell: QTY.cell }], source: "fill" });
        expect(last.state.sugg).toBeNull();
        expect(last.state.armed).toBeNull();
        // ⇧⇥ arms the last fill first.
        expect(run(ready.state, [key("Tab", { shift: true })], ctx).state.armed).toEqual({ r: 1, c: 2 });
        // A strip chip or the ✓ button takes a named fill.
        const clicked = run(ready.state, [{ t: "fill.take", key: "qty" }], ctx);
        expect(clicked.effects).toContainEqual({ t: "write.many", r: 1, writes: [{ c: 2, cell: QTY.cell }], source: "fill" });
    });

    test("⏎ takes the row fill, then the first proposal; ⌘⏎ fills the row; ⌘⇧⏎ takes everything; the gutter's → fills the row", () => {
        const ctx = suggestCtxOf();
        const at = initialSheetState({ r: 1, c: 0 });
        const both = run(at, [{ t: "suggest.ready", anchorId: "b", sugg: suggOn("b", { start: START, qty: QTY }, [proposal("Spraying"), proposal("Wrapping")]) }], ctx).state;
        const filled = run(both, [key("Enter")], ctx);
        expect(filled.effects).toContainEqual({ t: "write.many", r: 1, writes: [{ c: 1, cell: START.cell }, { c: 2, cell: QTY.cell }], source: "row" });
        expect(said(filled.state.msg)).toBe("Filled 2 cells on row 2");
        expect(filled.state.sugg?.rows).toHaveLength(2);
        expect(filled.state.edit).toBeNull();
        const took = run(filled.state, [key("Enter")], ctx);
        expect(took.effects).toContainEqual({ t: "insert.rows", anchorR: 1, rows: [proposal("Spraying")], rest: [proposal("Wrapping")] });
        expect(said(took.state.msg)).toBe("Took Spraying — next one suggested below");
        expect(took.state.sugg).toBeNull();
        // With nothing pending ⏎ edits.
        expect(run(took.state, [key("Enter")], ctx).state.edit).not.toBeNull();
        expect(run(both, [key("Enter", { meta: true })], ctx).effects.map((e) => e.t)).toEqual(["write.many"]);
        const all = run(both, [key("Enter", { meta: true, shift: true })], ctx);
        expect(all.effects.map((e) => e.t)).toEqual(["write.many", "insert.rows"]);
        const insertion = all.effects.find(effect => effect.t === "insert.rows");
        expect(insertion?.rows).toHaveLength(2);
        expect(insertion?.rest).toEqual([]);
        expect(run(both, [{ t: "fill.row" }], ctx).effects[0]).toMatchObject({ t: "write.many", source: "row" });
        // Rows only: ⇥ takes the next one.
        const rowsOnly = run(at, [{ t: "suggest.ready", anchorId: "b", sugg: suggOn("b", {}, [proposal("Spraying")]) }], ctx).state;
        expect(run(rowsOnly, [key("Tab")], ctx).effects[0]).toMatchObject({ t: "insert.rows", rows: [proposal("Spraying")], rest: [] });
    });

    test("the esc ladder: a selected proposal → the row fill (rows stay) → every suggestion → the range", () => {
        const ctx = suggestCtxOf();
        const at = { ...initialSheetState({ r: 1, c: 0 }), selEnd: { r: 1, c: 2 } };
        const both = run(at, [{ t: "suggest.ready", anchorId: "b", sugg: suggOn("b", { start: START }, [proposal("Spraying"), proposal("Wrapping")]) }], ctx).state;
        const picked = run(both, [{ t: "proposal.pick", i: 1 }], ctx);
        expect(picked.state.gsel).toBe(1);
        expect(picked.effects).toContainEqual({ t: "focus.sheet" });
        const one = run(picked.state, [key("Escape")], ctx);
        expect(one.state.gsel).toBeNull();
        expect(said(one.state.msg)).toBe("Deselected — esc again dismisses every suggestion");
        const two = run(one.state, [key("Escape")], ctx);
        expect(two.state.sugg?.fill.size).toBe(0);
        expect(two.state.sugg?.rows).toHaveLength(2);
        expect(said(two.state.msg)).toBe("Row fill dismissed — esc again for the suggested rows");
        const three = run(two.state, [key("Escape")], ctx);
        expect(three.state.sugg).toBeNull();
        expect(three.state.selEnd).toBeNull();
        // Arrows drop the proposal selection; a click on a cell too.
        expect(run(picked.state, [key("ArrowDown")], ctx).state.gsel).toBeNull();
        expect(run(picked.state, [{ t: "cell.down", r: 0, c: 0, shift: false }], ctx).state.gsel).toBeNull();
    });

    test("⌫ rejects the armed fill and remembers it per row and key; ⌫ rejects the selected proposal and remembers the pairing", () => {
        const ctx = suggestCtxOf();
        const at = initialSheetState({ r: 1, c: 0 });
        const both = run(at, [{ t: "suggest.ready", anchorId: "b", sugg: suggOn("b", { start: START, qty: QTY }, [proposal("Spraying")]) }], ctx).state;
        const armed = run(both, [key("Tab")], ctx).state;
        const dismissed = run(armed, [key("Backspace")], ctx);
        expect(dismissed.effects.some((e) => e.t === "clear" || e.t === "write.many")).toBe(false);
        expect(dismissed.state.rejected.fills.has("b|start")).toBe(true);
        expect(dismissed.state.sugg?.fill.has("start")).toBe(false);
        expect(dismissed.state.armed).toBeNull();
        expect(said(dismissed.state.msg)).toBe("Dismissed — start will not be suggested again on this row");
        // ⌫ with nothing armed clears the cells as before.
        expect(run(both, [key("Backspace")], ctx).effects).toContainEqual({ t: "clear", r0: 1, r1: 1, c0: 0, c1: 0 });
        const picked = run(both, [{ t: "proposal.pick", i: 0 }], ctx).state;
        const rejected = run(picked, [key("Delete")], ctx);
        expect(rejected.state.rejected.follows.has("Routing>Spraying")).toBe(true);
        expect(rejected.state.sugg?.rows).toEqual([]);
        expect(rejected.state.gsel).toBeNull();
        expect(said(rejected.state.msg)).toBe("Rejected — Spraying will not be suggested after Routing again");
        // The × button on a proposal row does the same without a selection.
        expect(run(both, [{ t: "proposal.reject", i: 0 }], ctx).state.rejected.follows.has("Routing>Spraying")).toBe(true);
    });

    test("an async settlement merges by anchor and key — an earlier provider outranks, a stale anchor is ignored, a dismissed fill stays dismissed; a rekey follows a blank anchor; a vanished anchor drops everything", () => {
        const ctx = suggestCtxOf();
        const at = initialSheetState({ r: 1, c: 0 });
        const pending = run(at, [{ t: "suggest.ready", anchorId: "b", sugg: suggOn("b", { qty: QTY }, [], ["qty", "rows"]) }], ctx).state;
        const earlier = fillOf(cell("Float", 1), "the model", 0);
        const landed = run(pending, [{ t: "suggest.landed", anchorId: "b", key: "qty", fill: earlier }], ctx);
        expect(landed.state.sugg?.fill.get("qty")).toEqual(earlier);
        expect(landed.state.sugg?.pending).toEqual(["rows"]);
        const laterOne = run(pending, [{ t: "suggest.landed", anchorId: "b", key: "qty", fill: fillOf(cell("Float", 9), "late", 5) }], ctx);
        expect(laterOne.state.sugg?.fill.get("qty")).toEqual(QTY);
        expect(run(pending, [{ t: "suggest.landed", anchorId: "zzz", key: "qty", fill: earlier }], ctx).state).toBe(pending);
        expect(run(pending, [{ t: "suggest.landed", anchorId: "b", key: "notes", fill: earlier }], ctx).state).toBe(pending);
        const rows = run(landed.state, [{ t: "suggest.landed", anchorId: "b", key: "rows", rows: [proposal("Spraying", "model")] }], ctx);
        expect(rows.state.sugg?.rows).toEqual([proposal("Spraying", "model")]);
        expect(rows.state.sugg?.pending).toEqual([]);
        // A settlement that yields nothing just clears the pending chip; everything gone ⇒ no suggestions.
        const bare = run(at, [{ t: "suggest.ready", anchorId: "b", sugg: suggOn("b", {}, [], ["qty"]) }, { t: "suggest.landed", anchorId: "b", key: "qty", fill: null }], ctx);
        expect(bare.state.sugg).toBeNull();
        // Dismissed stays dismissed.
        const dismissedFirst = { ...pending, rejected: { fills: new Set(["b|qty"]), follows: new Set<string>() } };
        expect(run(dismissedFirst, [{ t: "suggest.landed", anchorId: "b", key: "qty", fill: earlier }], ctx).state.sugg?.fill.get("qty")).toEqual(QTY);
        // A blank anchor becomes real: the suggestions follow its id.
        const blank = run(initialSheetState({ r: 3, c: 0 }), [{ t: "suggest.ready", anchorId: " blank:3", sugg: suggOn(" blank:3", { start: START }) }], ctx).state;
        expect(run(blank, [{ t: "suggest.rekey", from: " blank:3", to: "d" }], ctx).state.sugg?.anchorId).toBe("d");
        // The anchor leaves the sheet: the suggestions go with it.
        const gone = run(landed.state, [{ t: "rows.changed" }], suggestCtxOf({ rowOf: () => undefined }));
        expect(gone.state.sugg).toBeNull();
        expect(run(at, [{ t: "suggest.ready", anchorId: "b", sugg: suggOn("b", { qty: QTY }) }, { t: "suggest.clear" }], ctx).state.sugg).toBeNull();
    });

    test("typing keeps the suggestions but drops the armed target; a commit re-asks nothing itself (the component does); a paste drops them", () => {
        const ctx = suggestCtxOf();
        const at = initialSheetState({ r: 1, c: 0 });
        const armed = run(at, [{ t: "suggest.ready", anchorId: "b", sugg: suggOn("b", { start: START }) }, key("Tab")], ctx).state;
        const typing = run(armed, [key("x")], ctx);
        expect(typing.state.sugg?.fill.size).toBe(1);
        expect(typing.state.armed).toBeNull();
        expect(typing.effects).toContainEqual({ t: "schedule.suggest", latency: "idle" });
        // ⌘⏎ in the editor commits in place and takes the row fill.
        const filled = run(typing.state, [ekey("Enter", { meta: true })], ctx);
        const writes = filled.effects.filter(effect => effect.t === "write" || effect.t === "write.many");
        expect(writes).toEqual([{ t: "write.many", r: 1, writes: [{ c: 1, cell: START.cell }], source: "row" }]);
        expect(filled.state.edit).toBeNull();
        expect(run(armed, [{ t: "clipboard.paste", text: "a\tb" }], ctx).state.sugg).toBeNull();
    });
});

// ── The narrowing and the view tabs (B§8 — Sheet Spec §5 rows 16–17) ───────
// A view's narrowing is every source's of the sheet's `Slice.bindRecords`, by
// name (#1345): here the `rows` source's search, a prefix of the notes.

import { SortedMap, StringType, compareFor, none } from "@elaraai/east";
import type { SheetNarrowing, SheetSavedView } from "./values.js";
import { narrowingEqual } from "./view-state.js";

const narrowingOf = (search: string | undefined): SheetNarrowing => new SortedMap([["rows", {
    where: search === undefined ? new Map() : new Map([["notes", variant("prefix", search)]]), preset: none, resolution: none,
}]], compareFor(StringType));
const EMPTY = narrowingOf(undefined);
const SPRAY = narrowingOf("spray");
const ROUTER = narrowingOf("router");
/** A view, and the folds it keeps on a grouped sheet (#740). */
const view = (id: string, name: string, narrowing: SheetNarrowing, folds: ReadonlyMap<string, boolean> = new Map()): SheetSavedView =>
    ({ id, name, narrowing, folds: new Map(folds) });
const VIEWS = [view("spray", "SPRAY", SPRAY, new Map([["p1", true]])), view("router", "ROUTER", ROUTER)];
/** The folds the viewer left on SPRAY: one group opened, another folded. */
const LEFT = new Map([["p1", false], ["p2", true]]);

/** A sheet on the SPRAY tab, the slice at `narrowing`, the views as given. */
function tabsCtxOf(narrowing: SheetNarrowing, views: readonly SheetSavedView[] = VIEWS, dirty = false, over: Partial<SheetMachineCtx> = {}): SheetMachineCtx {
    return ctxOf({ rowCount: 6, lensActive: true, views, narrowing, emptyNarrowing: EMPTY, dirty, ...over });
}
const onSpray = (): SheetUiState => ({ ...initialSheetState({ r: 3, c: 1 }, "spray"), folds: new Map(LEFT) });
const viewsOf = (t: { effects: SheetEffect[] }): SheetSavedView[] | undefined => (t.effects.find((e) => e.t === "emit.views") as { views: SheetSavedView[] } | undefined)?.views;
const written = (t: { effects: SheetEffect[] }): SheetNarrowing | undefined => (t.effects.find((e) => e.t === "slice.write") as { state: SheetNarrowing } | undefined)?.state;

describe("the narrowing", () => {
    test("a narrowing changed underneath returns the ring to the top and drops the range, the pick and the armed fill, keeping the folds; ⌘/ and ⌘F focus the rail's search", () => {
        const ctx = tabsCtxOf(SPRAY);
        const ranged = { ...initialSheetState(), sel: { r: 4, c: 2 }, selEnd: { r: 5, c: 2 }, gsel: 0, armed: { r: 4, c: 2 }, folds: new Map(LEFT) };
        const narrowed = run(ranged, [{ t: "narrowing.changed" }], ctx);
        expect(narrowed.state.sel).toEqual({ r: 0, c: 2 });
        expect(narrowed.state.selEnd).toBeNull();
        expect(narrowed.state.gsel).toBeNull();
        expect(narrowed.state.armed).toBeNull();
        expect(narrowed.state.folds).toBe(ranged.folds);
        expect(narrowed.effects).toEqual([{ t: "emit.select", r: 0, c: 2 }]);
        expect(run(initialSheetState(), [key("/", { meta: true })], ctx).effects).toEqual([{ t: "focus.search" }]);
        expect(run(initialSheetState(), [key("f", { meta: true })], ctx).effects).toEqual([{ t: "focus.search" }]);
    });
});

describe("the view tabs", () => {
    test("switching persists the leaving tab's folds (never an unsaved query), writes the target's narrowing and opens it with its folds; the whole sheet writes the empty narrowing", () => {
        // On SPRAY with an unsaved query (the slice holds ROUTER), its folds as the viewer left them.
        const ctx = tabsCtxOf(ROUTER, VIEWS, true);
        const t = run(onSpray(), [{ t: "tab.switch", id: "router" }], ctx);
        expect(t.state.tabs.active).toBe("router");
        expect(t.state.folds.size).toBe(0);
        expect(t.state.sel).toEqual({ r: 0, c: 1 });
        const views = viewsOf(t)!;
        // The folds persisted; the narrowing kept.
        expect(views[0]).toEqual(view("spray", "SPRAY", SPRAY, LEFT));
        expect(written(t)).toBe(ROUTER);
        expect(t.effects.map((e) => e.t)).toEqual(["emit.views", "slice.write", "emit.select", "focus.sheet"]);
        // Back to the whole sheet: the empty narrowing, no folds; nothing to persist when nothing moved.
        const whole = run({ ...t.state, sel: { r: 0, c: 1 } }, [{ t: "tab.switch", id: null }], tabsCtxOf(ROUTER, views));
        expect(whole.state.tabs.active).toBeNull();
        expect(written(whole)).toBe(EMPTY);
        expect(viewsOf(whole)).toBeUndefined();
        // Opening a view (the initial `activeView`) never persists the tab it leaves; its folds come with it.
        const opened = run(initialSheetState({ r: 0, c: 0 }, "spray"), [{ t: "tab.open", id: "spray" }], tabsCtxOf(EMPTY));
        expect(viewsOf(opened)).toBeUndefined();
        expect(opened.state.folds).toEqual(new Map([["p1", true]]));
        expect(written(opened)).toBe(SPRAY);
        // The folds the last session left on it, newer than the view's own (#857).
        expect(run(initialSheetState({ r: 0, c: 0 }, "spray"), [{ t: "tab.open", id: "spray", folds: LEFT }], tabsCtxOf(EMPTY)).state.folds).toBe(LEFT);
        // An unknown tab is ignored.
        expect(run(onSpray(), [{ t: "tab.switch", id: "zzz" }], ctx).state).toEqual(onSpray());
    });

    test("+ TAB snapshots the narrowing and the folds, named from the query or `view n`; the new tab is active", () => {
        const t = run(onSpray(), [{ t: "tab.create" }], tabsCtxOf(ROUTER));
        const views = viewsOf(t)!;
        expect(views).toHaveLength(3);
        expect(views[2]).toEqual(view("view-1", "router", ROUTER, LEFT));
        expect(t.state.tabs.active).toBe("view-1");
        expect(t.state.tabs.seq).toBe(2);
        expect(said(t.state.msg)).toMatch(/Saved tab "router" — a live view/);
        // No query: `view n`; an id already taken moves on.
        const taken = [...VIEWS, view("view-1", "x", EMPTY)];
        const blank = run(initialSheetState(), [{ t: "tab.create" }], tabsCtxOf(EMPTY, taken));
        expect(viewsOf(blank)!.at(-1)).toEqual(view("view-2", "view 2", EMPTY));
        expect(said(blank.state.msg)).toMatch(/no filter/);
        // Without a slice there is nothing to snapshot.
        expect(run(initialSheetState(), [{ t: "tab.create" }]).effects).toEqual([]);
    });

    test("closing the active tab falls back to the sheet with its narrowing cleared; closing another just drops it", () => {
        const active = run(onSpray(), [{ t: "tab.close", id: "spray" }], tabsCtxOf(SPRAY));
        expect(active.state.tabs.active).toBeNull();
        expect(active.state.folds.size).toBe(0);
        expect(viewsOf(active)!.map((v) => v.id)).toEqual(["router"]);
        expect(written(active)).toBe(EMPTY);
        expect(said(active.state.msg)).toBe('Closed "SPRAY" — back to the whole sheet');
        const other = run(onSpray(), [{ t: "tab.close", id: "router" }], tabsCtxOf(SPRAY));
        expect(other.state.tabs.active).toBe("spray");
        expect(viewsOf(other)!.map((v) => v.id)).toEqual(["spray"]);
        expect(written(other)).toBeUndefined();
    });

    test("⏎ in the search updates a dirty tab; esc reverts it; esc on a clean tab returns to the sheet; esc on the sheet clears the search; the sheet's own esc reaches the tabs after the range", () => {
        const dirty = tabsCtxOf(ROUTER, VIEWS, true);
        const updated = run(onSpray(), [{ t: "search.key", key: "Enter" }], dirty);
        expect(viewsOf(updated)![0]).toEqual(view("spray", "SPRAY", ROUTER, LEFT));
        expect(updated.effects.map((e) => e.t)).toEqual(["emit.views", "focus.sheet"]);
        expect(said(updated.state.msg)).toBe('Tab "SPRAY" now saves this search');
        const reverted = run(onSpray(), [{ t: "search.key", key: "Escape" }], dirty);
        expect(written(reverted)).toBe(SPRAY);
        expect(reverted.state.folds).toEqual(new Map([["p1", true]]));
        expect(said(reverted.state.msg)).toBe("Reverted to the tab's saved search");
        const clean = run(onSpray(), [{ t: "search.key", key: "Escape" }], tabsCtxOf(SPRAY));
        expect(clean.state.tabs.active).toBeNull();
        expect(written(clean)).toBe(EMPTY);
        // Esc on the whole sheet drops every source's search, each keeping its other choices — compared as East compares them.
        const sheet = run(initialSheetState(), [{ t: "search.key", key: "Escape" }], tabsCtxOf(ROUTER));
        expect(narrowingEqual(written(sheet)!, EMPTY)).toBe(true);
        expect(run(initialSheetState(), [{ t: "search.key", key: "Enter" }], tabsCtxOf(EMPTY)).effects).toEqual([{ t: "focus.sheet" }]);
        // The sheet's esc: the range first, then the dirty tab, then the clean tab.
        const ranged = { ...onSpray(), selEnd: { r: 4, c: 1 } };
        const one = run(ranged, [key("Escape")], dirty);
        expect(one.state.selEnd).toBeNull();
        expect(written(one)).toBeUndefined();
        const two = run(one.state, [key("Escape")], dirty);
        expect(written(two)).toBe(SPRAY);
        const three = run(two.state, [key("Escape")], tabsCtxOf(SPRAY));
        expect(three.state.tabs.active).toBeNull();
    });

    test("a double click renames — ⏎ commits a non-empty name, esc cancels; a drop reorders", () => {
        const ctx = tabsCtxOf(SPRAY);
        const started = run(onSpray(), [{ t: "tab.rename.start", id: "router" }, { t: "tab.rename.change", val: "  moulding  " }], ctx);
        expect(started.state.tabs).toMatchObject({ renaming: "router", renameVal: "  moulding  " });
        const committed = run(started.state, [{ t: "tab.rename.commit" }], ctx);
        expect(viewsOf(committed)![1]!.name).toBe("moulding");
        expect(committed.state.tabs.renaming).toBeNull();
        const emptied = run(started.state, [{ t: "tab.rename.change", val: " " }, { t: "tab.rename.commit" }], ctx);
        expect(viewsOf(emptied)).toBeUndefined();
        const cancelled = run(started.state, [{ t: "tab.rename.cancel" }], ctx);
        expect(cancelled.state.tabs.renaming).toBeNull();
        expect(viewsOf(run(onSpray(), [{ t: "tab.reorder", id: "router", to: 0 }], ctx))!.map((v) => v.id)).toEqual(["router", "spray"]);
        expect(viewsOf(run(onSpray(), [{ t: "tab.reorder", id: "spray", to: 2 }], ctx))!.map((v) => v.id)).toEqual(["router", "spray"]);
        expect(run(onSpray(), [{ t: "tab.reorder", id: "spray", to: 0 }], ctx).effects).toEqual([]);
    });
});

// ── Grouped rows (#740 — G4, G6, G7, G8) ───────────────────────────────────

/** Two groups: p1 at 0, children 1–2, blank child 3; folded p2 at 4. The title spans columns 0–1. */
function groupedCtxOf(over: Partial<SheetMachineCtx> = {}): SheetMachineCtx {
    const kinds = ["group", "row", "row", "blank", "group"] as const;
    return ctxOf({
        rowCount: 5,
        colCount: 3,
        grouped: true,
        canAppend: false,
        editableAt: (r, c) => (c !== 2 || kinds[r] !== "group"),
        rowKindAt: (r) => kinds[r],
        groupAt: (r) => (r === 0 ? { id: "p1", folded: false, lines: { r0: 1, r1: 2 } } : r === 4 ? { id: "p2", folded: true, lines: undefined } : undefined),
        spanAt: (r, c) => (kinds[r] === "group" && c < 2 ? { c0: 0, c1: 1 } : undefined),
        ...over,
    });
}

describe("grouped rows", () => {
    test("Space on a band folds and opens it; the chevron too; the folds are the viewer's", () => {
        const ctx = groupedCtxOf();
        const folded = run(initialSheetState({ r: 0, c: 0 }), [key(" ")], ctx);
        expect(folded.state.folds.get("p1")).toBe(true);
        expect(folded.state.edit).toBeNull();
        const opened = run(initialSheetState({ r: 1, c: 0 }), [{ t: "fold.toggle", r: 4 }], ctx);
        expect(opened.state.folds.get("p2")).toBe(false);
        expect(opened.state.sel).toEqual({ r: 4, c: 0 });
        // Space on a line still starts an edit.
        expect(run(initialSheetState({ r: 1, c: 0 }), [key(" ")], ctx).state.edit).not.toBeNull();
    });

    test("the band's gutter selects its lines; an empty or folded plan selects the band", () => {
        const ctx = groupedCtxOf();
        const lines = run(initialSheetState(), [{ t: "row.pick", r: 0, shift: false }], ctx);
        expect(lines.state.sel).toEqual({ r: 1, c: 0 });
        expect(lines.state.selEnd).toEqual({ r: 2, c: 2 });
        const band = run(initialSheetState(), [{ t: "row.pick", r: 4, shift: false }], ctx);
        expect(band.state.sel).toEqual({ r: 4, c: 0 });
        expect(band.state.selEnd).toEqual({ r: 4, c: 2 });
        expect(run(band.state, [key("Backspace")], ctx).effects).toContainEqual({ t: "delete.rows", r0: 4, r1: 4 });
    });

    test("a grouped sheet runs the view tabs too — its lens over its groups, the records", () => {
        const ctx = groupedCtxOf({ views: VIEWS, narrowing: SPRAY, emptyNarrowing: EMPTY, lensActive: true });
        const switched = run(initialSheetState(), [{ t: "tab.switch", id: "router" }], ctx);
        expect(switched.state.tabs.active).toBe("router");
        expect(written(switched)).toBe(ROUTER);
    });

    test("fold-all folds every group, the hidden ones too, and keeps the ring on its group; ⇧Space and ⌥ on a chevron go the way that band goes", () => {
        const ctx = groupedCtxOf({ groupIds: ["p1", "p2"], groupNoun: { singular: "order", plural: "orders" } });
        const folded = run(initialSheetState({ r: 2, c: 1 }), [{ t: "fold.all", folded: true }], ctx);
        expect(folded.state.folds).toEqual(new Map([["p1", true], ["p2", true]]));
        expect(folded.effects).toContainEqual({ t: "select.id", id: "p1", c: 1 });
        expect(said(folded.state.msg)).toMatch(/^Folded 2 orders/);
        // ⇧Space on p1's band (open) folds every group.
        expect(run(initialSheetState({ r: 0, c: 0 }), [key(" ", { shift: true })], ctx).state.folds).toEqual(new Map([["p1", true], ["p2", true]]));
        // ⌥ on p2's chevron (folded) opens every group.
        const opened = run(initialSheetState({ r: 0, c: 0 }), [{ t: "fold.toggle", r: 4, all: true }], ctx);
        expect(opened.state.folds).toEqual(new Map([["p1", false], ["p2", false]]));
        expect(said(opened.state.msg)).toBe("Opened 2 orders");
    });

    test("fold-all passes a loose row by (#846): a ring on one is re-found as itself, never as the group above it", () => {
        // p1 at 0 with lines 1–2 and its blank line 3; a loose row at 4; folded p2 at 5.
        const kinds = ["group", "row", "row", "blank", "row", "group"] as const;
        const ctx = groupedCtxOf({
            rowCount: 6,
            rowKindAt: (r) => kinds[r],
            groupAt: (r) => (r === 0 ? { id: "p1", folded: false, lines: { r0: 1, r1: 2 } } : r === 5 ? { id: "p2", folded: true, lines: undefined } : undefined),
            groupIds: ["p1", "p2"],
            looseAt: (r) => r === 4,
            idAt: (r) => ["p1", "p1\u001f0", "p1\u001f1", " blank:g:p1", "loose", "p2"][r],
        });
        const folded = run(initialSheetState({ r: 4, c: 1 }), [{ t: "fold.all", folded: true }], ctx);
        expect(folded.state.folds).toEqual(new Map([["p1", true], ["p2", true]]));
        expect(folded.effects).toContainEqual({ t: "select.id", id: "loose", c: 1 });
        // A line still goes with its group.
        expect(run(initialSheetState({ r: 2, c: 1 }), [{ t: "fold.all", folded: true }], ctx).effects).toContainEqual({ t: "select.id", id: "p1", c: 1 });
    });

    test("the machine's messages are data — an id, raw counts, the host's noun or none — worded where they show, in the table in effect (#861)", () => {
        const ctx = groupedCtxOf({ groupIds: ["p1", "p2"], groupNoun: { singular: "order", plural: "orders" } });
        const folded = run(initialSheetState({ r: 2, c: 1 }), [{ t: "fold.all", folded: true }], ctx);
        expect(folded.state.msg).toEqual({ id: "groupsFolded", n: 2, noun: "order", nouns: "orders" });
        // No noun declared: none is stored, and the words supply their own when the message shows.
        const plain = run(initialSheetState({ r: 2, c: 1 }), [{ t: "fold.all", folded: true }], groupedCtxOf({ groupIds: ["p1", "p2"] }));
        expect(plain.state.msg).toEqual({ id: "groupsFolded", n: 2, noun: undefined, nouns: undefined });
        expect(said(plain.state.msg)).toMatch(/^Folded 2 groups/);
        const german = sheetWords("de-DE", { ...sheetMessages, groupNouns: () => "Gruppen", countNoun: ({ count, nouns }) => `${count} ${nouns}`, noticeGroupsFolded: ({ groups }) => `${groups} eingeklappt` });
        expect(noticeText(plain.state.msg!, german)).toBe("2 Gruppen eingeklappt");
        // A row's name is data too: its number, worded when it shows.
        const filled = run(initialSheetState({ r: 1, c: 0 }), [{ t: "suggest.ready", anchorId: "b", sugg: suggOn("b", { start: START, qty: QTY }) }, key("Enter")], suggestCtxOf());
        expect(filled.state.msg).toEqual({ id: "rowFilled", n: 2, row: { line: false, number: 2 } });
    });

    test("Space on a line with sub rows shows them, ⇧Space every line's in the group; the chevron does the same; a line without them still edits", () => {
        const ctx = groupedCtxOf({
            groupNoun: { singular: "order", plural: "orders" },
            lineSubRowsAt: (r) => (r === 1 ? { id: "L1", count: 2, open: false, group: ["L1", "L2"] } : undefined),
        });
        const shown = run(initialSheetState({ r: 1, c: 0 }), [key(" ")], ctx);
        expect(shown.state.folds).toEqual(new Map([["L1", false]]));
        expect(shown.state.edit).toBeNull();
        expect(said(shown.state.msg)).toBe("Showing 2 sub rows under the line — Space hides them");
        const all = run(initialSheetState({ r: 1, c: 0 }), [key(" ", { shift: true })], ctx);
        expect(all.state.folds).toEqual(new Map([["L1", false], ["L2", false]]));
        expect(said(all.state.msg)).toMatch(/of the order/);
        const chevron = run(initialSheetState({ r: 0, c: 0 }), [{ t: "subRows.toggle", r: 1 }], ctx);
        expect(chevron.state.folds).toEqual(new Map([["L1", false]]));
        expect(chevron.state.sel.r).toBe(1);
        expect(run(initialSheetState({ r: 2, c: 0 }), [key(" ")], ctx).state.edit).not.toBeNull();
    });

    test("arrows step over a spanned title and cannot reach an invisible new-group row", () => {
        const ctx = groupedCtxOf();
        expect(run(initialSheetState({ r: 4, c: 0 }), [key("ArrowDown")], ctx).state.sel).toEqual({ r: 4, c: 0 });
        // → from the title (columns 0–1) lands on column 2; ← from column 2 lands back on the title.
        expect(run(initialSheetState({ r: 0, c: 0 }), [key("ArrowRight")], ctx).state.sel).toEqual({ r: 0, c: 2 });
        expect(run(initialSheetState({ r: 0, c: 2 }), [key("ArrowLeft")], ctx).state.sel).toEqual({ r: 0, c: 1 });
        // A line's columns step one at a time.
        expect(run(initialSheetState({ r: 1, c: 0 }), [key("ArrowRight")], ctx).state.sel).toEqual({ r: 1, c: 1 });
    });
});

// ── A grid a host draws (#1531 — the Record's P1–P4, P6, K1–K4) ────────────

/** Two rows of title · cycle (A, B, C) · text · toggle: the title edits out of place, the text in place, the rest step. */
function hostCtxOf(over: Partial<SheetMachineCtx> = {}): SheetMachineCtx {
    const kinds = ["title", "cycle", "text", "toggle"] as const;
    return ctxOf({
        rowCount: 2,
        colCount: 4,
        canAppend: false,
        editableAt: () => true,
        kindAt: (_r, c) => kinds[c]!,
        stepAt: (_r, c, step) => (c === 1 ? cell("String", step === "first" ? "A" : step === 1 ? "B" : "C")
            : c === 3 && step !== "first" ? cell("Boolean", true) : undefined),
        stepsAt: (_r, c) => c === 1 || c === 3,
        keyAt: (_r, c, k) => (c === 1 && ["A", "B", "C"].includes(k.toUpperCase()) ? cell("String", k.toUpperCase()) : undefined),
        opensAt: (_r, c) => c === 0,
        previewsHover: true,
        ...over,
    });
}
const unplaced = (at?: { r: number; c: number }): SheetUiState => initialSheetState(at, null, undefined, true);
const stepTo = (r: number, c: number, value: string | boolean): SheetEffect =>
    ({ t: "write", r, c, cell: cell(typeof value === "string" ? "String" : "Boolean", value), text: "" });
const writesOf = (t: { effects: SheetEffect[] }) => t.effects.filter((e) => e.t === "write");

describe("a grid a host draws", () => {
    test("it opens with no ring: no key acts until a move key places it on the first row's first cell that edits in place", () => {
        const ctx = hostCtxOf();
        const opened = unplaced();
        for (const k of ["x", "Enter", "F2", " ", "Backspace", "Delete"]) expect(run(opened, [key(k)], ctx)).toEqual({ state: opened, effects: [] });
        expect(run(opened, [{ t: "clipboard.copy" }], ctx).effects).toEqual([]);
        expect(run(opened, [{ t: "clipboard.paste", text: "a" }], ctx).effects).toEqual([]);
        expect(run(opened, [key("/", { meta: true })], ctx).effects).toEqual([{ t: "focus.search" }]);
        // The title edits out of place: the first move lands on the cycle beside it, and reports and scrolls as a move does.
        const placed = run(opened, [key("ArrowDown")], ctx);
        expect(placed.state).toMatchObject({ sel: { r: 0, c: 1 }, selEnd: null, ringless: false });
        expect(placed.effects).toEqual([{ t: "emit.select", r: 0, c: 1 }, { t: "scroll.to", r: 0 }]);
        // Every move key places it so, ⇧ with it too; on a row none of whose cells edits, on its first.
        expect(run(opened, [key("End", { shift: true })], ctx).state).toMatchObject({ sel: { r: 0, c: 1 }, selEnd: null, ringless: false });
        expect(run(opened, [key("Tab")], hostCtxOf({ editableAt: () => false })).state.sel).toEqual({ r: 0, c: 0 });
    });

    test("a press places the ring where it lands — a ⇧ press too, with no range to stretch from", () => {
        const ctx = hostCtxOf();
        const pressed = run(unplaced(), [{ t: "cell.down", r: 1, c: 2, shift: true }], ctx);
        expect(pressed.state).toMatchObject({ sel: { r: 1, c: 2 }, selEnd: null, ringless: false });
        expect(pressed.effects).toEqual([{ t: "emit.select", r: 1, c: 2 }, { t: "focus.sheet" }]);
        // Placed, ⇧ stretches a range as ever.
        expect(run(pressed.state, [{ t: "cell.down", r: 0, c: 2, shift: true }], ctx).state.selEnd).toEqual({ r: 0, c: 2 });
    });

    /** A press on a cell's value — what steps a cell that steps in place — ⇧ held, where asked. */
    const onValue = (r: number, c: number, shift = false): SheetEvent => ({ t: "cell.down", r, c, shift, value: true });
    /** A press's release on the cell it pressed. */
    const released: SheetEvent = { t: "cell.up", inside: true };

    test("a cell that steps in place: a press on its value released on its cell, Space or ⏎ takes its next state, ⇧ the one before, ⌫ a cycle's first, a member's key sets it — never an editor (east-workspace#1915)", () => {
        const ctx = hostCtxOf();
        // The press places the ring and holds its step; its release on the cell takes it.
        const down = run(unplaced(), [onValue(1, 1)], ctx);
        expect([down.state.sel, writesOf(down)]).toEqual([{ r: 1, c: 1 }, []]);
        const pressed = run(down.state, [released], ctx);
        expect(writesOf(pressed)).toEqual([stepTo(1, 1, "B")]);
        expect(writesOf(run(pressed.state, [onValue(1, 1, true), released], ctx))).toEqual([stepTo(1, 1, "C")]);
        const at = pressed.state;
        expect(writesOf(run(at, [key(" ")], ctx))).toEqual([stepTo(1, 1, "B")]);
        expect(writesOf(run(at, [key("Enter")], ctx))).toEqual([stepTo(1, 1, "B")]);
        expect(writesOf(run(at, [key(" ", { shift: true })], ctx))).toEqual([stepTo(1, 1, "C")]);
        expect(writesOf(run(at, [key("Backspace")], ctx))).toEqual([stepTo(1, 1, "A")]);
        expect(writesOf(run(at, [key("c")], ctx))).toEqual([stepTo(1, 1, "C")]);
        // A key that names no member does nothing; nothing opens an editor.
        expect(run(at, [key("z")], ctx).effects).toEqual([]);
        for (const e of [key("F2"), key("x"), { t: "cell.dbl", r: 1, c: 1 } as SheetEvent]) expect(run(at, [e], ctx).state.edit).toBeNull();
        // A toggle flips; a cell no gesture may change takes none of it.
        expect(writesOf(run(at, [onValue(0, 3), released], ctx))).toEqual([stepTo(0, 3, true)]);
        const readOnly = hostCtxOf({ editableAt: () => false });
        expect(writesOf(run(at, [key(" ")], readOnly))).toEqual([]);
        expect(writesOf(run(at, [onValue(0, 1), released], readOnly))).toEqual([]);
        // A press that commits an open editor, then steps the cell it lands on, is two undo steps: the commit the press's,
        // the step its release's — each event's effects one gesture.
        const editing = run(at, [{ t: "cell.down", r: 0, c: 2, shift: false }, key("x")], ctx).state;
        const committed = run(editing, [onValue(0, 1)], ctx);
        expect(writesOf(committed)).toEqual([{ t: "write", r: 0, c: 2, cell: cell("String", "x"), text: "x", follow: true }]);
        expect(writesOf(run(committed.state, [released], ctx))).toEqual([stepTo(0, 1, "B")]);
    });

    test("a press beside a value places the ring and steps nothing; one on it dragged into another cell, or released elsewhere, steps nothing, and neither does one a lock comes over before its release; ⇧ beside it stretches the range; a quick run of presses on it steps at each (east-workspace#1915)", () => {
        const ctx = hostCtxOf();
        const beside = run(unplaced(), [{ t: "cell.down", r: 1, c: 1, shift: false }, released], ctx);
        expect([beside.state.sel, beside.state.selEnd, beside.state.press, writesOf(beside)]).toEqual([{ r: 1, c: 1 }, null, null, []]);
        // Dragged into another cell: the range stretches to it, and nothing steps.
        const dragged = run(unplaced(), [onValue(0, 1), { t: "cell.enter", r: 1, c: 1, dragging: true }, released], ctx);
        expect([dragged.state.sel, dragged.state.selEnd, writesOf(dragged)]).toEqual([{ r: 0, c: 1 }, { r: 1, c: 1 }, []]);
        // Released elsewhere: nothing.
        expect(writesOf(run(unplaced(), [onValue(0, 1), { t: "cell.up", inside: false }], ctx))).toEqual([]);
        // A lock come over the cell between the press and its release: the ring placed, no step.
        const held = run(unplaced(), [onValue(0, 1)], ctx).state;
        expect(writesOf(run(held, [released], hostCtxOf({ editableAt: () => false })))).toEqual([]);
        // ⇧ beside the value, a ring placed: the range stretches to it, as to any cell.
        const placed = run(unplaced(), [{ t: "cell.down", r: 0, c: 2, shift: false }, released], ctx).state;
        const stretched = run(placed, [{ t: "cell.down", r: 1, c: 1, shift: true }], ctx);
        expect([stretched.state.sel, stretched.state.selEnd, writesOf(stretched)]).toEqual([{ r: 0, c: 2 }, { r: 1, c: 1 }, []]);
        // A quick run of presses on the value — a double press's second among them — steps at each.
        const quick = run(unplaced(), [
            { t: "cell.down", r: 1, c: 1, shift: false, click: true, value: true }, released,
            { t: "cell.down", r: 1, c: 1, shift: false, click: false, value: true }, released,
        ], ctx);
        expect(writesOf(quick)).toEqual([stepTo(1, 1, "B"), stepTo(1, 1, "B")]);
    });

    test("a cycle over no members steps nowhere and is no text: no press, double press, key or ⌫ opens an editor or writes, and ⇧ stretches the range to it", () => {
        // The cycle's register holds no one: it has no state to step to, and no key names a member.
        const ctx = hostCtxOf({ stepAt: (_r, c, step) => (c === 3 && step !== "first" ? cell("Boolean", true) : undefined), keyAt: () => undefined });
        const pressed = run(unplaced(), [{ t: "cell.down", r: 1, c: 1, shift: false }], ctx);
        expect(pressed.state).toMatchObject({ sel: { r: 1, c: 1 }, edit: null });
        expect(writesOf(pressed)).toEqual([]);
        for (const e of [key("Enter"), key("F2"), key(" "), key("x"), key("Backspace"), { t: "cell.dbl", r: 1, c: 1 } as SheetEvent]) {
            const t = run(pressed.state, [e], ctx);
            expect(t.state.edit).toBeNull();
            expect(t.effects.filter((effect) => effect.t === "write" || effect.t === "clear")).toEqual([]);
        }
        expect(run(pressed.state, [{ t: "cell.down", r: 0, c: 1, shift: true }], ctx).state).toMatchObject({ sel: { r: 1, c: 1 }, selEnd: { r: 0, c: 1 } });
    });

    test("a ⇧ press on a cell no step reaches — an owned row's, a read-only one, a locked one — stretches the range to it, and the ring stays", () => {
        // The cycle and the toggle take no gesture; the text beside them does.
        const ctx = hostCtxOf({ editableAt: (_r, c) => c === 2 });
        const placed = run(unplaced(), [{ t: "cell.down", r: 0, c: 2, shift: false }], ctx).state;
        for (const c of [1, 3]) {
            const stretched = run(placed, [{ t: "cell.down", r: 1, c, shift: true }], ctx);
            expect(stretched.state).toMatchObject({ sel: { r: 0, c: 2 }, selEnd: { r: 1, c } });
            expect(stretched.effects).toEqual([]);
        }
        // A press alone takes the ring there, and steps nothing.
        const pressed = run(placed, [{ t: "cell.down", r: 1, c: 1, shift: false }], ctx);
        expect(pressed.state).toMatchObject({ sel: { r: 1, c: 1 }, selEnd: null });
        expect(writesOf(pressed)).toEqual([]);
    });

    test("a cell that edits out of place opens through the host on a press, ⏎ or F2 — the ring on it, and never an editor", () => {
        const ctx = hostCtxOf();
        const pressed = run(unplaced(), [{ t: "cell.down", r: 1, c: 0, shift: false }], ctx);
        expect(pressed.state).toMatchObject({ sel: { r: 1, c: 0 }, edit: null, ringless: false });
        expect(pressed.effects).toEqual([{ t: "emit.select", r: 1, c: 0 }, { t: "focus.sheet" }, { t: "open", r: 1, c: 0 }]);
        for (const k of ["Enter", "F2"]) expect(run(pressed.state, [key(k)], ctx).effects).toEqual([{ t: "open", r: 1, c: 0 }]);
        for (const e of [key("x"), { t: "cell.dbl", r: 1, c: 0 } as SheetEvent]) expect(run(pressed.state, [e], ctx).state.edit).toBeNull();
        // ⇧ with a press stretches a range, and opens nothing.
        expect(run(pressed.state, [{ t: "cell.down", r: 0, c: 0, shift: true }], ctx).effects.some((e) => e.t === "open")).toBe(false);
    });

    test("the strip shows the cell under the pointer: a key's move lets the hover go, a press keeps it, and leaving the grid clears it", () => {
        const ctx = hostCtxOf();
        const placed = run(unplaced(), [key("ArrowDown")], ctx).state;
        const hovered = run(placed, [{ t: "cell.enter", r: 1, c: 2, dragging: false }], ctx).state;
        expect(hovered.hover).toEqual({ r: 1, c: 2 });
        expect(run(hovered, [key("ArrowRight")], ctx).state.hover).toBeNull();
        expect(run(hovered, [{ t: "cell.down", r: 0, c: 2, shift: false }], ctx).state.hover).toEqual({ r: 1, c: 2 });
        expect(run(hovered, [{ t: "cell.leave" }], ctx).state.hover).toBeNull();
        // The Sheet's own strip keeps the ring's cell: its hover outlives a key's move.
        expect(run(hovered, [key("ArrowRight")], hostCtxOf({ previewsHover: false })).state.hover).toEqual({ r: 1, c: 2 });
    });

    test("a narrowing changed underneath leaves no ring placed, and reports none; the host's selection places it", () => {
        const opened = unplaced({ r: 1, c: 2 });
        const narrowed = run(opened, [{ t: "narrowing.changed" }], hostCtxOf());
        expect(narrowed.state).toMatchObject({ sel: { r: 0, c: 2 }, ringless: true });
        expect(narrowed.effects).toEqual([]);
        const set = run(opened, [{ t: "select.set", r: 1, c: 2 }], hostCtxOf());
        expect(set.state).toMatchObject({ sel: { r: 1, c: 2 }, ringless: false });
        expect(set.effects).toEqual([{ t: "scroll.to", r: 1 }]);
    });
});

// ── A fill (east-workspace#1915) ───────────────────────────────────────────

describe("a fill (east-workspace#1915)", () => {
    const cmdD = key("d", { meta: true });
    /** The ring at `sel`, the range's far corner at `end`. */
    const ranged = (sel: { r: number; c: number }, end: { r: number; c: number }): SheetUiState => ({ ...initialSheetState(sel), selEnd: end });
    /** A host that names its rows, as a Record names them by their titles. */
    const named = ctxOf({ rowRefAt: (r) => ({ line: false, number: r + 1, name: `Press ${r + 1}` }) });

    test("a paste goes over the selection as it stands: the ring's cell, and the range it found — the cell's own where there is none", () => {
        const at = ranged({ r: 1, c: 0 }, { r: 2, c: 1 });
        const pasted = run(at, [{ t: "clipboard.paste", text: "x" }]);
        expect(pasted.effects).toEqual([{ t: "paste", r: 1, c: 0, text: "x", range: { r0: 1, r1: 2, c0: 0, c1: 1 } }]);
        // The range stays, the ring on its anchor: what was filled stays shown.
        expect(pasted.state).toMatchObject({ sel: { r: 1, c: 0 }, selEnd: { r: 2, c: 1 } });
        // An anchor at the range's far corner: the same rectangle.
        expect(run(ranged({ r: 2, c: 1 }, { r: 1, c: 0 }), [{ t: "clipboard.paste", text: "x" }]).effects)
            .toEqual([{ t: "paste", r: 2, c: 1, text: "x", range: { r0: 1, r1: 2, c0: 0, c1: 1 } }]);
        expect(run(initialSheetState({ r: 3, c: 2 }), [{ t: "clipboard.paste", text: "x" }]).effects)
            .toEqual([{ t: "paste", r: 3, c: 2, text: "x", range: { r0: 3, r1: 3, c0: 2, c1: 2 } }]);
    });

    test("⌘D copies the range's first row into each row under it, that row named as the messages name it; the range stays, the ring on its anchor", () => {
        const at = ranged({ r: 0, c: 0 }, { r: 2, c: 1 });
        const filled = run(at, [cmdD]);
        expect(filled.effects).toEqual([{ t: "fill.rows", s0: 0, s1: 0, t0: 1, t1: 2, c0: 0, c1: 1, up: false, from: { line: false, number: 1 } }]);
        expect(filled.state).toMatchObject({ sel: { r: 0, c: 0 }, selEnd: { r: 2, c: 1 }, msg: null });
        // With caps lock on; and from an anchor at the range's foot, still from its first row.
        expect(run(at, [key("D", { meta: true })]).effects).toEqual(filled.effects);
        const foot = run(ranged({ r: 2, c: 1 }, { r: 0, c: 0 }), [cmdD]);
        expect(foot.effects).toEqual(filled.effects);
        expect(foot.state).toMatchObject({ sel: { r: 2, c: 1 }, selEnd: { r: 0, c: 0 } });
        // A host that names its rows: the row by its name.
        expect(run(at, [cmdD], named).effects).toEqual([{ t: "fill.rows", s0: 0, s1: 0, t0: 1, t1: 2, c0: 0, c1: 1, up: false, from: { line: false, number: 1, name: "Press 1" } }]);
        // ⇧⌘D and ⌥⌘D are other keys.
        expect(run(at, [key("d", { meta: true, shift: true })]).effects).toEqual([]);
        expect(run(at, [key("d", { meta: true, alt: true })]).effects).toEqual([]);
    });

    test("⌘D drops a pending suggestion, as a paste does", () => {
        const ctx = suggestCtxOf();
        const armed = run(initialSheetState({ r: 1, c: 0 }), [{ t: "suggest.ready", anchorId: "b", sugg: suggOn("b", { start: START }) }, key("Tab")], ctx).state;
        const filled = run({ ...armed, selEnd: { r: 2, c: 1 } }, [cmdD], ctx);
        expect(filled.effects).toEqual([{ t: "fill.rows", s0: 1, s1: 1, t0: 2, t1: 2, c0: 1, c1: 1, up: false, from: { line: false, number: 2 } }]);
        expect(filled.state).toMatchObject({ sugg: null, armed: null });
    });

    test("⌘D on one row — a range one row tall, or a cell — copies the row above into it; on the first row, with none above it, it changes nothing and says nothing, so the key is the browser's", () => {
        const wide = ranged({ r: 1, c: 0 }, { r: 1, c: 2 });
        const t = run(wide, [cmdD]);
        expect(t.effects).toEqual([{ t: "fill.rows", s0: 0, s1: 0, t0: 1, t1: 1, c0: 0, c1: 2, up: false, from: { line: false, number: 1 } }]);
        expect(t.state).toMatchObject({ sel: wide.sel, selEnd: wide.selEnd, msg: null });
        expect(run(initialSheetState({ r: 1, c: 1 }), [cmdD], named).effects)
            .toEqual([{ t: "fill.rows", s0: 0, s1: 0, t0: 1, t1: 1, c0: 1, c1: 1, up: false, from: { line: false, number: 1, name: "Press 1" } }]);
        for (const first of [initialSheetState({ r: 0, c: 1 }), ranged({ r: 0, c: 0 }, { r: 0, c: 1 })]) {
            expect(run(first, [cmdD])).toEqual({ state: first, effects: [] });
        }
    });

    test("⌘D with nothing to fill changes nothing and says nothing, so the key is the browser's: no ring placed, a sheet that takes no edits, a range of bands alone", () => {
        const opened = unplaced();
        expect(run(opened, [cmdD], hostCtxOf())).toEqual({ state: opened, effects: [] });
        const at = ranged({ r: 0, c: 0 }, { r: 2, c: 1 });
        const readOnly = run(at, [cmdD], ctxOf({ writable: false }));
        expect(readOnly.state).toBe(at);
        expect(readOnly.effects).toEqual([]);
        // A grouped sheet's bands alone: folded p2's at 4, and p1's at 0.
        for (const bands of [ranged({ r: 4, c: 0 }, { r: 4, c: 2 }), initialSheetState({ r: 0, c: 2 })]) {
            const t = run(bands, [cmdD], groupedCtxOf());
            expect(t.state).toBe(bands);
            expect(t.effects).toEqual([]);
        }
    });

    test("on a grouped sheet a band is neither copied nor filled: the range's first row that is no band is copied, into the rows under it; a row with none under it takes the nearest above it that is no band", () => {
        const ctx = groupedCtxOf();
        // From p1's band at 0 to its blank line at 3: its first line, at 1, is copied.
        expect(run(ranged({ r: 0, c: 2 }, { r: 3, c: 2 }), [cmdD], ctx).effects)
            .toEqual([{ t: "fill.rows", s0: 1, s1: 1, t0: 2, t1: 3, c0: 2, c1: 2, up: false, from: { line: false, number: 2 } }]);
        // Down over p2's band at 4: the fill's rows run to it, and its writes pass it by.
        expect(run(ranged({ r: 1, c: 2 }, { r: 4, c: 2 }), [cmdD], ctx).effects)
            .toEqual([{ t: "fill.rows", s0: 1, s1: 1, t0: 2, t1: 4, c0: 2, c1: 2, up: false, from: { line: false, number: 2 } }]);
        // The blank line at 3 with p2's band under it: the line above it, at 2, is copied into it.
        expect(run(ranged({ r: 3, c: 0 }, { r: 4, c: 0 }), [cmdD], ctx).effects)
            .toEqual([{ t: "fill.rows", s0: 2, s1: 2, t0: 3, t1: 4, c0: 0, c1: 0, up: false, from: { line: false, number: 3 } }]);
        // p1's first line, only its band above it: nothing to copy.
        const first = initialSheetState({ r: 1, c: 2 });
        expect(run(first, [cmdD], ctx)).toEqual({ state: first, effects: [] });
    });

    // ── The fill handle's drag ──
    const start: SheetEvent = { t: "fill.start" };
    /** The pointer entering a cell, as the drag passes over it. */
    const over = (r: number, c = 0): SheetEvent => ({ t: "cell.enter", r, c, dragging: false });
    const letGo: SheetEvent = { t: "fill.end", commit: true };
    const letGoOf: SheetEvent = { t: "fill.end", commit: false };

    test("the handle's press begins a drag from the selection, over its last row; each cell the pointer enters says its row, the hover held; let go under the selection, the rows dragged over take its rows, the selection to grow over them", () => {
        const at = { ...ranged({ r: 0, c: 0 }, { r: 1, c: 1 }), hover: { r: 1, c: 1 } };
        const pressed = run(at, [start]);
        expect(pressed.state).toMatchObject({ fill: { r: 1 }, sel: at.sel, selEnd: at.selEnd });
        expect(pressed.effects).toEqual([]);
        const dragged = run(pressed.state, [over(2, 2), over(3, 2)]);
        expect(dragged.state).toMatchObject({ fill: { r: 3 }, hover: { r: 1, c: 1 } });
        expect(fillTargets(dragged.state)).toEqual({ t0: 2, t1: 3, up: false });
        const filled = run(dragged.state, [letGo]);
        expect(filled.effects).toEqual([{
            t: "fill.rows", s0: 0, s1: 1, t0: 2, t1: 3, c0: 0, c1: 1, up: false,
            from: { line: false, number: 1 }, to: { line: false, number: 2 },
            grow: { sel: { r: 0, c: 0 }, selEnd: { r: 3, c: 1 } },
        }]);
        // The selection grows once the fill has written (the effect's `grow`): until then it holds still.
        expect(filled.state).toMatchObject({ fill: null, sel: at.sel, selEnd: at.selEnd });
    });

    test("dragged above the selection, the rows over it take its rows, its last into the row above it; the selection's anchor goes to its edge away from them", () => {
        const filled = run(ranged({ r: 2, c: 1 }, { r: 3, c: 1 }), [start, over(1), over(0), letGo]);
        expect(filled.effects).toEqual([{
            t: "fill.rows", s0: 2, s1: 3, t0: 0, t1: 1, c0: 1, c1: 1, up: true,
            from: { line: false, number: 3 }, to: { line: false, number: 4 },
            grow: { sel: { r: 3, c: 1 }, selEnd: { r: 0, c: 1 } },
        }]);
    });

    test("what a fill copies where: the source's rows repeated outward in their order, either way; a band neither copied nor filled", () => {
        expect([...fillRows(0, 1, 2, 6, false, () => false)]).toEqual([[2, 0], [3, 1], [4, 0], [5, 1], [6, 0]]);
        expect([...fillRows(4, 5, 0, 3, true, () => false)]).toEqual([[3, 5], [2, 4], [1, 5], [0, 4]]);
        const band = (r: number) => r === 1 || r === 4;
        expect([...fillRows(0, 2, 3, 6, false, band)]).toEqual([[3, 0], [5, 2], [6, 0]]);
        expect(fillRows(1, 1, 2, 3, false, band).size).toBe(0);
    });

    test("let go over the selection, or let go of — Esc, a lost pointer — the drag fills nothing; while it is dragged no other key acts, and Esc's first rung is the drag", () => {
        const at = initialSheetState({ r: 1, c: 0 });
        // Down, and back onto the cell it began from.
        const back = run(at, [start, over(3), over(1), letGo]);
        expect(back.effects).toEqual([]);
        expect(back.state).toMatchObject({ fill: null, sel: at.sel, selEnd: null });
        const dragging = run(at, [start, over(3)]).state;
        for (const k of [key("ArrowDown"), key("x"), key("Enter"), key("Delete"), cmdD]) {
            expect(run(dragging, [k])).toEqual({ state: dragging, effects: [] });
        }
        for (const end of [[key("Escape"), letGo], [letGoOf]]) {
            const t = run(dragging, end);
            expect(t.effects).toEqual([]);
            expect(t.state.fill).toBeNull();
        }
        // A range under the drag stays through its Esc.
        expect(run(ranged({ r: 0, c: 0 }, { r: 1, c: 0 }), [start, over(3), key("Escape")]).state).toMatchObject({ fill: null, selEnd: { r: 1, c: 0 } });
    });

    test("a press of a cell or a row's number, a double press, or the selection moved by the host lets the drag go, filling nothing; rows moving under it move it with them", () => {
        const dragging = run(initialSheetState({ r: 1, c: 0 }), [start, over(3)]).state;
        const lets: SheetEvent[] = [
            { t: "cell.down", r: 0, c: 1, shift: false },
            // A press on the ring's own cell, which moves nothing.
            { t: "cell.down", r: 1, c: 0, shift: false },
            { t: "cell.dbl", r: 0, c: 0 },
            { t: "row.pick", r: 2, shift: false },
            { t: "select.set", r: 0, c: 0 },
        ];
        for (const e of lets) {
            const t = run(dragging, [e, letGo]);
            expect(t.state.fill).toBeNull();
            expect(t.effects.some((fx) => fx.t === "fill.rows")).toBe(false);
        }
        // Two rows landed above: the drag goes on over the row it was over, the selection with its row.
        const six = ctxOf({ rowCount: 6 });
        const moved = run(dragging, [{ t: "rows.changed", moved: (r) => r + 2 }], six);
        expect(moved.state).toMatchObject({ fill: { r: 5 }, sel: { r: 3, c: 0 } });
        expect(run(moved.state, [letGo], six).effects[0]).toMatchObject({ t: "fill.rows", s0: 3, s1: 3, t0: 4, t1: 5 });
    });

    test("no drag where the handle is not drawn — a sheet that takes no edits, no ring placed, an editor open — and the handle's press is no click on its row", () => {
        const at = initialSheetState({ r: 1, c: 0 });
        expect(run(at, [start], ctxOf({ writable: false })).state).toBe(at);
        const opened = unplaced();
        expect(run(opened, [start], hostCtxOf()).state).toBe(opened);
        const editing = run(at, [key("x")]).state;
        expect(run(editing, [start]).state).toBe(editing);
        // A press in hand on the cell is let go of as the handle is pressed (east-workspace#1727).
        const clicked = run(at, [{ t: "cell.down", r: 1, c: 0, shift: false, click: true }, start, { t: "cell.up", inside: true }]);
        expect(clicked.effects.some((fx) => fx.t === "emit.rowClick")).toBe(false);
        expect(clicked.state.fill).toEqual({ r: 1 });
    });

    test("on a grouped sheet a drag neither copies nor fills a band, and a source of bands alone fills nothing", () => {
        const ctx = groupedCtxOf();
        // p1's band at 0 and its first line, dragged over its second line and its blank one.
        expect(run(ranged({ r: 0, c: 2 }, { r: 1, c: 2 }), [start, over(3), letGo], ctx).effects).toEqual([{
            t: "fill.rows", s0: 0, s1: 1, t0: 2, t1: 3, c0: 2, c1: 2, up: false,
            from: { line: false, number: 2 }, grow: { sel: { r: 0, c: 2 }, selEnd: { r: 3, c: 2 } },
        }]);
        // Folded p2's band alone, dragged up over p1's lines.
        const bands = run(initialSheetState({ r: 4, c: 0 }), [start, over(2), letGo], ctx);
        expect(bands.effects).toEqual([]);
        expect(bands.state.fill).toBeNull();
    });
});

describe("a cell that composes itself (east-workspace#1955)", () => {
    /** Column 1 composes itself, in the grid — whatever kind the sheet says it is: the machine asks no kind. */
    const vCtx = (overrides?: Partial<SheetMachineCtx>) => ctxOf({
        composesAt: (_r, c) => (c === 1 ? "here" : undefined),
        ...overrides,
    });
    const days7 = cell("Variant", { tag: "days", value: variant("Integer", 7n) });

    test("a press on its case opens its editor there, on no text; closed untouched it writes nothing, and closed on a cell it said, that cell", () => {
        const opened = run(initialSheetState({ r: 0, c: 1 }), [{ t: "cell.down", r: 0, c: 1, shift: false, part: "tag" }], vCtx());
        expect(opened.state.edit).toMatchObject({ r: 0, c: 1, val: "", part: "tag", composedDirty: false });
        expect(opened.state.edit?.opened).toBeUndefined();
        expect(editUnchanged(opened.state.edit!, vCtx())).toBe(true);

        // A press elsewhere, untouched: no write.
        const untouched = run(opened.state, [{ t: "cell.down", r: 1, c: 0, shift: false }], vCtx());
        expect(untouched.state.edit).toBeNull();
        expect(untouched.effects.some((fx) => fx.t === "write")).toBe(false);

        // Its editor says a changed cell; a press elsewhere writes it, following the press.
        const dirty = run(opened.state, [{ t: "editor.draft", cell: days7, dirty: true }], vCtx());
        expect(editUnchanged(dirty.state.edit!, vCtx())).toBe(false);
        const committed = run(dirty.state, [{ t: "cell.down", r: 1, c: 0, shift: false }], vCtx());
        expect(committed.state.edit).toBeNull();
        expect(committed.effects).toContainEqual({ t: "write", r: 0, c: 1, cell: days7, text: "", follow: true });
        // Esc writes nothing, whatever it said.
        expect(run(dirty.state, [ekey("Escape")], vCtx()).effects.some((fx) => fx.t === "write")).toBe(false);
    });

    test("its editor's own commit writes once and moves the ring as asked", () => {
        const opened = run(initialSheetState({ r: 0, c: 1 }), [key("Enter")], vCtx()).state;
        expect(opened.edit).toMatchObject({ part: "auto", composedDirty: false });
        const down = run(opened, [{ t: "editor.commitDraft", cell: days7, move: "down" }], vCtx());
        expect(down.state.edit).toBeNull();
        expect(down.state.sel).toEqual({ r: 1, c: 1 });
        expect(down.effects.filter((fx) => fx.t === "write")).toEqual([{ t: "write", r: 0, c: 1, cell: days7, text: "" }]);
    });

    test("an editor that takes text hears no draft and no composed commit", () => {
        const typing = run(initialSheetState({ r: 0, c: 0 }), [key("x")], vCtx()).state;
        expect(typing.edit?.part).toBeUndefined();
        expect(run(typing, [{ t: "editor.draft", cell: days7, dirty: true }], vCtx()).state).toBe(typing);
        expect(run(typing, [{ t: "editor.commitDraft", cell: days7 }], vCtx()).effects).toEqual([]);
    });

    test("a kind decides nothing: a variant the sheet does not say composes itself opens the text editor, and one it says does, whatever its kind", () => {
        const kindOnly = ctxOf({ kindAt: (_r, c) => (c === 1 ? "variant" : "text") });
        expect(run(initialSheetState({ r: 0, c: 1 }), [key("Enter")], kindOnly).state.edit).toMatchObject({ val: "v01", opened: "v01" });
        expect(run(initialSheetState({ r: 0, c: 1 }), [key("Enter")], vCtx({ kindAt: () => "text" })).state.edit).toMatchObject({ val: "", part: "auto" });
    });

    test("a press on a value part that steps holds its step until its release on the cell, ⇧ the one before; on a value that does not step it opens the editor where the ring was already, or at once where the value is a form", () => {
        const dirs: number[] = [];
        const stepped = cell("Variant", { tag: "prio", value: variant("String", "low") });
        const stepCtx = vCtx({ stepPartAt: (_r, _c, dir) => { dirs.push(dir); return stepped; } });
        const down = run(initialSheetState({ r: 0, c: 0 }), [{ t: "cell.down", r: 0, c: 1, shift: true, part: "value" }], stepCtx);
        expect(down.state.selEnd).toBeNull();
        expect(down.state.press).toEqual({ r: 0, c: 1, partStep: -1 });
        expect(down.effects.some((fx) => fx.t === "write")).toBe(false);
        expect(run(down.state, [{ t: "cell.up", inside: false }], stepCtx).effects).toEqual([]);
        expect(run(down.state, [{ t: "cell.up", inside: true }], stepCtx).effects).toContainEqual({ t: "write", r: 0, c: 1, cell: stepped, text: "" });
        expect(dirs).toEqual([-1, -1]);
        // A value part that does not step: a first press places the ring, a second opens the editor on the value.
        const onValue: SheetEvent = { t: "cell.down", r: 0, c: 1, shift: false, part: "value" };
        const placed = run(initialSheetState({ r: 1, c: 0 }), [onValue], vCtx());
        expect(placed.state.edit).toBeNull();
        expect(run(placed.state, [{ t: "cell.up", inside: true }, onValue], vCtx()).state.edit).toMatchObject({ part: "value" });
        // A value edited in a form opens on the first press.
        expect(run(initialSheetState({ r: 1, c: 0 }), [onValue], vCtx({ partOpensAt: () => true })).state.edit).toMatchObject({ part: "value" });
    });

    test("⌥↓ / ⌥↑ with no editor open steps its case; on a cell that does not compose itself they move the ring", () => {
        const dirs: number[] = [];
        const ctx = vCtx({ stepCaseAt: (_r, c, dir) => { dirs.push(dir); return c === 1 ? days7 : undefined; } });
        expect(run(initialSheetState({ r: 0, c: 1 }), [key("ArrowDown", { alt: true })], ctx).effects).toEqual([{ t: "write", r: 0, c: 1, cell: days7, text: "" }]);
        expect(run(initialSheetState({ r: 0, c: 1 }), [key("ArrowUp", { alt: true })], ctx).effects).toEqual([{ t: "write", r: 0, c: 1, cell: days7, text: "" }]);
        expect(dirs).toEqual([1, -1]);
        expect(run(initialSheetState({ r: 0, c: 0 }), [key("ArrowDown", { alt: true })], ctx).state.sel).toEqual({ r: 1, c: 0 });
    });

    test("edited elsewhere — a phone's drawer — no editor opens on it in the grid", () => {
        const phoneCtx = vCtx({ composesAt: (_r, c) => (c === 1 ? "elsewhere" : undefined) });
        const tapped = run(initialSheetState({ r: 0, c: 0 }), [{ t: "cell.down", r: 0, c: 1, shift: false, part: "tag" }], phoneCtx);
        expect(tapped.state.edit).toBeNull();
        expect(tapped.state.sel).toEqual({ r: 0, c: 1 });
        for (const k of [key("x"), key("Enter")]) expect(run(tapped.state, [k], phoneCtx).state.edit).toBeNull();
    });
});

describe("a cell a lock keeps from an edit (east-workspace#2079)", () => {
    /** Row 1 is locked. Column 2 takes no edit on any row, so no lock keeps one from it. */
    const lockedCtx = (over: Partial<SheetMachineCtx> = {}) => ctxOf({ editableAt: (r, c) => r !== 1 && c !== 2, lockedAt: (r, c) => r === 1 && c !== 2, ...over });
    const at = (r: number, c: number) => initialSheetState({ r, c });
    /** Each gesture that opens a cell's editor. */
    const opening = (r: number, c: number): SheetEvent[] => [key("x"), key(" "), key("Enter"), key("F2"), { t: "cell.dbl", r, c }];

    test("typing, ⏎, F2 and a double press on it are refused, each naming the cell: no editor opens, and nothing else changes", () => {
        const from = at(1, 0);
        for (const e of opening(1, 0)) {
            const { state, effects } = run(from, [e], lockedCtx());
            expect(state).toBe(from);
            expect(effects).toEqual([{ t: "refuse", r: 1, c: 0 }]);
        }
        // One edited in a phone's drawer opens no editor in the grid, and is refused all the same.
        expect(run(from, [{ t: "cell.dbl", r: 1, c: 0 }], lockedCtx({ composesAt: () => "elsewhere" })).effects).toEqual([{ t: "refuse", r: 1, c: 0 }]);
    });

    test("a cell that takes no edit for any other reason says nothing: a read-only column's, and every one of a read-only sheet's", () => {
        for (const e of opening(1, 2)) expect(run(at(1, 2), [e], lockedCtx()).effects).toEqual([]);
        for (const e of opening(1, 0)) expect(run(at(1, 0), [e], ctxOf({ editableAt: () => false, lockedAt: () => false })).effects).toEqual([]);
        for (const e of opening(1, 0)) expect(run(at(1, 0), [e], ctxOf({ editableAt: () => false })).effects).toEqual([]);
    });

    test("a press only selects it, on its value or beside it; ⌫ clears it, which the runner refuses", () => {
        for (const value of [true, false]) {
            const pressed = run(at(0, 0), [{ t: "cell.down", r: 1, c: 0, shift: false, click: true, value }, { t: "cell.up", inside: true }], lockedCtx());
            expect(pressed.state.sel).toEqual({ r: 1, c: 0 });
            expect(pressed.effects.some((fx) => fx.t === "refuse")).toBe(false);
        }
        expect(run(at(1, 0), [key("Delete")], lockedCtx()).effects).toEqual([{ t: "clear", r0: 1, r1: 1, c0: 0, c1: 0 }]);
    });

    test("one that steps in place refuses its step, a member's key and any other; one that opens where its host edits it still opens", () => {
        const ctx = hostCtxOf({ editableAt: (r) => r !== 1, lockedAt: (r) => r === 1 });
        for (const e of [key(" "), key(" ", { shift: true }), key("Enter"), key("c"), key("z"), key("F2"), { t: "cell.dbl", r: 1, c: 1 } as SheetEvent]) {
            expect(run(at(1, 1), [e], ctx).effects).toEqual([{ t: "refuse", r: 1, c: 1 }]);
        }
        // A key that names no member, on a row no lock keeps, does nothing.
        expect(run(at(0, 1), [key("z")], ctx).effects).toEqual([]);
        for (const k of ["Enter", "F2"]) expect(run(at(1, 0), [key(k)], ctx).effects).toEqual([{ t: "open", r: 1, c: 0 }]);
        for (const e of [key("x"), { t: "cell.dbl", r: 1, c: 0 } as SheetEvent]) expect(run(at(1, 0), [e], ctx).effects).toEqual([]);
    });
});
