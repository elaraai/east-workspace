/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Optimise in the Plan (#1409, #1419, east-workspace#1622; `Optimise Spec.md`
 * §5.1, §9.5, R24): the run's request — the plan window in view and the unit
 * its axis is zoomed to, the run's number and the rail's narrowing, and no row
 * — and its answer, a patch of each event kind's record by slot, landed on the
 * canvas's events as one edit: each key the patches touch, on the row the page
 * holds, kind by kind, recorded as one step (`ScheduleEditing.record`, origin
 * `optimise`), its operations told by place — backlog → placed is an add on
 * the canvas, placed → backlog a remove, a moved or re-assigned bar a change —
 * and what the landing draws kept until Apply: each element's operation and
 * provenance, and the ghosts of what stood on each row before.
 *
 * The request reads nothing the page read, so the eye waits on none of it
 * (rule 6): a kind read a cell at a time, and one past the cap of events over
 * the window, run as any other. An event the answer changes that the page does
 * not hold is read by its key before the answer lands (rule 8); one it changes
 * outside the window it was asked of refuses the answer whole (rule 11).
 *
 * @packageDocumentation
 */

import { StringType, fromEastTypeValue, variant, type EastType, type ValueTypeOf, type option } from "@elaraai/east";
import {
    ScheduleOptimiseRequestType, ScheduleOptimiseResultTypeFor, scheduleOptimiseRecords,
    type PlanPayloadType, type ScheduleOptimiseRecords,
} from "@elaraai/e3-ui/internal";
import { parseEventRef, printEventRef } from "../shared/schedule/event-ref.js";
import { optimiseMessages, type Formatters } from "@elaraai/east-ui-components";
import { recordOptimiseRun, scheduleOptimiseRecorder, type OptimiseFollow, type OptimiseLanded } from "../shared/func/optimise-diff.js";
import type { OptimiseSlice } from "../shared/func/optimise-slice.js";
import type { OptimiseMissing, OptimiseRefused } from "../shared/func/use-optimise.js";
import { scheduleCellId } from "../shared/schedule/cells.js";
import { timeOfSchedule } from "../shared/schedule/instant.js";
import { landOptimiseEvents } from "../shared/schedule/optimise-events.js";
import type { PlanEventEditing, PlanEventReadValue } from "./edit/events.js";
import type { PlanInstantValue } from "./instant.js";
import type { PlanRowValue } from "./model.js";
import { resourceKeyOf } from "./root/landings.js";
import type { PlanElementOp, PlanGhost } from "./rows/element-optimise.js";
import type { PlanResolution } from "./scale.js";

/** One event kind, as the Plan's payload carries it. */
type PlanEventKindValue = ValueTypeOf<typeof PlanPayloadType>["events"][number];
/** One event as a kind's seams read it. */
type PlanEventItemValue = PlanEventReadValue["item"];

/** The run's request: the window, the unit the axis is zoomed to, the run's number and the rail's narrowing. */
export type PlanOptimiseRequest = ValueTypeOf<typeof ScheduleOptimiseRequestType>;

/** The run's answer: each event kind's patch of its record, by slot. */
export interface PlanOptimiseResult {
    readonly events: Readonly<Record<string, unknown>>;
}

/**
 * What the runs left on the Plan's events, until Apply (R17): each
 * element's operation, by the element's key, a later run's over an
 * earlier's; the ghosts of what stood on each row before a run, by the row's
 * key; and whether the latest run moved an event into or out of the backlog.
 * An element's operation and its ghosts are kept by the key its event stands
 * under now: an event a run's step moved under the key its fields build takes
 * them with it (east-workspace#1709, ruling 14), and so does one a gesture
 * since, its Undo or its Redo moved (ruling 16, {@link planMarksUnder}).
 */
export interface PlanOptimised {
    readonly ops: ReadonlyMap<string, PlanElementOp>;
    readonly ghosts: ReadonlyMap<string, readonly PlanGhost[]>;
    readonly backlogChanged: boolean;
}

/**
 * What the runs left on the Plan's events, each under the key its event stands under now (ruling 16 of
 * east-workspace#1709): an event moved under another key since takes its element's operation and its ghosts with it;
 * an event that stands under no key of its own — removed, another come to stand under its key — takes neither there.
 *
 * @param marks - What the runs left, each under the key its event stood under
 * @param follow - Where each event stands now
 * @returns The marks, each under the key its event stands under now
 */
