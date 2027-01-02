/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 * @vitest-environment jsdom
 */

import { afterEach, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChakraProvider } from "@chakra-ui/react";
import { DateTimeType, IntegerType, decodeBeast2For, encodeBeast2For, none, printFor, some, variant, type ValueTypeOf } from "@elaraai/east";
import { RecordSliceConfigType, RecordSliceStateType, recordChoiceWhere, type RecordSliceBindType, type RecordSliceFieldType, type RecordSliceChoiceType } from "@elaraai/east-ui/internal";
import { system } from "../../theme/index.js";
import { getStore, initializeStore, trackKey } from "../../platform/state-runtime.js";
import { UIStore } from "../../platform/state-store.js";
import { RecordSliceFieldEditor, RecordSliceSummary, useRecordSliceToolbarItems } from "./index.js";
import { RecordSliceBrush } from "./brush.js";
import { SliceRangeEditor } from "../range/editor.js";

// Ark's positioner and keyboard list scrolling need browser layout APIs.
class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
globalThis.ResizeObserver ??= ResizeObserverStub;
Element.prototype.scrollIntoView ??= () => {};
(globalThis as unknown as { CSS?: { escape?: (value: string) => string } }).CSS ??= {};
(globalThis as unknown as { CSS: { escape?: (value: string) => string } }).CSS.escape ??= value => value.replace(/[^a-zA-Z0-9_-]/g, character => `\\${character}`);

type Bind = ValueTypeOf<RecordSliceBindType>;
type Field = ValueTypeOf<RecordSliceFieldType>;
const field = (overrides: Partial<Field>): Field => ({ fieldId: "status", label: "Status", kind: "string", optional: false, multiple: true, set: false,
    values: [{ value: '"Ready"', label: "Ready" }, { value: '"Done"', label: "Done" }], format: none, ...overrides });

// Presentation tests use decoded wire values and a tracked async boundary.
// Query planning/count correctness has its own real-index contract tests.
function fixture(fields: Field[]) {
    initializeStore(new UIStore());
    const config = decodeBeast2For(RecordSliceConfigType)(encodeBeast2For(RecordSliceConfigType)({
        fields, indexes: fields.map(f => ({ name: f.fieldId, fields: [f.fieldId], sets: new Set(f.set ? [f.fieldId] : []), structured: false, interval: none, area: none, series: none, summary: none, entries: false })),
        range: fields.some(f => f.kind === "datetime" || f.kind === "float" || f.kind === "integer")
            ? some(fields.find(f => f.kind === "datetime" || f.kind === "float" || f.kind === "integer")!.fieldId)
            : none,
        search: fields.filter(f => f.kind === "string").map(f => f.fieldId), presets: [], scope: new Map(),
    }));
    const key = "record.controls";
    const encode = encodeBeast2For(RecordSliceStateType);
    const decode = decodeBeast2For(RecordSliceStateType);
    getStore().write(key, encode({ where: new Map(), preset: none, resolution: none }));
    let revision = 0n;
    const pulse = () => getStore().write("network", encodeBeast2For(IntegerType)(++revision));
    const read = () => { trackKey(key); return decode(getStore().read(key)!); };
    const write = (state: ValueTypeOf<RecordSliceStateType>) => { getStore().write(key, encode(state)); return null; };
    const choose = (id: string, choice: ValueTypeOf<RecordSliceChoiceType> | undefined) => {
        const where = recordChoiceWhere(config, read().where, id, choice);
        if (where === null) throw new Error("Choose a preceding field");
        return write({ ...read(), where, preset: none });
    };
    const count = vi.fn<Bind["count"]>(() => { trackKey("network"); return some(7n); });
    const domain = vi.fn<Bind["domain"]>(() => { trackKey("network"); return none; });
    const suggest = vi.fn<Bind["suggest"]>(() => { trackKey("network"); return none; });
    const slice: Bind = { key, config, sourceId: "record", read, write,
        choose: (id, values) => choose(id, values.length === 0 ? undefined : variant("values", values)),
        range: vi.fn((id, from, to) => choose(id, variant("range", { from, to }))), prefix: (id, value) => choose(id, variant("prefix", value)),
        clear: id => choose(id, undefined), clearAll: () => write({ ...read(), where: new Map(), preset: none }),
        count, countWhere: count, total: () => some(20n), domain, ends: () => none, firstValues: () => none, suggest,
        values: id => { const chosen = read().where.get(id); return config.fields.find(f => f.fieldId === id)!.values.map(value => {
            try { return { ...value, selected: chosen?.type === "values" && chosen.value.includes(value.value), count: count(), error: none }; }
            catch { return { ...value, selected: false, count: none, error: some("offline") }; }
        }); },
        replaces: () => [], togglePreset: () => null, setResolution: resolution => write({ ...read(), resolution }),
        retry: vi.fn(() => { pulse(); return null; }), readEntry: () => some(none), contains: () => some(false), containsRow: () => some(false),
    };
    const show = (id = fields[0]!.fieldId) => render(<ChakraProvider value={system}>
        <RecordSliceFieldEditor slice={slice} field={config.fields.find(f => f.fieldId === id)!} />
    </ChakraProvider>);
    return { slice, count, domain, suggest, pulse, show };
}
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

