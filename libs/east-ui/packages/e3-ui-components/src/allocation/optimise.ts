/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Optimise in the Allocation (#1409, #1420, east-workspace#1622; `Optimise
 * Spec.md` §5.1, §9.5, R26): the run's request — the day in view, the run's
 * number and the rail's narrowing, and no row: the function reads the bookings,
 * the requests and the resources itself, the board's unsaved edits laid over
 * them — and its answer, a patch of the bookings' record, landed on the bookings the
 * page holds as one edit: each key the patch touches, recorded as one step
 * (`ScheduleEditing.record`, origin `optimise`), and what the landing draws
 * kept until Apply — each booking's operation and its provenance, the ghosts of
 * the bookings a run moved or removed where they stood, which lanes the latest
 * run changed, whether a request left the Requests tab or came back to it,
 * and the links the runs added or changed with the kilns they land on, which
 * the Timeline draws outlined in the Elara tone and glows for the highlight.
 * While a run is out the commands are locked (R2): every gesture refused,
 * the day's drafts kept. A booking the answer changes that the page does not hold
 * is read by its key first (rule 8); one it changes outside the day it was
 * asked of — where the booking stood, or where the answer puts it — or any change
 * of a day that takes no edit, as the day stands as the answer lands, refuses
 * the answer whole (rule 11).
 *
 * A board of panels (#2093) lands an answer over all its booking kinds by the
 * same code, a record a kind: one step of the history whatever it changed, and
 * what the runs left kept by kind, then by key, so two kinds' bookings of one
 * key never meet. It is held to each booking's own period: a booking of one
 * the board has not read, or of one that takes no edit, refuses the answer
 * whole.
 *
 * @packageDocumentation
 */

import { DictType, StringType, equalFor, type EastType, type ValueTypeOf, type option } from "@elaraai/east";
import { AllocationOptimiseRequestType, AllocationOptimiseResultTypeFor, scheduleOptimiseRecords } from "@elaraai/e3-ui/internal";
import { optimiseMessages } from "@elaraai/east-ui-components";
import { formatDatePattern } from "@elaraai/east-ui-components/internal";
import {
    landOptimisePatches, mergeOptimiseDiffs, recordOptimiseRun, scheduleOptimiseRecorder, type OptimiseDiff, type OptimiseFollow, type OptimiseLanded, type OptimiseUnder,
} from "../shared/func/optimise-diff.js";
import type { OptimiseSlice } from "../shared/func/optimise-slice.js";
import type { OptimiseMissing, OptimiseRefused } from "../shared/func/use-optimise.js";
import { meetsWindow, sameDay, type Range } from "../shared/schedule/window.js";
import type { AllocationCommands } from "./actions.js";
import type { AllocationEditing } from "./editing.js";
import { bookingCode } from "./inspector-model.js";
import type { AllocationMessages } from "./messages.js";
import { DAY, compareDate, compareFloat, allocationsOf, type AllocationDomain, type AllocationValue, type Booking, type Context, type Day } from "./model.js";

/** A lane's key and a request's, as East compares them. */
const sameKey = equalFor(StringType);

/** The run's request: the day, the run's number and the rail's narrowing. */
export type AllocationOptimiseRequest = ValueTypeOf<typeof AllocationOptimiseRequestType>;

/** The run's answer: the patch of the bookings' record. */
export interface AllocationOptimiseResult {
    readonly bookings: unknown;
}

/** One operation a run left on a booking, until Apply (R17): what it did, the run that made it, and what its hover says. */
export interface AllocationBookingOp {
    readonly op: "add" | "chg";
    /** The run's number, formatted. */
    readonly run: string;
    /** `Added by Elara · run #7`, or `Was B-1 06:15 on K-203 · Elara run #7`. */
    readonly provenance: string;
}

