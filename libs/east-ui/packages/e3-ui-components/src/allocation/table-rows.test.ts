/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * The Table's narrowing (#1336, #1339), pure: over 500 seeded random days —
 * lanes, free slots, batches, reservations, bookings not yet allocated, split
 * bookings — the rows a narrowing shows agree with an oracle built another way (an
 * inverted index of resources to rows, and set algebra), keep their order,
 * grow with what is shown, never hide a free or unallocated row for a
 * resource, never hide a free row or a reservation for a request, and the bands
 * count exactly what they show.
 */
import { describe, expect, test } from "vitest";
import { SortedMap, SortedSet, StringType, compareFor, none, some, variant, type option } from "@elaraai/east";
import { randomStream } from "@elaraai/east/internal";
import { DEFAULT_BANDS, narrowBands, narrowRows, ownsRow, tableBands, tableRows, type TableRow } from "./table-rows.js";
import type { Booking, Day, Slot } from "./model.js";

const byString = compareFor(StringType);
const DAY = new Date(Date.UTC(2027, 4, 11));
const LANES = ["L-1", "L-2", "L-3", "L-4"];
const RESOURCES = ["R-1", "R-2", "R-3", "R-4", "R-5", "R-6"];

/** Draws from East's seeded stream: the same cases on every run. */
function random(seed: number) {
    const next = randomStream(seed);
    return {
        int: (n: number) => Math.floor(next() * n),
        pick: <T,>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)]!,
        subset: <T,>(xs: readonly T[]) => xs.filter(() => next() < 0.5),
        chance: (p: number) => next() < p,
    };
}

/** A random day: each lane's slots an hour apart, each free or holding a batch of bookings — booked, reserved, split or not linked. */
function randomDay(seed: number): { slots: Slot[]; plan: Day } {
    const r = random(seed);
    const lanes = LANES.slice(0, 1 + r.int(LANES.length));
    const bookings = new SortedMap<string, Booking>([], byString);
    const slots: Slot[] = [];
    let id = 0;
    for (let hour = 0; hour < 24; hour += 1 + r.int(3)) {
        for (const lane of lanes) {
            const at = new Date(DAY.getTime() + hour * 3_600_000 + lanes.indexOf(lane) * 60_000);
            const ids: string[] = [];
            for (let k = r.chance(0.5) ? 0 : 1 + r.int(3); k > 0; k--) {
                const key = `b${id++}`;
                const reserved = r.chance(0.15);
                // A booking is on no resource, one, or several (a split).
                const on = r.chance(0.15) ? [] : r.chance(0.25) ? r.subset(RESOURCES) : [r.pick(RESOURCES)];
                bookings.set(key, { lane, at: new Date(at.getTime() + ids.length * 1000), request: reserved ? none : some(`E${id}`), quantity: reserved ? 0 : 1 + r.int(40),
                    kind: none, hold: variant("days", 1), allocations: new SortedMap(on.map(res => [res, 1]), byString), row: null } as unknown as Booking);
                ids.push(key);
            }
            slots.push({ lane, at, status: ids.length === 0 ? variant("free", null) : variant("booked", null), bookings: ids });
        }
    }
    return { slots, plan: { status: variant("draft", null), bookings } as unknown as Day };
}
const set = (xs: readonly string[]) => new SortedSet(xs, byString);
const shown = (r: ReturnType<typeof random>, all: readonly string[]): option<SortedSet<string>> => r.chance(0.2) ? none : some(set(r.subset(all)));

/**
 * The oracle, built another way: the rows by lane, intersected with the rows
 * a resource narrowing keeps — every row on no resource, and the union over
 * the shown resources of an inverted index of each resource's rows.
 */
function oracle(rows: readonly TableRow[], plan: Day, lanes: option<SortedSet<string>>, resources: option<SortedSet<string>>): Set<string> {
    const byLane = new Set(rows.filter(row => lanes.type === "none" || lanes.value.has(row.lane)).map(row => row.key));
    const index = new Map<string, Set<string>>();
    const onNothing = new Set<string>();
    for (const row of rows) {
        const allocations = row.booking === undefined ? undefined : plan.bookings.get(row.booking)?.allocations;
        if (allocations === undefined || allocations.size === 0) { onNothing.add(row.key); continue; }
        for (const resource of allocations.keys()) {
            if (!index.has(resource)) index.set(resource, new Set());
            index.get(resource)!.add(row.key);
        }
    }
    const byResource = resources.type === "none" ? new Set(rows.map(row => row.key))
        : new Set([...onNothing, ...[...resources.value].flatMap(resource => [...(index.get(resource) ?? [])])]);
    return new Set([...byLane].filter(key => byResource.has(key)));
}

