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
 * the reason. And what a loaded row draws at rest (east-workspace#2079): its
 * source's tag, on a state's card, on one drawing its details and at a lane's
 * head, and none on a row the app's own rule locks; and a drag or a Delete of
 * one says why where it was tried, the keyboard left where it was. Read only,
 * a loaded row says which source it came from still, and refuses nothing. And
 * the inspector and the footer name a row by its key inside its source, as its
 * card does, two that read the same told apart where one is chosen.
 */

import { afterEach, describe, expect, test } from "vitest";
import { fireEvent } from "@testing-library/react";
import { DictType, East, FloatType, SortedMap, StringType, StructType, VariantType, compareFor, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { clearRefusedEdit } from "@elaraai/east-ui-components/internal";
import e3 from "@elaraai/e3";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Data, Flowchart, Record } from "@elaraai/e3-ui/internal";
import { act, e3Harness, settle, slot, type Example } from "../e3-web-mount.test-utils.js";
import { LEFT_ONE, LOADED, LOADED_REASON, heldLocked, pressAndCarry, refusedAt, type Whose } from "../shared/lock.test-utils.js";
import "./index.js";

const State = StructType({ code: StringType, label: StringType });
const States = DictType(StringType, State);
const StateKey = VariantType({ erp: StringType, own: StringType });
const Lane = StructType({ label: StringType });
const Lanes = DictType(StringType, Lane);
const LaneKey = VariantType({ erp: StringType, own: StringType });
const LanedState = StructType({ label: StringType, lane: LaneKey });
const Evidence = StructType({ parcels: FloatType });
const Edge = StructType({ from: StateKey, to: StateKey });
const Edges = DictType(StringType, Edge);
const CodedEdge = StructType({ from: StringType, to: StringType });
const CodedEdges = DictType(StringType, CodedEdge);

const stateFeed = e3.input("flow_lock_states_feed", States, variant("value", new Map([["done", { code: "L", label: "Loaded step" }]])));
const laneFeed = e3.input("flow_lock_lanes_feed", Lanes, variant("value", new Map([["L", { label: "Feed" }]])));
const edgeFeed = e3.input("flow_lock_edges_feed", Edges, variant("value", new Map()));
const codedFeed = e3.input("flow_lock_coded_feed", CodedEdges, variant("value", new Map([["E1", { from: "s1", to: "s2" }]])));

const states = e3.recordComposite("flow_lock_states", State, {
    sources: (source) => ({ erp: source.loadDiff(StringType, stateFeed, East.function([States], States, (_$, rows) => rows)), own: source.mutations(StringType) }),
    initial: { own: new Map([["check", { code: "O", label: "Own step" }]]) },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
const edges = e3.recordComposite("flow_lock_edges", Edge, {
    sources: (source) => ({ erp: source.loadDiff(StringType, edgeFeed, East.function([Edges], Edges, (_$, rows) => rows)), own: source.mutations(StringType) }),
    initial: { own: new Map<string, ValueTypeOf<typeof Edge>>() },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
const lanes = e3.recordComposite("flow_lock_lanes", Lane, {
    sources: (source) => ({ erp: source.loadDiff(StringType, laneFeed, East.function([Lanes], Lanes, (_$, rows) => rows)), own: source.mutations(StringType) }),
    initial: { own: new Map([["O", { label: "Mine" }]]) },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
/** Transitions a load writes: one between the two states, and one to a state there is none of. */
const joinedFeed = e3.input("flow_lock_joined_feed", Edges, variant("value", new Map<string, ValueTypeOf<typeof Edge>>([
    ["J1", { from: variant("erp", "done"), to: variant("own", "check") }], ["J2", { from: variant("own", "check"), to: variant("own", "gone") }],
])));
const joined = e3.recordComposite("flow_lock_joined", Edge, {
    sources: (source) => ({ erp: source.loadDiff(StringType, joinedFeed, East.function([Edges], Edges, (_$, rows) => rows)), own: source.mutations(StringType) }),
    initial: { own: new Map<string, ValueTypeOf<typeof Edge>>([["J9", { from: variant("own", "check"), to: variant("erp", "done") }]]) },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
/** States with no label, two keyed alike in their own sources. */
const bareFeed = e3.input("flow_lock_bare_feed", States, variant("value", new Map([["done", { code: "L", label: "" }]])));
const bareStates = e3.recordComposite("flow_lock_bare_states", State, {
    sources: (source) => ({ erp: source.loadDiff(StringType, bareFeed, East.function([States], States, (_$, rows) => rows)), own: source.mutations(StringType) }),
    initial: { own: new Map([["check", { code: "O", label: "" }], ["done", { code: "D", label: "" }]]) },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
/** A state naming a lane there is none of, so it stands in No lane and a lane of one's own can go. */
const lanedStates = e3.record("flow_lock_laned_states", DictType(StringType, LanedState), {
    initial: new Map<string, ValueTypeOf<typeof LanedState>>([["S", { label: "Step", lane: variant("own", "gone") }]]), mutations: (mutation) => ({ patch: mutation.patch() }),
});
/** The states' evidence, which their cards draw. */
const evidence = e3.record("flow_lock_evidence", DictType(StateKey, Evidence), {
    initial: new SortedMap<ValueTypeOf<typeof StateKey>, ValueTypeOf<typeof Evidence>>([[variant("erp", "done"), { parcels: 12 }], [variant("own", "check"), { parcels: 7 }]], compareFor(StateKey)),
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

const h = e3Harness({ "flowchart/lock": { stateFeed, laneFeed, edgeFeed, codedFeed, states, lanes, lanedStates, evidence, edges, codedStates, codedEdges, joinedFeed, joined, bareFeed, bareStates } }, { measure: false });

const surfaceOf = (readOnly: boolean): Example => ({
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const stateRows = $.let(Record.bind(states));
        const edgeRows = $.let(Record.bind(edges));
        return Flowchart({
            name: "lock", inspector: true, readOnly,
            states: Flowchart.states(stateRows, { label: "label" }),
            transitions: Flowchart.transitions(edgeRows, { from: "from", to: "to" }),
        });
    }))),
});
const surface = surfaceOf(false);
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

/** States over the transitions that join them, their labels as they are or empty. */
const joinedOf = (rows: typeof states | typeof bareStates): Example => ({
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const stateRows = $.let(Record.bind(rows));
        const edgeRows = $.let(Record.bind(joined));
        return Flowchart({
            name: "lock-joined", inspector: true,
            states: Flowchart.states(stateRows, { label: "label" }),
            transitions: Flowchart.transitions(edgeRows, { from: "from", to: "to" }),
        });
    }))),
});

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

/** The states, their cards drawing their evidence. */
const detailed: Example = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const stateRows = $.let(Record.bind(states));
        const evidenceRows = $.let(Data.bind(evidence));
        return Flowchart({
            name: "lock-detailed", inspector: true,
            states: Flowchart.states(stateRows, {
                label: "label", details: Flowchart.details(evidenceRows, { details: [Flowchart.figure("parcels", { label: "Parcels" })] }),
            }),
        });
    }))),
};
/** The lanes, over a state that stands in none. */
const laned: Example = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const stateRows = $.let(Record.bind(lanedStates));
        const laneRows = $.let(Record.bind(lanes));
        return Flowchart({
            name: "lock-laned", inspector: true,
            states: Flowchart.states(stateRows, { label: "label", lane: "lane" }),
            lanes: Flowchart.lanes(laneRows, { label: "label" }),
        });
    }))),
};