test("folded narrowing has one heading per field and one keyboard-accessible editor at a time", async () => {
    const f = fixture([field({}), field({ fieldId: "due", label: "Due", kind: "datetime", values: [] })]);
    function Rail() { return <>{useRecordSliceToolbarItems(f.slice)[0]!.forms.at(-1)}</>; }
    render(<ChakraProvider value={system}><Rail /></ChakraProvider>);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^Filters:/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByText("Status")).toHaveLength(1);
    const status = within(dialog).getByRole("button", { name: "Status" });
    await user.click(status);
    expect(dialog.querySelectorAll('[data-record-slice-editor]')).toHaveLength(1);
    expect(within(dialog).getAllByText("Status")).toHaveLength(1);
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(dialog.querySelector('[data-record-slice-editor="status"]')).toBeNull());
    expect(dialog.querySelectorAll('[data-record-slice-editor]')).toHaveLength(1);
    expect(dialog.querySelector('[data-record-slice-editor="due"]')).not.toBeNull();
    expect(f.slice.read().where.size).toBe(0);
    expect(f.slice.range).not.toHaveBeenCalled();
});

test("known choices distinguish pending, zero and failure; Retry and external state update both editors and summary", async () => {
    const f = fixture([field({})]);
    f.count.mockImplementation(() => { trackKey("network"); return none; });
    f.show();
    render(<ChakraProvider value={system}><RecordSliceSummary slice={f.slice} /></ChakraProvider>);
    expect(screen.getAllByLabelText("Count loading")).toHaveLength(3);
    f.count.mockImplementation(() => { trackKey("network"); return some(0n); });
    act(f.pulse);
    expect(screen.getByRole("button", { name: "Ready 0" })).toBeTruthy();
    expect(screen.queryByLabelText("Count loading")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ready 0" }));
    expect(f.slice.read().where.get("status")).toEqual(variant("values", ['"Ready"']));
    f.count.mockImplementation(() => { trackKey("network"); throw new Error("offline"); });
    act(f.pulse);
    expect(screen.getAllByRole("alert")).toHaveLength(3);
    f.count.mockImplementation(() => { trackKey("network"); return some(7n); });
    fireEvent.click(screen.getAllByRole("button", { name: "Retry" })[0]!);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    act(() => { f.slice.choose("status", ['"Done"']); });
    expect(screen.getByRole("button", { name: "Done 7" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Ready 7" }).getAttribute("aria-pressed")).toBe("false");
});

test("optional Boolean, enum and Set choices retain typed identities and explain replacement before applying", () => {
    for (const item of [
        field({ kind: "boolean", optional: true, values: [{ value: ".none", label: "Unset" }, { value: ".some true", label: "Yes" }] }),
        field({ kind: "enum", values: [{ value: ".ready", label: "Ready" }, { value: ".done", label: "Done" }] }),
        field({ fieldId: "skills", label: "Skills", set: true, multiple: false }),
    ]) {
        const f = fixture([item, field({ fieldId: "team", label: "Team" })]);
        act(() => { f.slice.choose("team", ['"Ready"']); });
        f.show();
        expect(screen.getAllByText("Replaces Team: Ready").length).toBeGreaterThan(0);
        fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${item.values[0]!.label}`) }));
        expect(f.slice.read().where.get(item.fieldId)).toEqual(variant("values", [item.values[0]!.value]));
        expect(f.slice.read().where.has("team")).toBe(false);
        fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${item.values[1]!.label}`) }));
        expect(f.slice.read().where.get(item.fieldId)).toEqual(variant("values", item.set ? [item.values[1]!.value] : item.values.map(v => v.value)));
        cleanup();
    }
});

