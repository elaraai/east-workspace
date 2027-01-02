/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Random lives of one row that two people changed, beside the rule as it is told, written here again over plain fields:
 * a choice at one card, both buttons for all, changes by hand, Undo and Redo, another Save of theirs, and the page
 * loaded again. After every step the row, the cards that wait, and what each other card says are the rule's.
 *
 * `EDITING_MODEL_RUNS` multiplies the lives, as `session-model.test.ts`'s does its random runs.
 */
import { expect, test } from "vitest";
import { DictType, IntegerType, SortedMap, StringType, StructType, compareFor, equalFor, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { Editing } from "@elaraai/east-ui/internal";
import { liftDraft } from "../draft.js";
import { EditSession, type ConflictChoice, type EntryVersion } from "../session.js";
import { seeded } from "./explore.test-utils.js";

const LIVES = 1500 * Number(process.env["EDITING_MODEL_RUNS"] ?? 1);

/** A duty's times and shift, a quantity and its split over two kilns, and two fields that are values of their own. */
const Row = StructType({ start: IntegerType, end: IntegerType, shift: IntegerType, qty: IntegerType, split: DictType(StringType, IntegerType), person: IntegerType, note: IntegerType });
const RowDraft = Editing.Types.Draft(Row);
const CELLS = ["start", "end", "shift", "qty", "a", "b", "person", "note"] as const;
type Cell = typeof CELLS[number];
/**
 * What a row holds at each of its cells, a kiln's part among them: none where the split has no such kiln. Kiln b is always
 * in it: East reads a split none of whose kilns stayed as one change of it all, and so it is asked of a little more often.
 */
type Cells = Readonly<Record<Cell, bigint | undefined>>;
/** The values of the row: the cells that are one value together. */
const VALUES: readonly (readonly Cell[])[] = [["start", "end", "shift"], ["qty", "a", "b"], ["person"], ["note"]];
const byText = compareFor(StringType), same = equalFor(IntegerType), at = (a: bigint | undefined, b: bigint | undefined) => (a === undefined || b === undefined ? a === undefined && b === undefined : same(a, b));
const alike = (a: Cells, b: Cells, cells: readonly Cell[] = CELLS) => cells.every((cell) => at(a[cell], b[cell]));
const put = (row: Cells, from: Cells, cells: readonly Cell[]): Cells => ({ ...row, ...Object.fromEntries(cells.map((cell) => [cell, from[cell]])) });

const rowOf = ({ a, b, start, end, shift, qty, person, note }: Cells): ValueTypeOf<typeof Row> => ({
    start: start!, end: end!, shift: shift!, qty: qty!, person: person!, note: note!,
    split: new SortedMap([["a", a], ["b", b]].filter((part): part is [string, bigint] => part[1] !== undefined), byText),
});
const cellsOf = ({ split, ...row }: ValueTypeOf<typeof Row>): Cells => ({ ...row, a: split.get("a"), b: split.get("b") });
const version = (row: Cells): EntryVersion<undefined> => ({ draft: liftDraft(RowDraft, rowOf(row)), wire: undefined, place: some(variant("keyOrder", null)) });
const rows = (row: Cells) => variant("snapshot", new SortedMap([["r", rowOf(row)]], byText));
const open = () => new EditSession<undefined>({
    sourceId: "rows", entryType: Row, draftType: RowDraft, keyType: StringType, patch: undefined, refresh: undefined,
    ranges: [{ start: "start", end: "end", with: ["shift"] }], together: [{ lead: "qty", with: ["split"] }], apply: () => variant("applied", { revision: none }),
});

/** A choice made of a value: for which side, what was mine before it, and what it left. */
interface Chosen { readonly side: ConflictChoice; readonly mine: Cells; readonly left: Cells }
/** A value of the row as the rule has it: what both began from, and the choice made of it, if one was. */
interface Held { readonly began: Cells; readonly chosen?: Chosen }
/** The rule's state: the row as the page shows it, and each value. What Undo brings back. */
interface State { readonly shown: Cells; readonly values: readonly Held[] }

/** The rule over one value, both sides from what both began from: which row stands at it, and whether it is asked. */
const meet = (cells: readonly Cell[], began: Cells, mine: Cells, theirs: Cells): "asked" | ConflictChoice => {
    const changed = (side: Cells) => cells.filter((cell) => !at(side[cell], began[cell]));
    const holds = (side: Cells, other: Cells) => changed(other).every((cell) => at(side[cell], other[cell]));
    // One side's whole that holds all of the other's change stands, unasked: theirs where both do.
    return holds(theirs, mine) ? "source" : holds(mine, theirs) ? "draft" : "asked";
};
const waits = ({ shown, values }: State, theirs: Cells, n: number): boolean => meet(VALUES[n]!, values[n]!.began, shown, theirs) === "asked";
/** Another Save of theirs met, or a page loaded again: each value from what both began from, no choice kept. */
const met = (state: State, was: Cells, now: Cells): State => {
    let shown = state.shown;
    const values = VALUES.map((cells, n): Held => {
        const began = waits(state, was, n) ? state.values[n]!.began : was, stands = meet(cells, began, shown, now);
        if (stands === "source") shown = put(shown, now, cells);
        return { began: stands === "asked" ? began : now };
    });
    return { shown, values };
};
/** A value chosen one way: the side's whole, and mine as it was before any choice. `undefined` where there is nothing to choose. */
const chosen = (state: State, theirs: Cells, n: number, side: ConflictChoice, all: boolean): State | undefined => {
    const cells = VALUES[n]!, { chosen: last } = state.values[n]!, open = waits(state, theirs, n);
    if (!open) {
        const byHand = last !== undefined && !alike(state.shown, last.left, cells);
        if (last === undefined || (byHand ? all : equalSide(last.side, side))) return undefined;
    }
    const mine = open ? state.shown : last!.mine, shown = put(state.shown, side === "source" ? theirs : mine, cells);
    return { shown, values: state.values.map((value, i) => (i === n ? { began: theirs, chosen: { side, mine, left: shown } } : value)) };
};
const equalSide = equalFor(StringType);
/** The row changed by hand: a value that waited and is asked of no more began from theirs, and one put back is theirs, as a choice of it. */
const byHand = (state: State, theirs: Cells, to: Cells): State => {
    let shown = to;
    const values = state.values.map((value, n): Held => {
        const cells = VALUES[n]!;
        if (!waits(state, theirs, n)) return value;
        const stands = meet(cells, value.began, to, theirs);
        if (stands === "asked") return value;
        if (stands === "draft" || alike(to, theirs, cells)) return { began: theirs };
        shown = put(shown, theirs, cells);
        return { began: theirs, chosen: { side: "source", mine: to, left: theirs } };
    });
    return { shown, values };
};

test("random lives of a row two people changed: after every choice, change by hand, Undo, Redo, Save of theirs and reload, the row and its cards are the rule's", () => {
    const did = { choices: 0, all: 0, hand: 0, undo: 0, redo: 0, saves: 0, loads: 0 };
    for (let seed = 1; seed <= LIVES; seed++) {
        const random = seeded(seed), below = (n: number) => Math.floor(random() * n), pick = <T>(of: readonly T[]): T => of[below(of.length)]!;
        // Kiln a's part goes, or any cell is another number: few of them, so the two often meet.
        const changed = (row: Cells, most: number): Cells => {
            for (let n = 1 + below(most); n > 0; n--) { const cell = pick(CELLS); row = { ...row, [cell]: cell === "a" && below(3) === 0 ? undefined : BigInt(below(4)) }; }
            return row;
        };
        const was: Cells = { start: 0n, end: 1n, shift: 0n, qty: 3n, a: 1n, b: 2n, person: 0n, note: 0n };
        const mine = changed(was, 8);
        let theirs = changed(was, 8), session = open();
        const said: string[] = [];
        const told = (what: string, row?: Cells) => { said.push(row === undefined ? what : `${what}: ${CELLS.map((cell) => `${cell} ${row[cell] ?? "-"}`).join(", ")}`); };
        told("mine", mine); told("theirs", theirs);
        session.observeBase(rows(was));
        if (!alike(mine, was)) session.record([{ id: "r", before: version(was), after: version(mine) }], "typed", "Change a row");
        session.observeBase(rows(theirs));
        let state = met({ shown: mine, values: VALUES.map(() => ({ began: was })) }, was, theirs);
        let done: State[] = [], undone: State[] = [];
        const step = (next: State) => { done.push(state); undone = []; state = next; };
        const check = () => {
            const row = (session.applied() as ReadonlyMap<string, ValueTypeOf<typeof Row>>).get("r")!;
            const cards = VALUES.map((cells, n) => {
                const named = (point: { readonly at: readonly { readonly kind: string; readonly name?: string }[] }) => cells.some((cell) => point.at.some((part) => part.kind === "field" && (part.name === cell || (part.name === "split" && cell === "a"))));
                const open = (session.conflicts.get("r")?.points ?? []).filter(named), settled = session.settled.filter((one) => named(one.point));
                const last = state.values[n]!.chosen, asked = waits(state, theirs, n);
                return {
                    is: [open.length, ...(asked ? [] : settled.map((one) => [one.choice, session.byHand("r", one.point.path), session.turns("r", one.point.path)]))],
                    rule: [asked ? 1 : 0, ...(asked || last === undefined ? [] : [[last.side, !alike(state.shown, last.left, cells), true]])],
                };
            });
            expect({ row: cellsOf(row), cards: cards.map(({ is }) => is), lives: said }).toEqual({ row: state.shown, cards: cards.map(({ rule }) => rule), lives: said });
        };
        check();
        const pathOf = (n: number): string | undefined => {
            const first = (point: { readonly at: readonly { readonly kind: string; readonly name?: string }[] }) => point.at.some((part) => part.kind === "field" && part.name === VALUES[n]![0]);
            return session.conflicts.get("r")?.points.find(first)?.path ?? session.settled.find((one) => first(one.point))?.point.path;
        };
        for (let n = 0; n < 15; n++) {
            const act = below(17);
            if (act < 6) {
                const value = below(VALUES.length), side = pick(["draft", "source"] as const), path = pathOf(value);
                if (path === undefined) continue;
                told(`${side} at ${VALUES[value]![0]}`);
                const next = chosen(state, theirs, value, side, false);
                expect([session.settle("r", path, side), said]).toEqual([next !== undefined, said]);
                if (next !== undefined) { step(next); did.choices++; }
            } else if (act === 6) {
                const side = pick(["draft", "source"] as const);
                told(`${side} for all`);
                let next: State | undefined;
                for (let value = 0; value < VALUES.length; value++) next = chosen(next ?? state, theirs, value, side, true) ?? next;
                expect([session.settleAll(side), said]).toEqual([next !== undefined, said]);
                if (next !== undefined) { step(next); did.all++; }
            } else if (act < 10) {
                // A cell or a whole value: another number, as both began, or theirs.
                const value = below(VALUES.length), cells = below(2) === 0 ? VALUES[value]! : [pick(VALUES[value]!)], how = below(3);
                const to = how === 0 ? put(state.shown, state.values[value]!.began, cells) : how === 1 ? put(state.shown, theirs, cells) : put(state.shown, changed(state.shown, 8), cells);
                if (alike(to, state.shown)) continue;
                told("by hand", to);
                expect([session.record([{ id: "r", before: session.entries.get("r") ?? version(state.shown), after: version(to) }], "typed", "Change a row"), said]).toEqual([true, said]);
                step(byHand(state, theirs, to));
                did.hand++;
            } else if (act < 13 && done.length > 0) {
                told("Undo"); session.undo(); undone.push(state); state = done.pop()!; did.undo++;
            } else if (act < 15 && undone.length > 0) {
                told("Redo"); session.redo(); done.push(state); state = undone.pop()!; did.redo++;
            } else if (act > 14) {
                const again = act === 16, next = again && below(2) === 0 ? theirs : changed(theirs, 2);
                if (!again && alike(next, theirs)) continue;
                told(again ? "loaded again, theirs" : "theirs again", next);
                if (again) { const kept = session.keptEntries; session = open(); session.restore(kept); did.loads++; } else did.saves++;
                session.observeBase(rows(next));
                state = met(state, theirs, next); theirs = next; done = []; undone = [];
            }
            check();
        }
    }
    console.info(`[editing model] ${LIVES} random lives: ${Object.entries(did).map(([what, n]) => `${what} ${n}`).join(", ")}`);
    for (const n of Object.values(did)) expect(n).toBeGreaterThan(LIVES / 4);
}, 600_000);