export function planMarksUnder(marks: PlanOptimised, follow: OptimiseFollow): PlanOptimised {
    // An element's key, its event's under the key the event stands under now: none for an event that stands under none.
    const elementUnder = (element: string): string | undefined => {
        const ref = parseEventRef(element);
        if (!ref.success) return element;
        const key = follow(ref.value.kind, ref.value.key);
        return key === undefined ? undefined : printEventRef({ kind: ref.value.kind, key });
    };
    const ops = new Map<string, PlanElementOp>();
    for (const [element, op] of marks.ops) {
        const at = elementUnder(element);
        if (at !== undefined) ops.set(at, op);
    }
    const ghosts = new Map<string, PlanGhost[]>();
    for (const [row, list] of marks.ghosts) {
        const kept: PlanGhost[] = [];
        for (const ghost of list) {
            const key = elementUnder(ghost.key);
            if (key !== undefined) kept.push(key === ghost.key ? ghost : { ...ghost, key });
        }
        ghosts.set(row, kept);
    }
    return { ops, ghosts, backlogChanged: marks.backlogChanged };
}

/** A kind's key and row types, from the kind on the wire. */
function typesOf(kind: Pick<PlanEventKindValue, "editing">): { keyType: EastType; rowType: EastType } {
    return {
        keyType: kind.editing.keyType.type === "some" ? fromEastTypeValue(kind.editing.keyType.value) as EastType : StringType,
        rowType: fromEastTypeValue(kind.editing.entryType) as EastType,
    };
}

/** What the bound optimiser is called with, as the tag held it to, and each event kind's record type by slot. */
export interface PlanOptimiseTypes {
    readonly request: EastType;
    readonly result: EastType;
    /** Each event kind's record type, `Dict<K, R>`, by slot: what its patch is read by. */
    readonly records: ScheduleOptimiseRecords;
}

/**
 * The request and result types over the Plan's kinds: what the bound
 * optimiser is called with, as the tag held it to.
 *
 * @param kinds - The event kinds
 * @returns The request and result East types, and each kind's record type
 */
export function planOptimiseTypes(kinds: readonly PlanEventKindValue[]): PlanOptimiseTypes {
    const records = scheduleOptimiseRecords(kinds.map((kind) => [kind.key, typesOf(kind)] as const));
    return { request: ScheduleOptimiseRequestType, result: ScheduleOptimiseResultTypeFor(records), records };
}

/** The plan window in view, as the request carries it. */
export interface PlanOptimiseWindow { readonly from: Date; readonly to: Date }

/**
 * The run's request (R1, R24, O3; east-workspace#1622, rule 1): the plan
 * window in view and the unit its axis is zoomed to, the run's number and the
 * rail's narrowing. No row: the function reads the events it needs, the page's
 * unsaved edits laid over them. An axis zoomed to hours names a day, the
 * finest period a request names.
 *
 * @param window - The plan window in view
 * @param resolution - The unit the axis is zoomed to
 * @param slice - Each rail source's narrowing now
 * @param run - The run's number
 * @returns The request
 */
export function planOptimiseRequest(window: PlanOptimiseWindow, resolution: PlanResolution, slice: OptimiseSlice, run: number): PlanOptimiseRequest {
    return { from: window.from, to: window.to, period: variant(resolution === "hour" ? "day" : resolution, null), run: BigInt(run), slice };
}

/** Where an element stood on the canvas before a run: its row, its extent, its shape and its words. */
interface PlacedElement {
    readonly rowKey: string;
    readonly start: PlanInstantValue;
    readonly end: PlanInstantValue;
    readonly shape: PlanGhost["shape"];
    readonly label: string;
}

/**
 * Where each element stands on the canvas, by its key: what a ghost is drawn
 * from — the row that holds the element, and its extent on it.
 *
 * @param rows - The canvas's rows as it draws them, the events joined into those they land on (#1541)
 * @returns Each element's place
 */
