/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The Schematic's conflicts example, on e3 itself: a rack moved here, then
 * Someone else saves — every rack half a metre to the right — is one conflict
 * to choose, named by the rack, the rack wearing the ring until it is chosen.
 * A link that two people lead elsewhere says each item it leads to by its name.
 */

import { expect, test } from "vitest";
import { act, fireEvent, waitFor, within } from "@testing-library/react";
import { IntegerType, SortedMap, StringType, compareFor, some, variant } from "@elaraai/east";
import * as ex from "@elaraai/e3-ui/examples/schematic/schematic";
import { conflictCards, e3Harness, settle, slot } from "../e3-web-mount.test-utils.js";
import { at, card, fitted, layOutCanvas, tap } from "./schematic.test-utils.js";
import "./index.js";

const h = e3Harness({ "schematic/schematic": ex }, { main: "data-schematic-canvas" });

// jsdom lays nothing out: the canvas is given the box a page would give it, and the hall's extent fits it.
const canvasLayout = layOutCanvas();
const CAM = fitted(18, 12);

/** The racks' cards where the hall draws them, 3.2 m wide and 60 px tall. */
const RACKS: readonly (readonly [key: string, x: number, y: number])[] = [["A01", 2.4, 2.9], ["A02", 6.0, 2.9], ["A03", 9.6, 2.9], ["B01", 2.4, 8.6], ["B02", 6.0, 8.6]];

function hits(container: HTMLElement) {
    const found = RACKS.flatMap(([key, x, y]) => {
        const el = card(container, "racks", key);
        if (el === null) return [];
        const { clientX, clientY } = at(CAM, x, y);
        return [[el, clientX, clientY, (3.2 * CAM.ppu) / 2, 30] as const];
    });
    canvasLayout.hits((px, py) => found.find(([, x, y, hw, hh]) => Math.abs(px - x) <= hw && Math.abs(py - y) <= hh)?.[0] ?? null);
}

/** A pointer event on the canvas at a world point. */
function pointer(canvas: Element, type: "pointerDown" | "pointerMove" | "pointerUp", x: number, y: number) {
    fireEvent[type](canvas, { pointerId: 1, pointerType: "mouse", button: 0, buttons: type === "pointerUp" ? 0 : 1, ...at(CAM, x, y) });
}

/** The example, rack A03 moved here to a place, then every rack half a metre to the right by someone else's save: the conflicts it leaves. */
async function movedByBoth(x: number, y: number) {
    const { container } = await h.mount(ex.schematicConflicts);
    await settle();
    await waitFor(() => expect(card(container, "racks", "A03")).not.toBeNull());
    hits(container);
    const canvas = container.querySelector<HTMLElement>("[data-schematic-canvas]")!;
    fireEvent.pointerEnter(canvas);
    await act(async () => { fireEvent.click(within(slot(container, "toolbar")).getByRole("radio", { name: "Move" })); });
    await act(async () => {
        pointer(canvas, "pointerDown", 9.6, 2.9);
        pointer(canvas, "pointerMove", x, y);
        pointer(canvas, "pointerUp", x, y);
    });
    await settle();
    await act(async () => { fireEvent.click(within(container).getByRole("button", { name: "Someone else saves" })); });
    await settle();
    return { container, conflicts: await conflictCards(container) };
}

test("a rack moved up the hall here and sideways by someone else is one conflict, of its whole place: each side says both, and theirs taken leaves nothing of mine", async () => {
    const { container, conflicts: [conflict, ...more] } = await movedByBoth(9.6, 8.6);
    expect([conflict!.item, conflict!.yours, conflict!.theirs, more]).toEqual(
        ["A03", "Yours, 9.60 m · Y: 8.60 m", "Theirs, 10.10 m · Y: 2.90 m, Changed since you started editing · was 9.60 m · Y: 2.90 m", []]);
    await act(async () => { fireEvent.click(conflict!.radio("source")); });
    await settle();
    expect(slot(container, "toolbar").textContent).not.toContain("1 change");
});