describe("narrowRows (#1336)", () => {
    test("agrees with the oracle over 500 random days, keeping the rows' order", () => {
        for (let seed = 1; seed <= 500; seed++) {
            const { slots, plan } = randomDay(seed);
            const rows = tableRows(slots, plan);
            const r = random(seed * 7919);
            const lanes = shown(r, LANES), resources = shown(r, RESOURCES);
            const narrowed = narrowRows(rows, plan, lanes, resources);
            expect(new Set(narrowed.map(row => row.key)), `seed ${seed}`).toEqual(oracle(rows, plan, lanes, resources));
            // A subsequence of the rows: never reordered.
            const order = rows.map(row => row.key);
            const at = narrowed.map(row => order.indexOf(row.key));
            expect(at, `seed ${seed}`).toEqual([...at].sort((a, b) => a - b));
        }
    });

    test("grows with what is shown: more lanes or more resources never hide a row", () => {
        for (let seed = 1; seed <= 500; seed++) {
            const { slots, plan } = randomDay(seed);
            const rows = tableRows(slots, plan);
            const r = random(seed * 104729);
            const lanes = r.subset(LANES), resources = r.subset(RESOURCES);
            const moreLanes = [...new Set([...lanes, ...r.subset(LANES)])], moreResources = [...new Set([...resources, ...r.subset(RESOURCES)])];
            const keys = (l: readonly string[], s: readonly string[]) => new Set(narrowRows(rows, plan, some(set(l)), some(set(s))).map(row => row.key));
            const base = keys(lanes, resources);
            for (const key of base) {
                expect(keys(moreLanes, resources).has(key), `seed ${seed}`).toBe(true);
                expect(keys(lanes, moreResources).has(key), `seed ${seed}`).toBe(true);
            }
        }
    });

    test("nothing chosen shows every row; every lane and every resource chosen shows every row too", () => {
        for (let seed = 1; seed <= 100; seed++) {
            const { slots, plan } = randomDay(seed);
            const rows = tableRows(slots, plan);
            expect(narrowRows(rows, plan, none, none)).toEqual(rows);
            expect(narrowRows(rows, plan, some(set(LANES)), some(set(RESOURCES)))).toEqual(rows);
        }
    });

    test("a resource narrowing never hides a free row, a reservation on no resource or a booking not yet allocated; showing no resource leaves only those", () => {
        for (let seed = 1; seed <= 200; seed++) {
            const { slots, plan } = randomDay(seed);
            const rows = tableRows(slots, plan);
            const kept = narrowRows(rows, plan, none, some(set([])));
            const onNothing = rows.filter(row => row.booking === undefined || plan.bookings.get(row.booking)!.allocations.size === 0);
            expect(kept).toEqual(onNothing);
            expect(kept.some(row => row.kind === "free") || !rows.some(row => row.kind === "free"), `seed ${seed}`).toBe(true);
        }
    });

    test("a split booking shows while any one of its resources shows", () => {
        const { plan } = randomDay(3);
        const split = [...plan.bookings].find(([, booking]) => booking.allocations.size > 1);
        expect(split).toBeDefined();
        const [id, booking] = split!;
        const row: TableRow = { key: `booking:${id}`, lane: booking.lane, at: booking.at, slotAt: booking.at, booking: id, kind: "booking" };
        for (const resource of booking.allocations.keys()) expect(narrowRows([row], plan, none, some(set([resource])))).toEqual([row]);
        const others = RESOURCES.filter(resource => !booking.allocations.has(resource));
        expect(narrowRows([row], plan, none, some(set(others)))).toEqual([]);
    });
});

