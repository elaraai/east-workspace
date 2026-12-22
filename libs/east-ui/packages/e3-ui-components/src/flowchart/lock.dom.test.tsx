/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * The lock on a Flowchart's rows (east-workspace#2063), over composite records
 * of states and transitions on e3 itself: a state loads write is marked locked and
 * takes no gesture, each saying why; and an edit of one's own state that would
 * change a transition loads write — its key built from the field, the
 * transition naming it — is refused under the field and in the footer, with
 * the reason.
 */

import { describe, expect, test } from "vitest";
import { fireEvent } from "@testing-library/react";
import { DictType, East, StringType, StructType, VariantType, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import e3 from "@elaraai/e3";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Flowchart, Record } from "@elaraai/e3-ui/internal";
import { act, e3Harness, settle, slot, type Example } from "../e3-web-mount.test-utils.js";
import { LEFT_ONE, LOADED_REASON, heldLocked, type Whose } from "../shared/lock.test-utils.js";
import "./index.js";

const State = StructType({ code: StringType, label: StringType });
const States = DictType(StringType, State);
const StateKey = VariantType({ erp: StringType, own: StringType });
const Edge = StructType({ from: StateKey, to: StateKey });
const Edges = DictType(StringType, Edge);
const CodedEdge = StructType({ from: StringType, to: StringType });
const CodedEdges = DictType(StringType, CodedEdge);

const stateFeed = e3.input("flow_lock_states_feed", States, variant("value", new Map([["L", { code: "L", label: "Loaded step" }]])));
const edgeFeed = e3.input("flow_lock_edges_feed", Edges, variant("value", new Map()));
const codedFeed = e3.input("flow_lock_coded_feed", CodedEdges, variant("value", new Map([["E1", { from: "s1", to: "s2" }]])));

const states = e3.recordComposite("flow_lock_states", State, {
    sources: (source) => ({ erp: source.loadDiff(StringType, stateFeed, East.function([States], States, (_$, rows) => rows)), own: source.mutations(StringType) }),
    initial: { own: new Map([["O", { code: "O", label: "Own step" }]]) },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
const edges = e3.recordComposite("flow_lock_edges", Edge, {
    sources: (source) => ({ erp: source.loadDiff(StringType, edgeFeed, East.function([Edges], Edges, (_$, rows) => rows)), own: source.mutations(StringType) }),
    initial: { own: new Map<string, ValueTypeOf<typeof Edge>>() },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
/** States of one source, each keyed by its code, and transitions loads write between two of them. */
const codedStates = e3.record("flow_lock_coded_states", States, {
    initial: new Map([["s1", { code: "s1", label: "First" }], ["s2", { code: "s2", label: "Second" }], ["s3", { code: "s3", label: "Third" }]]),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
const codedEdges = e3.recordComposite("flow_lock_coded_edges", CodedEdge, {
    sources: (source) => ({ erp: source.loadDiff(StringType, codedFeed, East.function([CodedEdges], CodedEdges, (_$, rows) => rows)), own: source.mutations(StringType) }),
    initial: { own: new Map() },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const h = e3Harness({ "flowchart/lock": { stateFeed, edgeFeed, codedFeed, states, edges, codedStates, codedEdges } }, { measure: false });

const surface: Example = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const stateRows = $.let(Record.bind(states));
        const edgeRows = $.let(Record.bind(edges));
        return Flowchart({
            name: "lock", inspector: true,
            states: Flowchart.states(stateRows, { label: "label" }),
            transitions: Flowchart.transitions(edgeRows, { from: "from", to: "to" }),
        });
    }))),
};
const coded: Example = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const stateRows = $.let(Record.bind(codedStates));
        const edgeRows = $.let(Record.bind(codedEdges));
        return Flowchart({
            name: "lock-coded", inspector: true,
            states: Flowchart.states(stateRows, { label: "label", rowKey: (row) => row.code }),
            transitions: Flowchart.transitions(edgeRows, { from: "from", to: "to" }),
        });
    }))),
};