test("a rack moved sideways here, then Someone else saves, is one conflict named by the rack, each side's x in metres, the rack wearing the ring until it is chosen", async () => {
    // A03 into the open floor to its right, clear of every other rack, whose cards a collision would fold away: theirs and
    // the move here differ.
    const { container, conflicts: [conflict, ...more] } = await movedByBoth(13.0, 2.9);
    expect(more).toEqual([]);
    expect(conflict!.item).toBe("A03");
    // Each side's x as Details writes it: to the centimetre, in the hall's metres.
    expect([conflict!.yours, conflict!.theirs]).toEqual(["Yours, 13.00 m", "Theirs, 10.10 m, Changed since you started editing · was 9.60 m"]);
    expect(card(container, "racks", "A03")!.hasAttribute("data-conflict")).toBe(true);
    await act(async () => { fireEvent.click(conflict!.radio("source")); });
    await settle();
    expect(card(container, "racks", "A03")!.hasAttribute("data-conflict")).toBe(false);
});

/** A drawing of an extent, its link that runs over a point led to another item in the inspector, by the item's words there. */
async function ledTo(example: Parameters<typeof h.mount>[0], [width, height]: readonly [number, number], [x, y]: readonly [number, number], item: RegExp, before: () => Promise<void>) {
    const { container } = await h.mount(example);
    await before();
    const canvas = container.querySelector<HTMLElement>("[data-schematic-canvas]")!;
    canvasLayout.hits(() => canvas);
    fireEvent.pointerEnter(canvas);
    await tap(canvas, fitted(width, height), x, y);
    const trigger = slot(container, "end").querySelector<HTMLElement>('[data-inspector-fields="ends"] [data-field="to"] [data-scope=select][data-part=trigger]')!;
    await act(async () => { fireEvent.click(trigger); });
    await act(async () => { fireEvent.click(within(document.getElementById(trigger.getAttribute("aria-controls")!)!).getByRole("option", { name: item })); });
    await settle();
    return container;
}
/** What the one card says of where the link leads: here, by the other session and as it was. */
const leads = async (container: HTMLElement) => {
    const [conflict, ...more] = await conflictCards(container);
    expect([document.querySelector("[data-conflict-label]")!.textContent, more]).toEqual(["To", []]);
    return [conflict!.yours, conflict!.theirs!.replace(", Changed since you started editing", "")];
};

test("a duct led to another oven here and to a third by another session says each oven by its name, and one the floor does not hold by its number", async () => {
    const ovens = await h.read(ex.schematicBakeryOvens), ducts = await h.read(ex.schematicBakeryDucts), one = { w: 3, h: 2, y: 9 };
    const container = await ledTo(ex.schematicBakehouse, [20, 12], [8, 3], /^Rack oven/, () =>
        h.patch(ex.schematicBakeryOvens, new SortedMap([...ovens, [3n, { ...one, name: "Rack oven", x: 4 }], [4n, { ...one, name: "Gas oven", x: 12 }]], compareFor(IntegerType))));
    for (const [to, theirs] of [[4n, "Gas oven"], [9n, "9"]] as const) {
        await h.patch(ex.schematicBakeryDucts, new SortedMap([...ducts, [1n, { from: 1n, to }]], compareFor(IntegerType)));
        expect(await leads(container)).toEqual(["Yours, Rack oven", `Theirs, ${theirs} · was Convection oven`]);
    }
});

test("a run led to a frame here, and by another session to the rack that has the same key, says each by its own kind's name", async () => {
    const racks = await h.read(ex.schematicRacks), runs = await h.read(ex.schematicFibre);
    const container = await ledTo(ex.schematicDataCentre, [28, 14], [9.6, 6], /^MMR-1 · Network frame/, () =>
        h.patch(ex.schematicRacks, new SortedMap([...racks, ["MMR-1", { ...racks.get("A05")!, name: "Spare rack", x: some(23.2), y: some(12.6) }]], compareFor(StringType))));
    await h.patch(ex.schematicFibre, new SortedMap([...runs, ["u3", { ...runs.get("u3")!, to: variant("rack", "MMR-1") }]], compareFor(StringType)));
    expect(await leads(container)).toEqual(["Yours, MMR-1", "Theirs, Spare rack · was ODF-1"]);
});
