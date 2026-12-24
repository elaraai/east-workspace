/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The board's drags (#2095), on the shared drag grammar
 * (`drag.ts`): what is dragged — a booking's card, an end
 * of it, its connector, one of its links, when an allocation lands, or a Library card —
 * and onto what — a bin of a lane, a booking, a resource, a bin of a
 * resource's row — each naming its kind or its slot, so a board of several
 * kinds has one surface; and the one verdict a drop gets.
 *
 * A drop onto a resource, or of one, takes the kind's fit's verdict; while
 * that answer is on its way the caption says so, and the drop waits for it. A
 * lane that is taken refuses in the words its command would. A picked Library
 * card is asked and answered as a drag of it is.
 *
 * A lane of a panel that runs across is one drop cell, its bin the one under
 * the pointer: a card keeps the bin it was picked up by under the pointer, and
 * a card's end is dragged along its own lane alone, a whole bin at a time.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrayType, StringType, equalFor, parseFor, printFor, type option } from "@elaraai/east";
import {
    useDragLayerOptional, useDragMessages, useDragTarget, type CellCoord, type DragEventValue, type DragPayload, type DragTargetConfig, type DropCellOptions, type DropVeto,
} from "@elaraai/east-ui-components";
import { linkedQuantity } from "./actions.js";
import { shareOut, stretched } from "./amounts.js";
import { landingNeeds, needsText } from "./allocations-model.js";
import { DragRestStore, type Refusal, type Verdict } from "./drag.js";
import { bookingCode, codeOf } from "./inspector-model.js";
import { binLength, binsIn, binsOf, firstFreeBin, laneTaken, type LaneBin } from "./lane-time.js";
import { allocationWords, compareDate, compareFloat, dayKey, parseDay, type Booking, type Fit } from "./model.js";
import { a, lower, one, other } from "./nouns.js";
import type { FitReply, Placement } from "./panel-fit.js";
import { binNoun, standText, startText, timeText, whenText, type HolderBoard, type KindBoard, type PanelsBoard } from "./panels-board.js";
import { landsOn } from "./stock.js";

const sameKey = equalFor(StringType);
const PartsType = ArrayType(StringType);
const printParts = printFor(PartsType), parseParts = parseFor(PartsType);

/** What a Library card of the board carries: a request to book, a booking the drafts removed, or a resource. */
export type PanelCardGrip =
    | { readonly type: "request"; readonly kind: string; readonly request: string }
    | { readonly type: "removed"; readonly kind: string; readonly booking: string }
    | { readonly type: "resource"; readonly slot: string; readonly resource: string };
/** What a drag carries: a booking's card, an end of it, its connector, one of its links, when one of its allocations lands, or a Library card. */
export type PanelGrip =
    | { readonly type: "body" | "port"; readonly kind: string; readonly booking: string }
    | { readonly type: "link" | "land"; readonly kind: string; readonly booking: string; readonly resource: string }
    | { readonly type: "stretch"; readonly kind: string; readonly booking: string; readonly lane: string; readonly edge: "start" | "end" }
    | PanelCardGrip;

/** Where a drag rests: a bin of a lane, a booking — its card, or its row in the Table — a resource's row, or a bin of it. */
export type PanelTarget =
    | { readonly type: "lane"; readonly kind: string; readonly lane: string; readonly at: Date }
    | { readonly type: "booking"; readonly kind: string; readonly booking: string }
    | { readonly type: "resource"; readonly slot: string; readonly resource: string }
    | { readonly type: "bin"; readonly slot: string; readonly resource: string; readonly at: Date };

/** The parts of a grip, or of a target, as one text: what a coordinate, a card's key and a cache name it by. */
const gripParts = (grip: PanelGrip): string[] => grip.type === "resource" ? [grip.type, grip.slot, grip.resource] : grip.type === "request" ? [grip.type, grip.kind, grip.request]
    : grip.type === "link" || grip.type === "land" ? [grip.type, grip.kind, grip.booking, grip.resource]
        : grip.type === "stretch" ? [grip.type, grip.kind, grip.booking, grip.lane, grip.edge] : [grip.type, grip.kind, grip.booking];
const targetParts = (target: PanelTarget): string[] => target.type === "lane" ? [target.type, target.kind, target.lane, dayKey(target.at)]
    : target.type === "booking" ? [target.type, target.kind, target.booking] : target.type === "resource" ? [target.type, target.slot, target.resource]
        : [target.type, target.slot, target.resource, dayKey(target.at)];

/** A grip's identity, and a target's. */
export const panelGripKey = (grip: PanelGrip): string => printParts(gripParts(grip));
export const panelTargetKey = (target: PanelTarget): string => printParts(targetParts(target));

/** The grip a text names, as {@link panelGripKey} wrote it: a Library card's key, or a coordinate's row. */
export function panelGripOf(text: string): PanelGrip | undefined {
    const read = parseParts(text);
    if (!read.success) return undefined;
    const [type, of, thing, resource, edge] = read.value;
    if (of === undefined || thing === undefined) return undefined;
    switch (type) {
        case "body": case "port": case "removed": return { type, kind: of, booking: thing };
        case "link": case "land": return resource === undefined ? undefined : { type, kind: of, booking: thing, resource };
        case "stretch": return resource === undefined || (edge !== "start" && edge !== "end") ? undefined : { type, kind: of, booking: thing, lane: resource, edge };
        case "request": return { type, kind: of, request: thing };
        case "resource": return { type, slot: of, resource: thing };
        default: return undefined;
    }
}

