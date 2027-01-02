/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * An issue's tone in the Roster's inspector, on e3 itself: a dot before its
 * title, for each issue the week's rules and the app's check find, in the
 * Issues tab and over a duty's Details, and for each refusal holding Save. A
 * screen reader is not told of it: the issue's words say what it is.
 */
import { expect, test } from "vitest";
import { within } from "@testing-library/react";
import * as ex from "@elaraai/e3-ui/examples/roster/roster";
import { assignment, cell, drop, press, rosterHarness, slot, warehouseRoster } from "./harness.test-utils.js";

const h = rosterHarness();

/** Each issue a view of the inspector lists: its kind, its tone, and its dots — each one's tone, whether it stands before the title, and whether it is hidden from a screen reader. */
const dotted = (view: Element) => [...view.querySelectorAll<HTMLElement>("[data-roster-issue]")].map((issue) => ({
    kind: issue.getAttribute("data-roster-issue"), tone: issue.getAttribute("data-tone"),
    dots: [...issue.querySelectorAll("[data-roster-issue-tone]")].map((dot) => [dot.getAttribute("data-tone"), issue.firstElementChild === dot, dot.getAttribute("aria-hidden")]),
}));
const inspector = (c: HTMLElement, tab: "details" | "issues") => slot(c, "end").querySelector(`[data-roster-inspector="${tab}"]`)!;

test("every issue is headed by one dot of its tone — danger, warning and info — and so is each refusal holding Save", async () => {
    const duties = await h.read(ex.rosterDuties);
    duties.set("s42", { ...duties.get("s42")!, unpaidBreak: -15 });
    await h.patch(ex.rosterDuties, duties);
    const { container: c } = await h.mount(warehouseRoster());
    // C. Clover's duty, short of rest, over its Details.
    await press(assignment(c, "s37"));
    expect(dotted(inspector(c, "details"))).toEqual([{ kind: "breach", tone: "danger", dots: [["danger", true, "true"]] }]);
    // K. Coppice's, its break under its least, moved: refused.
    await drop(assignment(c, "s42"), cell(c, 4, "inbound", "late"));
    await press(within(slot(c, "end")).getByRole("tab", { name: /^Issues/ }));
    const listed = dotted(inspector(c, "issues"));
    expect(listed.map(({ dots }) => dots)).toEqual(listed.map(({ tone }) => [[tone, true, "true"]]));
    expect([...new Set(listed.filter(({ kind }) => kind !== "refusal").map(({ tone }) => tone))].sort()).toEqual(["danger", "info", "warning"]);
    expect(listed.filter(({ kind }) => kind === "refusal").map(({ tone }) => tone)).toEqual(["warning"]);
});