function placedOf(rows: readonly PlanRowValue[]): Map<string, PlacedElement> {
    const out = new Map<string, PlacedElement>();
    for (const row of rows) {
        const rowKey = row.key;
        const kind = row.kind;
        switch (kind.type) {
            case "span": for (const run of kind.value.runs) out.set(run.key, { rowKey, start: run.start, end: run.end, shape: "span", label: run.label }); break;
            case "cards": for (const chip of kind.value.chips) out.set(chip.key, { rowKey, start: chip.from, end: chip.to, shape: "span", label: chip.label }); break;
            case "buckets": for (const tile of kind.value.events) out.set(tile.key, { rowKey, start: tile.at, end: tile.at, shape: "instant", label: tile.label.type === "some" ? tile.label.value : "" }); break;
            case "events": for (const mark of kind.value.marks) out.set(mark.key, { rowKey, start: mark.at, end: mark.at, shape: "instant", label: mark.label.type === "some" ? mark.label.value : "" }); break;
            default: break;
        }
    }
    return out;
}

/**
 * The names of the resources the canvas holds (#1541): each landing row's label, by the series it is of and its
 * resource's key ({@link scheduleCellId}) — a row of the series a kind lands on, its path ending in the resource's key,
 * the first where two rows stand under one — read once for a run's landing, never once an event.
 *
 * @param rows - The canvas's rows
 * @returns Each resource's name
 */
function resourceNames(rows: readonly PlanRowValue[]): ReadonlyMap<string, string> {
    const names = new Map<string, string>();
    for (const row of rows) {
        const key = resourceKeyOf(row.id);
        if (key === undefined || row.id.type !== "entry") continue;
        const id = scheduleCellId(row.id.value.series, key);
        if (!names.has(id)) names.set(id, row.gutter.label);
    }
    return names;
}

/**
 * How an event stood before a run, as its provenance says it (R17): its day
 * and time and its resource, or the backlog.
 *
 * @param item - The event as its kind read it before the run
 * @param names - The canvas's resources by name ({@link resourceNames})
 * @param resourceKey - One it does not hold, by its key as its row draws it
 * @param format - The app's formatters
 * @returns The words
 */
function previousWords(item: PlanEventItemValue, names: ReadonlyMap<string, string>, resourceKey: PlanLanding["resourceKey"], format: Formatters): string {
    if (item.start.type !== "some") return "backlog";
    const start = timeOfSchedule(item.start.value);
    if (start === undefined) return "backlog";
    const end = item.end.type === "some" ? timeOfSchedule(item.end.value) : undefined;
    const at = item.resource.type === "some" ? item.resource.value : undefined;
    const where = at === undefined ? "Unassigned" : names.get(scheduleCellId(at.kind, at.key)) ?? resourceKey(at);
    return `${format.weekdayDate(start)} ${format.time(start)}${end !== undefined ? `–${format.time(end)}` : ""} · ${where}`;
}

/** What a landing is made over. */
export interface PlanLanding {
    readonly kinds: readonly PlanEventKindValue[];
    /** Each kind's record type by slot. */
    readonly types: PlanOptimiseTypes;
    /** The kinds' editing: how a kind reads a row, and where the step is recorded. */
    readonly editing: PlanEventEditing;
    /** A row as the page holds it, read by its key where it holds none: what the answer lands on. */
    readonly held: (kind: string, id: string) => option<unknown> | undefined;
    readonly request: PlanOptimiseRequest;
    readonly result: PlanOptimiseResult;
    /** The step's label — `Elara run #7`. */
    readonly label: string;
    /** The window's words, which a refusal names. */
    readonly period: string;
    /** The run's number, formatted, for the provenance. */
    readonly runText: string;
    /** The canvas's rows as it drew them before the run, the events joined into those they land on: where a ghost goes. */
    readonly rows: readonly PlanRowValue[];
    /** A resource's key as its row draws it (`PlanCanvasInspect.resourceKey`): what the provenance says of one the canvas holds no row of. */
    readonly resourceKey: (ref: { readonly kind: string; readonly key: string }) => string;
    /** The app's formatters, for the provenance's words. */
    readonly format: Formatters;
    /** What earlier runs left on the events, still the session's drafts. */
    readonly before: PlanOptimised | undefined;
}

