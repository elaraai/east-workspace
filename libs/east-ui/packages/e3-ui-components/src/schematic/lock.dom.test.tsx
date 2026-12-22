/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The lock on a Schematic's items (east-workspace#2063), over a composite
 * record of racks on e3 itself: a rack loads write says why it is locked as
 * the pointer rests on it, stays selectable, and takes no gesture — its form,
 * a Move, a Delete — each saying why. At rest its card says which source it
 * came from, by its tag, and a Move or a Delete of it says why at the card
 * (east-workspace#2079), the keyboard left where it was; one only the app's
 * own rule locks has no tag. Read only, a loaded item says which source it came
 * from still, and refuses nothing. A key said of a rack or a run is the one
 * inside its source, as its own words.
 */

import { afterEach, describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { DictType, East, FloatType, StringType, StructType, VariantType, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { clearRefusedEdit } from "@elaraai/east-ui-components/internal";
import e3 from "@elaraai/e3";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Record, Schematic } from "@elaraai/e3-ui/internal";
import { act, e3Harness, settle, slot, type Example } from "../e3-web-mount.test-utils.js";
import { LEFT_ONE, LOADED, LOADED_REASON, heldLocked, refusedAt, type Whose } from "../shared/lock.test-utils.js";
import { at, cameraOf, fitted, layOutCanvas } from "./schematic.test-utils.js";
import "./index.js";

const Rack = StructType({ name: StringType, x: FloatType, y: FloatType, note: StringType, width: FloatType });
const Racks = DictType(StringType, Rack);
/** How wide a rack drawn at its own width is, in world units: 130 px at Fit, which holds its name and no tag after it. */
const FITTED = 130 / fitted(16, 8).ppu;
const PLACE: { readonly [W in Whose]: ValueTypeOf<typeof Rack> } = { loaded: { name: "Loaded rack", x: 4, y: 3, note: "Stock", width: FITTED }, own: { name: "Own rack", x: 12, y: 3, note: "Check", width: FITTED } };
const feed = e3.input("schematic_lock_feed", Racks, variant("value", new Map([["E", PLACE.loaded]])));
const racks = e3.recordComposite("schematic_lock_racks", Rack, {
    sources: (source) => ({ erp: source.loadDiff(StringType, feed, East.function([Racks], Racks, (_$, rows) => rows)), own: source.mutations(StringType) }),
    initial: { own: new Map([["O", PLACE.own]]) },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

/** Runs a load writes: one from one's own rack to a rack there is none of. */
const RackKey = VariantType({ erp: StringType, own: StringType });
const Run = StructType({ from: RackKey, to: RackKey });
const Runs = DictType(StringType, Run);
const runFeed = e3.input("schematic_lock_runs_feed", Runs, variant("value", new Map<string, ValueTypeOf<typeof Run>>([["L1", { from: variant("own", "O"), to: variant("own", "gone") }]])));
const runs = e3.recordComposite("schematic_lock_runs", Run, {
    sources: (source) => ({ erp: source.loadDiff(StringType, runFeed, East.function([Runs], Runs, (_$, rows) => rows)), own: source.mutations(StringType) }),
    initial: { own: new Map<string, ValueTypeOf<typeof Run>>() },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const h = e3Harness({ "schematic/lock": { feed, racks, runFeed, runs } }, { main: "data-schematic-canvas" });
const canvasLayout = layOutCanvas();

const surfaceOf = (readOnly: boolean): Example => ({ fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const rows = $.let(Record.bind(racks));
    return Schematic({
        id: "lock", extent: { width: 16, height: 8 }, inspector: true, readOnly,
        items: { racks: Schematic.items(rows, { name: "Rack", icon: "server", x: "x", y: "y", label: "name" }) },
    });
}))) });
const surface = surfaceOf(false);

/** Its racks at their own width, each its note on a second line. */
const boxed: Example = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const rows = $.let(Record.bind(racks));
    return Schematic({
        id: "lock-boxed", extent: { width: 16, height: 8 }, inspector: true,
        items: { racks: Schematic.items(rows, { name: "Rack", icon: "server", x: "x", y: "y", label: "name", sublabel: (row) => row.note, width: "width" }) },
    });
}))) };

/** Its racks, and the runs that join them. */
const joined: Example = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const rows = $.let(Record.bind(racks));
    const runRows = $.let(Record.bind(runs));
    return Schematic({
        id: "lock-joined", extent: { width: 16, height: 8 }, inspector: true,
        items: { racks: Schematic.items(rows, { name: "Rack", icon: "server", x: "x", y: "y", label: "name" }) },
        links: { runs: Schematic.links(runRows, { name: "Run", icon: "bolt", from: { field: "from", of: "racks" }, to: { field: "to", of: "racks" } }) },
    });
}))) };