/** The target a text names, as {@link panelTargetKey} wrote it; or a lane across, as {@link panelLaneCoord} names it, and the bin its slot does. */
export function panelTargetOf(text: string, slot = ""): PanelTarget | undefined {
    const read = parseParts(text);
    if (!read.success) return undefined;
    const [type, of, thing, when] = read.value;
    if (of === undefined || thing === undefined) return undefined;
    if (type === "across") {
        const bin = parseDay(slot);
        return bin.success ? { type: "lane", kind: of, lane: thing, at: bin.value } : undefined;
    }
    if (type === "booking") return { type, kind: of, booking: thing };
    if (type === "resource") return { type, slot: of, resource: thing };
    const at = when === undefined ? undefined : parseDay(when);
    if (at?.success !== true) return undefined;
    return type === "lane" ? { type, kind: of, lane: thing, at: at.value } : type === "bin" ? { type, slot: of, resource: thing, at: at.value } : undefined;
}

/** A lane that runs across, as one text: the row every bin of it has. */
const acrossKey = (kind: string, lane: string): string => printParts(["across", kind, lane]);
/** A lane that runs across as the drag grammar's coordinate, at one of its bins. */
export const panelLaneCoord = (surface: string, kind: string, lane: string, at: Date): CellCoord => ({ surface, row: acrossKey(kind, lane), slot: dayKey(at) });
/** A grip on the board as the drag grammar's coordinate: what a drag's source is given. */
export const panelGripCoord = (surface: string, grip: PanelGrip): Required<CellCoord> => grip.type === "stretch"
    // A card's end moves along its own lane: the grammar takes it there alone.
    ? { surface, row: acrossKey(grip.kind, grip.lane), slot: "", event: panelGripKey(grip) } : { surface, row: panelGripKey(grip), slot: "", event: "" };
/** A target as the drag grammar's coordinate: what a drop cell is given. */
export const panelTargetCoord = (surface: string, target: PanelTarget): CellCoord => ({ surface, row: panelTargetKey(target), slot: "" });

/** The Library list a board's cards of a slot are dragged from: a `requests` slot's, or a panel's. */
export const panelLibraryId = (surface: string, slot: string): string => `${surface}.library.${slot}`;

/** What a kind's fit is asked for a grip: the placements it would make, and what each is of. */
export interface Asked { readonly kind: KindBoard; readonly placements: readonly Placement[]; readonly of: readonly { readonly booking: string | undefined; readonly resource: string }[] }

const NOTHING: Verdict = { allowed: false, caption: "", warn: false, refusal: undefined, pending: false, run: undefined };
const WAITING: Verdict = { allowed: true, caption: "checking fits…", warn: false, refusal: undefined, pending: true, run: undefined };
const taken = (caption: string, run: () => boolean): Verdict => ({ allowed: true, caption, warn: false, refusal: undefined, pending: false, run });
const refused = (caption: string, word: string, text: string, reason?: string): Verdict => ({ allowed: false, caption, warn: false, refusal: { word, text }, reason, pending: false, run: undefined });

/** What the verdicts read of the board. */
export type DragBoard = Pick<PanelsBoard, "payload" | "kinds" | "kindOf" | "holderOf" | "day">;

const nameOf = (holder: HolderBoard | undefined, resource: string): string => holder?.byKey.get(resource)?.label ?? resource;
const laneName = (kind: KindBoard, lane: string): string => kind.value.lanes.find(l => sameKey(l.key, lane))?.label ?? lane;
/** Where a booking is, or would go, in words: `B1 09:30`. */
const placeText = (kind: KindBoard, lane: string, at: Date): string => `${laneName(kind, lane)} ${startText(kind, at)}`;
const requestKey = (request: option<string>): string | undefined => request.type === "some" ? request.value : undefined;

/** A booking as the drafts, or, for one they removed, as the record holds it. */
const bookingOf = (kind: KindBoard, id: string): Booking | undefined => kind.plan.bookings.get(id) ?? kind.held.bookings.get(id);

/** How many bins a request's booking takes: its duration, in whole bins, else one. */
export function binsOfRequest(kind: KindBoard, request: string | undefined): number {
    const duration = request === undefined ? undefined : kind.value.durations.get(request);
    return duration === undefined || !kind.value.booking.span ? 1 : binsIn(Number(allocationWords().ms(duration)), kind.bin);
}

/**
 * Where a request, or a booking the drafts removed, goes when it is dropped on a resource: the first bin of the plan day with
 * room for it, in the lanes that show.
 *
 * @param board - The board
 * @param kind - Its kind
 * @param bins - How many bins it takes
 * @returns The bin; `undefined` where no lane has room
 */