/** Where a booking stood before a run removed it (`del`) or moved it (`from`): its ghost, for the highlight (R15). */
export interface AllocationGhost {
    readonly id: string;
    readonly op: "del" | "from";
    readonly run: string;
    /** The lane slot it stood in. */
    readonly lane: string;
    readonly at: Date;
    /** Its code — `LD-2231`, or `Reserved`. */
    readonly label: string;
    /** Where it stood, in words: `B-1 06:15 on K-203`. */
    readonly where: string;
    /** `Removed by Elara · run #7`, or `Moved by Elara · run #7`. */
    readonly title: string;
    /** The booking as it stood: how many bins of a panel its ghost takes. */
    readonly booking: Booking;
}

/**
 * What the runs left on the Allocation's bookings, until Apply (R17): each booking's
 * operation, a later run's over an earlier's on the same booking; the ghosts of
 * the bookings the runs moved or removed, where they stood; the lanes the latest
 * run changed; and whether it booked a request or returned one. A booking's
 * operation, its links and its ghosts are kept by the key it stands under now:
 * a booking a run's step moved under the key its fields build takes them with it
 * (east-workspace#1709, ruling 14), and so does one a gesture since, its Undo or
 * its Redo moved (ruling 16, {@link allocationMarksUnder}).
 */
export interface AllocationOptimised {
    readonly ops: ReadonlyMap<string, AllocationBookingOp>;
    readonly ghosts: readonly AllocationGhost[];
    /** The lanes whose bookings the latest run added, moved or removed: their heads' figures flash. */
    readonly lanes: ReadonlySet<string>;
    /** Whether the latest run booked a request or returned one to Requests: the Requests tab's count flashes. */
    readonly requestsChanged: boolean;
    /**
     * The links the runs added or changed, by booking — each kiln whose allocation is new or differs from before the run, an
     * earlier run's kept while the booking still has it — while still the runs' drafts: the Timeline draws them for the
     * highlight, outlined in the Elara tone, never filled, so a result's many links stay readable.
     */
    readonly links: ReadonlyMap<string, ReadonlySet<string>>;
    /** Their kilns: each one's load takes the landing and the highlight with the cards. */
    readonly resources: ReadonlySet<string>;
}

/**
 * What the runs left on the Allocation's bookings, each under the key its booking stands under now (ruling 16 of
 * east-workspace#1709): a booking moved under another key since takes its operation, its links and its ghosts with it; one
 * that stands under no key of its own — removed, another come to stand under its key — takes none of them there. The
 * lanes the latest run changed, and whether it booked or returned a request, are the lanes' and the requests' still;
 * the kilns the links land on are those the links kept.
 *
 * @param marks - What the runs left, each under the key its booking stood under
 * @param follow - Where each booking stands now
 * @param kind - The booking kind's slot
 * @returns The marks, each under the key its booking stands under now
 */
export function allocationMarksUnder(marks: AllocationOptimised, follow: OptimiseFollow, kind: string): AllocationOptimised {
    const ops = new Map<string, AllocationBookingOp>();
    for (const [id, op] of marks.ops) {
        const at = follow(kind, id);
        if (at !== undefined) ops.set(at, op);
    }
    const links = new Map<string, ReadonlySet<string>>();
    for (const [id, kilns] of marks.links) {
        const at = follow(kind, id);
        if (at !== undefined) links.set(at, kilns);
    }
    const ghosts: AllocationGhost[] = [];
    for (const ghost of marks.ghosts) {
        const id = follow(kind, ghost.id);
        if (id !== undefined) ghosts.push(sameKey(id, ghost.id) ? ghost : { ...ghost, id });
    }
    const resources = new Set<string>();
    for (const kilns of links.values()) for (const kiln of kilns) resources.add(kiln);
    return { ops, ghosts, lanes: marks.lanes, requestsChanged: marks.requestsChanged, links, resources };
}

