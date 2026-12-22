/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The lock on a Schematic's items (east-workspace#2063), over a composite
 * record of racks on e3 itself: a rack loads write says why it is locked as
 * the pointer rests on it, stays selectable, and takes no gesture — its form,
 * a Move, a Delete — each saying why.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { DictType, East, FloatType, StringType, StructType, variant, type ValueTypeOf } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Record, Schematic } from "@elaraai/e3-ui/internal";
import { act, e3Harness, settle, slot, type Example } from "../e3-web-mount.test-utils.js";
import { LEFT_ONE, LOADED_REASON, heldLocked, type Whose } from "../shared/lock.test-utils.js";
import { at, cameraOf, layOutCanvas } from "./schematic.test-utils.js";
import "./index.js";

const Rack = StructType({ name: StringType, x: FloatType, y: FloatType, note: StringType });
const Racks = DictType(StringType, Rack);
const PLACE: { readonly [W in Whose]: ValueTypeOf<typeof Rack> } = { loaded: { name: "Loaded rack", x: 4, y: 3, note: "From stock" }, own: { name: "Own rack", x: 12, y: 3, note: "To check" } };
const feed = e3.input("schematic_lock_feed", Racks, variant("value", new Map([["E", PLACE.loaded]])));
const racks = e3.recordComposite("schematic_lock_racks", Rack, {
    sources: (source) => ({ erp: source.loadDiff(StringType, feed, East.function([Racks], Racks, (_$, rows) => rows)), own: source.mutations(StringType) }),
    initial: { own: new Map([["O", PLACE.own]]) },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const h = e3Harness({ "schematic/lock": { feed, racks } }, { main: "data-schematic-canvas" });
const canvasLayout = layOutCanvas();

const surface: Example = { fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
    const rows = $.let(Record.bind(racks));
    return Schematic({
        id: "lock", extent: { width: 16, height: 8 }, inspector: true,
        items: { racks: Schematic.items(rows, { name: "Rack", icon: "server", x: "x", y: "y", label: "name" }) },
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
            container: c, mark: (whose) => rack(c, whose), attribute: "data-row-locked",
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