export function firstFree(board: Pick<PanelsBoard, "payload" | "day">, kind: KindBoard, bins: number): LaneBin | undefined {
    const panel = board.payload.panels.find(p => sameKey(p.slot, kind.lanes)), visible = kind.lanesShown.keys;
    const lanes = kind.value.lanes.flatMap(lane => visible.type === "some" && !visible.value.has(lane.key) ? [] : [{ key: lane.key, offset: binLength(lane.offset) }]);
    return firstFreeBin(board.day, panel?.hours ?? { from: 0, to: 24 }, kind.bin, lanes, kind.plan.bookings, bins);
}

/**
 * What a grip asks each fit: a request on every resource, a link's or a connector's quantity on each it is not on, a resource
 * with each booking of the day not on it.
 *
 * @param board - The board
 * @param grip - What is dragged, or picked
 * @returns What each kind's fit is asked; empty for a grip no fit judges
 */
export function askedOf(board: DragBoard, grip: PanelGrip): Asked[] {
    if (grip.type === "body" || grip.type === "land" || grip.type === "stretch") return [];
    if (grip.type === "resource") {
        // A fit that says what a resource takes is asked that once ({@link judgeTake}), and no placement.
        return (board.holderOf(grip.slot)?.kinds ?? []).filter(kind => !kind.across && kind.fit.takes === undefined).map((kind): Asked => {
            const rows = [...kind.today.plan.bookings].flatMap(([id, booking]) => {
                const moved = booking.allocations.has(grip.resource) || booking.request.type === "none" ? undefined : linkedQuantity(booking, undefined);
                return moved === undefined ? [] : [{ id, booking, moved }];
            });
            return {
                kind, of: rows.map(({ id }) => ({ booking: id, resource: grip.resource })),
                placements: rows.map(({ id, booking, moved }): Placement => ({
                    booking: id, request: requestKey(booking.request), label: bookingCode(kind.context, booking, kind.value.labels), resource: grip.resource, quantity: moved.quantity,
                    at: moved.from === undefined ? booking.at : landsOn(booking, moved.from), from: moved.from,
                })),
            };
        });
    }
    const kind = board.kindOf(grip.kind), holder = kind === undefined ? undefined : board.holderOf(kind.holder);
    // One that has an amount in each bin of its own lane asks no fit: the board holds the lane to what it takes.
    if (kind === undefined || holder === undefined || kind.across) return [];
    if (grip.type === "request" || grip.type === "removed") {
        const booking = grip.type === "removed" ? kind.held.bookings.get(grip.booking) : undefined;
        const request = grip.type === "request" ? grip.request : booking === undefined ? undefined : requestKey(booking.request);
        const quantity = booking?.quantity ?? (request === undefined ? undefined : kind.context.requests.get(request)?.quantity);
        if (request === undefined || quantity === undefined) return [];
        const land = firstFree(board, kind, booking === undefined ? binsOfRequest(kind, request) : binsOf(booking, kind.bin)), label = codeOf(kind.context, request);
        return [{ kind, of: holder.resources.map(({ key }) => ({ booking: undefined, resource: key })),
            placements: holder.resources.map(({ key }): Placement => ({ booking: undefined, request, label, resource: key, quantity, at: land?.at ?? board.day, from: undefined })) }];
    }
    const booking = kind.plan.bookings.get(grip.booking), moved = booking === undefined ? undefined : linkedQuantity(booking, grip.type === "link" ? grip.resource : undefined);
    if (booking === undefined || moved === undefined) return [];
    const at = moved.from === undefined ? booking.at : landsOn(booking, moved.from), label = bookingCode(kind.context, booking, kind.value.labels);
    const to = holder.resources.filter(({ key }) => !booking.allocations.has(key));
    return [{ kind, of: to.map(({ key }) => ({ booking: grip.booking, resource: key })),
        placements: to.map(({ key }): Placement => ({ booking: grip.booking, request: requestKey(booking.request), label, resource: key, quantity: moved.quantity, at, from: moved.from })) }];
}

/** What a kind's fit says of one thing it was asked. */
type Judged = { readonly state: "judged"; readonly fit: Fit | undefined } | Exclude<FitReply, { state: "judged" }>;

/** Whether a grip is a resource a kind's free bin may be held on for no request yet: one of its own, where its fit judges that. */
export const holdsFor = (kind: Pick<KindBoard, "across" | "holder" | "fit">, grip: PanelGrip | undefined): grip is Extract<PanelGrip, { type: "resource" }> =>
    grip?.type === "resource" && !kind.across && kind.fit.takes !== undefined && sameKey(kind.holder, grip.slot);

/** What a kind's fit says of a resource put on one of its bookings, or held in a free bin for no request yet: one question of what it takes, where its fit answers that. */
function judgeTake(asked: readonly Asked[], kind: KindBoard, booking: string | undefined, resource: string): Judged {
    if (kind.fit.takes === undefined) return judge(asked, kind, booking, resource);
    const reply = kind.fit.takes.reply(resource);
    return reply.state === "judged" ? { state: "judged", fit: booking === undefined ? reply.reserve : reply.booking(booking) } : reply;
}

function judge(asked: readonly Asked[], kind: KindBoard, booking: string | undefined, resource: string): Judged {
    const about = asked.find(({ kind: of }) => sameKey(of.slot, kind.slot));
    const at = about?.of.findIndex(of => sameKey(of.resource, resource) && (booking === undefined ? of.booking === undefined : of.booking !== undefined && sameKey(of.booking, booking))) ?? -1;
    if (about === undefined || at < 0) return { state: "judged", fit: undefined };
    const reply = kind.fit.reply(about.placements);
    return reply.state === "judged" ? { state: "judged", fit: reply.verdicts[at] } : reply;
}