describe("narrowRows by requests (#1339)", () => {
    /** The day's requests: each booking's own. */
    const requestsOf = (plan: Day) => [...plan.bookings.values()].flatMap(booking => booking.request.type === "some" ? [booking.request.value] : []);

    test("hides exactly the rows of the bookings of the requests it hides; a free row and a reservation stay", () => {
        for (let seed = 1; seed <= 500; seed++) {
            const { slots, plan } = randomDay(seed);
            const rows = tableRows(slots, plan);
            const r = random(seed * 6700417);
            const requests = some(set(r.subset(requestsOf(plan))));
            const kept = new Set(narrowRows(rows, plan, none, none, requests).map(row => row.key));
            // The oracle: a row is hidden iff its booking carries a request outside the set.
            const hidden = new Set(rows.filter(row => {
                const request = row.booking === undefined ? undefined : plan.bookings.get(row.booking)!.request;
                return request?.type === "some" && !requests.value.has(request.value);
            }).map(row => row.key));
            expect(kept, `seed ${seed}`).toEqual(new Set(rows.map(row => row.key).filter(key => !hidden.has(key))));
            for (const row of rows) if (row.kind !== "booking") expect(kept.has(row.key), `seed ${seed} ${row.key}`).toBe(true);
        }
    });

    test("with the lanes and the resources, it is their intersection; showing more requests never hides a row", () => {
        for (let seed = 1; seed <= 500; seed++) {
            const { slots, plan } = randomDay(seed);
            const rows = tableRows(slots, plan);
            const r = random(seed * 3010349);
            const lanes = shown(r, LANES), resources = shown(r, RESOURCES), all = requestsOf(plan), requests = r.subset(all);
            const keys = (e: readonly string[]) => new Set(narrowRows(rows, plan, lanes, resources, some(set(e))).map(row => row.key));
            const byRequests = new Set(narrowRows(rows, plan, none, none, some(set(requests))).map(row => row.key));
            const both = new Set(narrowRows(rows, plan, lanes, resources).map(row => row.key).filter(key => byRequests.has(key)));
            expect(keys(requests), `seed ${seed}`).toEqual(both);
            const more = [...new Set([...requests, ...r.subset(all)])];
            for (const key of keys(requests)) expect(keys(more).has(key), `seed ${seed}`).toBe(true);
            expect(narrowRows(rows, plan, none, none, some(set(all)))).toEqual(rows);
        }
    });

    test("narrowBands by requests counts what it shows; a band it empties goes", () => {
        for (let seed = 1; seed <= 300; seed++) {
            const { slots, plan } = randomDay(seed);
            const bands = tableBands(tableRows(slots, plan), plan, DAY);
            const requests = some(set(random(seed * 92821).subset(requestsOf(plan))));
            const narrowed = narrowBands(bands, plan, none, none, requests);
            const expected = bands.map(band => ({ band, rows: narrowRows(band.rows, plan, none, none, requests) }))
                .filter(({ band, rows }) => rows.length > 0 || band.rows.length === 0);
            expect(narrowed.map(band => band.key), `seed ${seed}`).toEqual(expected.map(({ band }) => band.key));
            narrowed.forEach((band, i) => expect(band.rows).toEqual(expected[i]!.rows));
        }
    });
});

describe("narrowBands (#1336)", () => {
    test("each band holds its narrowed rows and counts exactly what it shows; a band the narrowing empties goes; nothing chosen changes nothing", () => {
        for (let seed = 1; seed <= 300; seed++) {
            const { slots, plan } = randomDay(seed);
            const bands = tableBands(tableRows(slots, plan), plan, DAY);
            expect(narrowBands(bands, plan, none, none)).toEqual(bands);
            const r = random(seed * 15485863);
            const lanes = shown(r, LANES), resources = shown(r, RESOURCES);
            const narrowed = narrowBands(bands, plan, lanes, resources);
            const expected = bands.map(band => ({ band, rows: narrowRows(band.rows, plan, lanes, resources) }))
                .filter(({ band, rows }) => rows.length > 0 || band.rows.length === 0);
            expect(narrowed.map(band => band.key), `seed ${seed}`).toEqual(expected.map(({ band }) => band.key));
            narrowed.forEach((band, i) => {
                const rows = expected[i]!.rows;
                expect(band.rows).toEqual(rows);
                expect([band.bookings, band.reserved, band.free]).toEqual([
                    rows.filter(row => row.kind === "booking").length, rows.filter(row => row.kind === "reserved").length, rows.filter(row => row.kind === "free").length]);
                expect(band.quantity).toBe(rows.filter(row => row.kind === "booking").reduce((sum, row) => sum + plan.bookings.get(row.booking!)!.quantity, 0));
                expect(band.bookings + band.reserved + band.free).toBe(band.rows.length);
            });
        }
    });
});