/** What the bound optimiser is called with, as the tag held it to, and the bookings' record type. */
export interface AllocationOptimiseTypes {
    readonly request: EastType;
    readonly result: EastType;
    /** The bookings' record type, `Dict<K, R>`: what the answer's patch is read by, its keys at the record's own key type. */
    readonly record: DictType<EastType, EastType>;
}

/**
 * The request and result types over the app's booking record: what the bound
 * optimiser is called with, as the tag held it to.
 *
 * @param keyType - The booking kind's record's key type
 * @param rowType - The booking kind's row type
 * @returns The request and result East types, and the bookings' record type
 */
export function allocationOptimiseTypes(keyType: EastType, rowType: EastType): AllocationOptimiseTypes {
    const record = DictType(keyType, rowType);
    return { request: AllocationOptimiseRequestType, result: AllocationOptimiseResultTypeFor(record), record };
}

/**
 * The run's request (R1, R26, O3; east-workspace#1622, rule 1): the day in
 * view, the run's number and the rail's narrowing. No row: the function reads
 * the bookings, the requests and the resources itself, the board's unsaved edits
 * laid over them.
 *
 * @param day - The plan day
 * @param slice - Each rail source's narrowing now
 * @param run - The run's number
 * @returns The request
 */
export function allocationOptimiseRequest(day: Date, slice: OptimiseSlice, run: number): AllocationOptimiseRequest {
    return { day, run: BigInt(run), slice };
}

/**
 * Where a booking stands, as its provenance and its ghost say it: `B-1 06:15 on
 * K-203`, `B-2 10:35 · not linked`.
 *
 * @param value - The payload: the lanes' labels
 * @param context - Every resource, by key
 * @param booking - The booking
 * @param told - The word before its resource, `on` unless given; and the day it is told from, which a booking of another
 *   day says its own beside: `B-1 Tue 11 06:15 on K-203`
 * @returns The words
 */
export function allocationPlaceWords(value: AllocationValue, context: Context, booking: Booking, told: { readonly joins?: string | undefined; readonly from?: Date | undefined } = {}): string {
    const lane = value.lanes.find(l => sameKey(l.key, booking.lane))?.label ?? booking.lane;
    const first = allocationsOf(booking)[0];
    const on = first === undefined ? " · not linked" : ` ${told.joins ?? "on"} ${context.resources.get(first.key)?.label ?? first.key}`;
    return `${lane} ${formatDatePattern(told.from === undefined || sameDay(told.from, booking.at) ? "HH:mm" : "ddd DD HH:mm", booking.at)}${on}`;
}

/** What a landing is made over. */
export interface AllocationLanding {
    readonly value: AllocationValue;
    readonly domain: AllocationDomain;
    /** The bookings' record type. */
    readonly types: AllocationOptimiseTypes;
    /** The editing the step is recorded in. */
    readonly editing: AllocationEditing;
    /** A row as the page holds it, read by its key where it holds none: what the answer lands on. */
    readonly held: (kind: string, id: string) => option<unknown> | undefined;
    readonly request: AllocationOptimiseRequest;
    readonly result: AllocationOptimiseResult;
    /** The step's label — `Elara run #7`. */
    readonly label: string;
    /** The run's number, formatted, for the provenance. */
    readonly runText: string;
    /** The day's words, which a refusal names. */
    readonly period: string;
    /** The day as drafted before the run: where a ghost goes, and what the provenance says a booking was. */
    readonly plan: Day;
    readonly context: Context;
    /** What earlier runs left on the bookings, still the session's drafts. */
    readonly before: AllocationOptimised | undefined;
    /** Whether the day takes edits as the answer lands: the status of the period holding it, stored and drafted, one that does. */
    readonly open: boolean;
    /** The period the board publishes — the day, or its week (#1550): what a refusal over one that takes no edit names. */
    readonly unit: "day" | "week";
    /** The board's words: a refusal's. */
    readonly m: Pick<AllocationMessages, "optimiseClosed">;
}

