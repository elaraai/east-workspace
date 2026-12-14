/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A combo chart's Series well and its series settings (#1873), open in place
 * under the pill (#1961): placing a field as a series pill, switching mark
 * (and showing only the style fields that mark reads), marking a band with no
 * High field and clearing the mark once High is picked (keeping High across
 * mark changes), switching Axis and In legend, editing colour swatches, dash,
 * width, curve, opacity and size (refusing out-of-range numbers), splitting a
 * series by a closed-set variant or a plain text field (whose top values load
 * lazily from the source summary), editing a split value's style in its row
 * with "As the series" inheritance, and verifying every edit is one gesture
 * Undo takes back and Save writes in one patch. Then the area itself: under
 * its pill with no popover, in order, its headings closed and saying what is
 * set; one open at a time; Esc; and the area kept across an edit, its Undo and
 * a move, closed by its × and by another visual selected.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { East, NullType, some, variant } from "@elaraai/east";
import { Reactive, State, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Record, Studio, StudioKeyType } from "@elaraai/e3-ui/internal";
import * as ex from "@elaraai/e3-ui/examples/studio/studio";
import { act, retypeNumber, settle } from "../e3-web-mount.test-utils.js";
import {
    ASKED, PAGES, commits, components, h, inspector, pageAt, placed, press, readRecord, select, withEntry, share, FULL, CONTENT, type Key,
} from "./builder.test-utils.js";

describe("<Studio.Builder> — combo series well & series settings (#1873, #1961)", () => {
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
        cells: Studio.across([
            placed("c-combo", initialCombo, share(50), FULL),
            placed("c-status", statusCombo, share(50), FULL),
        ], { height: CONTENT }),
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
    /** The open series area, under its pill. */
    const area = () => document.querySelector<HTMLElement>("[data-series-area]")!;
    /** A heading of the open area — `style` or `value` — and its button. */
    const heading = (section: string) => area().querySelector<HTMLElement>(`[data-series-section="${section}"] > button`)!;
    /** A split value's row in the open area, and its heading. */
    const splitRow = (value: string) => area().querySelector<HTMLElement>(`[data-series-split-row="${value}"]`)!;
    const splitRows = () => [...area().querySelectorAll<HTMLElement>("[data-series-split-row]")].map((row) => row.getAttribute("data-series-split-row"));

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

        // Open its settings, under it, and its Style heading.
        await pressOn(pill0().querySelector("[data-pill-open]")!);
        const menu = area;
        await pressOn(heading("style"));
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
        ]).toEqual([true, true, true, "needs high", "Revenue is a band with no High field — open it to pick one."]);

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
        const menu = area;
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
        const menu = area;

        // Split by closed-set variant Status.
        await pressOn(menu().querySelector("[data-series-split]")!);
        await pressOn(screen.getByRole("option", { name: "Status" }));
        expect(pill0().querySelector("[data-pill-meta]")?.textContent).toBe("split by Status");

        // Its values are rows under Split by: all three closed-set cases at once, in East's canonical order, none open.
        expect([splitRows(), menu().querySelector('[data-series-style-form="value"]')]).toEqual([["open", "returned", "shipped"], null]);
        await pressOn(splitRow("shipped").querySelector("button")!);

        const valueStyle = () => splitRow("shipped").querySelector<HTMLElement>('[data-series-style-form="value"]')!;
        // Colour strip starts on "As the series".
        expect(valueStyle().querySelector('[data-swatch="auto"]')?.textContent).toBe("As the series");
        expect(valueStyle().querySelector('[data-swatch="auto"]')?.getAttribute("data-state")).toBe("on");

        // Give "shipped" colour series.5 — styled, its row first, still open, saying so; Undo reverts it; Redo restores it; Save persists it.
        await pressOn(valueStyle().querySelector('[data-swatch="series.5"]')!);
        expect(valueStyle().querySelector('[data-swatch="series.5"]')?.getAttribute("data-state")).toBe("on");
        expect([splitRows(), splitRow("shipped").querySelector(":scope > button")?.textContent]).toEqual([["shipped", "open", "returned"], "shipped · series 5"]);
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

        // Plain text field (Region): values load lazily from the source summary, as rows; three, so nothing more to find.
        await pressOn(menu().querySelector("[data-series-split]")!);
        await pressOn(screen.getByRole("option", { name: "Region" }));
        await waitFor(() => expect(splitRows()).toEqual(expect.arrayContaining(["North", "South", "West"])));
        expect(menu().querySelector("[data-series-split-more]")).toBeNull();
    });

    test("opens under its pill, in the pane — no popover — in order: aggregate, draw as, axis, in legend, split by, then Style and Goal and format, closed, each saying what is set", async () => {
        const { container } = await mountCombo();
        await select(container, "c-combo");
        const pill0 = () => pills(container)[0]!;
        const opener = () => pill0().querySelector<HTMLElement>("[data-pill-open]")!;
        expect([opener().getAttribute("aria-expanded"), document.querySelector("[data-pill-area]")]).toEqual(["false", null]);
        await pressOn(opener());
        // Under its pill, in its well's item, in the pane: nothing of a popover anywhere.
        expect([
            area().previousElementSibling === pill0(), well(container, "series").contains(area()), area().getAttribute("data-pill-area"),
            area().getAttribute("role"), area().getAttribute("aria-label"), opener().getAttribute("aria-expanded"), opener().getAttribute("aria-controls") === area().id,
            pill0().hasAttribute("data-open"), document.querySelector("[data-slice-edit-body]"),
        ]).toEqual([true, true, "series", "group", "Revenue settings", "true", true, true, null]);
        const order = [...area().querySelectorAll<HTMLElement>('[role=radiogroup][aria-label=Aggregate], [data-series-field]:not([data-series-field="split-values"]), [data-series-section]')]
            .map((el) => el.getAttribute("data-series-field") ?? el.getAttribute("data-series-section") ?? "aggregate");
        expect(order).toEqual(["aggregate", "mark", "axis", "legend", "split", "style", "value"]);
        // Both headings closed as it opens, saying their names alone while nothing is set.
        expect([heading("style").getAttribute("aria-expanded"), heading("value").getAttribute("aria-expanded"), area().querySelector("[data-fold-body]")])
            .toEqual(["false", "false", null]);
        expect([heading("style").textContent, heading("value").textContent]).toEqual(["Style", "Goal and format"]);

        // Dashed and 2 px under Style; closed, it says them.
        await pressOn(heading("style"));
        const styleForm = () => area().querySelector<HTMLElement>('[data-series-style-form="series"]')!;
        await pressOn(within(styleForm().querySelector<HTMLElement>('[data-seg-strip="dash"]')!).getByRole("button", { name: "Dashed" }));
        await pressOn(within(styleForm().querySelector<HTMLElement>('[data-field="width"]')!).getByRole("button", { name: "Set" }));
        const user = userEvent.setup();
        const width = () => within(styleForm().querySelector<HTMLElement>('[data-field="width"]')!).getByRole("spinbutton") as HTMLInputElement;
        await user.clear(width());
        await user.type(width(), "2{Enter}");
        await settle();
        await pressOn(heading("style"));
        expect([heading("style").getAttribute("aria-expanded"), heading("style").textContent]).toEqual(["false", "Style · dashed, 2 px"]);

        // A goal of 450,000 against a year ago under Goal and format; closed, it says them.
        await pressOn(heading("value"));
        const goal = () => area().querySelector<HTMLElement>('[data-series-section="value"] [data-field="goal"]')!;
        await pressOn(within(goal()).getByRole("button", { name: "Set" }));
        const goalInput = () => within(goal()).getByRole("spinbutton") as HTMLInputElement;
        await retypeNumber(goalInput(), "450000");
        await pressOn(within(area().querySelector<HTMLElement>('[data-series-section="value"]')!).getByRole("button", { name: "Yr ago" }));
        await pressOn(heading("value"));
        expect(heading("value").textContent).toBe("Goal and format · goal 450K, year ago");

        // Closed and opened again, its headings are closed.
        await pressOn(opener());
        expect([document.querySelector("[data-pill-area]"), opener().getAttribute("aria-expanded"), pill0().hasAttribute("data-open")]).toEqual([null, "false", false]);
        await pressOn(opener());
        expect([heading("style").getAttribute("aria-expanded"), heading("style").textContent]).toEqual(["false", "Style · dashed, 2 px"]);
    });

    test("one pill's settings are open at a time, whatever its well: another pill's opened closes them", async () => {
        const { container } = await mountCombo();
        await select(container, "c-combo");
        const xPill = () => well(container, "x").querySelector<HTMLElement>("[data-well-pill]")!;
        await pressOn(pills(container)[0]!.querySelector("[data-pill-open]")!);
        expect([...document.querySelectorAll("[data-pill-area]")].map((el) => el.getAttribute("data-pill-area"))).toEqual(["series"]);
        await pressOn(xPill().querySelector("[data-pill-open]")!);
        expect([...document.querySelectorAll("[data-pill-area]")].map((el) => el.getAttribute("data-pill-area"))).toEqual(["group"]);
        expect([well(container, "x").contains(document.querySelector("[data-pill-area]")), document.querySelector("[data-series-area]"), document.querySelector("[data-slice-edit-body]")])
            .toEqual([true, null, null]);
        await pressOn(pills(container)[0]!.querySelector("[data-pill-open]")!);
        expect([...document.querySelectorAll("[data-pill-area]")].map((el) => el.getAttribute("data-pill-area"))).toEqual(["series"]);
    });

    test("Esc in them closes them and gives the pill the keyboard; a pick open in them takes Esc first, and they stay", async () => {
        const { container } = await mountCombo();
        await select(container, "c-combo");
        const opener = () => pills(container)[0]!.querySelector<HTMLElement>("[data-pill-open]")!;
        await pressOn(opener());
        // Split by's pick open: Esc closes the pick alone.
        await pressOn(area().querySelector("[data-series-split]")!);
        expect(screen.getAllByRole("option").length).toBeGreaterThan(0);
        await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }); });
        await settle();
        expect([screen.queryAllByRole("option"), area() !== null]).toEqual([[], true]);
        // Esc on a control in them: closed, the pill's button focused.
        const right = within(area().querySelector<HTMLElement>('[data-seg-strip="axis"]')!).getByRole("button", { name: "Right" });
        await act(async () => { right.focus(); fireEvent.keyDown(right, { key: "Escape" }); });
        await settle();
        expect([document.querySelector("[data-pill-area]"), document.activeElement === opener(), opener().getAttribute("aria-expanded")]).toEqual([null, true, "false"]);
    });

    test("Esc on the pill's own row — its button, or its remove a Tab on — closes them too, the button keeping the keyboard", async () => {
        const { container } = await mountCombo();
        await select(container, "c-combo");
        const opener = () => pills(container)[0]!.querySelector<HTMLElement>("[data-pill-open]")!;
        const remove = () => pills(container)[0]!.querySelector<HTMLElement>("[data-pill-remove]")!;
        const names = () => pills(container).map((pill) => pill.querySelector("[data-pill-name]")?.textContent);
        for (const from of [opener, remove]) {
            await pressOn(opener());
            expect(area()).not.toBeNull();
            await act(async () => { from().focus(); fireEvent.keyDown(from(), { key: "Escape" }); });
            await settle();
            expect([document.querySelector("[data-pill-area]"), document.activeElement === opener(), opener().getAttribute("aria-expanded"), names()]).toEqual([null, true, "false", ["Revenue"]]);
        }
        // Closed, Esc on its row does nothing of its own.
        const before = names();
        await act(async () => { fireEvent.keyDown(opener(), { key: "Escape" }); });
        expect([document.querySelector("[data-pill-area]"), names()]).toEqual([null, before]);
    });

    test("their split values are rows: one styled Dashed says so in its row, one gesture Undo takes back", async () => {
        const { container } = await mountCombo();
        await select(container, "c-status");
        await pressOn(pills(container)[0]!.querySelector("[data-pill-open]")!);
        await pressOn(area().querySelector("[data-series-split]")!);
        await pressOn(screen.getByRole("option", { name: "Status" }));
        expect([splitRows(), [...area().querySelectorAll("[data-series-split-row] > button")].map((b) => b.textContent)])
            .toEqual([["open", "returned", "shipped"], ["open", "returned", "shipped"]]);
        // One row open at a time.
        await pressOn(splitRow("open").querySelector("button")!);
        await pressOn(splitRow("returned").querySelector("button")!);
        expect([...area().querySelectorAll("[data-series-split-row] > button")].map((b) => b.getAttribute("aria-expanded"))).toEqual(["false", "true", "false"]);
        // Returned's dash, Dashed: styled, its row first and still open, saying so.
        const dash = splitRow("returned").querySelector<HTMLElement>('[data-field="dash"]')!;
        expect(within(dash).getAllByRole("radio").map((radio) => radio.closest("label")?.textContent)).toEqual(["As the series", "Solid", "Dashed", "Dotted"]);
        await pressOn(within(dash).getByRole("radio", { name: "Dashed" }));
        expect([splitRows(), splitRow("returned").querySelector(":scope > button")!.textContent, splitRow("returned").querySelector(":scope > button")!.getAttribute("aria-expanded")])
            .toEqual([["returned", "open", "shipped"], "returned · dashed", "true"]);
        await press("Undo");
        expect([splitRows(), splitRow("returned").querySelector(":scope > button")!.textContent]).toEqual([["open", "returned", "shipped"], "returned"]);
    });

    test("past six values, Find a value offers the rest: the one picked listed after them, open", async () => {
        const { container } = await mountCombo();
        await select(container, "c-combo");
        await pressOn(pills(container)[0]!.querySelector("[data-pill-open]")!);
        await pressOn(area().querySelector("[data-series-split]")!);
        await pressOn(screen.getByRole("option", { name: "Customer" }));
        await waitFor(() => expect(area().querySelector("[data-series-split-more]")).not.toBeNull());
        const shown = splitRows();
        expect(shown).toHaveLength(6);
        await pressOn(area().querySelector("[data-series-split-more]")!);
        const offered = screen.getAllByRole("option").map((o) => o.textContent ?? "");
        expect(offered.length > 0 && offered.every((name) => !shown.includes(name))).toBe(true);
        await pressOn(screen.getByRole("option", { name: offered[0]! }));
        expect([splitRows(), splitRow(offered[0]!).querySelector(":scope > button")!.getAttribute("aria-expanded")]).toEqual([[...shown, offered[0]], "true"]);
    });

    test("they stay open through an edit and its Undo, and go with their pill as ⌥↓ moves it; its × and another visual selected close them", async () => {
        const { container } = await mountCombo();
        await select(container, "c-combo");
        await pressOn(well(container, "series").querySelector("[data-well-add]")!);
        await pressOn(screen.getByRole("option", { name: /Units/ }));
        const names = () => pills(container).map((pill) => pill.querySelector("[data-pill-name]")?.textContent);
        const openOf = () => pills(container).map((pill) => pill.hasAttribute("data-open"));
        expect(names()).toEqual(["Revenue", "Units"]);
        await pressOn(pills(container)[0]!.querySelector("[data-pill-open]")!);
        await pressOn(heading("style"));
        // An edit, then its Undo: still open, its heading as left.
        await pressOn(within(area().querySelector<HTMLElement>('[data-seg-strip="axis"]')!).getByRole("button", { name: "Right" }));
        expect([openOf(), heading("style").getAttribute("aria-expanded")]).toEqual([[true, false], "true"]);
        await press("Undo");
        expect([openOf(), area().getAttribute("aria-label"), heading("style").getAttribute("aria-expanded")]).toEqual([[true, false], "Revenue settings", "true"]);
        // ⌥↓ takes it with its pill.
        const grip = (at: number) => pills(container)[at]!.querySelector<HTMLElement>("[data-pill-grip]")!;
        await act(async () => { grip(0).focus(); fireEvent.keyDown(grip(0), { key: "ArrowDown", altKey: true }); });
        await settle();
        expect([names(), openOf(), area().previousElementSibling === pills(container)[1]]).toEqual([["Units", "Revenue"], [false, true], true]);
        // Its ×: gone with it.
        await pressOn(within(well(container, "series")).getByRole("button", { name: "Remove Revenue from Series" }));
        expect([names(), document.querySelector("[data-pill-area]")]).toEqual([["Units"], null]);
        // Another visual selected: closed.
        await pressOn(pills(container)[0]!.querySelector("[data-pill-open]")!);
        expect(area().getAttribute("aria-label")).toBe("Units settings");
        await select(container, "c-status");
        expect(document.querySelector("[data-pill-area]")).toBeNull();
        await select(container, "c-combo");
        expect(document.querySelector("[data-pill-area]")).toBeNull();
    });
});