/** A verdict from the fit's: taken with its caption and its warning, refused in its words, or waiting. */
function verdictOfFit(judged: Judged, words: { readonly word: string; readonly code: string; readonly name: string; readonly caption: string; readonly refuses?: (reason: string) => string }, run: () => boolean): Verdict {
    if (judged.state === "pending") return WAITING;
    if (judged.state === "unavailable") return { ...refused("fits unavailable", words.word, `Fits couldn't be checked: ${judged.why}.`), unavailable: judged.why };
    const { fit } = judged;
    if (fit === undefined) return { ...refused("no verdict from the fit", words.word, `The fit gave no verdict for ${words.name}.`), unnamed: true };
    if (fit.type === "refused") return refused(fit.value.reason, words.word, words.refuses?.(fit.value.reason) ?? `${words.code} can’t go into ${words.name}: ${fit.value.reason}.`, fit.value.reason);
    const warn = fit.value.warn.type === "some" ? fit.value.warn.value : undefined;
    return { ...taken(`${words.caption}${warn === undefined ? "" : ` · ${warn}`}`, run), warn: warn !== undefined, reason: fit.value.why };
}

/**
 * Why a lane has no room for a booking over some bins, as a drop and a chooser say it.
 *
 * @param kind - The booking's kind
 * @param lane - The lane
 * @param at - Where the booking would start
 * @param bins - How many bins it takes
 * @param except - Bookings that are not in its way: itself, as it moves
 * @returns `D-12 is there until 10:30`; `undefined` where there is room
 */
export function inTheWay(kind: KindBoard, lane: string, at: Date, bins: number, except: ReadonlySet<string>): string | undefined {
    const { span, amounts } = kind.value.booking;
    // One with an amount in each bin may stand over another: what its lane takes is an amount a bin.
    if (!span || amounts) return undefined;
    const there = laneTaken(kind.plan.bookings, lane, at, new Date(at.getTime() + bins * kind.bin), kind.bin, except);
    return there === undefined ? undefined : `${bookingCode(kind.context, kind.plan.bookings.get(there.id)!, kind.value.labels)} is there until ${timeText(there.until)}`;
}

/** Where a booking lands in a bin of a kind with no end: after the bookings already in it, a minute each (A37). */
function batched(kind: KindBoard, lane: string, at: Date, except: string | undefined): Date {
    if (kind.value.booking.span) return at;
    const until = at.getTime() + kind.bin;
    const last = [...kind.plan.bookings].reduce((late, [id, booking]) => sameKey(booking.lane, lane) && (except === undefined || !sameKey(id, except))
        && booking.at.getTime() >= at.getTime() && booking.at.getTime() < until ? Math.max(late, booking.at.getTime()) : late, -1);
    return last < 0 ? at : new Date(last + 60_000);
}

/**
 * A drop's verdict (see the module docs).
 *
 * @param board - The board
 * @param asked - What the grip asks each kind's fit
 * @param grip - What is dragged
 * @param target - Where it rests
 * @param ranks - The grip's best fits, best first: a resource among them says which it is
 * @returns The verdict: its caption, why it is refused, and its command
 */
