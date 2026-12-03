/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * `<Studio.Builder>` row-spanning cells (#1868): the inspector's Rows stepper
 * and hint, Undo/Redo, Save + remount on e3, conflict when another session
 * changes `through`, the publish preview's change-list wording, and direct
 * parity between `e3-ui`'s East reach/room math and `east-ui-components`'s
 * `model.ts`.
 */

import { describe, test, expect } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { none, some, variant } from "@elaraai/east";
import { heldReach, heldSpan, reachOf, type SnapGridTile } from "@elaraai/east-ui-components/internal";
import * as ex from "@elaraai/e3-ui/examples/studio/studio";
import { act, conflictCards, reloadPage, settle } from "../e3-web-mount.test-utils.js";
import {
    before, click, commits, h, inspector, mountBuilder, openPage, openTab, pageAt, placed, press,
    readRecord, select, tile, withEntry, type Cell, type Key,
} from "./builder.test-utils.js";
import { studioEast } from "./studio-east.js";

const DESK: Key = { project: "ops", page: "g-desk" };

/** A three-row page: a 4-col list on row 1, beside an 8-col chart, with two rows below. */
function deskCells(through: Cell["through"] = none): Cell[] {
    return [
        { ...placed("d-list", "r1", 4n, variant("component", "kpi_rail")), through },
        placed("d-msgs", "r1", 8n, variant("component", "revenue_trend")),
        placed("d-resp", "r2", 8n, variant("component", "orders_by_week")),
        placed("d-bars", "r3", 8n, variant("component", "breakdown_bars")),
    ];
}

/** Seed the three-row page on e3, optionally with a published v1. */
async function seedDesk(draft: Cell[], live?: Cell[]) {
    const entry = pageAt(
        DESK,
        { title: "Support desk", cells: draft, filters: [] },
        live === undefined ? undefined : { version: 1n, page: { title: "Support desk", cells: live, filters: [] } },
    );
    await h.patch(ex.studioPages, withEntry(DESK, entry)(await readRecord()));
}

/** The open publish popover's change rows: `[verb + name, detail]`. */
function changeRows(): [string, string][] {
    return [...screen.getByRole("dialog").querySelectorAll("[data-publish-change]")].map((row) => [
        row.querySelector("span:first-of-type")?.nextElementSibling?.firstElementChild?.textContent ?? "",
        row.querySelector("span:first-of-type")?.nextElementSibling?.lastElementChild?.textContent ?? "",
    ]);
}

describe("<Studio.Builder> — row-spanning cells (#1868)", () => {
    test("Rows stepper edits through as a draft, shows the hint, respects bounds, supports Undo/Redo, and persists across Save + remount", async () => {
        await seedDesk(deskCells());
        const baseCommits = await commits();
        const { container } = await mountBuilder();
        await openPage("g-desk");
        await select(container, "d-list");
        await openTab(container, "Layout");

        const reachText = () => inspector(container).querySelector("[data-inspector-reach]")!.textContent;
        const reachHint = () => inspector(container).querySelector("[data-inspector-reach-hint]")?.textContent ?? null;
        const dec = () => screen.getByRole("button", { name: "Decrease rows" }) as HTMLButtonElement;
        const inc = () => screen.getByRole("button", { name: "Increase rows" }) as HTMLButtonElement;

        expect(reachText()).toBe("1 row");
        expect(reachHint()).toBeNull();
        expect([dec().disabled, inc().disabled]).toEqual([true, false]);
        expect(container.querySelector("[data-snap-grid-run]")).toBeNull();

        // Step to 2 rows: rows 1–2 merge into one run, hint appears.
        await press("Increase rows");
        expect(reachText()).toBe("2 rows");
        expect(reachHint()).toBe("Fills rows 1–2; height and align apply under 960 px");
        expect([dec().disabled, inc().disabled]).toEqual([false, false]);
        expect(container.querySelectorAll("[data-snap-grid-run]")).toHaveLength(1);
        expect(tile(container, "d-list").hasAttribute("data-snap-grid-reach")).toBe(true);
        expect(tile(container, "d-list").style.getPropertyValue("--snap-grid-lines")).toBe("2");

        // Step to 3 rows: reaches the last row, so + disables.
        await press("Increase rows");
        expect(reachText()).toBe("3 rows");
        expect(reachHint()).toBe("Fills rows 1–3; height and align apply under 960 px");
        expect([dec().disabled, inc().disabled]).toEqual([false, true]);

        // Undo / Redo walk the reach steps cleanly, then step back to 2 rows and Save.
        await press("Undo");
        expect(reachText()).toBe("2 rows");
        await press("Redo");
        expect(reachText()).toBe("3 rows");
        await press("Decrease rows");
        expect(reachText()).toBe("2 rows");

        await press("Save");
        expect(await commits()).toEqual(["patch", ...baseCommits]);
        const stored = (await readRecord()).get(DESK)!;
        expect(stored.draft.cells.find((c) => c.key === "d-list")!.through).toEqual(some("r2"));

        // Remounting from e3 preserves the spanning run and inspector state.
        reloadPage();
        const again = await mountBuilder();
        await openPage("g-desk");
        expect(again.container.querySelectorAll("[data-snap-grid-run]")).toHaveLength(1);
        expect(tile(again.container, "d-list").hasAttribute("data-snap-grid-reach")).toBe(true);
        await select(again.container, "d-list");
        await openTab(again.container, "Layout");
        expect(inspector(again.container).querySelector("[data-inspector-reach]")!.textContent).toBe("2 rows");
    });

    test("a 12-column tile cannot span rows: Increase rows is disabled (REACH_ROOM = 10)", async () => {
        const { container } = await mountBuilder();
        // Overview's c-kpi is 12 columns wide with row 2 below it: it cannot reach because 12 > REACH_ROOM (10).
        await select(container, "c-kpi");
        await openTab(container, "Layout");
        expect(inspector(container).querySelector("[data-inspector-reach]")!.textContent).toBe("1 row");
        expect((screen.getByRole("button", { name: "Increase rows" }) as HTMLButtonElement).disabled).toBe(true);
        expect(await commits()).toEqual(before);
    });

    test("another session changing through on the same tile raises a conflict, and taking source resolves it", async () => {
        await seedDesk(deskCells());
        const { container } = await mountBuilder();
        await openPage("g-desk");
        await select(container, "d-list");
        await openTab(container, "Layout");
        await press("Increase rows");
        expect(inspector(container).querySelector("[data-inspector-reach]")!.textContent).toBe("2 rows");

        // Another session saves d-list spanning to r3 before our Save lands.
        const current = (await readRecord()).get(DESK)!;
        const theirs = {
            ...current,
            draft: {
                ...current.draft,
                cells: current.draft.cells.map((c) => (c.key === "d-list" ? { ...c, through: some("r3") } : c)),
            },
        };
        await h.race(ex.studioPages, () => click(screen.getByRole("button", { name: "Save" })), withEntry(DESK, theirs));
        expect(tile(container, "d-list").hasAttribute("data-conflict")).toBe(true);
        const [card, ...rest] = await conflictCards(container);
        expect(rest).toEqual([]);
        expect(card!.item).toBe("KPI rail");

        await act(async () => { fireEvent.click(card!.radio("source")); });
        await settle();
        expect(tile(container, "d-list").hasAttribute("data-conflict")).toBe(false);
        expect(inspector(container).querySelector("[data-inspector-reach]")!.textContent).toBe("3 rows");
    });

    test("publish popover reports reached changes as 'Resized <name>' with 'rows 1 → 2', added spanning cells with '· rows N', and Preview renders the run", async () => {
        // First publish (no live version): spanning cell shows `· rows 2` on Added.
        await seedDesk(deskCells(some("r2")));
        await mountBuilder();
        await openPage("g-desk");
        await press("Publish…");
        expect(changeRows()[0]).toEqual(["Added KPI rail", "row 1 · span 4 · rows 2"]);
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Cancel" })); });
        await settle();

        // Published v1 without reach, draft reaches row 2: shows Resized KPI rail / rows 1 → 2.
        await seedDesk(deskCells(some("r2")), deskCells(none));
        reloadPage();
        const second = await mountBuilder();
        await openPage("g-desk");
        await press("Publish…");
        expect(changeRows()).toEqual([["Resized KPI rail", "rows 1 → 2"]]);
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Cancel" })); });
        await settle();
        // Preview page itself renders the run on desktop.
        await press("Preview");
        const preview = second.container.querySelector<HTMLElement>("[data-studio-publish]")!;
        expect(preview.querySelectorAll("[data-snap-grid-run]")).toHaveLength(1);
        expect(preview.querySelector('[data-snap-grid-cell="d-list"]')!.hasAttribute("data-snap-grid-reach")).toBe(true);
    });
});

describe("East / TypeScript layout parity (#1868)", () => {
    const east = studioEast();
    const sources = east.sourceNames([]);
    const c = (key: string, row: string, span: number, through?: string): Cell => ({
        key,
        row,
        through: through === undefined ? none : some(through),
        span: BigInt(span),
        height: none,
        align: variant("top", null),
        title: none,
        content: variant("component", "kpi_rail"),
    });
    const toTiles = (cells: readonly Cell[]): SnapGridTile[] => cells.map((cell) => ({
        key: cell.key,
        id: cell.key,
        row: cell.row,
        through: cell.through.type === "some" ? cell.through.value : undefined,
        span: Number(cell.span),
        height: undefined,
        minHeight: undefined,
        label: cell.key,
    }));

    const cases: readonly { readonly name: string; readonly cells: readonly Cell[] }[] = [
        {
            name: "no reach",
            cells: [c("a", "r1", 6), c("b", "r1", 6), c("d", "r2", 8)],
        },
        {
            name: "simple 2-row reach (issue layout)",
            cells: [c("list", "r1", 3, "r2"), c("msgs", "r1", 9), c("chart", "r2", 9)],
        },
        {
            name: "spanning cell in middle columns across 3 rows",
            cells: [c("a", "r1", 3), c("mid", "r1", 4, "r3"), c("b", "r1", 5), c("d", "r2", 6), c("e", "r3", 4)],
        },
        {
            name: "two spanning cells clamped by REACH_ROOM = 10",
            cells: [c("a", "r1", 6, "r3"), c("b", "r1", 6, "r3"), c("d", "r2", 4), c("e", "r3", 4)],
        },
        {
            name: "overlapping runs reaching row 3",
            cells: [c("a", "r1", 4, "r2"), c("b", "r1", 8), c("d", "r2", 4, "r3"), c("e", "r2", 4), c("f", "r3", 8)],
        },
        {
            name: "12-col cell with row below (cannot reach)",
            cells: [c("wide", "r1", 12), c("below", "r2", 6)],
        },
        {
            name: "invalid, backwards, and self through ignored",
            cells: [c("a", "r1", 4, "r1"), c("b", "r2", 4, "r1"), c("d", "r3", 4, "missing")],
        },
        {
            name: "row whose only cells span further",
            cells: [c("a", "r1", 4, "r3"), c("b", "r1", 4, "r2"), c("d", "r2", 4), c("e", "r3", 6)],
        },
        {
            name: "second spanning cell at exact REACH_ROOM boundary (6 + 4 = 10)",
            cells: [c("a", "r1", 6, "r2"), c("b", "r1", 4, "r2"), c("d", "r2", 2)],
        },
    ];

    test("e3-ui inspectorSelection (reach, reachMost, most) matches east-ui-components model.ts (reachOf, heldReach, heldSpan) on every cell", () => {
        for (const tc of cases) {
            const tiles = toTiles(tc.cells);
            const rowKeys = [...new Set(tc.cells.map((cell) => cell.row))];
            const rowIndex = new Map(rowKeys.map((k, i) => [k, i]));
            const tsReach = reachOf(tiles);

            for (const cell of tc.cells) {
                const selected = east.inspectorSelection([], sources, [...tc.cells], some(cell.key));
                expect(selected.type, `${tc.name} / ${cell.key}`).toBe("some");
                if (selected.type !== "some") continue;
                const own = rowIndex.get(cell.row)!;
                const expectedReach = (tsReach.get(cell.key) ?? own) - own + 1;
                const expectedReachMost = heldReach(tiles, cell.key, rowKeys.length - 1) - own + 1;
                const expectedMost = heldSpan(tiles, cell.key, 12);

                expect(
                    {
                        reach: Number(selected.value.layout.reach),
                        reachMost: Number(selected.value.layout.reachMost),
                        most: Number(selected.value.layout.most),
                    },
                    `${tc.name} / ${cell.key}`,
                ).toEqual({
                    reach: expectedReach,
                    reachMost: expectedReachMost,
                    most: expectedMost,
                });
            }
        }
    });
});