test("date presets wait for index bounds and include the last historical millisecond in a half-open window", () => {
    const f = fixture([field({ fieldId: "due", label: "Due", kind: "datetime", values: [] })]);
    const print = printFor(DateTimeType);
    f.show();
    expect((screen.getByRole("button", { name: "Today" }) as HTMLButtonElement).disabled).toBe(true);
    f.domain.mockImplementation(() => { trackKey("network"); return some({
        from: print(new Date("2020-09-30T00:00:00.000Z")), to: print(new Date("2020-10-03T00:00:00.000Z")),
    }); });
    act(f.pulse);
    fireEvent.click(screen.getByRole("button", { name: "Last day" }));
    expect(f.slice.range).toHaveBeenCalledWith("due", print(new Date("2020-10-03T00:00:00.000Z")), print(new Date("2020-10-03T00:00:00.001Z")));
    expect(screen.getByRole("button", { name: "Last day" }).getAttribute("aria-pressed")).toBe("true");
    render(<ChakraProvider value={system}><RecordSliceBrush slice={f.slice} /></ChakraProvider>);
    expect(document.querySelectorAll("[data-brush-track]")).toHaveLength(1);
    expect(document.querySelectorAll("[data-brush-bar]")).toHaveLength(0);
});

test("the brush holds a window past the records' dates whole: its track reaches the window, which draws where it stands (#1680's review)", () => {
    const f = fixture([field({ fieldId: "due", label: "Due", kind: "datetime", values: [] })]);
    const print = printFor(DateTimeType);
    // The records' dates: 30 September to 3 October.
    f.domain.mockImplementation(() => { trackKey("network"); return some({
        from: print(new Date("2020-09-30T00:00:00.000Z")), to: print(new Date("2020-10-03T00:00:00.000Z")),
    }); });
    // A window of ten days a week past them: clamped to the records' dates, it had no place on the track and drew none.
    act(() => { f.slice.range("due", print(new Date("2020-10-10T00:00:00.000Z")), print(new Date("2020-10-20T00:00:00.000Z"))); });
    render(<ChakraProvider value={system}><RecordSliceBrush slice={f.slice} /></ChakraProvider>);
    const brush = document.querySelector("[data-record-slice-brush]")!;
    expect(brush.querySelector("[data-brush-window]")).not.toBeNull();
    // The track runs from the records' first date to the window's end, twenty days: the window its second half.
    expect([brush.querySelector("[data-brush-handle='lo']")!.getAttribute("aria-valuenow"), brush.querySelector("[data-brush-handle='hi']")!.getAttribute("aria-valuenow")])
        .toEqual(["50", "100"]);
});

test("record search debounces, hides stale suggestions, chooses exact values by keyboard and follows external clearing", async () => {
    const f = fixture([field({ fieldId: "name", label: "Name", values: [] })]);
    let failed = true;
    f.suggest.mockImplementation((_id, query) => { trackKey("network"); return some([{ value: '"Alice"', label: "Alice", count: failed ? none : some(2n), error: failed ? some("offline") : none, selected: false }].filter(v => v.label.startsWith(query))); });
    f.show();
    expect(screen.getByRole("alert").textContent).toContain("Could not load suggestion counts");
    failed = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(screen.queryByRole("alert")).toBeNull();
    const user = userEvent.setup();
    const input = screen.getByRole("combobox");
    await user.click(input);
    await user.type(input, "Al");
    expect(input.getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByRole("option", { name: /^Alice/ })).toBeNull();
    await waitFor(() => expect(input.getAttribute("aria-busy")).toBe("false"));
    expect(f.suggest.mock.calls.map(call => call[1])).not.toContain("A");
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(f.slice.read().where.get("name")).toEqual(variant("values", ['"Alice"'])));
    act(() => { f.slice.clear("name"); });
    await waitFor(() => expect((input as HTMLInputElement).value).toBe(""));
    await user.type(input, "Bob");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(f.slice.read().where.get("name")).toEqual(variant("prefix", "Bob")));
});