/**
 * The result landed (R7, R8, R10, §12; east-workspace#1622, rules 7, 8, 10,
 * 11): the answer's patch landed key by key on the bookings the page holds, and
 * recorded as one step of the history, origin `optimise`. A booking the
 * result adds is an add — booked, its request leaves the Requests tab; one it
 * changes is a change, with a ghost at its old lane slot when it moved; one
 * it drops is a remove, its ghost where it stood, its request back in
 * Requests (§9.5). A result that changes nothing records nothing and leaves
 * what earlier runs left as it is (R10); one that does lays its operations,
 * its ghosts and its links over theirs. One that changes a booking outside the
 * day it was asked of — where the booking stood, or where the answer puts it — is
 * refused whole, naming the booking, and so is one that changes anything of a day
 * that takes no edit, as a gesture there is (`open`); one that touches a booking
 * the page does not hold names it, to be read by its key. An answer is an edit
 * like any other (east-workspace#1709, ruling 14): a booking whose key it changes
 * moves under the key its fields build, with what the runs left on it; one a
 * booking's key refuses records nothing, saying why.
 *
 * @param args - What the landing is made over
 * @returns What the run counted, and what the runs have left on the bookings — unchanged by a run that changed nothing;
 *   the bookings to read first; a refusal, naming the booking or the key refused; `undefined` for an answer that does not fit
 *   the bookings the page holds, or one the session would not take
 */
export function landAllocationOptimise(args: AllocationLanding,
): OptimiseLanded<AllocationOptimised> | OptimiseMissing | OptimiseRefused | undefined {
    const { value, domain, types, editing, held, request, result, label, runText, period, plan, context, before, open, unit, m } = args;
    const slot = value.booking.kind.key;
    // Outside the day it was asked of (rule 11); and a day that takes no edit takes none of the answer.
    const day: Range = { from: request.day, to: new Date(request.day.getTime() + DAY) };
    const landed = landAnswer({
        kinds: [{ slot, value, domain, record: types.record, patch: result.bookings, plan, context }], editing, held, label, runText, period, unit, m,
        before: before === undefined ? undefined : new Map([[slot, before]]), standing: at => bookingStanding(at, day, () => open),
    });
    return landed === undefined || !("counts" in landed) ? landed : { counts: landed.counts, optimised: landed.optimised?.get(slot) };
}

// ── A board of panels: an answer over every booking kind ──

/**
 * What the runs left on the bookings of a board of panels, until Apply: each kind's, by its slot. A kind the latest run
 * left as it was keeps what earlier runs left on it, no lane of its changed by the latest.
 */
export type PanelsOptimised = ReadonlyMap<string, AllocationOptimised>;

/**
 * What the runs left on a board of panels' bookings, each under the key its booking stands under now
 * ({@link allocationMarksUnder}), a kind at a time.
 *
 * @param marks - What the runs left, by kind
 * @param follow - Where each booking stands now
 * @returns The marks, by kind
 */
export function panelsMarksUnder(marks: PanelsOptimised, follow: OptimiseFollow): PanelsOptimised {
    return new Map([...marks].map(([slot, left]) => [slot, allocationMarksUnder(left, follow, slot)] as const));
}

/** The answer over several booking kinds: each kind's patch of its record, by slot. */
export interface PanelsOptimiseResult {
    readonly events: Readonly<Record<string, unknown>>;
}

/** What a board of panels' optimiser is called with, as the tag held it to, and each kind's record type. */
export interface PanelsOptimiseTypes {
    readonly request: EastType;
    readonly result: EastType;
    /** Each kind's record type, `Dict<K, R>`, by its slot: what its patch is read by. */
    readonly records: ReadonlyMap<string, DictType<EastType, EastType>>;
}

/**
 * The request and result types over a board of panels' booking kinds, as the tag held the optimiser to them: a board of one
 * kind's answer is the patch of its bookings, a board of several's a patch of each kind's by its slot.
 *
 * @param kinds - Each kind's slot, and its record's key and row types
 * @returns The request and result East types, and each kind's record type
 */
