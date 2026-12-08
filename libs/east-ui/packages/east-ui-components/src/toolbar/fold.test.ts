/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Unit tests for the toolbar's fold model (#952): the one fold sequence every
 * item's steps merge into, the forms a prefix of it gives, the width of a row
 * in them, the fewest steps whose row fits, and the width estimates that let
 * the toolbar settle without trying on screen; and the steps of several items
 * that apply together, as one bundle (#1229); and an item held to a range of
 * its forms, taking only the steps inside it; and the floor's rungs below the
 * ladder (hand retest, 27 Oct 2026), with the steps a row held on one of them
 * keeps (east-workspace#1844) — and those a row held on a rung of its ladder
 * keeps (east-workspace#1915).
 */

import { describe, test, expect } from "vitest";
import {
    FLOOR_RANK, chooseFolds, estimateWidth, foldSequence, formsAt, heldRung, ladderMost, onLadder, rowWidth, splitsBundle, stepsBelow, stepsTaken,
    type FoldItem, type FoldRange,
} from "./fold.js";

/**
 * An item with `widths.length` forms (widest first), its steps ranked by `ranks`; held, when `held` says so, to one form
 * or to a range of them.
 */
function item(widths: readonly (number | null)[], ranks: readonly number[] | number = 0, held?: number | FoldRange): FoldItem & { widths: readonly (number | null)[] } {
    const steps = Math.max(0, widths.length - 1);
    return {
        forms: widths.length,
        ranks: typeof ranks === "number" ? Array.from({ length: steps }, () => ranks) : ranks,
        empty: widths.map((w) => w === null),
        held: typeof held === "number" ? { least: held, most: held } : held,
        widths,
    };
}

/** The known widths of the test items. */
const widthsOf = (items: readonly (FoldItem & { widths: readonly (number | null)[] })[]) =>
    (i: number, f: number) => items[i]!.widths[f] ?? 0;

describe("foldSequence — one ladder over every item's steps", () => {
    test("steps merge by rank, ties in item order", () => {
        const items = [item([100, 60, 20], [1, 7]), item([80, 30], 3), item([50, 0], 1)];
        expect(foldSequence(items).map((s) => [s.item, s.to])).toEqual([[0, 1], [2, 1], [1, 1], [0, 2]]);
    });

    test("an item's steps apply in order: a step ranked below an earlier one waits for it", () => {
        const items = [item([100, 60, 20], [5, 1]), item([80, 30], 3)];
        // Item 0's second step (rank 1) cannot come before its first (rank 5).
        expect(foldSequence(items).map((s) => [s.item, s.to, s.rank])).toEqual([[1, 1, 3], [0, 1, 5], [0, 2, 5]]);
    });

    test("a held item takes no steps; a one-form item has none", () => {
        const items = [item([100, 60], 1, 0), item([40]), item([80, 30], 2)];
        expect(foldSequence(items).map((s) => [s.item, s.to])).toEqual([[2, 1]]);
    });

    test("an item held to a range takes only the steps inside it, in order, ranked among themselves", () => {
        // Four forms; held to the first three — its last step, past them, is not its to take.
        const items = [item([300, 120, 60, null], [1, 7, 9], { least: 0, most: 2 }), item([80, 30], 3)];
        expect(foldSequence(items).map((s) => [s.item, s.to, s.rank])).toEqual([[0, 1, 1], [1, 1, 3], [0, 2, 7]]);
        // Held past its first step, it takes the ones after it: a step it stands past is no wait for the next.
        const past = [item([300, 120, 60, null], [9, 2, 5], { least: 1, most: 3 }), item([80, 30], 3)];
        expect(foldSequence(past).map((s) => [s.item, s.to, s.rank])).toEqual([[0, 2, 2], [1, 1, 3], [0, 3, 5]]);
    });
});

describe("formsAt — the forms a prefix of the sequence gives", () => {
    test("each item takes the form its last applied step reached; a held item keeps its own", () => {
        const items = [item([100, 60, 20], [1, 7]), item([80, 30], 3), item([90, 40], 2, 1)];
        const seq = foldSequence(items);
        expect(formsAt(items, seq, 0)).toEqual([0, 0, 1]);
        expect(formsAt(items, seq, 1)).toEqual([1, 0, 1]);
        expect(formsAt(items, seq, 2)).toEqual([1, 1, 1]);
        expect(formsAt(items, seq, 3)).toEqual([2, 1, 1]);
        expect(formsAt(items, seq, 99)).toEqual([2, 1, 1]);
    });

    test("an item held to a range starts at its least form, and folds no further than its most", () => {
        const items = [item([300, 120, 60, null], 1, { least: 1, most: 2 })];
        const seq = foldSequence(items);
        expect(formsAt(items, seq, 0)).toEqual([1]);
        expect(formsAt(items, seq, 99)).toEqual([2]);
    });
});

describe("rowWidth — drawn forms and the gaps between them", () => {
    test("an empty form takes neither width nor a gap", () => {
        const items = [item([100, null], 1), item([50]), item([30])];
        expect(rowWidth(items, [0, 0, 0], widthsOf(items), 10)).toBe(100 + 50 + 30 + 20);
        expect(rowWidth(items, [1, 0, 0], widthsOf(items), 10)).toBe(50 + 30 + 10);
    });

    test("no items drawn is no width", () => {
        const items = [item([null])];
        expect(rowWidth(items, [0], widthsOf(items), 10)).toBe(0);
    });
});

describe("chooseFolds — the fewest steps whose row fits", () => {
    const items = [item([300, 120, 40], [1, 7]), item([200, 90], 3), item([100])];
    const seq = foldSequence(items);
    const pick = (available: number) => formsAt(items, seq, chooseFolds(items, seq, widthsOf(items), available, 10));

    test("a row that fits folds nothing", () => {
        expect(pick(620)).toEqual([0, 0, 0]);
    });

    test("each step applies only once the row before it overflows — in rank order", () => {
        expect(pick(619)).toEqual([1, 0, 0]);   // 120 + 200 + 100 + 20 = 440
        expect(pick(439)).toEqual([1, 1, 0]);   // 120 + 90 + 100 + 20 = 330
        expect(pick(329)).toEqual([2, 1, 0]);   // 40 + 90 + 100 + 20 = 250
    });

    test("when even the last row overflows, every step applies (the row clips)", () => {
        expect(pick(100)).toEqual([2, 1, 0]);
    });

    test("sub-pixel widths fit within half a pixel", () => {
        expect(pick(619.6)).toEqual([0, 0, 0]);
    });

    test("the choice is monotone in the width: a narrower row never folds less", () => {
        let last = -1;
        for (let w = 700; w >= 0; w -= 3) {
            const folds = chooseFolds(items, seq, widthsOf(items), w, 10);
            expect(folds).toBeGreaterThanOrEqual(last);
            last = folds;
        }
    });

    test("a held item keeps its form; the rest fold around it", () => {
        const held = [item([300, 120, 40], [1, 7], 0), item([200, 90], 3), item([100])];
        const s = foldSequence(held);
        expect(formsAt(held, s, chooseFolds(held, s, widthsOf(held), 500, 10))).toEqual([0, 1, 0]);
    });

    test("given the fewest steps that may apply, it takes those whatever the width, and more only as the row needs them", () => {
        const from = (available: number, least: number) => formsAt(items, seq, chooseFolds(items, seq, widthsOf(items), available, 10, least));
        // 620 holds every item at its widest: the steps asked for apply all the same.
        expect(from(620, 1)).toEqual([1, 0, 0]);
        expect(from(620, 2)).toEqual([1, 1, 0]);
        // A row that needs more than asked takes what it needs, as it does with none asked.
        expect(from(329, 1)).toEqual([2, 1, 0]);
        expect(from(100, 3)).toEqual([2, 1, 0]);
    });
});

describe("estimateWidth — measured, else a lower bound from the narrower forms", () => {
    test("a measured form is its measure", () => {
        expect(estimateWidth(new Map([[1, 80]]), 1)).toBe(80);
    });

    test("an unmeasured form is at least as wide as the widest narrower form measured", () => {
        expect(estimateWidth(new Map([[2, 30], [3, 12]]), 0)).toBe(30);
        expect(estimateWidth(new Map([[0, 300]]), 1)).toBe(0);
    });

    test("choosing on lower bounds never folds further than the true widths would", () => {
        // True widths: 300 → 120 → 40. Known only the narrowest two.
        const truth = [item([300, 120, 40], [1, 7]), item([100])];
        const seq = foldSequence(truth);
        const known = new Map([[1, 120], [2, 40]]);
        const estimate = (i: number, f: number) => (i === 0 ? estimateWidth(known, f) : 100);
        for (let w = 400; w >= 0; w -= 7) {
            const byEstimate = chooseFolds(truth, seq, estimate, w, 10);
            const byTruth = chooseFolds(truth, seq, widthsOf(truth), w, 10);
            expect(byEstimate).toBeLessThanOrEqual(byTruth);
        }
    });
});

describe("bundles — the steps of several items that apply together (#1229)", () => {
    /**
     * The SnapGrid editor's shape: a chip that hides (rank 10); the width
     * segments, which fold to their icons (rank 40); then the zoom folds into
     * its View chip as the segments hide, one bundle at one rank (50); the
     * history folds last (100).
     */
    const bundled = (): (FoldItem & { widths: readonly (number | null)[] })[] => [
        item([60, null], 10),
        { ...item([100, 45], 50), bundles: ["view"] },
        { ...item([140, 72, null], [40, 50]), bundles: [undefined, "view"] },
        item([220, 136], 100),
    ];

    test("a bundle's steps sit side by side in the sequence, at their one rank, each naming it", () => {
        expect(foldSequence(bundled()).map((s) => [s.item, s.to, s.rank, s.bundle])).toEqual([
            [0, 1, 10, undefined], [2, 1, 40, undefined], [1, 1, 50, "view"], [2, 2, 50, "view"], [3, 1, 100, undefined],
        ]);
    });

    test("a prefix splits a bundle when it takes some of its steps and leaves the rest", () => {
        const seq = foldSequence(bundled());
        expect([0, 1, 2, 3, 4, 5].map((k) => splitsBundle(seq, k))).toEqual([false, false, false, true, false, false]);
    });

    test("the row never shows half a bundle: where the zoom's chip alone would fit, the segments hide with it", () => {
        const items = bundled();
        const seq = foldSequence(items);
        const pick = (available: number) => formsAt(items, seq, chooseFolds(items, seq, widthsOf(items), available, 10));
        // 100 + 72 + 220 + 20 = 412 overflows 400. The zoom's chip with the icons still showing
        // (45 + 72 + 220 + 20 = 357) would fit, but it is half the bundle: both apply (45 + 220 + 10 = 275).
        expect(pick(412)).toEqual([1, 0, 1, 0]);
        expect(pick(400)).toEqual([1, 1, 2, 0]);
        for (let w = 600; w >= 0; w -= 1) {
            const [, zoom, segments] = pick(w);
            expect(zoom === 1, `${w}px`).toBe(segments === 2);
        }
    });

    test("the choice is still monotone in the width: a narrower row never folds less", () => {
        const items = bundled();
        const seq = foldSequence(items);
        let last = -1;
        for (let w = 600; w >= 0; w -= 1) {
            const folds = chooseFolds(items, seq, widthsOf(items), w, 10);
            expect(folds).toBeGreaterThanOrEqual(last);
            last = folds;
        }
    });

    test("choosing on lower bounds still never folds further than the true widths would", () => {
        const truth = bundled();
        const seq = foldSequence(truth);
        // Only the forms on screen at the start are measured: each item's widest.
        const known = truth.map((it) => new Map(it.widths[0] === null ? [] : [[0, it.widths[0]!]]));
        const estimate = (i: number, f: number) => estimateWidth(known[i]!, f);
        for (let w = 600; w >= 0; w -= 3) {
            expect(chooseFolds(truth, seq, estimate, w, 10)).toBeLessThanOrEqual(chooseFolds(truth, seq, widthsOf(truth), w, 10));
        }
    });

    test("a bundle whose steps differ in rank applies as one at its last step's place: a step between them applies with it", () => {
        const items = [{ ...item([100, 50], 10), bundles: ["b"] }, item([100, 50], 20), { ...item([100, 50], 30), bundles: ["b"] }];
        const seq = foldSequence(items);
        expect(seq.map((s) => [s.item, s.bundle])).toEqual([[0, "b"], [1, undefined], [2, "b"]]);
        // The whole row is 320: one fold (270) would fit 300, but the first step is half the bundle, and the second
        // cannot apply without it — so all three do.
        expect(formsAt(items, seq, chooseFolds(items, seq, widthsOf(items), 300, 10))).toEqual([1, 1, 1]);
        expect(formsAt(items, seq, chooseFolds(items, seq, widthsOf(items), 320, 10))).toEqual([0, 0, 0]);
    });

    test("a held member's bundle takes the steps its other members have; the toolbar holds them too (index.tsx)", () => {
        // The fold model sees a held item take no steps: the bundle is the rest of its members.
        const items = bundled().map((it, i) => (i === 1 ? { ...it, held: { least: 0, most: 0 } } : it));
        expect(foldSequence(items).map((s) => [s.item, s.to])).toEqual([[0, 1], [2, 1], [2, 2], [3, 1]]);
    });

    test("a member held short of its bundle's step still takes the steps before it: the row folds what is left around the held item", () => {
        // The toolbar holds the bundle off for the segments (index.tsx): they keep to their icons at most, never hiding.
        const items = bundled().map((it, i) => (i === 1 ? { ...it, held: { least: 0, most: 0 } } : i === 2 ? { ...it, held: { least: 0, most: 1 } } : it));
        const seq = foldSequence(items);
        expect(seq.map((s) => [s.item, s.to])).toEqual([[0, 1], [2, 1], [3, 1]]);
        const pick = (available: number) => formsAt(items, seq, chooseFolds(items, seq, widthsOf(items), available, 10));
        // 60 + 100 + 140 + 220 + 30 = 550 overflows 540: the chip hides (480), then the segments fold to their icons (412),
        // the history last (328) — the zoom, held, takes none.
        expect(pick(540)).toEqual([1, 0, 0, 0]);
        expect(pick(470)).toEqual([1, 0, 1, 0]);
        expect(pick(400)).toEqual([1, 0, 1, 1]);
    });
});

describe("the floor — rungs below the ladder (hand retest, 27 Oct 2026)", () => {
    /**
     * A phone's row: the rail, its icon (rank 7) and then, at the floor, its icon without the caret; a View, which at the
     * floor lists the eye's entry, and the eye, which goes into it there — the two rungs one bundle, after the rail's
     * (ruled 27 Oct 2026, "Into the View menu"); the history, folding last of the ladder, to its buttons.
     */
    const phone = (): (FoldItem & { widths: readonly (number | null)[] })[] => [
        item([300, 50, 34], [7, FLOOR_RANK]),
        { ...item([30, 30], FLOOR_RANK + 1), bundles: ["eye"] },
        { ...item([32, null], FLOOR_RANK + 1), bundles: ["eye"] },
        item([220, 136], 100),
    ];

    test("a floor rung sorts after every step of the ladder — the history's included — the eye's and its View's after the rail's, side by side in their bundle", () => {
        expect(foldSequence(phone()).map((s) => [s.item, s.to, s.rank, s.bundle])).toEqual([
            [0, 1, 7, undefined], [3, 1, 100, undefined], [0, 2, FLOOR_RANK, undefined], [1, 1, FLOOR_RANK + 1, "eye"], [2, 1, FLOOR_RANK + 1, "eye"],
        ]);
    });

    test("an item's ladder ends before its first floor rung: every step after it is the floor's too", () => {
        expect(phone().map(ladderMost)).toEqual([1, 0, 0, 1]);
        // A rung of the floor ranked below an earlier step waits for it, as any step does: still the floor's.
        expect(ladderMost(item([100, 60, 40, 20], [FLOOR_RANK, 3, 2]))).toBe(0);
        expect(ladderMost(item([100]))).toBe(0);
    });

    test("an item kept to its ladder takes no floor rung — held where something holds it, even past its ladder", () => {
        const [rail, view, eye, history] = phone();
        expect([onLadder(rail!).held, onLadder(view!).held, onLadder(eye!).held, onLadder(history!)])
            .toEqual([{ least: 0, most: 1 }, { least: 0, most: 0 }, { least: 0, most: 0 }, history]);
        // Held to its bare icon (its editor open there): it stays where it is held.
        expect(onLadder({ ...rail!, held: { least: 2, most: 2 } }).held).toEqual({ least: 2, most: 2 });
        // Held to a range reaching past its ladder: kept to the ladder's end of it.
        expect(onLadder({ ...rail!, held: { least: 1, most: 2 } }).held).toEqual({ least: 1, most: 1 });
    });

    test("kept to their ladders, the items fold no further than the ladder's end; with the floor, the fewest rungs that fit", () => {
        const items = phone();
        const pick = (available: number, floor: boolean) => {
            const kept = floor ? items : items.map(onLadder);
            const seq = foldSequence(kept);
            return formsAt(kept, seq, chooseFolds(kept, seq, widthsOf(items), available, 10));
        };
        // The ladder's end: 50 + 30 + 32 + 136 + 30 = 278. A pixel less, the ladder alone runs past it; the floor drops the
        // rail's caret (34 + 30 + 32 + 136 + 30 = 262), then takes the eye into its View (34 + 30 + 136 + 20 = 220).
        expect(pick(278, false)).toEqual([1, 0, 0, 1]);
        expect(pick(277, false)).toEqual([1, 0, 0, 1]);
        expect(pick(277, true)).toEqual([2, 0, 0, 1]);
        expect(pick(261, true)).toEqual([2, 1, 1, 1]);
        // Where the ladder fits, the floor takes nothing either.
        expect(pick(278, true)).toEqual([1, 0, 0, 1]);
    });

    test("an item held past its first form stands on the rung that took it there, of its ladder or of the floor, at that step's rank; held from its first form, or by nothing, on none (east-workspace#1915)", () => {
        const [rail, view, eye, history] = phone();
        const at = (it: FoldItem, form: number) => heldRung({ ...it, held: { least: form, most: form } });
        expect([heldRung(rail!), at(rail!, 0), at(rail!, 1), at(rail!, 2)]).toEqual([undefined, undefined, 7, FLOOR_RANK]);
        expect([at(view!, 1), at(eye!, 1), at(history!, 0), at(history!, 1)]).toEqual([FLOOR_RANK + 1, FLOOR_RANK + 1, undefined, 100]);
        // A step ranked below an earlier one waits for it, as any step does: it stands at that one's rank.
        expect(at(item([100, 60, 40], [FLOOR_RANK + 3, FLOOR_RANK]), 2)).toBe(FLOOR_RANK + 3);
        expect(at(item([100, 60, 40], [9, 3]), 2)).toBe(9);
        // Held to a range, it stands on the rung that took it to the range's first form, wherever the range ends.
        expect(heldRung({ ...rail!, held: { least: 1, most: 2 } })).toBe(7);
        expect(heldRung({ ...rail!, held: { least: 0, most: 2 } })).toBeUndefined();
    });

    test("a row held on a rung of its floor keeps every step ranked below it — the whole ladder, and the rungs before it — whatever its width (east-workspace#1844)", () => {
        // The View's menu open on its floor form: it holds its rung, and the eye, its bundle's other member, inside it.
        const items = phone().map((it, i) => (i === 1 || i === 2 ? { ...it, held: { least: 1, most: 1 } } : it));
        const seq = foldSequence(items);
        expect(seq.map((s) => [s.item, s.to])).toEqual([[0, 1], [3, 1], [0, 2]]);
        expect([stepsBelow(seq, 7), stepsBelow(seq, 8), stepsBelow(seq, FLOOR_RANK), stepsBelow(seq, FLOOR_RANK + 1), stepsBelow([], FLOOR_RANK)]).toEqual([0, 1, 2, 3, 0]);
        const pick = (available: number, from: number) => formsAt(items, seq, chooseFolds(items, seq, widthsOf(phone()), available, 10, from));
        // At 261 the row stood on the eye's rung: 34 + 30 + 136 + 20 = 220. Chosen afresh around the held View, the rail
        // takes its caret back (50 + 30 + 136 + 20 = 236 fits), which moves the View under its own menu; held on the
        // floor, every step below the eye's rung stays, and the row is the one the menu opened from.
        expect(pick(261, 0)).toEqual([1, 1, 1, 1]);
        expect(pick(261, stepsBelow(seq, FLOOR_RANK + 1))).toEqual([2, 1, 1, 1]);
        // With room for every form, still: the row is its menu's until the menu closes.
        expect(pick(800, stepsBelow(seq, FLOOR_RANK + 1))).toEqual([2, 1, 1, 1]);
    });

    test("a row held on a rung of its ladder keeps the steps below it that its width alone takes: the held item's fold makes no room for the rest, more room does (east-workspace#1915)", () => {
        // A Record's row: its title shortens (5), Add and Delete fold to their icons (10), then the ticked rows' cases to
        // the first's icon and More (13) — held there, More's menu open — the history beside them.
        const items = [item([120, 80], 5), item([150, 60], 10), item([300, 60], 13, 1), item([100])];
        const seq = foldSequence(items);
        expect(seq.map((s) => [s.item, s.to])).toEqual([[0, 1], [1, 1]]);
        expect(heldRung(items[2]!)).toBe(13);
        // The row as its width alone folds it: as though nothing held the cases.
        const free = items.map((it, i) => (i === 2 ? { ...it, held: undefined } : it));
        const freeSeq = foldSequence(free);
        const alone = (available: number) => formsAt(free, freeSeq, chooseFolds(free, freeSeq, widthsOf(free), available, 10));
        const pick = (available: number) => formsAt(items, seq, chooseFolds(items, seq, widthsOf(items), available, 10, stepsTaken(seq, 13, alone(available))));
        // At 500 the width alone folds all three (80 + 60 + 60 + 100 + 30 = 330). Chosen afresh around the held cases, the
        // title and Add and Delete fit whole again (120 + 150 + 60 + 100 + 30 = 460), which moves More under its own menu;
        // held on its rung, they stay folded.
        expect([alone(500), stepsTaken(seq, 13, alone(500))]).toEqual([[1, 1, 1, 0], 2]);
        expect(formsAt(items, seq, chooseFolds(items, seq, widthsOf(items), 500, 10))).toEqual([0, 0, 1, 0]);
        expect(pick(500)).toEqual([1, 1, 1, 0]);
        // More room unfolds the rest as the width alone unfolds it: at 680 the title still short (660 needs it so), Add
        // and Delete whole; at 800, both whole, the cases still More.
        expect([alone(680), stepsTaken(seq, 13, alone(680)), pick(680)]).toEqual([[1, 0, 0, 0], 1, [1, 0, 1, 0]]);
        expect(pick(800)).toEqual([0, 0, 1, 0]);
        // Only steps ranked below the rung count, and only the first that stand applied.
        expect([stepsTaken(seq, 7, [1, 1, 1, 0]), stepsTaken(seq, 13, [0, 1, 1, 0]), stepsTaken([], 13, [])]).toEqual([1, 0, 0]);
    });

    test("the eye's rung and its View's are one bundle: no width takes one without the other", () => {
        const items = phone();
        const seq = foldSequence(items);
        // The prefix that takes the View's rung and leaves the eye's splits the bundle.
        expect(seq.map((_s, k) => splitsBundle(seq, k))).toEqual([false, false, false, false, true]);
        for (let w = 400; w >= 0; w -= 1) {
            const [, view, eye] = formsAt(items, seq, chooseFolds(items, seq, widthsOf(items), w, 10));
            expect(view === 1, `${w}px`).toBe(eye === 1);
        }
    });
});
