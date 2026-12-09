/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A combo chart's Series well and SeriesMenu (#1873): placing a field as a
 * series pill, switching mark (and showing only the style fields that mark
 * reads), marking a band with no High field and clearing the mark once High
 * is picked (keeping High across mark changes), switching Axis and In legend,
 * editing colour swatches, dash, width, curve, opacity and size (refusing
 * out-of-range numbers), splitting a series by a closed-set variant or a plain
 * text field (whose top values load lazily from the source summary), editing a
 * split value's style with "As the series" inheritance, and verifying every
 * edit is one gesture Undo takes back and Save writes in one patch.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { East, NullType, some, variant } from "@elaraai/east";
import { Reactive, State, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Record, Studio, StudioKeyType } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/studio/studio";
import { act, settle } from "../e3-web-mount.test-utils.js";
import {
    ASKED, PAGES, commits, components, h, inspector, pageAt, placed, press, readRecord, select, withEntry, type Key,
} from "./builder.test-utils.js";

describe("<Studio.Builder> — combo series well & SeriesMenu (#1873)", () => {
    const COMBO_KEY: Key = { project: "ops", page: "h-combo" };
    const vis = Studio.visual;

    const initialCombo = vis.of("orders", vis.combo({
        x: vis.group("ordered_at", { bucket: "month" }),
        series: [vis.series(vis.sum("revenue"), { mark: "line" })],
    }));

    const statusCombo = vis.of("status_orders", vis.combo({
        x: vis.group("region"),
        series: [vis.series(vis.sum("revenue"), { mark: "line" })],
    }));

    const COMBO_PAGE = pageAt(COMBO_KEY, {
        title: "Combo",
        cells: [
            placed("c-combo", "r1", 6n, initialCombo),
            placed("c-status", "r1", 6n, statusCombo),
        ],
        filters: [],
    });

    const comboBuilder = {
        fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const listed = $.let(components);
            const record = $.let(Record.bind(ex.studioPages, ["patch"]));
            const orders = $.let(Data.bind(ex.studioOrders));
            const status = $.let(Data.bind(ex.studioOrderStatus));
            const asked = $.let(State.bind([StudioKeyType], ASKED, { project: "", page: "" }));
            const heard = $.const(East.function([StudioKeyType], NullType, ($2, key) => { $2(asked.write(key)); }));
            return Studio.Builder({
                pages: record, components: listed, project: "ops", page: COMBO_KEY, onOpen: heard,
                sources: {
                    orders: Studio.source(orders, { name: "Orders", icon: "receipt", fields: ex.orderFields, range: "ordered_at" }),
                    status_orders: Studio.source(status, {
                        name: "Order status", icon: "receipt",
                        fields: {
                            ordered_at: { label: "Ordered" },
                            region: { label: "Region" },
                            status: { label: "Status" },
                            carrier: { label: "Carrier" },
                            revenue: { label: "Revenue" },
                        },
                    }),
                },
            });
        }))),
    };

    async function mountCombo() {
        await h.patch(ex.studioPages, withEntry(COMBO_KEY, COMBO_PAGE)(PAGES));
        const was = await commits();
        return { ...(await h.mount(comboBuilder, { storageKey: "studio-builder" })), was };
    }

    async function savedComboView(cellKey: string) {
        const stored = (await readRecord()).get(COMBO_KEY)!;
        if (stored.kind.type !== "page") throw new Error("expected a page");
        const cell = stored.draft.cells.find((c) => c.key === cellKey)!;
        if (cell.content.type !== "visual" || cell.content.value.view.type !== "chart" || cell.content.value.view.value.type !== "combo") {
            throw new Error("expected a combo chart");
        }
        return cell.content.value.view.value.value;
    }

    const well = (c: HTMLElement, field: string) => inspector(c).querySelector<HTMLElement>(`[data-well="${field}"]`)!;
    const pills = (c: HTMLElement) => [...well(c, "series").querySelectorAll<HTMLElement>("[data-well-pill]")];
    const pressOn = async (el: Element) => {
        await act(async () => { fireEvent.click(el); });
        await settle();
    };
    const styleFields = (scope: HTMLElement) => [...scope.querySelectorAll<HTMLElement>("[data-field]")].map((el) => el.getAttribute("data-field"));

    test("edits mark, band high, axis, legend and style fields — marking a band without High, filtering style fields by mark, and undoing each gesture in one step", async () => {
        const { container, was } = await mountCombo();
        await select(container, "c-combo");

        // Series pill shows value name and mark chip on one line when there is no note.
        const pill0 = () => pills(container)[0]!;
        expect([
            pill0().hasAttribute("data-pill-stacked"),
            pill0().querySelector("[data-pill-name]")?.textContent,
            pill0().querySelector("[data-pill-chip]")?.textContent,
            pill0().querySelector("[data-pill-meta]")?.textContent,
        ]).toEqual([false, "Revenue", "Line", undefined]);

        // Open its SeriesMenu.
        await pressOn(pill0().querySelector("[data-pill-open]")!);
        const menu = () => document.querySelector<HTMLElement>("[data-pill-menu=value]")!;
        const seriesStyle = () => menu().querySelector<HTMLElement>('[data-series-style-form="series"]')!;

        // Line shows colour, dash, width, curve, opacity.
        expect(styleFields(seriesStyle())).toEqual(["color", "dash", "width", "curve", "opacity"]);

        // Switch to Column: only colour is shown.
        await pressOn(within(menu().querySelector<HTMLElement>('[data-seg-strip="mark"]')!).getByRole("button", { name: "Column" }));
        expect(styleFields(seriesStyle())).toEqual(["color"]);
        expect(pill0().querySelector("[data-pill-chip]")?.textContent).toBe("Column");

        // Switch to Points: colour, size, opacity.
        await pressOn(within(menu().querySelector<HTMLElement>('[data-seg-strip="mark"]')!).getByRole("button", { name: "Points" }));
        expect(styleFields(seriesStyle())).toEqual(["color", "size", "opacity"]);

        // Switch to Band: colour, fill, curve; pill is marked as missing High and well shows alert.
        await pressOn(within(menu().querySelector<HTMLElement>('[data-seg-strip="mark"]')!).getByRole("button", { name: "Band" }));
        expect(styleFields(seriesStyle())).toEqual(["color", "fill", "curve"]);
        expect([
            pill0().hasAttribute("data-pill-stacked"),
            pill0().hasAttribute("data-missing"),
            pill0().hasAttribute("data-needs-high"),
            pill0().querySelector("[data-pill-meta]")?.textContent,
            well(container, "series").querySelector("[data-well-needs-high]")?.textContent,
        ]).toEqual([true, true, true, "needs high", "Revenue is a band with no High field — pick one in its menu."]);

        // Pick High = Units: clears the mark and well alert.
        await pressOn(menu().querySelector("[data-series-high]")!);
        await pressOn(screen.getByRole("option", { name: "Units" }));
        expect([
            pill0().hasAttribute("data-pill-stacked"),
            pill0().hasAttribute("data-missing"),
            pill0().hasAttribute("data-needs-high"),
            well(container, "series").querySelector("[data-well-needs-high]"),
        ]).toEqual([false, false, false, null]);

        // Switch to Line (keeping High stored behind the scenes), set Right axis, In legend off, colour series.3, dash dashed, width 3.
        await pressOn(within(menu().querySelector<HTMLElement>('[data-seg-strip="mark"]')!).getByRole("button", { name: "Line" }));
        await pressOn(within(menu().querySelector<HTMLElement>('[data-seg-strip="axis"]')!).getByRole("button", { name: "Right" }));
        await pressOn(within(menu().querySelector<HTMLElement>('[data-series-field="legend"]')!).getByRole("checkbox", { name: "In legend" }));
        await pressOn(seriesStyle().querySelector('[data-swatch="series.3"]')!);
        await pressOn(within(seriesStyle().querySelector<HTMLElement>('[data-seg-strip="dash"]')!).getByRole("button", { name: "Dashed" }));

        // Click Set on optional Width, verify out-of-range refusal, then set 3.
        const user = userEvent.setup();
        await pressOn(within(seriesStyle().querySelector<HTMLElement>('[data-field="width"]')!).getByRole("button", { name: "Set" }));
        const widthInput = () => within(seriesStyle().querySelector<HTMLElement>('[data-field="width"]')!).getByRole("spinbutton") as HTMLInputElement;
        await user.clear(widthInput());
        await user.type(widthInput(), "99{Enter}");
        await settle();
        expect(seriesStyle().querySelector('[data-field="width"]')!.textContent).toContain("Width is between 0.5 and 12");

        await user.clear(widthInput());
        await user.type(widthInput(), "3{Enter}");
        await settle();

        expect([pill0().hasAttribute("data-pill-stacked"), pill0().querySelector("[data-pill-meta]")?.textContent]).toEqual([true, "right · dashed"]);

        // Undo takes back width=3, then Set width=0.5, then dash=dashed — each in ONE step; Redo brings them back.
        await press("Undo");
        await press("Undo");
        await press("Undo");
        expect(pill0().querySelector("[data-pill-meta]")?.textContent).toBe("right");
        await press("Redo");
        await press("Redo");
        await press("Redo");
        expect([pill0().hasAttribute("data-pill-stacked"), pill0().querySelector("[data-pill-meta]")?.textContent]).toEqual([true, "right · dashed"]);

        await press("Save");
        expect(await commits()).toEqual(["patch", ...was]);
        const saved = await savedComboView("c-combo");
        expect(saved.series).toHaveLength(1);
        const s = saved.series[0]!;
        expect([s.mark.type, s.right, s.legend, s.style.color, s.style.dash, s.style.width]).toEqual([
            "line", true, false, some("series.3"), some(variant("dashed", null)), some(3),
        ]);
        // High chosen while it was a band was preserved across the mark switch.
        expect(s.high).toEqual(some(vis.sum("units")));
    });

    test("keeps a band's High value in sync when its aggregate changes", async () => {
        const { container } = await mountCombo();
        await select(container, "c-combo");
        const pill0 = () => pills(container)[0]!;
        await pressOn(pill0().querySelector("[data-pill-open]")!);
        const menu = () => document.querySelector<HTMLElement>("[data-pill-menu=value]")!;
        await pressOn(within(menu().querySelector<HTMLElement>('[data-seg-strip="mark"]')!).getByRole("button", { name: "Band" }));
        await pressOn(menu().querySelector("[data-series-high]")!);
        await pressOn(screen.getByRole("option", { name: "Units" }));
        // Switch the series' aggregate from Sum to Average; High must update to Average too.
        await pressOn(menu().querySelector<HTMLElement>('[data-aggregate="mean"]')!);
        await press("Save");
        const saved = await savedComboView("c-combo");
        expect(saved.series[0]!.value).toEqual(vis.mean("revenue"));
        expect(saved.series[0]!.high).toEqual(some(vis.mean("units")));
    });

    test("splits a series by a closed-set variant (offering every case) and by a text field (lazily from the source summary), editing per-value styles with inheritance and Undo", async () => {
        const { container, was } = await mountCombo();
        await select(container, "c-status");

        const pill0 = () => pills(container)[0]!;
        await pressOn(pill0().querySelector("[data-pill-open]")!);
        const menu = () => document.querySelector<HTMLElement>("[data-pill-menu=value]")!;

        // Split by closed-set variant Status.
        await pressOn(menu().querySelector("[data-series-split]")!);
        await pressOn(screen.getByRole("option", { name: "Status" }));
        expect(pill0().querySelector("[data-pill-meta]")?.textContent).toBe("split by Status");

        // Value style picker offers all three closed-set cases immediately in East's canonical order.
        await pressOn(menu().querySelector("[data-series-split-value]")!);
        const opts = screen.getAllByRole("option").map((el) => el.textContent);
        expect(opts).toEqual(["open", "returned", "shipped"]);
        await pressOn(screen.getByRole("option", { name: "shipped" }));

        const valueStyle = () => menu().querySelector<HTMLElement>('[data-series-style-form="value"]')!;
        // Colour strip starts on "As the series".
        expect(valueStyle().querySelector('[data-swatch="auto"]')?.textContent).toBe("As the series");
        expect(valueStyle().querySelector('[data-swatch="auto"]')?.getAttribute("data-state")).toBe("on");

        // Give "shipped" colour series.5; Undo reverts it; Redo restores it; Save persists it.
        await pressOn(valueStyle().querySelector('[data-swatch="series.5"]')!);
        expect(valueStyle().querySelector('[data-swatch="series.5"]')?.getAttribute("data-state")).toBe("on");
        await press("Undo");
        expect(valueStyle().querySelector('[data-swatch="auto"]')?.getAttribute("data-state")).toBe("on");
        await press("Redo");
        expect(valueStyle().querySelector('[data-swatch="series.5"]')?.getAttribute("data-state")).toBe("on");

        await press("Save");
        expect(await commits()).toEqual(["patch", ...was]);
        const saved = await savedComboView("c-status");
        const split = saved.series[0]!.split;
        expect(split.type).toBe("some");
        if (split.type === "some") {
            expect(split.value.field).toBe("status");
            expect(split.value.styles.get("shipped")?.color).toEqual(some("series.5"));
        }

        // Clearing colour back to "As the series" removes the empty entry from split.styles.
        await pressOn(valueStyle().querySelector('[data-swatch="auto"]')!);
        await press("Save");
        const cleared = await savedComboView("c-status");
        expect(cleared.series[0]!.split.type === "some" ? cleared.series[0]!.split.value.styles.size : -1).toBe(0);

        // Plain text field (Region): values load lazily from the source summary.
        await pressOn(menu().querySelector("[data-series-split]")!);
        await pressOn(screen.getByRole("option", { name: "Region" }));
        await waitFor(async () => {
            await pressOn(menu().querySelector("[data-series-split-value]")!);
            const regionOpts = screen.queryAllByRole("option").map((el) => el.textContent);
            if (regionOpts.includes("North")) return;
            await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }); });
            throw new Error("summary not loaded yet");
        });
        expect(screen.getAllByRole("option").map((el) => el.textContent)).toEqual(expect.arrayContaining(["North", "South", "West"]));
    });
});