/**
 * The result landed (R7, R8, R10, R24, §12; east-workspace#1622, rules 7, 8,
 * 10, 11): each kind's patch landed key by key on the events the page holds,
 * its operations told by place, and recorded as one step of the history,
 * origin `optimise`. What each changed event was before the run — its
 * provenance's `Was …`, and whether the backlog moved — is read from the row
 * the answer landed on, as its kind reads a row. An answer with no patch for a
 * kind, or one that does not fit the events the page holds, is invalid, and
 * nothing is recorded; one that changes an event outside the window it was
 * asked of — where the event stood, or where the answer puts it — is refused
 * whole, naming the event; one that touches an event the page does not hold
 * names it, to be read by its key (`landOptimiseEvents`, shared with the
 * Calendar); one that changes nothing records nothing and leaves what earlier
 * runs left as it is (R10); one that does lays its operations and ghosts over
 * theirs. An answer is an edit like any other (east-workspace#1709, ruling
 * 14): an event whose key it changes moves under the key its fields build,
 * with what the runs left on it — its links, following it, too; one a row's key
 * refuses records nothing, saying why.
 *
 * @param args - What the landing is made over
 * @returns What the run counted, and what the runs have left on the events — unchanged by a run that changed nothing;
 *   the events to read first; a refusal, naming the event or the key refused; `undefined` for an invalid result, or one
 *   the session would not take
 */
export function landPlanOptimise(args: PlanLanding): OptimiseLanded<PlanOptimised> | OptimiseMissing | OptimiseRefused | undefined {
    const { kinds, types, editing, held, request, result, label, period, runText, rows, resourceKey, format, before } = args;
    const landed = landOptimiseEvents<PlanEventItemValue>({
        kinds: kinds.map((kind) => kind.key), records: types.records, events: result.events, held,
        eventOf: (kind, id, row) => editing.eventOf(kind, id, row)?.item, window: request, period,
        externalLock: (kind, id) => editing.externalLock(kind, id),
        locked: (kind, id) => editing.locked(kind, id),
        drawnKey: (kind, id) => editing.drawnKey(kind, id),
    });
    if (landed === undefined || "missing" in landed || "refused" in landed) return landed;
    const { diff, told, backlogChanged } = landed;
    return recordOptimiseRun(diff, scheduleOptimiseRecorder(editing), label, (under) => {
        // What earlier runs left, each element's under the key its event stands under once the step is recorded.
        const earlier = before === undefined ? undefined : planMarksUnder(before, under);
        const ops = new Map<string, PlanElementOp>(earlier?.ops ?? []);
        const ghosts = new Map<string, PlanGhost[]>([...(earlier?.ghosts ?? [])].map(([row, list]) => [row, [...list]]));
        const placed = placedOf(rows);
        const names = resourceNames(rows);
        for (const [key, op] of diff.ops) {
            const { id } = op;
            // What the run leaves on the element, by the key its event stands under now; where it stood, by the key it had.
            const element = printEventRef({ kind: op.kind, key: under(op.kind, id) });
            const at = told.get(key);
            // Where the element stood: an earlier run's ghost of it gives way to this run's.
            for (const list of ghosts.values()) {
                const index = list.findIndex((ghost) => ghost.key === element);
                if (index >= 0) list.splice(index, 1);
            }
            const stood = placed.get(printEventRef({ kind: op.kind, key: id }));
            if (op.op === "del") {
                ops.delete(element);
                if (stood !== undefined) (ghosts.get(stood.rowKey) ?? ghosts.set(stood.rowKey, []).get(stood.rowKey)!).push({ key: element, op: "del", run: runText, start: stood.start, end: stood.end, label: stood.label, shape: stood.shape });
                continue;
            }
            const provenance = op.op === "add" ? optimiseMessages.entryAdded({ run: runText })
                : optimiseMessages.entryChanged({ previous: at?.was === undefined ? "backlog" : previousWords(at.was, names, resourceKey, format), run: runText });
            ops.set(element, { op: op.op, run: runText, provenance });
            if (op.op === "chg" && stood !== undefined) {
                (ghosts.get(stood.rowKey) ?? ghosts.set(stood.rowKey, []).get(stood.rowKey)!).push({ key: element, op: "from", run: runText, start: stood.start, end: stood.end, label: stood.label, shape: stood.shape });
            }
        }
        return { ops, ghosts, backlogChanged };
    });
}