/** Its own rack locked by the app's own rule. */
const ruled: Example = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const rows = $.let(Record.bind(racks));
    return Schematic({
        id: "lock-ruled", extent: { width: 16, height: 8 }, inspector: true,
        items: { racks: Schematic.items(rows, {
            name: "Rack", icon: "server", x: "x", y: "y", label: "name",
            locked: (row) => East.equal(row.note, PLACE.own.note).ifElse((_$2) => some("Being checked"), (_$2) => none),
        }) },
    });
}))) };

const rack = (c: HTMLElement, whose: Whose) => [...c.querySelectorAll<HTMLElement>("[data-card-key]")].find((el) => el.textContent?.includes(PLACE[whose].name))!;
const canvasOf = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-schematic-canvas]")!;
async function tool(c: HTMLElement, name: string) {
    await act(async () => { fireEvent.click(within(slot(c, "toolbar")).getByRole("radio", { name })); });
}
/** Presses a rack, and carries it by so many metres before letting go. */
async function carry(c: HTMLElement, whose: Whose, by: number, shiftKey = false) {
    const cam = cameraOf(c);
    const { x, y } = PLACE[whose];
    canvasLayout.hits(() => rack(c, whose));
    const pointer = (type: "pointerDown" | "pointerMove" | "pointerUp", to: number) => {
        fireEvent[type](canvasOf(c), { pointerId: 1, pointerType: "mouse", button: 0, buttons: type === "pointerUp" ? 0 : 1, shiftKey, ...at(cam, to, y) });
    };
    await act(async () => { pointer("pointerDown", x); if (by !== 0) pointer("pointerMove", x + by); pointer("pointerUp", x + by); });
    await settle();
}

// A refusal stands over the page: none is left for the next test.
afterEach(() => { clearRefusedEdit(); });