export function panelsOptimiseTypes(kinds: readonly { readonly slot: string; readonly keyType: EastType; readonly rowType: EastType }[]): PanelsOptimiseTypes {
    const [only, ...others] = kinds;
    if (only !== undefined && others.length === 0) {
        const { request, result, record } = allocationOptimiseTypes(only.keyType, only.rowType);
        return { request, result, records: new Map([[only.slot, record]]) };
    }
    const records = scheduleOptimiseRecords(kinds.map(kind => [kind.slot, kind] as const));
    return { request: AllocationOptimiseRequestType, result: AllocationOptimiseResultTypeFor(records), records: new Map(Object.entries(records)) };
}

/** What a landing on a board of panels is made over: what is not here is as a board of one day's ({@link AllocationLanding}). */
export interface PanelsLanding extends Pick<AllocationLanding, "editing" | "held" | "label" | "runText" | "period" | "unit" | "m"> {
    /** The booking kinds, in the board's order: each one's bookings as drafted before the run, and which way its allocations go. */
    readonly kinds: readonly (Pick<AnswerKind, "slot" | "value" | "domain" | "plan" | "context"> & { readonly flow: "in" | "out" })[];
    readonly types: PanelsOptimiseTypes;
    readonly result: AllocationOptimiseResult | PanelsOptimiseResult;
    readonly before: PanelsOptimised | undefined;
    /** The periods whose status the board has read: a booking of any other is not its to change. */
    readonly periods: Range;
    /** Whether the period holding a moment takes edits as the answer lands: its status, stored and drafted. */
    readonly editableAt: (at: Date) => boolean;
}

/**
 * An answer landed on a board of panels: every kind's patch, all or none, as one step of the history, so one Undo takes it
 * all back. Each booking is held to its own period, where it stood and where the answer puts it: one the board has not read,
 * or that takes no edit, refuses the whole answer, naming the booking in its own kind's words.
 *
 * @param args - What the landing is made over
 * @returns As {@link landAllocationOptimise}'s, what the runs left by kind; `undefined` also for an answer with no patch for a kind
 */
export function landPanelsOptimise({ kinds, types, result, periods, editableAt, ...args }: PanelsLanding,
): OptimiseLanded<PanelsOptimised> | OptimiseMissing | OptimiseRefused | undefined {
    const answers: AnswerKind[] = [];
    for (const { flow, ...kind } of kinds) {
        const record = types.records.get(kind.slot), patch = "events" in result ? result.events[kind.slot] : result.bookings;
        if (record === undefined || patch === undefined) return undefined;
        answers.push({ ...kind, record, patch, joins: flow === "in" ? "on" : "from" });
    }
    return landAnswer({ ...args, kinds: answers, standing: at => bookingStanding(at, periods, editableAt) });
}

// ── The landing itself, over any number of kinds ──

/** Whether an answer may change a booking of a moment: it may; the period holding it takes no edit; or it is outside what the answer may change. */
type BookingStanding = "open" | "closed" | "outside";

/** Where a moment stands: outside the time an answer may change, else whether its period takes edits. */
function bookingStanding(at: Date, within: Range, open: (at: Date) => boolean): BookingStanding {
    return !meetsWindow(at, undefined, within.from, within.to) ? "outside" : open(at) ? "open" : "closed";
}

/** One booking kind as an answer lands on it. */
interface AnswerKind {
    readonly slot: string;
    readonly value: AllocationValue;
    readonly domain: AllocationDomain;
    /** Its record's type, and the answer's patch of it. */
    readonly record: DictType<EastType, EastType>;
    readonly patch: unknown;
    /** Its bookings as drafted before the run. */
    readonly plan: Day;
    readonly context: Context;
    /** The word before a booking's resource, where it is not `on`. */
    readonly joins?: string | undefined;
}