const LABEL: { readonly [W in Whose]: string } = { loaded: "Loaded step", own: "Own step" };
/** A state on the canvas, by its label. */
const stateOf = (c: HTMLElement, label: string) => [...c.querySelectorAll<HTMLElement>("[data-flowchart-node]")].find((node) => node.textContent?.includes(label))!;
/** Clicks a state as a pointer does: a press, its release, and the click they make. */
async function select(c: HTMLElement, label: string) {
    await act(async () => {
        fireEvent.pointerDown(stateOf(c, label), { button: 0, pointerId: 1, pointerType: "mouse" });
        fireEvent.pointerUp(document, { pointerId: 1, pointerType: "mouse" });
        fireEvent.click(stateOf(c, label));
    });
    await settle();
}
/** The inspector's input holding a value. */
const inputOf = (c: HTMLElement, value: string) => [...slot(c, "end").querySelectorAll<HTMLInputElement>("input")].find((input) => input.value === value);
async function type(input: HTMLInputElement, value: string) {
    await act(async () => { input.focus(); fireEvent.change(input, { target: { value } }); fireEvent.blur(input); });
    await settle();
}

// A refusal stands over the page: none is left for the next test.
afterEach(() => { clearRefusedEdit(); });

describe("a Flowchart's states of a source loads write", () => {
    test("say they are locked and take no gesture, each saying why; one's own take every one", async () => {
        const { container: c } = await h.mount(surface, { storageKey: "flowchart-lock" });
        await settle();
        await heldLocked({
            container: c, mark: (whose) => stateOf(c, LABEL[whose]), drags: (whose) => stateOf(c, LABEL[whose]), atRow: ["delete"],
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

    test("a refused Delete of one leaves it selected, and the keyboard where it was", async () => {
        const { container: c } = await h.mount(surface, { storageKey: "flowchart-lock-keyboard" });
        await settle();
        await select(c, LABEL.loaded);
        const scroll = c.querySelector<HTMLElement>("[data-flowchart-scroll]")!;
        await act(async () => { scroll.focus(); fireEvent.keyDown(scroll, { key: "Delete" }); });
        await settle();
        expect([refusedAt(stateOf(c, LABEL.loaded)), stateOf(c, LABEL.loaded).hasAttribute("data-selected"), document.activeElement === scroll]).toEqual([LOADED_REASON, true, true]);
    });

    test("read only, one says which source it came from still, on its card and in its Details, and refuses nothing at it: no edit is made there", async () => {
        const { container: c } = await h.mount(surfaceOf(true), { storageKey: "flowchart-lock-read-only" });
        await settle();
        const tag = (whose: Whose) => stateOf(c, LABEL[whose]).querySelector('[data-slot="sourceTag"]')?.textContent;
        expect([tag("loaded"), stateOf(c, LABEL.loaded).title, tag("own"), stateOf(c, LABEL.own).title]).toEqual([LOADED, LOADED_REASON, undefined, ""]);
        await pressAndCarry(stateOf(c, LABEL.loaded));
        await select(c, LABEL.loaded);
        expect(slot(c, "end").querySelector("[data-inspector-locked]")?.textContent).toContain(LOADED_REASON);
        await act(async () => { fireEvent.keyDown(stateOf(c, LABEL.loaded), { key: "Delete" }); });
        await settle();
        expect(document.querySelector("[data-edit-refusal]")).toBeNull();
        await select(c, LABEL.own);
        expect(slot(c, "end").querySelector("[data-inspector-locked]")).toBeNull();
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
        // No load wrote it: it draws no tag.
        expect(c.querySelector('[data-slot="sourceTag"]')).toBeNull();
    });

    test("a card prints its key inside its source, on one line with the tag that names it, and the rename editor as its card; the row is keyed as ever", async () => {
        const { container: c } = await h.mount(surface, { storageKey: "flowchart-lock-code" });
        await settle();
        const line = (whose: Whose) => {
            const code = stateOf(c, LABEL[whose]).querySelector("[data-flowchart-code]");
            return [stateOf(c, LABEL[whose]).getAttribute("data-flowchart-node"), code?.textContent, code?.parentElement?.querySelector('[data-slot="sourceTag"]')?.textContent];
        };
        expect([line("loaded"), line("own")]).toEqual([['.erp "done"', "done", LOADED], ['.own "check"', "check", undefined]]);
        await act(async () => { fireEvent.doubleClick(stateOf(c, LABEL.own)); });
        expect(c.querySelector("[data-flowchart-stateeditor] [data-flowchart-key]")?.textContent).toBe("check");
    });

    test("a state whose card draws its details says which source it came from beside its name, one's own nothing", async () => {
        const { container: c } = await h.mount(detailed, { storageKey: "flowchart-lock-detailed" });
        await settle();
        const tags = (whose: Whose) => [...stateOf(c, LABEL[whose]).querySelectorAll('[data-card-head] [data-slot="sourceTag"]')].map((tag) => [tag.textContent, tag.getAttribute("title")]);
        expect([stateOf(c, LABEL.loaded).hasAttribute("data-details"), tags("loaded"), tags("own")]).toEqual([true, [[LOADED, LOADED_REASON]], []]);
        expect(stateOf(c, LABEL.loaded).querySelector("[data-card-key]")?.textContent).toBe("done");
    });

    /** What the inspector says: its head, its lines of transitions, and — its Issues shown — each issue. */
    const inspectorOf = (c: HTMLElement) => {
        const all = (selector: string) => [...slot(c, "end").querySelectorAll(selector)].map((el) => el.textContent);
        return { head: all("[data-inspector-what]"), name: all("[data-inspector-name]"), links: all("[data-inspector-link] > span:first-of-type"), issues: all("[data-inspector-issue]") };
    };
    /** Selects a transition by its line on the canvas, as a click does. */
    async function selectLink(c: HTMLElement, key: string) {
        const line = [...c.querySelectorAll("[data-flowchart-link]")].find((el) => el.getAttribute("data-flowchart-link") === key)!;
        await act(async () => { fireEvent.click(line); });
        await settle();
    }

    test("the inspector and Issues name a state, a transition's ends and a state there is none of by their keys inside their sources", async () => {
        const { container: c } = await h.mount(joinedOf(states), { storageKey: "flowchart-lock-joined" });
        await settle();
        await select(c, LABEL.own);
        const own = inspectorOf(c);
        expect([own.head, own.links]).toEqual([["State · check"], ["done → check", "check → gone", "check → done"]]);
        await selectLink(c, '.erp "J1"');
        expect([inspectorOf(c).head, inspectorOf(c).name]).toEqual([["Transition · done → check"], ["Loaded step → Own step"]]);
        await select(c, "No state row");
        expect([inspectorOf(c).head, inspectorOf(c).name]).toEqual([["State · gone"], ["gone"]]);
        expect(slot(c, "end").querySelector('[data-inspector-fact="ghost"]')?.textContent).not.toContain(".own");
        const issues = [...slot(c, "end").querySelectorAll<HTMLElement>("[role=tab]")].find((tab) => tab.textContent?.includes("Issues") === true)!;
        await act(async () => { fireEvent.click(issues); });
        await settle();
        expect(inspectorOf(c).issues).toEqual(["Transition · check → gonecheck → gone names gone, and e3 holds no state of that key"]);
        expect(c.textContent).not.toMatch(/\.(erp|own) "/);
    });

    test("states with no label are named by their keys inside their sources: in a transition's name, its refusal and its ends' choices, where two that read the same say which source each is of", async () => {
        const { container: c } = await h.mount(joinedOf(bareStates), { storageKey: "flowchart-lock-bare" });
        await settle();
        await selectLink(c, '.erp "J1"');
        expect(inspectorOf(c).name).toEqual(["done → check"]);
        await act(async () => { fireEvent.keyDown(c.querySelector("[data-flowchart-scroll]")!, { key: "Delete" }); });
        await settle();
        expect(slot(c, "footer").textContent).toContain(`done → check is locked: ${LOADED_REASON}`);
        await selectLink(c, '.own "J9"');
        const from = slot(c, "end").querySelector<HTMLElement>("[data-scope=select][data-part=trigger]")!;
        await act(async () => { fireEvent.click(from); });
        const choices = document.getElementById(from.getAttribute("aria-controls")!)!.querySelectorAll("[role=option]");
        expect([...choices].map((option) => option.textContent)).toEqual(["Erp: done", "check", "Own: done"]);
    });

    test("a lane loads write says which source it came from at its head, and a Delete of it why there; one's own has no tag, and goes", async () => {
        const { container: c } = await h.mount(laned, { storageKey: "flowchart-lock-lanes" });
        await settle();
        const head = (label: string) => [...c.querySelectorAll<SVGGElement>("[data-flowchart-lane-head]")].find((g) => g.textContent?.includes(label) === true);
        const tags = () => [...c.querySelectorAll("[data-flowchart-lane-tag]")];
        expect(tags().map((tag) => [tag.getAttribute("data-flowchart-lane-tag"), tag.textContent])).toEqual([[head("FEED")!.getAttribute("data-flowchart-lane-head"), LOADED]]);
        // A click on its tag is one on its head: the lane is selected.
        await act(async () => { fireEvent.click(tags()[0]!); });
        await settle();
        expect(slot(c, "end").querySelector("[data-inspector-locked]")?.textContent).toContain(LOADED_REASON);
        const del = async () => {
            await act(async () => { fireEvent.keyDown(c.querySelector("[data-flowchart-scroll]")!, { key: "Delete" }); });
            await settle();
        };
        await del();
        expect([head("FEED") !== undefined, refusedAt(head("FEED"))]).toEqual([true, LOADED_REASON]);
        expect(slot(c, "footer").textContent).toContain(LOADED_REASON);
        await act(async () => { fireEvent.click(head("MINE")!); });
        await settle();
        await del();
        expect(head("MINE")).toBeUndefined();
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
