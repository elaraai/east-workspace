/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The runs of the Allocation's optimiser as its board says and draws them: what
 * each is called in the eye's menu, the panels and the links it would change,
 * and whether an answer keeps to what its run decides.
 *
 * @packageDocumentation
 */

import { DateTimeType, DictType, FloatType, OptionType, StringType, equalFor, type ValueTypeOf } from "@elaraai/east";
import type { AllocationOptimiseRunType } from "@elaraai/e3-ui/internal";
import type { OptimiseChoice } from "@elaraai/east-ui-components";
import { compareFloat, type AllocationPayload, type AllocationValue, type Booking } from "./model.js";
import { lower, one } from "./nouns.js";

const sameKey = equalFor(StringType), sameParts = equalFor(DictType(StringType, FloatType)), sameEnd = equalFor(OptionType(DateTimeType)), sameRequest = equalFor(OptionType(StringType)), sameAt = equalFor(DateTimeType);

/** What a run would change of the board: whole panels, and the links between two. */
export interface OptimiseAim {
    readonly panels: ReadonlySet<string>;
    /** Each pair of panels whose links it changes, left to right. */
    readonly links: readonly (readonly [string, string])[];
}

/** One run, as the board offers it. */
export interface AllocationRun extends OptimiseChoice {
    readonly run: ValueTypeOf<typeof AllocationOptimiseRunType>["run"];
    /** Whether its function is told which decision was picked, by the run's key: one function may serve several. */
    readonly told: boolean;
    readonly aim: OptimiseAim;
    /** What it may change of each booking kind, by its slot; `undefined`, everything. */
    readonly changes: ReadonlyMap<string, "booking" | "allocations"> | undefined;
}

/**
 * The runs the eye's menu lists: each called what the app calls it, or by the panels it changes — `Bays`, `Bays → Shelves`,
 * the way the bookings' stock moves.
 *
 * @param payload - The board's payload: its runs and its panels
 * @param values - Each booking kind, for its nouns
 * @returns The runs, in the app's order
 */
export function allocationRuns(payload: AllocationPayload, values: readonly AllocationValue[]): AllocationRun[] {
    const panelOf = (slot: string) => payload.panels.find(panel => sameKey(panel.slot, slot)), at = (slot: string) => payload.panels.findIndex(panel => sameKey(panel.slot, slot));
    const everything: OptimiseAim = { panels: new Set(payload.panels.map(({ slot }) => slot)), links: [] };
    return payload.optimise.map(({ key, label, run, told, changes }): AllocationRun => {
        if (changes.type === "none") return { key, label: label.type === "some" ? label.value : "Whole board", detail: "Everything at once", icons: [], whole: true, run, told, aim: everything, changes: undefined };
        const panels = new Set<string>(), links: [string, string][] = [], names: string[] = [], details: string[] = [], icons: string[] = [];
        for (const [slot, part] of changes.value) {
            const value = values.find(({ booking }) => sameKey(booking.kind.key, slot));
            if (value === undefined) continue;
            const { lanes, allocations, flow } = value.booking, { labels } = value;
            if (part.type === "booking") {
                panels.add(lanes);
                names.push(panelOf(lanes)?.name ?? lanes); icons.push(panelOf(lanes)?.icon ?? "box"); details.push(`${labels.lane.one} and time`);
            } else {
                const [from, to] = flow.type === "in" ? [lanes, allocations] : [allocations, lanes];
                links.push(at(lanes) < at(allocations) ? [lanes, allocations] : [allocations, lanes]);
                names.push(`${panelOf(from)?.name ?? from} → ${panelOf(to)?.name ?? to}`); icons.push(panelOf(from)?.icon ?? "box", panelOf(to)?.icon ?? "box");
                details.push(`${labels.resource.one} for each ${lower(one(labels.request))}`);
            }
        }
        return { key, label: label.type === "some" ? label.value : names.join(" + "), detail: details.join(" · "), icons: icons.slice(0, 2), whole: false, run, told, aim: { panels, links },
            changes: new Map([...changes.value].map(([slot, part]) => [slot, part.type] as const)) };
    });
}

/**
 * Whether an answer's change of one booking is its run's to make: of a kind it decides, and of the part of it. A booking with
 * an amount in each bin is on no resource but its lane, so what moves it moves its allocation with it.
 *
 * @param changes - What the run may change; `undefined`, everything
 * @param kind - The booking's kind: its slot, its lanes' and its allocations'
 * @param was - The booking as it stood; `undefined` for one the answer adds
 * @param now - The booking as the answer has it; `undefined` for one it removes
 * @returns Whether the run decides it
 */
export function runDecides(changes: AllocationRun["changes"], kind: { readonly slot: string; readonly lanes: string; readonly allocations: string }, was: Booking | undefined, now: Booking | undefined): boolean {
    if (changes === undefined) return true;
    const part = changes.get(kind.slot);
    if (part === undefined) return false;
    if (part === "booking") return sameKey(kind.lanes, kind.allocations) || sameParts(new Map(was?.allocations ?? []), new Map(now?.allocations ?? []));
    return was !== undefined && now !== undefined && sameKey(was.lane, now.lane) && sameAt(was.at, now.at) && sameEnd(was.end, now.end) && sameRequest(was.request, now.request)
        && compareFloat(was.quantity, now.quantity) === 0;
}