/** States of one source, the app's own rule locking the second and giving no reason. */
const ruled: Example = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const stateRows = $.let(Record.bind(codedStates));
        return Flowchart({
            name: "lock-ruled", inspector: true,
            states: Flowchart.states(stateRows, { label: "label", locked: (row) => East.equal(row.code, "s2").ifElse((_$2) => some(""), (_$2) => none) }),
        });
    }))),
};

const LABEL: { readonly [W in Whose]: string } = { loaded: "Loaded step", own: "Own step" };
/** A state on the canvas, by its label. */
const stateOf = (c: HTMLElement, label: string) => [...c.querySelectorAll<HTMLElement>("[data-flowchart-node]")].find((node) => node.textContent?.includes(label))!;
async function select(c: HTMLElement, label: string) {
    await act(async () => { fireEvent.click(stateOf(c, label)); });
    await settle();
}
/** The inspector's input holding a value. */
const inputOf = (c: HTMLElement, value: string) => [...slot(c, "end").querySelectorAll<HTMLInputElement>("input")].find((input) => input.value === value);
async function type(input: HTMLInputElement, value: string) {
    await act(async () => { input.focus(); fireEvent.change(input, { target: { value } }); fireEvent.blur(input); });
    await settle();
}

describe("a Flowchart's states of a source loads write", () => {
    test("say they are locked and take no gesture, each saying why; one's own take every one", async () => {
        const { container: c } = await h.mount(surface, { storageKey: "flowchart-lock" });
        await settle();
        await heldLocked({
            container: c, mark: (whose) => stateOf(c, LABEL[whose]),
            gestures: {
                edit: async (whose) => {
                    await select(c, LABEL[whose]);
                    const label = inputOf(c, LABEL[whose]);
                    if (label === undefined || label.readOnly) return slot(c, "end").textContent ?? "";
                    await type(label, "Renamed");
                    return "";
                },
                delete: async (whose) => {
                    await select(c, LABEL[whose]);
                    await act(async () => { fireEvent.keyDown(stateOf(c, LABEL[whose]), { key: "Delete" }); });
                    await settle();
                    return slot(c, "footer").textContent ?? "";
                },
            },
        });
    });

    for (const from of ["canvas", "inspector"] as const) test(`a Delete of several from the ${from} says how many it left and why`, async () => {
        const { container: c } = await h.mount(surface, { storageKey: `flowchart-lock-bulk-${from}` });
        await settle();
        await select(c, LABEL.loaded);
        await act(async () => { fireEvent.click(stateOf(c, LABEL.own), { shiftKey: true }); });
        await settle();
        await act(async () => {
            if (from === "canvas") fireEvent.keyDown(stateOf(c, LABEL.own), { key: "Delete" });
            else fireEvent.click(slot(c, "end").querySelector('[data-inspector-action="delete"]')!);
        });
        await settle();
        expect([stateOf(c, LABEL.loaded) !== undefined, stateOf(c, LABEL.own)]).toEqual([true, undefined]);
        expect(slot(c, "footer").textContent).toContain(LEFT_ONE);
    });

    test("one the app's own rule locks with no reason says it is locked as the pointer rests on it, in the words every builder says it in", async () => {
        const { container: c } = await h.mount(ruled, { storageKey: "flowchart-lock-ruled" });
        await settle();
        const said = (label: string) => [stateOf(c, label).hasAttribute("data-locked"), stateOf(c, label).getAttribute("title")];
        expect([said("Second"), said("First")]).toEqual([[true, "Locked"], [false, null]]);
    });

    test("an edit of one's own that a transition loads write must follow is refused under its field and in the footer, saying why", async () => {
        const { container: c } = await h.mount(coded, { storageKey: "flowchart-lock-coded" });
        await settle();
        // The third step is named by no transition: its code is its key, and moves.
        await select(c, "Third");
        await type(inputOf(c, "s3")!, "s9");
        expect(inputOf(c, "s9")).toBeDefined();
        await select(c, "First");
        await type(inputOf(c, "s1")!, "s8");
        expect([inputOf(c, "s8"), inputOf(c, "s1") !== undefined]).toEqual([undefined, true]);
        expect(slot(c, "footer").textContent).toContain(`First → Second is locked: ${LOADED_REASON}`);
        expect(slot(c, "end").textContent).toContain(LOADED_REASON);
    });
});