describe("a Schematic's items of a source loads write", () => {
    test("say they are locked and take no gesture, each saying why; one's own take every one", async () => {
        const { container: c } = await h.mount(surface, { storageKey: "schematic-lock" });
        await settle();
        await waitFor(() => { expect(rack(c, "own")).toBeDefined(); });
        fireEvent.pointerEnter(canvasOf(c));
        expect([rack(c, "loaded").title, rack(c, "own").title]).toEqual([LOADED_REASON, ""]);
        const select = async (whose: Whose) => { await tool(c, "Select"); await carry(c, whose, 0); };
        const said = () => slot(c, "footer").textContent ?? "";
        await heldLocked({
            container: c, mark: (whose) => rack(c, whose), attribute: "data-row-locked", atRow: ["move", "delete"],
            gestures: {
                edit: async (whose) => {
                    await select(whose);
                    const note = [...slot(c, "end").querySelectorAll<HTMLInputElement>("input")].find((input) => input.value === PLACE[whose].note);
                    if (note === undefined || note.readOnly || note.disabled) return slot(c, "end").textContent ?? "";
                    await act(async () => { note.focus(); fireEvent.change(note, { target: { value: "Checked" } }); fireEvent.blur(note); });
                    return "";
                },
                move: async (whose) => {
                    await tool(c, "Move");
                    await carry(c, whose, 1);
                    return said();
                },
                delete: async (whose) => {
                    await select(whose);
                    await act(async () => { fireEvent.keyDown(window, { key: "Delete" }); });
                    await settle();
                    return said();
                },
            },
        });
    });

    test("a Move of one holds the view as it holds the rack, so its reason stands beside it", async () => {
        const { container: c } = await h.mount(surface, { storageKey: "schematic-lock-held" });
        await settle();
        await waitFor(() => { expect(rack(c, "own")).toBeDefined(); });
        await tool(c, "Move");
        const was = cameraOf(c);
        await carry(c, "loaded", 1);
        expect([refusedAt(rack(c, "loaded")), cameraOf(c)]).toEqual([LOADED_REASON, was]);
        // A zoom moves the rack from under its reason, which goes; the rack keeps its mark at rest.
        await act(async () => { fireEvent.wheel(canvasOf(c), { deltaY: -100, clientX: 10, clientY: 10 }); });
        expect([refusedAt(rack(c, "loaded")), rack(c, "loaded").hasAttribute("data-edit-refused")]).toEqual([undefined, false]);
    });

    test("a refused Delete of one leaves it selected, and the keyboard where it was", async () => {
        const { container: c } = await h.mount(surface, { storageKey: "schematic-lock-keyboard" });
        await settle();
        await waitFor(() => { expect(rack(c, "own")).toBeDefined(); });
        await tool(c, "Select");
        await carry(c, "loaded", 0);
        await act(async () => { canvasOf(c).focus(); fireEvent.keyDown(canvasOf(c), { key: "Delete" }); });
        await settle();
        expect([refusedAt(rack(c, "loaded")), rack(c, "loaded").hasAttribute("data-selected"), document.activeElement === canvasOf(c)]).toEqual([LOADED_REASON, true, true]);
    });

    test("read only, one says which source it came from still, on its card and in its Details, and refuses nothing at it: no edit is made there", async () => {
        const { container: c } = await h.mount(surfaceOf(true), { storageKey: "schematic-lock-read-only" });
        await settle();
        await waitFor(() => { expect(rack(c, "own")).toBeDefined(); });
        const tag = (whose: Whose) => rack(c, whose).querySelector('[data-slot="sourceTag"]')?.textContent;
        expect([tag("loaded"), rack(c, "loaded").title, tag("own"), rack(c, "own").title]).toEqual([LOADED, LOADED_REASON, undefined, ""]);
        await carry(c, "loaded", 0);
        expect(slot(c, "end").querySelector("[data-inspector-locked]")?.textContent).toContain(LOADED_REASON);
        await act(async () => { canvasOf(c).focus(); fireEvent.keyDown(canvasOf(c), { key: "Delete" }); });
        await carry(c, "loaded", 1);
        expect(document.querySelector("[data-edit-refusal]")).toBeNull();
        await carry(c, "own", 0);
        expect(slot(c, "end").querySelector("[data-inspector-locked]")).toBeNull();
    });

    test("a card whose name leaves its tag no room draws it at the end of its second line; one's own none", async () => {
        const { container: c } = await h.mount(boxed, { storageKey: "schematic-lock-boxed" });
        await settle();
        await waitFor(() => { expect(rack(c, "own")).toBeDefined(); });
        const beside = (whose: Whose) => {
            const tag = rack(c, whose).querySelector('[data-slot="sourceTag"]');
            return tag === null ? undefined : [tag.parentElement?.textContent, tag.getAttribute("title")];
        };
        expect([beside("loaded"), beside("own")]).toEqual([[`${PLACE.loaded.note}${LOADED}`, LOADED_REASON], undefined]);
    });

    test("a rack there is none of, and a run a refused Delete names, are said by their keys inside their sources, in Issues, in Details and in the footer", async () => {
        const { container: c } = await h.mount(joined, { storageKey: "schematic-lock-joined" });
        await settle();
        await waitFor(() => { expect(rack(c, "own")).toBeDefined(); });
        await act(async () => { fireEvent.click(within(slot(c, "end")).getByRole("tab", { name: /Issues/ })); });
        const issue = slot(c, "end").querySelector<HTMLElement>("[data-inspector-issue]")!;
        expect(issue.textContent).toBe(`Run · ${PLACE.own.name} → goneNames Rack gone, which no rack holds`);
        await act(async () => { fireEvent.click(issue); });
        await settle();
        expect(slot(c, "end").querySelector("[data-inspector-title]")?.textContent).toBe(`${PLACE.own.name} → gone`);
        expect(slot(c, "end").textContent).not.toMatch(/\.(erp|own) "/);
        fireEvent.pointerEnter(canvasOf(c));
        await tool(c, "Select");
        await carry(c, "own", 0);
        await act(async () => { fireEvent.keyDown(window, { key: "Delete" }); });
        await settle();
        expect(slot(c, "footer").textContent).toContain(`${PLACE.own.name} isn't deleted: Run L1 names it, and is read only`);
    });

    test("one only the app's own rule locks draws no tag", async () => {
        const { container: c } = await h.mount(ruled, { storageKey: "schematic-lock-ruled" });
        await settle();
        await waitFor(() => { expect(rack(c, "own")).toBeDefined(); });
        const tag = (whose: Whose) => rack(c, whose).querySelector('[data-slot="sourceTag"]')?.textContent;
        expect([rack(c, "own").title, tag("own"), tag("loaded")]).toEqual(["Being checked", undefined, LOADED]);
    });

    test("a Delete of several says how many it left and why", async () => {
        const { container: c } = await h.mount(surface, { storageKey: "schematic-lock-bulk" });
        await settle();
        await waitFor(() => { expect(rack(c, "own")).toBeDefined(); });
        fireEvent.pointerEnter(canvasOf(c));
        await tool(c, "Select");
        await carry(c, "loaded", 0);
        await carry(c, "own", 0, true);
        await act(async () => { fireEvent.keyDown(window, { key: "Delete" }); });
        await settle();
        expect([rack(c, "loaded") !== undefined, rack(c, "own")]).toEqual([true, undefined]);
        expect(slot(c, "footer").textContent).toContain(LEFT_ONE);
    });
});