export function panelVerdict(board: DragBoard, asked: readonly Asked[], grip: PanelGrip, target: PanelTarget, ranks: readonly string[] = []): Verdict {
    if (grip.type === "resource" && target.type === "lane") {
        // On a free bin it is held there for no request yet: a reservation, which the drop of a request then fills.
        const kind = board.kindOf(target.kind), name = nameOf(board.holderOf(grip.slot), grip.resource);
        if (kind === undefined || !sameKey(kind.holder, grip.slot) || kind.fit.takes === undefined) return NOTHING;
        const { labels } = kind.value, at = batched(kind, target.lane, target.at, undefined), where = placeText(kind, target.lane, at), there = inTheWay(kind, target.lane, at, 1, new Set());
        if (there !== undefined) return refused(there, `Not ${lower(labels.reserved)}`, `${name} can’t be held in ${where}: ${there}.`, there);
        return verdictOfFit(judgeTake(asked, kind, undefined, grip.resource), { word: `Not ${lower(labels.reserved)}`, code: name, name: where, caption: `reserve ${where}`, refuses: reason => `${name} can’t take ${where}: ${reason}.` },
            () => kind.commands.reserve(target.lane, at, grip.resource));
    }
    if (grip.type === "resource") {
        if (target.type !== "booking") return NOTHING;
        const kind = board.kindOf(target.kind), booking = kind?.plan.bookings.get(target.booking), name = nameOf(board.holderOf(grip.slot), grip.resource);
        if (kind === undefined || booking === undefined || !sameKey(kind.holder, grip.slot)) return NOTHING;
        const locked = kind.commands.bookingLocked(target.booking);
        if (locked !== undefined) return refused(locked, "Locked", locked);
        if (booking.allocations.has(grip.resource)) return taken("already on it", () => false);
        const code = bookingCode(kind.context, booking, kind.value.labels);
        if (kind.across) return taken(`${code} to ${name}`, () => kind.commands.move(target.booking, grip.resource, booking.at));
        return verdictOfFit(judgeTake(asked, kind, target.booking, grip.resource), { word: "Not allocated", code, name, caption: `link ${code}` }, () => kind.commands.link(target.booking, grip.resource, undefined));
    }
    const kind = board.kindOf(grip.kind);
    if (kind === undefined) return NOTHING;
    const { labels } = kind.value, booking = grip.type === "request" ? undefined : bookingOf(kind, grip.booking);
    if (grip.type !== "request") {
        if (booking === undefined) return refused("not on the board", "Not moved", `The ${one(labels.booking)} is no longer on the board.`);
        const locked = kind.commands.bookingLocked(grip.booking);
        if (locked !== undefined) return refused(locked, "Locked", locked);
    }
    const code = grip.type === "request" ? codeOf(kind.context, grip.request) : bookingCode(kind.context, booking!, labels);
    if (grip.type === "land") {
        // A landing moves along its own resource's row, a bin at a time, never to before its booking starts.
        if (target.type !== "bin" || !sameKey(target.resource, grip.resource) || !sameKey(target.slot, kind.holder)) return NOTHING;
        const starts = booking!.at, lands = lower(board.payload.stock.in), holder = board.holderOf(kind.holder);
        if (holder === undefined) return NOTHING;
        // One that would leave a draw short is refused as its Chooser refuses it.
        const land = (at: Date): Verdict => {
            const needs = landingNeeds({ kind, holder, id: grip.booking, booking: booking!, resource: grip.resource, at });
            if (needs === undefined) return taken(`${lands} ${whenText(at, board.day)}`, () => kind.commands.land(grip.booking, grip.resource, at));
            const why = needsText(needs, starts);
            return refused(why, "Not moved", `${code} can’t land at ${whenText(at, board.day)}: ${why}.`, why);
        };
        if (compareDate(target.at, starts) <= 0) {
            const at = holder.bins.findIndex(bin => compareDate(bin.from, starts) <= 0 && compareDate(bin.to, starts) > 0);
            // The bin holding its start is the start itself; one before it is too early.
            if (at < 0 || compareDate(holder.bins[at]!.from, target.at) !== 0) return refused(`${lands} once it starts`, "Not moved", `${code} starts at ${whenText(starts, board.day)}: it can’t land before that.`);
            return land(starts);
        }
        return land(target.at);
    }
    if (grip.type === "stretch") {
        if (target.type !== "lane" || !sameKey(target.kind, kind.slot) || !sameKey(target.lane, booking!.lane)) return NOTHING;
        const stand = stretched(booking!, kind.bin, grip.edge, target.at), shared = shareOut(kind.value, booking!.quantity, stand.at, stand.bins, kind.bin);
        if ("why" in shared) return refused("can’t be shared out", "Not changed", shared.why, shared.why);
        const same = stand.bins === binsOf(booking!, kind.bin) && compareDate(stand.at, booking!.at) === 0;
        return taken(standText(kind, stand), same ? () => false : () => kind.commands.resize(grip.booking, stand.bins, stand.at));
    }
    // A lane that runs across is a resource too: dropped on it whole, a booking starts there on the plan day.
    if (target.type === "resource" && kind.across && sameKey(target.slot, kind.lanes)) return panelVerdict(board, asked, grip, { type: "lane", kind: kind.slot, lane: target.resource, at: board.day });
    if (target.type === "bin") return panelVerdict(board, asked, grip, { type: "resource", slot: target.slot, resource: target.resource }, ranks);
    const word = grip.type === "body" ? "Not moved" : grip.type === "request" || grip.type === "removed" ? "Not booked" : "Not allocated";
    if (target.type === "resource") {
        const holder = board.holderOf(target.slot), name = nameOf(holder, target.resource), rank = ranks.findIndex(key => sameKey(key, target.resource)), to = `to ${name}${rank < 0 ? "" : ` · #${rank + 1}`}`;
        if (holder === undefined || !sameKey(kind.holder, target.slot)) return refused(`not from ${a(holder?.noun ?? labels.resource)}`, word, `${code} takes no ${one(holder?.noun ?? labels.resource)}.`);
        if (grip.type === "body") {
            const places = `${one(labels.lane)} ${other(binNoun(kind.bin))}`;
            return refused(`${places} only · drag its connector to change the ${one(labels.resource)}`, word,
                `${code} moves between ${places} only. To change its ${one(labels.resource)}, drag its connector.`);
        }
        if (grip.type === "link" || grip.type === "port") {
            if (booking!.allocations.has(target.resource)) return taken("already on it", () => false);
            return verdictOfFit(judge(asked, kind, grip.booking, target.resource), { word, code, name, caption: to },
                () => kind.commands.link(grip.booking, target.resource, grip.type === "link" ? grip.resource : undefined));
        }
        const land = firstFree(board, kind, booking === undefined ? binsOfRequest(kind, grip.type === "request" ? grip.request : undefined) : binsOf(booking, kind.bin));
        if (land === undefined) return refused(`no free ${one(labels.lane)}`, word, `No ${one(labels.lane)} has room for ${code} that day.`);
        return verdictOfFit(judge(asked, kind, undefined, target.resource), { word, code, name, caption: `${to} · ${placeText(kind, land.lane, land.at)}` },
            () => grip.type === "request" ? kind.commands.book(grip.request, land.lane, land.at, target.resource) : kind.commands.restore(grip.booking, land.lane, land.at, target.resource));
    }
    // A bin of a lane, or a booking in one: another kind's lanes take none of this kind's.
    if (!sameKey(target.kind, kind.slot)) {
        const lanes = board.kindOf(target.kind)?.value.labels.lane;
        return refused(`goes in ${a(labels.lane)}`, word, `${code} goes in ${a(labels.lane)}${lanes === undefined ? "" : `, not ${a(lanes)}`}.`);
    }
    if (grip.type === "link" || grip.type === "port") return refused(`drop on ${a(labels.resource)}`, word, `To allocate ${code}, drop its link on ${a(labels.resource)}.`);
    const on = target.type === "booking" ? kind.plan.bookings.get(target.booking) : undefined;
    if (target.type === "booking" && on === undefined) return NOTHING;
    if (target.type === "booking" && grip.type === "body" && sameKey(target.booking, grip.booking)) return taken(`to ${placeText(kind, on!.lane, on!.at)}`, () => false);
    // A booking kept for no request yet is filled by what is dropped on it.
    if (target.type === "booking" && on!.request.type === "none") {
        const into = target.booking, locked = kind.commands.bookingLocked(into);
        if (locked !== undefined) return refused(locked, "Locked", locked);
        const fills = () => grip.type === "request" ? kind.commands.fillWith(into, grip.request) : grip.type === "removed" ? kind.commands.restoreInto(grip.booking, into) : kind.commands.fill(grip.booking, into);
        // What its resource can take, of the day without it: one question, whatever is dropped on it.
        const [held] = on!.allocations.keys(), takes = kind.across ? undefined : kind.fit.takes;
        if (held === undefined || takes === undefined) return taken(`into the ${one(labels.reservation)} at ${placeText(kind, on!.lane, on!.at)}`, fills);
        const name = nameOf(board.holderOf(kind.holder), held), reply = takes.reply(held, into), request = grip.type === "request" ? grip.request : requestKey(booking!.request);
        return verdictOfFit(reply.state === "judged" ? { state: "judged", fit: grip.type === "body" ? reply.booking(grip.booking) : request === undefined ? undefined : reply.request(request) } : reply,
            { word, code, name, caption: `into the ${one(labels.reservation)} on ${name}` }, fills);
    }
    const lane = target.type === "lane" ? target.lane : on!.lane;
    const at = batched(kind, lane, target.type === "lane" ? target.at : on!.at, grip.type === "body" ? grip.booking : undefined);
    const bins = booking === undefined ? binsOfRequest(kind, grip.type === "request" ? grip.request : undefined) : binsOf(booking, kind.bin);
    const there = inTheWay(kind, lane, at, bins, new Set(grip.type === "body" ? [grip.booking] : []));
    if (there !== undefined) return refused(there, word, `${code} can’t go in ${placeText(kind, lane, at)}: ${there}.`, there);
    if (grip.type === "body") {
        const home = sameKey(booking!.lane, lane) && compareDate(booking!.at, at) === 0;
        return taken(`to ${placeText(kind, lane, at)}`, home ? () => false : () => kind.commands.move(grip.booking, lane, at));
    }
    return taken(`to ${placeText(kind, lane, at)}`, () => grip.type === "request" ? kind.commands.book(grip.request, lane, at, undefined) : kind.commands.restore(grip.booking, lane, at, undefined));
}

