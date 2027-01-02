/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * @vitest-environment jsdom
 *
 * What a person chose under Colour by (`kept.ts`): what each choice does to
 * it, what of it still fits, and where each `persist` keeps it.
 */

import { beforeEach, describe, expect, test } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { StateRuntime, UIStore, clearKept } from "@elaraai/east-ui-components";
import { flushKept, resetKept } from "@elaraai/east-ui-components/internal";
import { category, named, range, text } from "./color-slice.test-utils.js";
import { joinColorings } from "./join.js";
import { NO_CHOICE, colorsGiven, coloringOn, fitting, isChanged, useColorChoice, withColor, withColoring, withEnd, type ColorChoice } from "./kept.js";

const ALL = joinColorings([{ key: "job", colorings: [
    category("customer", { field: "customer" }), category("stage", { values: named("Cut", "Press"), colors: { Late: "danger" } }), range("hours", { min: 0, max: 9 }),
] }]);
const [customer, stage, hours] = ALL as [typeof ALL[0], typeof ALL[0], typeof ALL[0]];

describe("the colouring that is on", () => {
    test("is the app's start until the person chooses, and None once they choose none", () => {
        expect([coloringOn(NO_CHOICE, ALL, "stage"), coloringOn(NO_CHOICE, ALL, undefined)]).toEqual([stage, undefined]);
        expect(coloringOn(withColoring(NO_CHOICE, hours), ALL, "stage")).toBe(hours);
        expect(coloringOn(withColoring(NO_CHOICE, undefined), ALL, "stage")).toBeUndefined();
    });
    test("there is something to reset while it is not the app's start, or a colour or an end is changed", () => {
        const changed = (choice: ColorChoice) => isChanged(choice, ALL, "stage");
        expect([NO_CHOICE, withColoring(NO_CHOICE, stage)].map(changed)).toEqual([false, false]);
        expect([withColoring(NO_CHOICE, hours), withColoring(NO_CHOICE, undefined), withColor(NO_CHOICE, customer, text("Awl"), "pink"), withEnd(NO_CHOICE, hours, "to", 4)].map(changed))
            .toEqual([true, true, true, true]);
    });
});

describe("a value's colour", () => {
    test("is one value's at a time, but for Others; another colouring's stand", () => {
        let choice = withColor(NO_CHOICE, stage, text("Cut"), "pink");
        choice = withColor(choice, customer, text("Awl"), "pink");
        choice = withColor(choice, stage, text("Press"), "pink");
        expect([...colorsGiven(choice, stage)]).toEqual([[text("Press"), "pink"]]);
        choice = withColor(withColor(choice, stage, text("Cut"), "others"), stage, text("Press"), "others");
        expect([...colorsGiven(choice, stage)]).toEqual([[text("Cut"), "others"], [text("Press"), "others"]]);
        expect([...colorsGiven(choice, customer)]).toEqual([[text("Awl"), "pink"]]);
    });
});

describe("what no longer fits", () => {
    const held: ColorChoice = {
        on: ["hours", "range"],
        colors: { customer: { [text("Awl")]: "pink" }, stage: { [text("Cut")]: "blue", [text("Late")]: "teal", [text("Gone")]: "pink" }, old: { [text("A")]: "blue" } },
        ends: { hours: { to: 4 }, old: { from: 1 } },
    };
    test("a colouring the app lists no more goes, with its colours and its ends; so does a colour of a value it names no more", () => {
        expect(fitting(held, ALL)).toEqual({
            on: ["hours", "range"], ends: { hours: { to: 4 } },
            colors: { customer: { [text("Awl")]: "pink" }, stage: { [text("Cut")]: "blue", [text("Late")]: "teal" } },
        });
        expect(coloringOn(fitting({ ...held, on: ["old", "range"] }, ALL), ALL, "stage")).toBe(stage);
    });
    test("a colour of a value past those a record read whole sends stays, where it says it holds more", () => {
        const sends = (more: boolean) => joinColorings([{ key: "job", colorings: [category("stage", { field: "stage", values: named("Cut", "Press"), more, colors: { Late: "danger" } })] }]);
        expect([false, true].map((more) => Object.keys(fitting(held, sends(more)).colors["stage"]!))).toEqual([[text("Cut"), text("Late")], [text("Cut"), text("Late"), text("Gone")]]);
    });
    test("one that was a category and is a range now gives the app's start, and None stays None", () => {
        const now = joinColorings([{ key: "job", colorings: [range("customer"), category("hours")] }]);
        expect(fitting(held, now)).toEqual({ colors: {}, ends: {} });
        expect(fitting({ ...held, on: null }, now).on).toBeNull();
    });
});

describe("where it is kept", () => {
    beforeEach(() => {
        cleanup(); resetKept(); localStorage.clear(); sessionStorage.clear(); window.history.replaceState(null, "", "/");
        StateRuntime.initializeStore(new UIStore());
    });
    const CHOICE = withEnd(withColor(withColoring(NO_CHOICE, customer), customer, text("Awl"), "pink"), hours, "from", 1.5);
    const stores = () => [localStorage.length, sessionStorage.length, window.location.search.length > 0 ? 1 : 0];
    const keep = (persist: "local" | "session" | "url" | undefined, key = "board") => {
        const hook = renderHook(() => useColorChoice(key, persist));
        act(() => { hook.result.current[1](CHOICE); });
        act(() => { flushKept(); });
        return hook;
    };

    test.each([["local", [1, 0, 0]], ["session", [0, 1, 0]], ["url", [0, 0, 1]], [undefined, [0, 0, 0]]] as const)("with persist %s, where the filters are, and read back by another reader", (persist, where) => {
        const first = keep(persist);
        expect([first.result.current[0], stores()]).toEqual([CHOICE, where]);
        expect(renderHook(() => useColorChoice("board", persist)).result.current[0]).toEqual(CHOICE);
        expect(renderHook(() => useColorChoice("other", persist)).result.current[0]).toEqual(NO_CHOICE);
    });
    test("with none, it is the page's until it reloads", () => {
        keep(undefined);
        act(() => { StateRuntime.initializeStore(new UIStore()); });
        expect(renderHook(() => useColorChoice("board", undefined)).result.current[0]).toEqual(NO_CHOICE);
    });
    test.each(["local", "session", "url", undefined] as const)("with persist %s, reset keeps nothing", (persist) => {
        const hook = keep(persist);
        act(() => { hook.result.current[1](NO_CHOICE); });
        act(() => { flushKept(); });
        expect([hook.result.current[0], stores()]).toEqual([NO_CHOICE, [0, 0, 0]]);
    });
    test("a sign-out clears what is kept for who was signed in", () => {
        const hook = keep("local");
        act(() => { clearKept(); });
        expect([hook.result.current[0], localStorage.length]).toEqual([NO_CHOICE, 0]);
    });
    test("what it cannot read is nothing kept: another shape, another colour, no number", () => {
        keep("local");
        const name = localStorage.key(0)!, good = localStorage.getItem(name)!;
        for (const bad of ["{", "null", '{"on":"customer"}', good.replace('"pink"', '"red"'), good.replace("1.5", '"1.5"')]) {
            cleanup(); resetKept();
            localStorage.setItem(name, bad);
            expect(renderHook(() => useColorChoice("board", "local")).result.current[0], bad).toEqual(NO_CHOICE);
        }
    });
});
