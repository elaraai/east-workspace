/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * The runs of the Allocation's optimiser (`optimise-runs.ts`): what the eye's menu calls each, and the panels and the links it
 * is about, whichever way the bookings' stock moves and wherever the panels stand; and whether an answer keeps to what its run
 * decides: its kinds, and the part of each.
 */
import { describe, expect, test } from "vitest";
import { SortedMap, none, some, variant } from "@elaraai/east";
import { compareString, kindValue, type Booking } from "./model.js";
import { allocationRuns, runDecides } from "./optimise-runs.js";
import { payloadOf } from "./panels-chrome.test-utils.js";

const at = (hour: number) => new Date(Date.UTC(2027, 4, 11, hour));
const booking = (over: Partial<Booking> = {}): Booking => ({ lane: "Bay 1", at: at(9), end: some(at(10)), request: some("D-1"), quantity: 12, allocations: new Map([["S-A1", 12]]), ...over }) as Booking;
const DELIVERIES = { slot: "deliveries", lanes: "bays", allocations: "shelves" }, RUNS = { slot: "runs", lanes: "lines", allocations: "shelves" }, WINDOWS = { slot: "windows", lanes: "sites", allocations: "sites" };
const BAYS = new Map([["deliveries", "booking"]] as const), SHELVES = new Map([["deliveries", "allocations"]] as const);

describe("the runs a menu lists", () => {
    const FN = { name: "f", drafts: [], reads: [] };
    type Changes = Readonly<Record<string, "booking" | "allocations">>;
    const runsOf = (runs: Readonly<Record<string, { readonly label?: string; readonly changes?: Changes; readonly told?: boolean }>>, order?: readonly number[]) => {
        const board = payloadOf(), panels = order === undefined ? board.panels : order.map(i => board.panels[i]!);
        const payload = { ...board, panels, optimise: Object.entries(runs).map(([key, { label, changes, told }]) => ({
            key, label: label === undefined ? none : some(label), run: FN, told: told === true,
            changes: changes === undefined ? none : some(new SortedMap(Object.entries(changes).map(([slot, part]) => [slot, variant(part, null)] as const), compareString)),
        })) } as unknown as typeof board;
        return allocationRuns(payload, payload.kinds.map((_, i) => kindValue(payload, i)));
    };
    /** What each says and what it is about: its panels, and its links as pairs. */
    const said = (runs: ReturnType<typeof runsOf>) => runs.map(({ label, detail, whole, aim }) => [label, detail, whole, [...aim.panels].join(), aim.links.map(pair => pair.join("+")).join()]);

    test("none, and no menu", () => { expect(runsOf({})).toEqual([]); });

    test("each by the panels it changes, in the app's order: a kind's lanes, and its links the way its stock moves; the one over everything by its own words", () => {
        expect(said(runsOf({ all: {}, docks: { changes: { ins: "booking" } }, onto: { changes: { ins: "allocations" } }, off: { changes: { outs: "allocations" } }, gates: { changes: { outs: "booking" } } }))).toEqual([
            ["Whole board", "Everything at once", true, "docks,racks,gates", ""],
            ["Docks", "Dock and time", false, "docks", ""],
            ["Docks → Racks", "Rack for each load", false, "", "docks+racks"],
            ["Racks → Gates", "Rack for each pull", false, "", "racks+gates"],
            ["Gates", "Gate and time", false, "gates", ""],
        ]);
    });

    test("one over two kinds names both; the app's own words come before any", () => {
        expect(said(runsOf({ lanes: { changes: { ins: "booking", outs: "booking" } }, shelve: { label: "Put away", changes: { ins: "allocations" } } }))).toEqual([
            ["Docks + Gates", "Dock and time · Gate and time", false, "docks,gates", ""], ["Put away", "Rack for each load", false, "", "docks+racks"],
        ]);
    });

    test("a pair is as its panels stand, left to right, whichever way the stock moves between them", () => {
        // Gates, racks, docks.
        expect(runsOf({ onto: { changes: { ins: "allocations" } }, off: { changes: { outs: "allocations" } } }, [2, 1, 0]).map(({ aim }) => aim.links)).toEqual([[["racks", "docks"]], [["gates", "racks"]]]);
    });

    test("each keeps its function, and whether that is told which decision was picked", () => {
        expect(runsOf({ onto: { changes: { ins: "allocations" }, told: true }, off: {} }).map(({ key, run, told }) => [key, run.name, told])).toEqual([["onto", "f", true], ["off", "f", false]]);
    });
});

describe("what a run decides", () => {
    test("one that says nothing decides everything", () => {
        expect(runDecides(undefined, RUNS, undefined, booking())).toBe(true);
        expect(runDecides(undefined, RUNS, booking(), undefined)).toBe(true);
    });
    test("no run decides another kind's bookings", () => {
        expect(runDecides(BAYS, RUNS, undefined, booking({ allocations: new Map() }))).toBe(false);
        expect(runDecides(SHELVES, RUNS, booking(), booking({ allocations: new Map([["S-B1", 12]]) }))).toBe(false);
    });
    test("a booking's run moves it, books it and takes it off, and leaves its allocations", () => {
        expect(runDecides(BAYS, DELIVERIES, booking(), booking({ lane: "Bay 2", at: at(11), end: some(at(12)) }))).toBe(true);
        expect(runDecides(BAYS, DELIVERIES, undefined, booking({ allocations: new Map() }))).toBe(true);
        expect(runDecides(BAYS, DELIVERIES, booking({ allocations: new Map() }), undefined)).toBe(true);
        expect(runDecides(BAYS, DELIVERIES, undefined, booking())).toBe(false);
        expect(runDecides(BAYS, DELIVERIES, booking(), booking({ allocations: new Map([["S-B1", 12]]) }))).toBe(false);
    });
    test("an allocations' run changes what each is on, and neither moves, adds, removes nor resizes one", () => {
        expect(runDecides(SHELVES, DELIVERIES, booking(), booking({ allocations: new Map([["S-A1", 6], ["S-B1", 6]]) }))).toBe(true);
        for (const moved of [{ lane: "Bay 2" }, { at: at(8) }, { end: some(at(11)) }, { end: none }, { request: none }, { quantity: 13 }]) expect(runDecides(SHELVES, DELIVERIES, booking(), booking(moved)), Object.keys(moved).join()).toBe(false);
        expect(runDecides(SHELVES, DELIVERIES, undefined, booking())).toBe(false);
        expect(runDecides(SHELVES, DELIVERIES, booking(), undefined)).toBe(false);
    });
    test("a booking with an amount in each bin is on its own lane alone: its run moves both together", () => {
        const PLAN = new Map([["windows", "booking"]] as const), on = (lane: string, quantity = 12) => booking({ lane, quantity, allocations: new Map([[lane, quantity]]) });
        expect([runDecides(PLAN, WINDOWS, on("a"), on("b")), runDecides(PLAN, WINDOWS, undefined, on("a")), runDecides(PLAN, WINDOWS, on("a"), on("a", 20)), runDecides(PLAN, WINDOWS, on("a"), undefined)]).toEqual([true, true, true, true]);
    });
});