/** The board's drags, as its parts read them. */
export interface PanelsDrag {
    /** The board's one drag surface. */
    readonly surface: string;
    /** Whether the board takes drags. */
    readonly enabled: boolean;
    /** What is being dragged; with nothing under way, `subject` is the Library card picked. */
    readonly grip: PanelGrip | undefined;
    readonly subject: PanelGrip | undefined;
    /** The grip under a pointer-down: the fits are asked about it before the drag needs them. */
    readonly arm: (grip: PanelGrip, bin?: number) => void;
    /** Which bin of a card that runs across it was picked up by, from its first: the bin that stays under the pointer. */
    readonly pickedAt: () => number;
    /** What a drop would do. It asks the fits nothing. */
    readonly verdict: (grip: PanelGrip, target: PanelTarget) => Verdict;
    /** Asks what a drop on one target alone needs answered: what may fill a reservation (A38). The rest is asked as a grip is taken up. */
    readonly askAt: (target: PanelTarget) => void;
    /** The subject's fits, by resource, best first; empty until they are known, and for a subject that asks none. */
    readonly fits: ReadonlyMap<string, Fit>;
    readonly ranks: readonly string[];
    /** How its fits are ranked, in the fit's words; `""` until they are known. */
    readonly basis: string;
    /** Whether an answer about the subject is still on its way. */
    readonly pending: boolean;
    readonly gripOfPayload: (payload: DragPayload) => PanelGrip | undefined;
    readonly gripOfEvent: (event: DragEventValue) => PanelGrip | undefined;
    /** Where the drag rests: what the panels' marks and their links read, without a render of the board. */
    readonly rest: DragRestStore<PanelTarget>;
    /** A target's name, for what the drag layer says to a screen reader. */
    readonly name: (target: PanelTarget) => string;
}