test("Unset leaves optional String search available, while Set search cannot commit a prefix", async () => {
    const optional = fixture([field({ optional: true, values: [{ value: ".none", label: "Unset" }] })]);
    optional.show();
    expect(screen.getByRole("combobox")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Unset/ }));
    expect(optional.slice.read().where.get("status")).toEqual(variant("values", [".none"]));
    // A search field has no Clear row (ruled 23 Nov 2026): Unset, chosen, clears by a second press, as every value does.
    expect(screen.queryByRole("button", { name: "Clear Status" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Unset/ }));
    expect(optional.slice.read().where.has("status")).toBe(false);
    cleanup();
    const member = fixture([field({ set: true, multiple: false, values: [] })]);
    member.show();
    const user = userEvent.setup();
    await user.type(screen.getByRole("combobox"), "Ac");
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("option", { name: /All starting/ })).toBeNull();
    expect(member.slice.read().where.size).toBe(0);
});

test("a Set field's search takes one value: it says so, and a second pick replaces the first", async () => {
    const f = fixture([field({ fieldId: "skills", label: "Skills", set: true, multiple: false, values: [] })]);
    f.suggest.mockImplementation((_id, query) => { trackKey("network"); return some([
        { value: '"First aid"', label: "First aid", count: some(4n), error: none, selected: false },
        { value: '"Forklift"', label: "Forklift", count: some(2n), error: none, selected: false },
    ].filter(v => v.label.startsWith(query))); });
    f.show();
    expect(screen.getByText("Includes one value")).toBeTruthy();
    const user = userEvent.setup();
    const input = screen.getByRole("combobox") as HTMLInputElement;
    await user.type(input, "Fi");
    // Each pick waits for its suggestion to be listed: the list is read after the typing settles.
    await user.click(await screen.findByRole("option", { name: /^First aid/ }));
    await waitFor(() => expect(f.slice.read().where.get("skills")).toEqual(variant("values", ['"First aid"'])));
    await waitFor(() => expect(input.value).toBe("First aid"));
    // The box typed over, the first value still chosen: the next pick stands alone. Its text is selected as a person
    // selects it, once the click that opens its list has settled: Zag puts the caret at the box's end a frame after the
    // list opens (`setInitialFocus`), which a selection made in that frame does not survive — on a busy runner the
    // frame came between the selection and the first key, and the keys were added to the end.
    await user.click(input);
    await act(async () => { await new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()); }); });
    await user.type(input, "Fo", { skipClick: true, initialSelectionStart: 0, initialSelectionEnd: input.value.length });
    const second = await screen.findByRole("option", { name: /^Forklift/ });
    expect(input.value).toBe("Fo");
    expect(f.slice.read().where.get("skills")).toEqual(variant("values", ['"First aid"']));
    await user.click(second);
    await waitFor(() => expect(f.slice.read().where.get("skills")).toEqual(variant("values", ['"Forklift"'])));
});

test("a search field clears from the × in its box, with no Clear row under it for its suggestions to open over (ruled 23 Nov 2026)", async () => {
    const f = fixture([field({ fieldId: "name", label: "Name", values: [] })]);
    f.suggest.mockImplementation((_id, query) => { trackKey("network"); return some([{ value: '"Alice"', label: "Alice", count: some(2n), error: none, selected: false }].filter(v => v.label.startsWith(query))); });
    f.show();
    const editor = document.querySelector('[data-record-slice-editor="name"]')!;
    expect(editor.querySelector("[data-slice-field-actions]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear Name" })).toBeNull();
    // Nothing chosen and nothing typed: nothing to clear.
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
    const user = userEvent.setup();
    const input = screen.getByRole("combobox") as HTMLInputElement;
    await user.type(input, "Al");
    await waitFor(() => expect(input.getAttribute("aria-busy")).toBe("false"));
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(f.slice.read().where.get("name")).toEqual(variant("values", ['"Alice"'])));
    // The value chosen stands in the box, and its × beside it, in the box's own control.
    const clear = screen.getByRole("button", { name: "Clear search" });
    expect(clear.closest('[data-part="control"]')).toBe(input.closest('[data-part="control"]'));
    await user.click(clear);
    await waitFor(() => expect(f.slice.read().where.has("name")).toBe(false));
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
    cleanup();
    // A field of known values keeps its Clear row.
    const known = fixture([field({})]);
    known.show();
    act(() => { known.slice.choose("status", ['"Ready"']); });
    fireEvent.click(screen.getByRole("button", { name: "Clear Status" }));
    expect(known.slice.read().where.has("status")).toBe(false);
});