/** What an answer is landed over, whatever its kinds. */
interface AnswerLanding extends Pick<AllocationLanding, "editing" | "held" | "label" | "runText" | "period" | "unit" | "m"> {
    readonly kinds: readonly AnswerKind[];
    readonly before: PanelsOptimised | undefined;
    readonly standing: (at: Date) => BookingStanding;
}

/** Lands an answer: every kind's patch, refused whole for any one booking of any kind, recorded as one step. */
function landAnswer(args: AnswerLanding): OptimiseLanded<PanelsOptimised> | OptimiseMissing | OptimiseRefused | undefined {
    const { kinds, held, editing, label, before, runText } = args;
    const landed = landOptimisePatches<unknown>(kinds.map(({ slot, record, patch }) => ({ kind: slot, record, patch })), held);
    if (landed === undefined || "missing" in landed) return landed;
    for (const [i, diff] of landed.entries()) {
        const refused = refusalOf(kinds[i]!, diff, args);
        if (refused !== undefined) return { refused };
    }
    return recordOptimiseRun(mergeOptimiseDiffs(landed), scheduleOptimiseRecorder(editing.schedule), label, (under): PanelsOptimised =>
        new Map(kinds.map((kind, i) => [kind.slot, leftOn(kind, landed[i]!, before?.get(kind.slot), under, runText)] as const)));
}

/**
 * Why a kind's part of an answer is refused, naming the booking as the board names one — its load's code, or a reservation —
 * as the day holds it, else as its own row reads; `undefined` where nothing refuses it.
 */
function refusalOf({ slot, value, domain, plan, context }: AnswerKind, diff: OptimiseDiff<unknown>, { editing, standing, period, unit, m }: AnswerLanding): string | undefined {
    const bookingOf = (row: unknown): Booking => ({ ...value.booking.read(domain.encodeRow(row)), row }) as Booking;
    for (const op of diff.ops.values()) {
        const was = "previous" in op ? bookingOf(op.previous) : undefined;
        const now = "row" in op ? bookingOf(op.row) : undefined;
        const named = () => bookingCode(context, plan.bookings.get(op.id) ?? was ?? now!, value.labels);
        // External composite source key: refuse any add, change, or remove unconditionally.
        if (editing.schedule.externalLock(slot, op.id) !== undefined) return optimiseMessages.refusedLocked({ row: named() });
        // Locked existing booking (user `locked` rule or external source): refuse change or removal fail-closed.
        if ("previous" in op && editing.schedule.locked(slot, op.id, domain.encodeRow(op.previous)) !== undefined) return optimiseMessages.refusedLocked({ row: named() });
        // Where a booking stood, and where the answer puts it (rule 11) — a booking an instant, at its time.
        const stands = [was, now].flatMap(booking => booking === undefined ? [] : [standing(booking.at)]);
        if (stands.includes("outside")) return optimiseMessages.refusedOutside({ row: named(), period });
        // A period that takes no edit — published, or closed, as it stands as the answer lands — takes none of the answer, as
        // it takes no gesture.
        if (stands.includes("closed")) return m.optimiseClosed({ booking: named(), removes: op.op === "del", unit });
    }
    return undefined;
}

/**
 * What a run leaves on a kind's bookings, over what the earlier runs left: each under the key its booking stands under now. A
 * booking it touched again is its, and an earlier ghost of it gives way.
 */