/**
 * A drop target of the board's, as the shared drag layer takes it: its veto and the ghost's caption, both the board's one
 * verdict for it, and where the drag rests told to the board.
 *
 * @param drag - The board's drags
 * @param target - What the target is
 * @returns The veto and the options a `useDropCell` takes, at {@link panelTargetCoord}
 */
export function panelDropTarget(drag: PanelsDrag, target: PanelTarget): { veto: DropVeto; options: DropCellOptions } {
    const { veto, options } = dropAt(drag, () => target, () => target);
    return { veto, options: { ...options, onLeave: () => drag.rest.leave(target) } };
}

/** The veto and the options of a drop cell whose target is one place, or, along a lane across, the bin a drop names. */
function dropAt(drag: PanelsDrag, ofEvent: (event: DragEventValue) => PanelTarget | undefined, ofCoord: (coord: CellCoord) => PanelTarget | undefined): { veto: DropVeto; options: DropCellOptions } {
    return {
        veto: (candidate: DragEventValue) => {
            const grip = drag.gripOfEvent(candidate), target = ofEvent(candidate);
            return grip !== undefined && target !== undefined && drag.verdict(grip, target).allowed;
        },
        options: {
            accepts: (payload: DragPayload) => drag.gripOfPayload(payload) !== undefined,
            caption: (coord: CellCoord, payload: DragPayload, allowed: boolean) => {
                const grip = drag.gripOfPayload(payload), target = ofCoord(coord);
                if (grip === undefined || target === undefined) return undefined;
                drag.rest.rest(target, allowed);
                drag.askAt(target);
                const verdict = drag.verdict(grip, target);
                return { text: verdict.caption, warn: verdict.warn };
            },
            onLeave: () => { const at = drag.rest.get(); if (at !== undefined) drag.rest.leave(at.target); },
            name: (coord: CellCoord) => { const target = ofCoord(coord); return target === undefined ? "" : drag.name(target); },
        },
    };
}

/** Where a delivered drag event lands: the target its coordinate names. */
const targetOfEvent = (event: DragEventValue): PanelTarget | undefined => {
    const to = event.type === "move" ? event.value.to : event.type === "add" ? event.value.into : event.type === "resize" ? event.value.event : undefined;
    return to === undefined ? undefined : panelTargetOf(to.row, to.slot);
};

/**
 * A lane that runs across, as a drop target of the board's: one cell, its target the bin the drop's coordinate names
 * ({@link panelLaneCoord}).
 *
 * @param drag - The board's drags
 * @returns The veto and the options a `useDropCell` takes
 */
export const panelLaneDrop = (drag: PanelsDrag): { veto: DropVeto; options: DropCellOptions } => dropAt(drag, targetOfEvent, ({ row, slot }) => panelTargetOf(row, slot));

/** What {@link usePanelsDrag} takes beside the board. */
export interface PanelsDragArgs {
    readonly enabled: boolean;
    /** The Library card picked: its fits show as a drag's do. */
    readonly pick: PanelCardGrip | undefined;
    /** A refused drop's reason, or `undefined` once a drop is taken. */
    readonly onRefuse: (refusal: Refusal | undefined) => void;
}

/**
 * The board's drags: its one drag target, what is dragged, and each drop's verdict.
 *
 * @param board - The board
 * @param args - Whether it takes drags, the card picked, and where a refusal goes
 * @returns The drags
 */
