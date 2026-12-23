/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * @vitest-environment jsdom
 *
 * Two visuals that follow one leader, picked while their source is written
 * (#1670). On e3 itself, over the tile tests' own orders
 * (`tile.test-utils.tsx`), the workspace's status polls parked so the page
 * knows only what its last poll read — as a deployed page does between two
 * polls, a second to five apart.
 *
 * The pick asks each follower's program once. The two calls reach e3 apart,
 * and the orders are written between them: the first reads the orders as the
 * page's poll last read them, the second reads the new ones. The second's
 * answer is kept under a hash the page has not heard of; asked once more, it
 * lands under that hash again, and the tile tells the page of it
 * (`useVisualAnswers`, `answers.tsx`). Both followers then draw the pick as
 * the orders stand, with no poll: the second at once, the first — and the
 * leader — asked again. A poll that reads the same hash changes nothing; one
 * that reads the orders put back says so, and they are drawn as put back.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import { variant, type ValueTypeOf } from "@elaraai/east";
import { Studio } from "@elaraai/e3-ui/internal";
import * as tiles from "@elaraai/e3-ui/examples/studio/tiles";
import { act, settle } from "../e3-web-mount.test-utils.js";
import { writeDataset } from "../e3-web.test-utils.js";
import { cell, page, tileHarness } from "./tile.test-utils.js";

const h = tileHarness();

const v = Studio.visual;

/** The orders as the workspace starts with them: SA's two, NSW's one. */
type Orders = ValueTypeOf<typeof tiles.tileTestOrders.type>;
const STARTING: Orders = [
    { ordered_at: new Date("2026-07-03T10:00:00Z"), region: "SA", revenue: 100.0, units: 4n },
    { ordered_at: new Date("2026-07-20T10:00:00Z"), region: "NSW", revenue: 50.0, units: 1n },
    { ordered_at: new Date("2026-08-02T10:00:00Z"), region: "SA", revenue: 60.0, units: 2n },
];
/** The orders once another session has added one of SA's: three in SA, over 4, 2 and 9 units. */
const ADDED: Orders = [...STARTING, { ordered_at: new Date("2026-08-20T10:00:00Z"), region: "SA", revenue: 5.0, units: 9n }];

/** Each follower follows the regions list on the region, showing everything with nothing selected. */
const follows = { follow: { leader: "c-regions", from: "region", to: "region", empty: variant("all", null) } };
/** The leader: the regions by revenue. */
const regions = v.of("orders", v.list({ item: v.group("region", { sort: "high" }), values: [v.sum("revenue")] }));
/** One follower: how many orders. */
const count = v.of("orders", v.kpi({ value: v.count() }), follows);
/** The other: the orders' units, a row each, on the same source. */
const units = v.of("orders", v.list({ item: v.group("units", { sort: "low" }), values: [v.sum("revenue")] }), follows);

const CELLS = [cell("c-regions", regions), cell("c-count", count), cell("c-units", units)];

/** A placement's tile. */
const tileOf = (container: HTMLElement, key: string) => container.querySelector<HTMLElement>(`[data-studio-placement="${key}"]`)!;
/** What a follower draws: `loading` while it waits, else its number or its rows' names; `nothing` for neither. */
const shows = (container: HTMLElement, key: string): string => {
    const tile = tileOf(container, key);
    if (tile.querySelector("[data-studio-visual=waiting]") !== null) return "loading";
    const value = tile.querySelector("[data-studio-kpi-value]");
    if (value !== null) return value.textContent ?? "";
    const names = [...tile.querySelectorAll("[data-studio-list-row] [data-studio-list-name]")].map((name) => name.textContent);
    return names.length === 0 ? "nothing" : names.join(",");
};
/** A row of the regions list, by its name. */
const regionRow = (container: HTMLElement, name: string) => [...tileOf(container, "c-regions").querySelectorAll<HTMLElement>("[data-studio-list-row]")]
    .find((row) => row.querySelector("[data-studio-list-name]")?.textContent === name)!;
/** The one-shot calls the page has launched of e3. */
const launched = () => h.requests("one-shot").filter((request) => request.method === "POST").length;

/**
 * The page drawn, then one pick on SA with the polls parked: the first follower's call let through as the orders stand,
 * the orders written by another session, then the second follower's call let through — and every call after it. Settled.
 *
 * @returns The page's container, the parked polls, and how many calls the page had launched before the pick
 */
async function pickWhileWritten() {
    const { container } = await page(CELLS);
    await waitFor(() => expect([shows(container, "c-count"), shows(container, "c-units")]).toEqual(["3", "1,2,4"]));
    await settle();
    // The page hears nothing more of the workspace from here: its last poll read the starting orders.
    const polls = h.e3.hold((request) => request.kind === "status");
    const calls = h.e3.hold((request) => request.kind === "one-shot" && request.method === "POST");
    const before = launched();
    await act(async () => { fireEvent.click(regionRow(container, "SA")); });
    // One pick: each follower asks its program once, the leader nothing.
    await waitFor(() => expect(calls.held).toBe(2));
    await act(async () => { calls.releaseOne(); });
    await settle();
    // Another session adds an order of SA's, between the two followers' calls.
    await writeDataset(h.e3, h.workspace, tiles.tileTestOrders, ADDED);
    await act(async () => { calls.release(); });
    await settle();
    return { container, polls, before };
}

/** What the two followers draw. */
const followers = (container: HTMLElement) => [shows(container, "c-count"), shows(container, "c-units")];

describe("two visuals that follow one leader, picked while their source is written", () => {
    test("both followers draw the pick as the orders now stand once their calls have answered, with no poll: the one whose call read the new orders at once, the other asked again", async () => {
        const { container, before } = await pickWhileWritten();
        // SA as the orders now stand: three orders, over 9, 2 and 4 units — lowest revenue first.
        await waitFor(() => expect(followers(container)).toEqual(["3", "9,2,4"]));
        await settle();
        // Each follower's call; the second's once more, its first answer under a hash the page did not hold; and, the
        // page told of that hash, the first follower's and the leader's again.
        expect(launched() - before).toBe(5);
        expect(followers(container)).toEqual(["3", "9,2,4"]);
    });

    test("a poll that then reads the hash the page was told of asks nothing again", async () => {
        const { container, polls } = await pickWhileWritten();
        await waitFor(() => expect(followers(container)).toEqual(["3", "9,2,4"]));
        await settle();
        const asked = launched();
        await act(async () => { polls.release(); });
        await h.poll();
        await settle();
        expect([launched(), followers(container)]).toEqual([asked, ["3", "9,2,4"]]);
    });

    test("orders written and put back between two polls are drawn as put back: the poll says the hash the page was told of is not the orders' now", async () => {
        const { container, polls } = await pickWhileWritten();
        await waitFor(() => expect(followers(container)).toEqual(["3", "9,2,4"]));
        // The other session puts the orders back as they were: their hash is again the one the page's last poll read.
        await writeDataset(h.e3, h.workspace, tiles.tileTestOrders, STARTING);
        await act(async () => { polls.release(); });
        await h.poll();
        // SA as the orders stand again: two orders, over 2 and 4 units.
        await waitFor(() => expect(followers(container)).toEqual(["2", "2,4"]), { timeout: 4000 });
    });
});