function leftOn({ slot, value, domain, plan, context, joins }: AnswerKind, diff: OptimiseDiff<unknown>, before: AllocationOptimised | undefined, under: OptimiseUnder, runText: string): AllocationOptimised {
    const bookingUnder = (id: string): string => under(slot, id);
    const touched = new Set([...diff.ops.values()].map(op => bookingUnder(op.id)));
    const earlier = before === undefined ? undefined : allocationMarksUnder(before, under, slot);
    const ops = new Map<string, AllocationBookingOp>(earlier?.ops ?? []);
    const links = new Map<string, ReadonlySet<string>>(earlier?.links ?? []);
    const ghosts = (earlier?.ghosts ?? []).filter(ghost => !touched.has(ghost.id));
    const lanes = new Set<string>();
    let requestsChanged = false;
    /** Where a booking stood, as a ghost. */
    const ghostOf = (id: string, op: AllocationGhost["op"], was: Booking): AllocationGhost => ({
        id, op, run: runText, lane: was.lane, at: was.at, label: bookingCode(context, was, value.labels), where: allocationPlaceWords(value, context, was, { joins }),
        title: op === "del" ? optimiseMessages.ghostRemoved({ run: runText }) : optimiseMessages.ghostMoved({ run: runText }), booking: was,
    });
    for (const op of diff.ops.values()) {
        // What the run leaves on the booking, by the key it stands under now; what it was before the run, by the key it had.
        const id = bookingUnder(op.id);
        const was = plan.bookings.get(op.id);
        if (op.op === "del") {
            ops.delete(id);
            links.delete(id);
            if (was === undefined) continue;
            lanes.add(was.lane);
            if (was.request.type === "some") requestsChanged = true;
            ghosts.push(ghostOf(id, "del", was));
            continue;
        }
        // The row's roles, as the kind reads them: where the booking is now.
        const roles = value.booking.read(domain.encodeRow(op.row));
        lanes.add(roles.lane);
        if (op.op === "add" || was === undefined) {
            ops.set(id, { op: "add", run: runText, provenance: optimiseMessages.entryAdded({ run: runText }) });
            if (roles.request.type === "some") requestsChanged = true;
            if (roles.allocations.size > 0) links.set(id, new Set(roles.allocations.keys()));
            continue;
        }
        ops.set(id, { op: "chg", run: runText, provenance: optimiseMessages.entryChanged({ previous: allocationPlaceWords(value, context, was, { joins, from: roles.at }), run: runText }) });
        lanes.add(was.lane);
        // The allocations this run added or changed, with an earlier run's the booking still has: the links the highlight draws.
        const allocations = new Set([...(links.get(id) ?? [])].filter(kiln => roles.allocations.has(kiln)));
        for (const [kiln, quantity] of roles.allocations) {
            const had = was.allocations.get(kiln);
            if (had === undefined || compareFloat(had, quantity) !== 0) allocations.add(kiln);
        }
        if (allocations.size > 0) links.set(id, allocations); else links.delete(id);
        // Booked or unbooked: the request leaves or returns.
        if (was.request.type !== roles.request.type || (was.request.type === "some" && roles.request.type === "some" && !sameKey(was.request.value, roles.request.value))) requestsChanged = true;
        // Moved to another lane slot: a ghost where it stood.
        if (!sameKey(was.lane, roles.lane) || compareDate(was.at, roles.at) !== 0) ghosts.push(ghostOf(id, "from", was));
    }
    const resources = new Set<string>();
    for (const kilns of links.values()) for (const kiln of kilns) resources.add(kiln);
    return { ops, ghosts, lanes, requestsChanged, links, resources };
}

/**
 * The commands while a run is out (R2): the day takes no gesture — every
 * command refused, Publish off — the session the views read kept, so they
 * keep drawing their drafts while nothing is written.
 *
 * @param commands - The commands
 * @returns The commands, locked
 */
export function lockAllocationCommands(commands: AllocationCommands): AllocationCommands {
    const refused = () => false;
    const nothing = () => undefined;
    return {
        ...commands, available: false, canEdit: () => false,
        remove: nothing, revert: nothing, unlink: nothing, unbook: nothing, publish: nothing,
        setQuantity: refused, setAmount: refused, row: refused, field: refused, split: refused, setAllocation: refused, land: refused, divide: refused, resize: refused,
        move: refused, link: refused, fill: refused,
        book: refused, replace: refused, fillWith: refused, reserve: refused, restore: refused, restoreInto: refused,
    };
}
