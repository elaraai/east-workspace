/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: the board's modules load east-ui-components' entry, which needs one as it loads.
 *
 * How far the board reaches, pure: what it reads its records over (#2093), the days a panel of resources that keep no
 * stock draws around the plan day, where a stretch of time stands over them, and which resource a free bin is held on.
 */
import { describe, expect, test } from "vitest";
import { none, some, variant } from "@elaraai/east";
import { DAY, inspectorPayload, world } from "./allocations.test-utils.js";
import { spanOver } from "./load-row.js";
import { aroundDay } from "./panels-board.js";
import { holdsFor, type PanelGrip } from "./panels-drag.js";
import type { AllocationPayload } from "./model.js";
import { LANDS_WITHIN, panelReads } from "./window.js";

const on = (days: number, hour = 0) => new Date(DAY.getTime() + (days * 24 + hour) * 3_600_000);
const TODAY = { from: DAY, to: on(1) };

describe("what the board reads its records over", () => {
    /** The board, its bookings landing later or spanning as asked, and its racks counted at these instants. */
    const payload = (stocked: boolean, booking: { landing: boolean; span: boolean }, counts?: readonly Date[]): AllocationPayload => {
        const made = inspectorPayload(stocked, part => ({ booking: { ...part.booking, ...booking } }));
        if (counts === undefined) return made;
        const racks = made.holders.get("racks")!, [first] = racks.stocks.type === "some" ? racks.stocks.value.values() : [];
        return { ...made, holders: new Map([["racks", { ...racks, stocks: some(new Map(counts.map((at, i) => [`t${i + 1}`, { ...first!, at }]))) }]]) } as unknown as AllocationPayload;
    };
    const plain = { landing: false, span: false };
    test("the period alone, where nothing keeps stock and no booking reaches into it", () => {
        const { day, window } = panelReads(payload(false, plain), DAY, TODAY);
        expect([day, window]).toEqual([DAY, TODAY]);
    });
    test("back to the earliest count's day, and on to the latest count", () => {
        expect(panelReads(payload(true, plain, [on(-3, 6), on(-1)]), DAY, TODAY).window).toEqual({ from: on(-3), to: on(1) });
        expect(panelReads(payload(true, plain, [on(0, 6), on(4, 6)]), DAY, TODAY).window).toEqual({ from: DAY, to: on(4, 6) });
    });
    test("as many days earlier as a booking may stand and still reach into it, by a later landing or by its end", () => {
        for (const reaches of [{ landing: true, span: false }, { landing: false, span: true }]) {
            expect(panelReads(payload(false, reaches), DAY, TODAY).window).toEqual({ from: on(-LANDS_WITHIN), to: on(1) });
            expect(panelReads(payload(true, reaches, [on(-3)]), DAY, TODAY).window.from).toEqual(on(-3 - LANDS_WITHIN));
        }
    });
});

test("a panel of resources that keep no stock reaches as many days either side of the plan day as the horizon says, and over the plan day at least", () => {
    const step = (type: "days" | "weeks", value: number) => variant(type, value);
    expect(aroundDay({ before: step("days", 4), after: step("days", 9) }, DAY)).toEqual({ from: on(-4), to: on(9) });
    expect(aroundDay({ before: step("weeks", 1), after: step("weeks", 2) }, DAY)).toEqual({ from: on(-7), to: on(14) });
    expect(aroundDay({ before: step("days", 0), after: step("days", 0) }, DAY)).toEqual(TODAY);
});

test("a stretch of time stands over the bins it is in, cut at the panel's ends; none where it is wholly outside", () => {
    const bins = [0, 1, 2, 3].map(i => ({ from: on(i), to: on(i + 1) }));
    expect(spanOver(bins, on(1), on(3))).toEqual({ left: "25%", width: "50%" });
    expect(spanOver(bins, on(-5), on(1))).toEqual({ left: "0%", width: "25%" });
    expect(spanOver(bins, on(3), on(9))).toEqual({ left: "75%", width: "25%" });
    expect([spanOver(bins, on(-2), on(0)), spanOver(bins, on(4), on(5)), spanOver(bins, on(1), on(1))]).toEqual([undefined, undefined, undefined]);
});

test("a free bin is held on a resource of its kind's own panel alone, and only where the kind's fit judges that", () => {
    const { ins } = world({ plan: {}, stocked: false }), judged = { ...ins, fit: { ...ins.fit, takes: { ask: () => {}, reply: () => ({ state: "pending" }) } } } as unknown as typeof ins;
    const grip = (slot: string): PanelGrip => ({ type: "resource", slot, resource: "t1" });
    expect(holdsFor(judged, grip("racks"))).toBe(true);
    expect(holdsFor(ins, grip("racks"))).toBe(false);
    expect(holdsFor(judged, grip("bins"))).toBe(false);
    expect(holdsFor({ ...judged, across: true }, grip("racks"))).toBe(false);
    expect(holdsFor(judged, { type: "request", kind: "ins", request: "D-1" } as PanelGrip)).toBe(false);
    expect(holdsFor(judged, undefined)).toBe(false);
});
