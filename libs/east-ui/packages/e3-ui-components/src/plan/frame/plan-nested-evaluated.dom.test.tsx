/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Every Plan example over rows read lean beside their nested series index, evaluated again with nothing moved
 * (east-workspace#1865), on e3 itself. The canvas draws each window with the latest root's seam, the one it holds kept
 * while East's equivalence calls the two the same: so each example's seam, decoded anew from the bytes the page
 * arrived as, is the same by that equivalence as the one first decoded — none captures a box (`$.let`), which is never
 * the same — and the page evaluated again makes no window again.
 */

import { describe, test, expect, onTestFinished, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import { equivalentFor, type ValueTypeOf } from "@elaraai/east";
import { getExtensionEntry } from "@elaraai/east-ui-components";
import { PlanNestedType, type PlanPayloadType } from "@elaraai/e3-ui/internal";
import * as nested from "@elaraai/e3-ui/examples/plan/plan-nested";
import * as events from "@elaraai/e3-ui/examples/plan/plan-events";
import * as utilisation from "@elaraai/e3-ui/examples/plan/plan-utilisation";
import * as rail from "@elaraai/e3-ui/examples/plan/plan-nested-rail";
import { evaluateAgain, evaluatesAgain, type Example } from "../../e3-web-mount.test-utils.js";
import { boundFrame } from "../../sheet/frame.test-utils.js";
import { setNestedPagedProbe, type PlanNestedPaged } from "../root/nested.js";
import { planHarness, settle } from "./harness.test-utils.js";

const h = planHarness({ "plan/plan-nested": nested, "plan/plan-events": events, "plan/plan-utilisation": utilisation, "plan/plan-nested-rail": rail });
evaluatesAgain();

/** Every e3-ui example whose Plan reads its rows lean beside their nested series index. */
const LEAN: readonly (readonly [string, Example])[] = [
    ["planNestedAll", nested.planNestedAll],
    ["planConflictsTable", nested.planConflictsTable],
    ["planPressTasks", events.planPressTasks],
    ["planOnePress", events.planOnePress],
    ["planPressSections", events.planPressSections],
    ["planPrintWorksRecords", events.planPrintWorksRecords],
    ["planPagedUtilisation", utilisation.planPagedUtilisation],
    ["planNestedRail", rail.planNestedRail],
];

const seamEquivalent = equivalentFor(PlanNestedType);

/** Each window the nested series' wrapper hands on from now, until the test ends. */
function handed(): PlanNestedPaged[] {
    const windows: PlanNestedPaged[] = [];
    setNestedPagedProbe((paged) => { windows.push(paged); });
    onTestFinished(() => setNestedPagedProbe(undefined));
    return windows;
}

/** Settles until a settle hands on no window more: the page at rest. */
async function rest(windows: readonly PlanNestedPaged[]): Promise<void> {
    for (let n = -1; n !== windows.length;) {
        n = windows.length;
        await settle();
    }
}

describe("a Plan over rows read lean, evaluated again with nothing moved, makes no window again (#1865)", () => {
    test.each(LEAN)("%s: its seam decoded anew is the same by East's equivalence, and no window is made again", async (_name, example) => {
        const restore = boundFrame(2000);
        onTestFinished(restore);
        // The bytes the page's payload arrives as: decoded twice, its seams compared as the canvas compares them.
        const entry = getExtensionEntry("Plan")!;
        const decode = vi.spyOn(entry, "decode");
        onTestFinished(() => decode.mockRestore());
        const windows = handed();
        await h.mount(example);
        await settle();
        await waitFor(() => expect(windows.length).toBeGreaterThan(0), { timeout: 120_000 });
        await rest(windows);
        const bytes = decode.mock.calls.at(-1)![0];
        const seams = [entry.decode(bytes), entry.decode(bytes)].map((payload) => (payload as ValueTypeOf<PlanPayloadType>).plan.nested);
        expect(seams.map((seam) => seam.type)).toEqual(["some", "some"]);
        expect(seamEquivalent(seams[0]!.value as never, seams[1]!.value as never)).toBe(true);
        // The page evaluated again — its payload decoded anew, every tracked evaluation run again: no window made again.
        const from = windows.length;
        await evaluateAgain();
        await rest(windows);
        expect(windows.slice(from).filter((window) => window.how === "whole").map((window) => window.offset)).toEqual([]);
    }, 600_000);
});