test("a searched field lists its initial values before anything is typed, narrows them as text is typed, and toggles a clicked value", async () => {
    const all = [
        { value: '"Hall 01"', label: "Hall 01", count: some(12n) },
        { value: '"Hall 02"', label: "Hall 02", count: some(8n) },
        { value: '"Hall 23"', label: "Hall 23", count: some(5n) },
    ];
    const f = fixture([field({ fieldId: "hall", label: "Hall", values: [] })]);
    f.suggest.mockImplementation((_id, query) => {
        trackKey("network");
        const chosen = f.slice.read().where.get("hall");
        return some(all.filter(v => v.label.startsWith(query)).map(v => ({
            ...v, error: none, selected: chosen?.type === "values" && chosen.value.includes(v.value),
        })));
    });
    f.show();
    // Before anything is typed or clicked, the editor asks for an empty-prefix lookup and lists the first values with counts.
    expect(f.suggest).toHaveBeenCalledWith("hall", "");
    expect(screen.getByRole("button", { name: "Hall 01 12" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hall 02 8" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hall 23 5" })).toBeTruthy();
    // Typing narrows the listed values as soon as the debounced query settles.
    const user = userEvent.setup();
    const input = screen.getByRole("combobox") as HTMLInputElement;
    await user.type(input, "Hall 2");
    await waitFor(() => expect(input.getAttribute("aria-busy")).toBe("false"));
    expect(screen.queryByRole("button", { name: /^Hall 01/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Hall 23 5" })).toBeTruthy();
    // Clicking a listed value selects it, marks it pressed, and clicking it again clears the field back to the initial list.
    await user.click(screen.getByRole("button", { name: "Hall 23 5" }));
    expect(f.slice.read().where.get("hall")).toEqual(variant("values", ['"Hall 23"']));
    expect(screen.getByRole("button", { name: "Hall 23 5" }).getAttribute("aria-pressed")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Hall 23 5" }));
    expect(f.slice.read().where.has("hall")).toBe(false);
    await waitFor(() => expect(screen.getByRole("button", { name: "Hall 01 12" })).toBeTruthy());
});

test("RecordSliceBrush and numeric RecordSliceFieldEditor clamp track limits and range inputs to hard bounds (#1985)", async () => {
    const f = fixture([field({ fieldId: "hour", label: "Hour", kind: "float", values: [] })]);
    // Indexed domain extends beyond [0, 24] (-10..40) and active window is wider (-5..30).
    f.domain.mockImplementation(() => some({ from: "-10.0", to: "40.0" }));
    act(() => { f.slice.range("hour", "-5.0", "30.0"); });

    render(<ChakraProvider value={system}>
        <RecordSliceBrush slice={f.slice} bounds={{ min: 0, max: 24 }} />
        <RecordSliceFieldEditor slice={f.slice} field={f.slice.config.fields[0]!} bounds={{ min: 0, max: 24 }} />
    </ChakraProvider>);

    // Brush axis labels stay clamped to 0 and 24 despite the -10..40 domain and -5..30 window.
    const brush = document.querySelector("[data-record-slice-brush]")!;
    expect(brush).not.toBeNull();
    const axisSpans = [...brush.querySelectorAll("[aria-hidden='true'] span")].map(el => el.textContent);
    expect(axisSpans).toEqual(["0", "24"]);

    // Range editor disables Apply while values lie outside [0, 24] and enables it when in bounds.
    const fromInput = screen.getByLabelText("Hour from") as HTMLInputElement;
    const untilInput = screen.getByLabelText("Hour until") as HTMLInputElement;
    const applyBtn = screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement;
    expect(applyBtn.disabled).toBe(true);
    fireEvent.change(fromInput, { target: { value: "2" } });
    fireEvent.change(untilInput, { target: { value: "18" } });
    expect(applyBtn.disabled).toBe(false);
    fireEvent.click(applyBtn);
    expect(f.slice.range).toHaveBeenLastCalledWith("hour", "2.0", "18.0");
});

test("RecordSliceBrush and datetime RecordSliceFieldEditor clamp track limits, presets, and range inputs to hard UTC bounds (#1985)", async () => {
    const JUL1 = Date.UTC(2026, 6, 1);
    const AUG1 = Date.UTC(2026, 7, 1);
    const print = printFor(DateTimeType);
    const f = fixture([field({ fieldId: "at", label: "Date", kind: "datetime", values: [] })]);
    // Indexed domain extends beyond July 2026 (Jun 1 .. Sep 1) and active window is out of bounds (Jun 25 .. Aug 10).
    f.domain.mockImplementation(() => some({
        from: print(new Date("2026-06-01T00:00:00.000Z")),
        to: print(new Date("2026-09-01T00:00:00.000Z")),
    }));
    act(() => { f.slice.range("at", print(new Date("2026-06-25T00:00:00.000Z")), print(new Date("2026-08-10T00:00:00.000Z"))); });

    render(<ChakraProvider value={system}>
        <RecordSliceBrush slice={f.slice} bounds={{ min: JUL1, max: AUG1 }} />
        <RecordSliceFieldEditor slice={f.slice} field={f.slice.config.fields[0]!} bounds={{ min: JUL1, max: AUG1 }} />
    </ChakraProvider>);

    // Brush axis labels stay clamped to Jul 1 .. Jul 31 despite the Jun 1 .. Sep 1 domain.
    const brush = document.querySelector("[data-record-slice-brush]")!;
    expect(brush).not.toBeNull();
    const axisSpans = [...brush.querySelectorAll("[aria-hidden='true'] span")].map(el => el.textContent);
    expect(axisSpans).toEqual(["Jul 1", "Jul 31"]);

    // Out-of-bounds initial range disables Apply and shows the inclusive date bounds hint.
    const applyBtn = screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement;
    expect(applyBtn.disabled).toBe(true);
    expect(document.body.textContent).toContain("Jul 1, 2026 to Jul 31, 2026");

    // Clicking a date preset ("90d") clamps strictly inside [Jul 1, Aug 1).
    const last90 = screen.getByRole("button", { name: "90d" });
    fireEvent.click(last90);
    expect(f.slice.range).toHaveBeenLastCalledWith("at", print(new Date("2026-07-01T00:00:00.000Z")), print(new Date("2026-08-01T00:00:00.000Z")));
});

test("SliceRangeEditor day-mode exclusive datetime clamps upper day end to non-midnight bounds.max so Apply stays valid (#1985)", () => {
    const onApply = vi.fn();
    const bounds = { min: Date.UTC(2026, 6, 1), max: Date.UTC(2026, 6, 15, 12, 0) };
    render(<ChakraProvider value={system}>
        <SliceRangeEditor
            kind="datetime"
            exclusive
            label="Window"
            from="2026-07-01T00:00:00.000"
            to="2026-07-15T12:00:00.000"
            bounds={bounds}
            onApply={onApply}
        />
    </ChakraProvider>);

    // Toggling off "Include time" converts to day mode while clamping Jul 15's exclusive end to 2026-07-15T12:00:00.000.
    const includeTimeBtn = screen.getByRole("button", { name: "Include time" });
    expect(includeTimeBtn.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(includeTimeBtn);
    expect(includeTimeBtn.getAttribute("aria-pressed")).toBe("false");

    const applyBtn = screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement;
    expect(applyBtn.disabled).toBe(false);
    fireEvent.click(applyBtn);
    expect(onApply).toHaveBeenCalledWith("2026-07-01T00:00:00.000", "2026-07-15T12:00:00.000");
});