export function usePanelsDrag(board: DragBoard & Pick<PanelsBoard, "storageKey">, { enabled, pick, onRefuse }: PanelsDragArgs): PanelsDrag {
    const layer = useDragLayerOptional(), surface = board.storageKey, words = useDragMessages();
    const [armed, setArmed] = useState<PanelGrip>();
    const grip = layer?.active === true ? armed : undefined, subject = grip ?? (layer?.active === true ? undefined : pick);
    const { kinds } = board, key = (of: PanelGrip | undefined) => of === undefined ? "" : panelGripKey(of);
    // What a grip asks stands for it and the kinds: worked out once, however often a verdict reads it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const made = useMemo(() => new Map<string, readonly Asked[]>(), [kinds]);
    const askedFor = (of: PanelGrip): readonly Asked[] => {
        let asked = made.get(key(of));
        if (asked === undefined) { asked = askedOf(board, of); made.set(key(of), asked); }
        return asked;
    };
    const armedKey = key(armed), pickKey = key(pick);
    useEffect(() => {
        for (const of of [armed, pick]) {
            if (of === undefined) continue;
            for (const { kind, placements } of askedFor(of)) if (placements.length > 0) kind.fit.ask(placements);
            if (of.type === "resource") for (const kind of board.holderOf(of.slot)?.kinds ?? []) if (!kind.across) kind.fit.takes?.ask(of.resource);
        }
        // The questions stand for what is held and the kinds as drafted.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [armedKey, pickKey, kinds]);
    const fits = new Map<string, Fit>();
    let pending = false, basis = "";
    // A resource's fits are of bookings: no resource is ranked for it.
    if (subject !== undefined && subject.type !== "resource") for (const { kind, placements, of } of askedFor(subject)) {
        const reply = kind.fit.reply(placements);
        if (reply.state === "pending") pending = true;
        if (reply.state === "judged") basis = reply.basis;
        if (reply.state === "judged") of.forEach(({ resource }, i) => { const fit = reply.verdicts[i]; if (fit !== undefined) fits.set(resource, fit); });
    }
    const ranks = [...fits].flatMap(([resource, fit]) => fit.type === "fits" ? [{ resource, score: fit.value.score }] : []).sort((x, y) => compareFloat(y.score, x.score)).slice(0, 3).map(({ resource }) => resource);
    const verdict = (of: PanelGrip, target: PanelTarget): Verdict => panelVerdict(board, askedFor(of), of, target, subject !== undefined && sameKey(key(of), key(subject)) ? ranks : []);
    const askAt = useCallback((target: PanelTarget): void => {
        const kind = target.type === "booking" ? kinds.find(({ slot }) => sameKey(slot, target.kind)) : undefined, on = target.type === "booking" ? kind?.plan.bookings.get(target.booking) : undefined;
        if (target.type !== "booking" || kind === undefined || kind.across || on?.request.type !== "none") return;
        const [held] = on.allocations.keys();
        if (held !== undefined) kind.fit.takes?.ask(held, target.booking);
    }, [kinds]);
    const live = useRef({ verdict, onRefuse, board });
    live.current = { verdict, onRefuse, board };
    // A drop that came before its answer waits for it, then runs or refuses.
    const deferred = useRef<{ readonly grip: PanelGrip; readonly target: PanelTarget } | undefined>(undefined);
    useEffect(() => {
        const waiting = deferred.current;
        if (waiting === undefined) return;
        const settled = verdict(waiting.grip, waiting.target);
        if (settled.pending) return;
        deferred.current = undefined;
        onRefuse(settled.allowed ? undefined : settled.refusal);
        if (settled.allowed) settled.run?.();
    });
    const lists = useMemo(() => new Set([...board.payload.kinds.map(kind => panelLibraryId(surface, kind.source)), ...[...board.payload.holders.keys()].map(slot => panelLibraryId(surface, slot))]), [board.payload, surface]);
    const gripOfPayload = useMemo(() => (payload: DragPayload): PanelGrip | undefined => payload.kind === "item" ? (lists.has(payload.from.library) ? panelGripOf(payload.from.key) : undefined)
        : panelGripOf(payload.kind === "edge" ? payload.from.event : payload.from.row), [lists]);
    const gripOfEvent = useMemo(() => (event: DragEventValue): PanelGrip | undefined => event.type === "move" ? panelGripOf(event.value.from.row)
        : event.type === "resize" ? (event.value.event.event.type === "some" ? panelGripOf(event.value.event.event.value) : undefined) : event.type === "add" && lists.has(event.value.from.library) ? panelGripOf(event.value.from.key) : undefined, [lists]);
    const name = useMemo(() => (target: PanelTarget): string => {
        const { board: now } = live.current;
        if (target.type === "resource" || target.type === "bin") return words.cell({ row: nameOf(now.holderOf(target.slot), target.resource), slot: target.type === "bin" ? whenText(target.at, now.day) : "" });
        const kind = now.kindOf(target.kind);
        if (kind === undefined) return "";
        if (target.type === "lane") return words.cell({ row: laneName(kind, target.lane), slot: startText(kind, target.at) });
        const booking = kind.plan.bookings.get(target.booking);
        return words.cell({ row: booking === undefined ? "" : bookingCode(kind.context, booking, kind.value.labels), slot: "" });
    }, [words]);
    const config = useMemo((): DragTargetConfig => {
        return {
            id: surface, sources: [...lists], kinds: { add: true, move: true, remove: false, resize: true, trash: false },
            onDrag: (event: DragEventValue) => {
                const of = gripOfEvent(event), target = targetOfEvent(event);
                if (of === undefined || target === undefined) return false;
                const now = live.current, drop = now.verdict(of, target);
                if (drop.pending) { deferred.current = { grip: of, target }; return true; }
                now.onRefuse(drop.allowed ? undefined : drop.refusal);
                return drop.allowed ? drop.run?.() ?? false : false;
            },
            // A drop a target's veto refused never reaches `onDrag`: why is said all the same.
            onRefuse: (event: DragEventValue) => {
                const of = gripOfEvent(event), target = targetOfEvent(event);
                if (of === undefined || target === undefined) return;
                const drop = live.current.verdict(of, target);
                if (!drop.allowed && !drop.pending && drop.refusal !== undefined) live.current.onRefuse(drop.refusal);
            },
        };
    }, [surface, lists, gripOfEvent]);
    useDragTarget(enabled ? config : null);
    const [rest] = useState(() => new DragRestStore<PanelTarget>(panelTargetKey));
    useEffect(() => { if (grip === undefined) rest.clear(); }, [grip, rest]);
    const picked = useRef(0), arm = useCallback((of: PanelGrip, bin = 0) => { picked.current = bin; setArmed(of); }, []), pickedAt = useCallback(() => picked.current, []);
    return { surface, enabled, grip, subject, arm, pickedAt, verdict, askAt, fits, ranks, basis, pending, gripOfPayload, gripOfEvent, rest, name };
}

