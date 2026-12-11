/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * Where a column group's label stands over the Record's grid
 * (east-workspace#1915, B1-6), as a rule over widths: centred over the part of
 * its group in view and clear of the columns held at the grid's ends, and not
 * drawn where that part is narrower than its words, its box no wider than that
 * part; and the part of the view a
 * label of a group that scrolls may stand in. The labels themselves are held
 * on e3 (`held.dom.test.tsx`) and in a browser (the showcase's
 * `record-held.spec.ts`).
 */

import { describe, expect, test } from "vitest";
import type { SheetHostLayout } from "../sheet/index.js";
import { clearView, groupLabelPlace } from "./group-labels.js";

/** A layout with nothing held, off a phone. */
const PLAIN: SheetHostLayout = { lead: true, phone: false, pinPx: 0, held: undefined };

describe("where a group's label stands (B1-6)", () => {
    test("a label whose group stands whole in the clear part of the view stands at its segment's middle", () => {
        // Its box is its whole segment's: no part of its own.
        expect(groupLabelPlace({ from: 300, to: 700 }, 120, { from: 214, to: 900 }, 12)).toEqual({ dropped: false, shift: 0, part: undefined });
        // A segment held with its columns is given no clear part: it stands whole in view.
        expect(groupLabelPlace({ from: 46, to: 346 }, 120, undefined, 12)).toEqual({ dropped: false, shift: 0, part: undefined });
        // …and so does one that meets the clear part's ends exactly.
        expect(groupLabelPlace({ from: 214, to: 900 }, 120, { from: 214, to: 900 }, 12)).toEqual({ dropped: false, shift: 0, part: undefined });
    });

    test("a group scrolled part way under the held columns centres its label over the part still in view, its box as wide as that part", () => {
        // 100 of the segment is under the start's held columns: the part in view is 214–600, 386 wide, its middle 407 — 50 right of the segment's.
        expect(groupLabelPlace({ from: 114, to: 600 }, 120, { from: 214, to: 900 }, 12)).toEqual({ dropped: false, shift: 50, part: 386 });
        // …and under the end's: the part in view is 500–604, 104 wide, its middle 148 left of the segment's.
        expect(groupLabelPlace({ from: 500, to: 900 }, 60, { from: 214, to: 604 }, 12)).toEqual({ dropped: false, shift: -148, part: 104 });
        // Cut at both ends by a view narrower than the group: the part is the clear view's 390.
        expect(groupLabelPlace({ from: 0, to: 1000 }, 120, { from: 214, to: 604 }, 12)).toEqual({ dropped: false, shift: -91, part: 390 });
        // A part measured at a fraction of a pixel is the whole pixels it holds, never wider.
        expect(groupLabelPlace({ from: 114.5, to: 600 }, 120, { from: 214.25, to: 900 }, 12).part).toBe(385);
    });

    test("a label is not drawn where the part in view, less the group's inset at each end, is narrower than its words — never cut", () => {
        // 144 in view, less 24 of inset, holds 120 of words; a pixel less of view drops them.
        expect(groupLabelPlace({ from: 70, to: 600 }, 120, { from: 456, to: 900 }, 12)).toEqual({ dropped: false, shift: 193, part: 144 });
        // A label not drawn has no part: its box is its segment's, hidden.
        expect(groupLabelPlace({ from: 70, to: 599 }, 120, { from: 456, to: 900 }, 12)).toEqual({ dropped: true, shift: 0, part: undefined });
        // A segment wholly under the held columns holds none.
        expect(groupLabelPlace({ from: 40, to: 200 }, 30, { from: 214, to: 900 }, 12)).toEqual({ dropped: true, shift: 0, part: undefined });
        // A held segment too narrow for its own words drops them too.
        expect(groupLabelPlace({ from: 46, to: 150 }, 120, undefined, 12)).toEqual({ dropped: true, shift: 0, part: undefined });
        // Half a pixel of a fractional device pixel ratio drops nothing; more does.
        expect(groupLabelPlace({ from: 0, to: 144 }, 120.5, undefined, 12).dropped).toBe(false);
        expect(groupLabelPlace({ from: 0, to: 144 }, 120.6, undefined, 12).dropped).toBe(true);
    });

    test("a label never measured — a page that lays nothing out — is drawn where it is", () => {
        expect(groupLabelPlace({ from: 0, to: 0 }, 0, { from: 0, to: 0 }, 12)).toEqual({ dropped: false, shift: 0, part: undefined });
        expect(groupLabelPlace({ from: 0, to: 0 }, 0, undefined, 0)).toEqual({ dropped: false, shift: 0, part: undefined });
        // …a segment cut by the clear part included: nothing measured, nothing narrowed.
        expect(groupLabelPlace({ from: 100, to: 600 }, 0, { from: 214, to: 900 }, 12)).toEqual({ dropped: false, shift: 0, part: undefined });
    });
});

describe("the part of the view a scrolling group's label may stand in (B1-6)", () => {
    test("past the columns held at the start, the select column with them, and short of those held at the end", () => {
        const held = { start: 2, end: 1, offsets: [46, 214, 0, 0, 0], startPx: 346, endPx: 296 };
        expect(clearView({ ...PLAIN, held }, 1024)).toEqual({ from: 346, to: 728 });
    });

    test("with none held at the start the view from its left edge, short of those held at the end; with none held, the whole view", () => {
        const held = { start: 0, end: 1, offsets: [0, 0, 0, 0], startPx: 46, endPx: 296 };
        expect(clearView({ ...PLAIN, held }, 1024)).toEqual({ from: 0, to: 728 });
        expect(clearView(PLAIN, 1024)).toEqual({ from: 0, to: 1024 });
    });

    test("on a phone's frame, past its pinned column", () => {
        expect(clearView({ lead: false, phone: true, pinPx: 150, held: undefined }, 390)).toEqual({ from: 150, to: 390 });
    });
});