describe("ownsRow (A44, #1650)", () => {
    test("a booking's selection is its row's own alone, and a free slot's — its time as an epoch — its free row's alone, over 200 random days", () => {
        for (let seed = 1; seed <= 200; seed++) {
            const { slots, plan } = randomDay(seed);
            const rows = tableRows(slots, plan);
            for (const row of rows) {
                const selection = row.booking !== undefined ? { type: "booking" as const, id: row.booking } : { type: "slot" as const, lane: row.lane, at: row.slotAt.getTime() };
                expect(rows.filter(other => ownsRow(selection, other)), `seed ${seed} ${row.key}`).toEqual([row]);
            }
        }
    });

    test("a slot's selection owns no booking's row in its slot, nor a free row of another lane or another time; a resource's selection owns no row", () => {
        for (let seed = 1; seed <= 50; seed++) {
            const { slots, plan } = randomDay(seed);
            for (const row of tableRows(slots, plan)) {
                const at = row.slotAt.getTime();
                if (row.kind !== "free") expect(ownsRow({ type: "slot", lane: row.lane, at }, row), `seed ${seed} ${row.key}`).toBe(false);
                else {
                    expect(ownsRow({ type: "slot", lane: row.lane, at: at + 60_000 }, row), `seed ${seed} ${row.key}`).toBe(false);
                    expect(ownsRow({ type: "slot", lane: `${row.lane}-other`, at }, row), `seed ${seed} ${row.key}`).toBe(false);
                }
                expect(ownsRow({ type: "resource", key: RESOURCES[0]! }, row)).toBe(false);
            }
        }
    });
});

describe("tableBands (#1329)", () => {
    test("the app's bands partition the day's rows in order: each row in the one band its slot's time falls in, from its hour to the next band's", () => {
        for (let seed = 1; seed <= 300; seed++) {
            const { slots, plan } = randomDay(seed);
            const rows = tableRows(slots, plan);
            const r = random(seed * 2_147_483_647);
            // From 0, rising: whole hours and half hours.
            const starts = [0, ...[...new Set(r.subset([1.5, 3, 6, 7.5, 12, 15, 18, 22.5]))].sort((x, y) => x - y)];
            const bands = tableBands(rows, plan, DAY, starts.map(from => ({ from, label: r.chance(0.5) ? some(`B${from}`) : none })));
            expect(bands.map(b => b.rows).flat().map(row => row.key), `seed ${seed}`).toEqual(rows.map(row => row.key));
            bands.forEach((band, i) => {
                const to = starts[i + 1] ?? 24;
                for (const row of band.rows) {
                    const h = (row.slotAt.getTime() - DAY.getTime()) / 3_600_000;
                    expect(h >= starts[i]! && h < to, `seed ${seed} band ${band.key}`).toBe(true);
                }
            });
        }
    });

    test("a band's heading is its label, or its hours; its fold is kept by its hours either way", () => {
        const { slots, plan } = randomDay(1);
        const rows = tableRows(slots, plan);
        expect(tableBands(rows, plan, DAY).map(b => [b.key, b.label])).toEqual([
            ["00:00–06:00", "00:00–06:00"], ["06:00–12:00", "06:00–12:00"], ["12:00–18:00", "12:00–18:00"], ["18:00–24:00", "18:00–24:00"]]);
        expect(tableBands(rows, plan, DAY, DEFAULT_BANDS)).toEqual(tableBands(rows, plan, DAY));
        expect(tableBands(rows, plan, DAY, [{ from: 0, label: some("Night") }, { from: 7.5, label: none }]).map(b => [b.key, b.label]))
            .toEqual([["00:00–07:30", "Night"], ["07:30–24:00", "07:30–24:00"]]);
    });
});
