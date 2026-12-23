/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The board's drags on the shared drag grammar (`Allocation Spec.md` §9.4,
 * §9.5, §10; A22–A40): what is dragged — a booking's body, its connector or one of
 * its links, or a Library card: a request, a booking the drafts removed, a
 * resource (#1330) — and onto what — a lane hour, a card, a resource row, the
 * fits marker, a Table cell — each as a `CellCoord` of the board's one
 * surface, and the one verdict a drop gets: its caption, its refusal, and the
 * command it runs. A drop onto a resource, into a reservation, or of a
 * resource takes the app's fit's verdict; while that answer is on its way the
 * caption says so, and the drop waits for it (F2). A pick (A11) is asked and
 * answered as a drag of its card is, and its click runs the same verdict.
 * Where a drag rests is told to the board as it moves (`rest`): what its marks
 * and its links read, without a render of the board (A29, A35, A65).
 *
 * @packageDocumentation
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { none, some, variant, type option } from "@elaraai/east";
import {
    useDragLayerOptional, useDragMessages, useDragTarget, type CellCoord, type DragEventValue, type DragPayload, type DragTargetConfig, type DropCellOptions,
    type DropVeto,
} from "@elaraai/east-ui-components";
import { formatDatePattern } from "@elaraai/east-ui-components/internal";
import { linkedQuantity, type AllocationCommands } from "./actions.js";
import { fitFailure, type AllocationFit } from "./fit.js";
import { compareDate, compareFloat, dayKey, parseDay, allocationsOf, type Context, type Day, type Fit, type FitAsk, type FitResult, type Slot } from "./model.js";
import { a, lower, one, type Nouns } from "./nouns.js";
import { rowOfKey } from "./table-rows.js";

/** What a drag of something on the board carries: a booking's body (A24), its connector, or one of its links. */
export type BoardGrip = { kind: "body"; booking: string } | { kind: "port"; booking: string } | { kind: "link"; booking: string; resource: string };
/** What a Library card carries (#1330): a request to book, a committed booking the drafts removed, or a resource. */
export type LibraryGrip = { kind: "request"; request: string } | { kind: "removed"; booking: string } | { kind: "resource"; resource: string };
/** What a drag carries. */
export type Grip = BoardGrip | LibraryGrip;

/**
 * Where a drag rests (A26): a lane hour (a card in it names the card; a Table
 * row's request cell is its slot's, `table`), a resource — its row, the fits
 * marker over the rows (its #1's), or a fit in the inspector's drop list, each
 * dropping as the resource's row does, at `rowCoord` — or a Table row's
 * resource cell.
 */
export type Target =
    | { kind: "lane"; lane: string; at: Date; card: string | undefined; table?: boolean }
    | { kind: "resource"; resource: string }
    | { kind: "cell"; row: string };

/** A target's identity, as a cache and the drag's rest key it. */
export function targetKey(target: Target): string {
    return target.kind === "resource" ? `r:${target.resource}` : target.kind === "cell" ? `c:${target.row}`
        : `l:${target.lane}|${target.at.getTime()}|${target.card ?? ""}|${target.table === true ? "t" : ""}`;
}

/** Where a drag rests, as the board's drop targets report it: the target, and whether it takes the drop there. */
export interface DragRest<T = Target> { target: T; allowed: boolean }

/**
 * Where a drag rests, held outside React's state (A35): the drop targets set
 * it as the drag rests on them and clear it as it leaves them, and the parts
 * that mark or draw it — a row's bookings and its run's label (A29), the links
 * (A65) — subscribe; nothing else renders as the pointer moves. A board of
 * panels keeps one over its own targets (`panels-drag.ts`).
 */
export class DragRestStore<T = Target> {
    private value: DragRest<T> | undefined = undefined;
    private readonly listeners = new Set<() => void>();

    /** @param keyOf - A target's identity: two targets of one key are the same place */
    constructor(private readonly keyOf: (target: T) => string) {}

    readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    };

    readonly get = (): DragRest<T> | undefined => this.value;

    /** The drag rests on a target, which takes the drop there or refuses it. */
    rest(target: T, allowed: boolean): void {
        const was = this.value;
        if (was !== undefined && was.allowed === allowed && this.keyOf(was.target) === this.keyOf(target)) return;
        this.set({ target, allowed });
    }

    /** The drag left a target: it rests on nothing, unless another has taken it already. */
    leave(target: T): void {
        if (this.value !== undefined && this.keyOf(this.value.target) === this.keyOf(target)) this.set(undefined);
    }

    /** The drag ended. */
    clear(): void {
        if (this.value !== undefined) this.set(undefined);
    }

    private set(next: DragRest<T> | undefined): void {
        this.value = next;
        for (const listener of this.listeners) listener();
    }
}

/** A grip on the board as the drag grammar's coordinate. */
export function gripCoord(surface: string, grip: BoardGrip): Required<CellCoord> {
    return { surface, row: grip.kind, slot: grip.kind === "link" ? grip.resource : "", event: grip.booking };
}

/** A lane hour's coordinate, or a card's in it; a Table row's request cell names its slot's (`table`). */
export function laneCoord(surface: string, lane: string, at: Date, card?: string, table = false): CellCoord {
    return { surface, row: `${table ? "table-lane" : "lane"}:${lane}`, slot: dayKey(at), ...(card === undefined ? {} : { event: card }) };
}

/** A Table row's resource cell's coordinate. */
export function resourceCellCoord(surface: string, row: string): CellCoord {
    return { surface, row: "table-resource", slot: row };
}

/** A resource row's coordinate. */
export function rowCoord(surface: string, resource: string): CellCoord {
    return { surface, row: "resource", slot: resource };
}

/** The Library's two lists, by the board's surface: the drag grammar's sources (#1330). */
export interface AllocationLibraries { requests: string; resources: string }

/**
 * The Library's ids for a board.
 *
 * @param surface - The board's drag surface
 * @returns Its Requests and its Resources lists' ids
 */
export function libraryIds(surface: string): AllocationLibraries {
    // The Requests list keeps its id: what the viewer set on its toolbar is stored under it.
    return { requests: `${surface}.library.arrivals`, resources: `${surface}.library.resources` };
}

/** A Requests card's key: a request's, or a removed booking's. */
export function requestCardKey(grip: Extract<LibraryGrip, { kind: "request" | "removed" }>): string {
    return grip.kind === "request" ? `request:${grip.request}` : `removed:${grip.booking}`;
}

/**
 * The grip a Library card's reference names.
 *
 * @param libraries - The board's Library ids
 * @param ref - The card's library and key
 * @returns Its grip, or `undefined` for a card of no list of the board's
 */
export function libraryGripOf(libraries: AllocationLibraries, ref: { library: string; key: string }): LibraryGrip | undefined {
    if (ref.library === libraries.resources) return { kind: "resource", resource: ref.key };
    if (ref.library !== libraries.requests) return undefined;
    if (ref.key.startsWith("request:")) return { kind: "request", request: ref.key.slice("request:".length) };
    if (ref.key.startsWith("removed:")) return { kind: "removed", booking: ref.key.slice("removed:".length) };
    return undefined;
}

/** The grip a drag grammar's reference on the board names. */
export function gripOf(ref: { row: string; slot: string; event: option<string> }): BoardGrip | undefined {
    if (ref.event.type !== "some") return undefined;
    const booking = ref.event.value;
    if (ref.row === "body" || ref.row === "port") return { kind: ref.row, booking };
    if (ref.row === "link") return { kind: "link", booking, resource: ref.slot };
    return undefined;
}

/** The target a drag grammar's reference names. */
export function targetOf(ref: { row: string; slot: string; event: option<string> }): Target | undefined {
    if (ref.row === "resource") return { kind: "resource", resource: ref.slot };
    if (ref.row === "table-resource") return { kind: "cell", row: ref.slot };
    const table = ref.row.startsWith("table-lane:");
    if (!table && !ref.row.startsWith("lane:")) return undefined;
    const at = parseDay(ref.slot);
    return at.success ? { kind: "lane", lane: ref.row.slice(table ? "table-lane:".length : "lane:".length), at: at.value,
        card: ref.event.type === "some" ? ref.event.value : undefined, ...(table ? { table: true } : {}) } : undefined;
}

/** A grip's identity, as a cache keys it. */
export function gripKey(grip: Grip): string {
    switch (grip.kind) {
        case "link": return `link|${grip.booking}|${grip.resource}`;
        case "request": return `request|${grip.request}`;
        case "resource": return `resource|${grip.resource}`;
        default: return `${grip.kind}|${grip.booking}`;
    }
}

/** A refusal, as the inspector's note says it (A40, A88): `Not allocated · LD-2232 can't go into K-103: gap too short · next job Tue 18.` */
export interface Refusal { word: string; text: string }

/** A drop's verdict, where the drag rests. */
export interface Verdict {
    /** Whether the drop is taken: a pending answer is (the drop waits for it). */
    allowed: boolean;
    /** The ghost's caption (A33), and whether it warns. */
    caption: string;
    warn: boolean;
    /** Why it is refused. */
    refusal: Refusal | undefined;
    /** The fit's words for it, when the fit gave a verdict: its reason for a fit (`0 d spare to Wed 19 · …`), or for a refusal. */
    reason?: string | undefined;
    /** The fit's answer is still on its way. */
    pending: boolean;
    /**
     * Why no answer is coming, in the fit's words: the board's fit failed (F3), or the record refused the day the drop's
     * question is asked of (rule 10). The drop is refused, `fits unavailable`.
     */
    unavailable?: string | undefined;
    /** The drop's command. */
    run: (() => boolean) | undefined;
}

/** A question the board asks the fit, of the drafts or of a day derived from them, and the quantity it places. */
export interface Asked { ask: FitAsk; of: Day | undefined; quantity: number }

/** The question a grip on the board asks of the fit (A23, A73): a link's allocation, a connector's remainder, a body's whole booking. */
export function placeAsk(plan: Day, grip: BoardGrip): { ask: FitAsk; quantity: number } | undefined {
    const booking = plan.bookings.get(grip.booking);
    if (booking === undefined) return undefined;
    const quantity = grip.kind === "body" ? booking.quantity : linkedQuantity(booking, grip.kind === "link" ? grip.resource : undefined)?.quantity;
    if (quantity === undefined) return undefined;
    return { ask: variant("place", { subject: variant("booking", grip.booking), quantity }), quantity };
}

/** The resource a grip's link leaves: a link's own, or a connector's largest allocation (A28: its current resource is never ranked). */
export function currentOf(plan: Day, grip: Grip): string | undefined {
    if (grip.kind === "link") return grip.resource;
    if (grip.kind !== "body" && grip.kind !== "port") return undefined;
    const booking = plan.bookings.get(grip.booking);
    return booking === undefined ? undefined : allocationsOf(booking)[0]?.key;
}

/**
 * The link a grip's drag moves (A69): a link's own; a connector's when it
 * carries its booking's largest allocation, its booking having nothing left to link (A21); a
 * body's or a Library card's, none.
 *
 * @param plan - The day as drafted
 * @param grip - What is dragged
 * @returns The booking's allocation it moves, or `undefined` for a drag that moves no link
 */
export function movedLinkOf(plan: Day, grip: Grip): { booking: string; resource: string } | undefined {
    if (grip.kind === "link") return { booking: grip.booking, resource: grip.resource };
    if (grip.kind !== "port") return undefined;
    const booking = plan.bookings.get(grip.booking);
    const carried = booking === undefined ? undefined : linkedQuantity(booking, undefined);
    return carried?.from === undefined ? undefined : { booking: grip.booking, resource: carried.from };
}

/** The three best fits of an answer, best first, the current resource excepted (A28). */
export function rankOf(answer: FitResult | undefined, current: string | undefined): string[] {
    if (answer === undefined) return [];
    return [...answer.resources].flatMap(([key, fit]) => fit.type === "fits" && key !== current ? [{ key, score: fit.value.score }] : [])
        .sort((a, b) => compareFloat(b.score, a.score)).slice(0, 3).map(f => f.key);
}

/** What the board knows where a drag rests. */
export interface DropScene {
    /** The plan day. */
    day: Date;
    plan: Day;
    /** The day as the record holds it: the bookings a Removed from plan card books again. */
    held: Day | undefined;
    context: Context;
    slots: readonly Slot[];
    fit: AllocationFit;
    commands: AllocationCommands;
    /** The day without a reservation: what a fill asks the fit of, as the mock asks it. */
    without: (reservation: string) => Day;
    /** The day with a committed booking the drafts removed back on it, unlinked — and without a reservation it fills: what booking it again asks the fit of. */
    restoring: (booking: string, reservation?: string) => Day | undefined;
    /** The day's first free slot, by time then lane, of the lanes that show (A36). */
    firstFree: () => { lane: string; at: Date } | undefined;
    /** A booking with no free slot left (A36): the banner's words. */
    notice: (refusal: Refusal) => void;
    /** A lane's label. */
    laneLabel: (lane: string) => string;
    /** The board's nouns, as its captions and refusals write them. */
    nouns: Nouns;
}

/** A grip's question of the fit, of the drafts or of a day the board derives from them (`of`, a fill's or a restore's). */
export function askOf(scene: Pick<DropScene, "plan" | "context" | "restoring">, grip: Grip, of?: Day): Asked | undefined {
    switch (grip.kind) {
        case "request": {
            const request = scene.context.requests.get(grip.request);
            return request === undefined ? undefined : { ask: variant("place", { subject: variant("request", grip.request), quantity: request.quantity }), of, quantity: request.quantity };
        }
        case "removed": {
            const day = of ?? scene.restoring(grip.booking);
            const booking = day?.bookings.get(grip.booking);
            return booking === undefined ? undefined : { ask: variant("place", { subject: variant("booking", grip.booking), quantity: booking.quantity }), of: day, quantity: booking.quantity };
        }
        case "resource": return { ask: variant("take", { resource: grip.resource }), of, quantity: 0 };
        default: {
            const asked = placeAsk(of ?? scene.plan, grip);
            return asked === undefined ? undefined : { ...asked, of };
        }
    }
}

/** A request's code. */
function requestLabel(scene: Pick<DropScene, "context">, request: string): string {
    return scene.context.requests.get(request)?.label ?? request;
}

/** A booking's request's code: the drafts', or the record's for a booking the drafts removed. */
function codeOfBooking(scene: Pick<DropScene, "context" | "plan" | "held" | "nouns">, booking: string): string {
    const request = (scene.plan.bookings.get(booking) ?? scene.held?.bookings.get(booking))?.request;
    return request?.type === "some" ? requestLabel(scene, request.value) : `The ${one(scene.nouns.reservation)}`;
}

/** What a grip's caption and refusal call what it carries. */
function codeOf(scene: Pick<DropScene, "context" | "plan" | "held" | "nouns">, grip: Grip): string {
    switch (grip.kind) {
        case "request": return requestLabel(scene, grip.request);
        case "resource": return nameOf(scene, grip.resource);
        default: return codeOfBooking(scene, grip.booking);
    }
}

/** A resource's name. */
const nameOf = (scene: Pick<DropScene, "context">, resource: string) => scene.context.resources.get(resource)?.label ?? resource;

/** A lane slot's words: `B-1 06:15`. */
const slotText = (scene: Pick<DropScene, "laneLabel">, lane: string, at: Date) => `${scene.laneLabel(lane)} ${formatDatePattern("HH:mm", at)}`;

/** Where a booking lands in a lane slot (A37): the slot's time, or a minute after the last booking already in it. */
export function landing(slots: readonly Slot[], plan: Day, lane: string, at: Date, booking: string | undefined): Date {
    const slot = slots.find(s => s.lane === lane && compareDate(s.at, at) === 0);
    const others = (slot?.bookings ?? []).filter(id => id !== booking).map(id => plan.bookings.get(id)?.at).filter((when): when is Date => when !== undefined);
    if (others.length === 0) return at;
    const last = others.reduce((a, b) => compareDate(a, b) >= 0 ? a : b);
    return new Date(last.getTime() + 60_000);
}

const refused = (caption: string, refusal: Refusal, reason?: string): Verdict => ({ allowed: false, caption, warn: false, refusal, reason, pending: false, run: undefined });
const waiting: Verdict = { allowed: true, caption: "checking fits…", warn: false, refusal: undefined, pending: true, run: undefined };
const taken = (caption: string, run: () => boolean): Verdict => ({ allowed: true, caption, warn: false, refusal: undefined, pending: false, run });
/** A drop no answer is coming for (F3, rule 10): refused, `fits unavailable`, in the fit's words. */
const unavailable = (word: string, why: string): Verdict => ({ ...refused("fits unavailable", { word, text: `Fits couldn't be checked: ${why}.` }), unavailable: why });
/** No drop here, and nothing to say: a resource's card over a resource row, or a Table request cell. */
const nowhere: Verdict = { allowed: false, caption: "", warn: false, refusal: undefined, pending: false, run: undefined };

/**
 * The fit's answer to a question, as a verdict: refused when the fit gives
 * none (F3, F4) — its call failed, or the record refused the day it is asked
 * of (rule 10) — waiting while it is on its way, asked when `asking`.
 */
function answered(scene: DropScene, asked: Asked | undefined, word: string, asking: boolean, verdict: (answer: FitResult) => Verdict): Verdict {
    if (asked === undefined) return refused("not on the board", { word, text: `The ${one(scene.nouns.booking)} is no longer on the board.` });
    if (scene.fit.error !== undefined) return unavailable(word, scene.fit.error);
    const answer = scene.fit.answer(asked.ask, asked.of);
    if (answer !== undefined) return verdict(answer);
    // This question alone has none coming: its record refused the day it is asked of (rule 10).
    const alone = scene.fit.refused(asked.ask, asked.of);
    if (alone !== undefined) return unavailable(word, alone);
    // Unanswered, it is asked: the fill's question is the reservation's own (A23).
    if (asking) scene.fit.ask(asked.ask, asked.of);
    return waiting;
}

/** A fit's verdict for a placement on a resource, its caption and its refusal; `suffix` follows a fit's caption (the landing slot, A36). */
function onResource(scene: DropScene, asked: Asked | undefined, code: string, resource: string, word: string, verb: string, run: () => boolean,
    ranks: readonly string[], suffix: string, asking: boolean): Verdict {
    return answered(scene, asked, word, asking, answer => {
        const verdict: Fit | undefined = answer.resources.get(resource);
        // A fit that gives a resource no verdict refuses it: the board decides none of its own (F4).
        if (verdict === undefined) return refused("no verdict from the fit", { word, text: `The fit gave no verdict for ${nameOf(scene, resource)}.` });
        const name = nameOf(scene, resource);
        if (verdict.type === "refused") return refused(verdict.value.reason, { word, text: `${code} can’t go into ${name}: ${verdict.value.reason}.` }, verdict.value.reason);
        const rank = ranks.indexOf(resource);
        const warn = verdict.value.warn.type === "some" ? verdict.value.warn.value : undefined;
        return { allowed: true, caption: `${verb}${name}${rank >= 0 ? ` · #${rank + 1}` : ""}${warn === undefined ? "" : ` · ${warn}`}${suffix}`, warn: warn !== undefined,
            refusal: undefined, reason: verdict.value.why, pending: false, run };
    });
}

/**
 * A Library request's or a removed booking's verdict (§10): booked into a lane hour,
 * after any bookings in it (A37); into a reservation, which the fit checks on its
 * resource (A38); onto a resource, at the day's first free slot (A36).
 */
function bookVerdict(scene: DropScene, grip: Extract<LibraryGrip, { kind: "request" | "removed" }>, target: Exclude<Target, { kind: "cell" }>, ranks: readonly string[], asking: boolean): Verdict {
    const code = codeOf(scene, grip);
    const book = (lane: string, at: Date, resource: string | undefined) => grip.kind === "request"
        ? scene.commands.book(grip.request, lane, at, resource) : scene.commands.restore(grip.booking, lane, at, resource);
    if (grip.kind === "removed") {
        const lockedReason = scene.commands.bookingLocked(grip.booking);
        if (lockedReason !== undefined) {
            return refused(lockedReason, { word: "Locked", text: lockedReason });
        }
    }
    if (target.kind === "lane") {
        const card = target.card === undefined ? undefined : scene.plan.bookings.get(target.card);
        if (card !== undefined && card.request.type === "none") {
            const reservation = target.card!;
            const resLocked = scene.commands.bookingLocked(reservation);
            if (resLocked !== undefined) {
                return refused(resLocked, { word: "Locked", text: resLocked });
            }
            const into = () => grip.kind === "request" ? scene.commands.fillWith(reservation, grip.request) : scene.commands.restoreInto(grip.booking, reservation);
            const resource = [...card.allocations.keys()][0];
            if (resource === undefined) return taken(`to ${slotText(scene, card.lane, card.at)}`, into);
            const of = grip.kind === "request" ? scene.without(reservation) : scene.restoring(grip.booking, reservation);
            // The Table names the reserved row's slot, as its row reads (A33).
            const verb = target.table === true ? `to ${slotText(scene, card.lane, card.at)} on ` : `into the ${one(scene.nouns.reservation)} on `;
            return onResource(scene, askOf(scene, grip, of), code, resource, "Not booked", verb, into, [], "", asking);
        }
        const at = landing(scene.slots, scene.plan, target.lane, target.at, undefined);
        return taken(`to ${slotText(scene, target.lane, at)}`, () => book(target.lane, at, undefined));
    }
    const land = scene.firstFree();
    const resource = target.resource;
    return onResource(scene, askOf(scene, grip), code, resource, "Not booked", "to ", () => bookOnto(scene, grip, resource),
        ranks, land === undefined ? "" : ` · ${slotText(scene, land.lane, land.at)}`, asking);
}

/**
 * Books a Library request, or a committed booking the drafts removed, onto a
 * resource at the day's first free slot of the lanes that show (A36): what a
 * drop on the resource runs, and a narrow card's `Book a request…` (A78).
 * With no slot left, nothing is booked and the banner says so.
 *
 * @param scene - What the board knows
 * @param grip - The request, or the removed booking
 * @param resource - The resource
 * @returns Whether it was booked
 */
export function bookOnto(scene: Pick<DropScene, "context" | "plan" | "held" | "day" | "commands" | "firstFree" | "notice" | "nouns">,
    grip: Extract<LibraryGrip, { kind: "request" | "removed" }>, resource: string): boolean {
    const land = scene.firstFree();
    if (land !== undefined) {
        return grip.kind === "request" ? scene.commands.book(grip.request, land.lane, land.at, resource) : scene.commands.restore(grip.booking, land.lane, land.at, resource);
    }
    scene.notice({ word: "Not booked", text: `No free ${one(scene.nouns.booking)} is left on ${formatDatePattern("ddd D", scene.day)} for ${codeOf(scene, grip)}.` });
    return false;
}

/**
 * A Library resource's verdict (§10, A32, A33): a booking it links, a reservation
 * it moves to it, a free lane hour or a free row it reserves — each as the
 * fit's take of it answers; a booking already on it, nothing.
 */
function resourceVerdict(scene: DropScene, resource: string, target: Target, asking: boolean): Verdict {
    const name = nameOf(scene, resource);
    const asked = askOf(scene, { kind: "resource", resource });
    const judged = (pick: (answer: FitResult) => Fit | undefined, word: string, text: (reason: string) => string, caption: string, run: () => boolean) =>
        answered(scene, asked, word, asking, answer => {
            const verdict = pick(answer);
            if (verdict === undefined) return refused("no verdict from the fit", { word, text: `The fit gave no verdict for ${name}.` });
            if (verdict.type === "refused") return refused(verdict.value.reason, { word, text: text(verdict.value.reason) }, verdict.value.reason);
            return { ...taken(caption, run), reason: verdict.value.why };
        });
    const onBooking = (id: string): Verdict => {
        const booking = scene.plan.bookings.get(id);
        if (booking === undefined) return refused("not on the board", { word: "Not allocated", text: `The ${one(scene.nouns.booking)} is no longer on the board.` });
        const bookingLock = scene.commands.bookingLocked(id);
        if (bookingLock !== undefined) return refused(bookingLock, { word: "Locked", text: bookingLock });
        if (booking.allocations.has(resource)) return taken("already on it", () => false);
        const reserved = booking.request.type === "none";
        const code = codeOfBooking(scene, id);
        return judged(answer => answer.bookings.get(id), "Not allocated", reason => `${reserved ? `The ${one(scene.nouns.reservation)}` : code} can’t go onto ${name}: ${reason}.`,
            reserved ? `move the ${one(scene.nouns.reservation)} here` : `link ${code}`, () => scene.commands.link(id, resource, undefined));
    };
    const onSlot = (lane: string, at: Date): Verdict => judged(answer => answer.reserve.type === "some" ? answer.reserve.value : undefined, `Not ${lower(scene.nouns.reserved)}`,
        reason => `${name} can’t take ${slotText(scene, lane, at)}: ${reason}.`, `reserve ${slotText(scene, lane, at)}`, () => scene.commands.reserve(lane, at, resource));
    if (target.kind === "resource") return nowhere;
    if (target.kind === "cell") {
        const row = rowOfKey(target.row);
        if (row === undefined) return nowhere;
        return "booking" in row ? onBooking(row.booking) : onSlot(row.lane, row.at);
    }
    // A Table row's request cell takes no resource (A32).
    if (target.table === true) return nowhere;
    if (target.card !== undefined) return onBooking(target.card);
    return onSlot(target.lane, landing(scene.slots, scene.plan, target.lane, target.at, undefined));
}

/**
 * A drop's verdict (see the module docs, §10).
 *
 * @param scene - What the board knows
 * @param grip - What is dragged
 * @param target - Where it rests
 * @param ranks - The three best fits, best first
 * @param asking - Whether an unanswered question is asked: never while the board renders
 * @returns The verdict
 */
export function verdictOf(scene: DropScene, grip: Grip, target: Target, ranks: readonly string[], asking = true): Verdict {
    if (grip.kind === "resource") return resourceVerdict(scene, grip.resource, target, asking);
    const code = codeOf(scene, grip);
    const { lane, request, resource: noun } = scene.nouns;
    // A Table row's resource cell takes a resource's drag only (A33).
    if (target.kind === "cell") return refused(`drop on the ${one(request)} cell`, { word: "Not booked", text: `Drop ${code} on a row’s ${one(request)} cell to book it.` });
    if (grip.kind === "request" || grip.kind === "removed") return bookVerdict(scene, grip, target, ranks, asking);
    if (grip.kind === "body") {
        const gripLock = scene.commands.bookingLocked(grip.booking);
        if (gripLock !== undefined) return refused(gripLock, { word: "Locked", text: gripLock });
        if (target.kind === "resource") {
            return refused(`${one(lane)} hours only · drag its connector to change the ${one(noun)}`,
                { word: "Not moved", text: `${code} moves between ${one(lane)} hours only. To change its ${one(noun)}, drag its connector.` });
        }
        const card = target.card === undefined ? undefined : scene.plan.bookings.get(target.card);
        // A reservation: the booking fills it, if the fit takes the booking on the reservation's resource (A38).
        if (card !== undefined && target.card !== grip.booking && card.request.type === "none") {
            const resource = [...card.allocations.keys()][0];
            const reservation = target.card!;
            const resLock = scene.commands.bookingLocked(reservation);
            if (resLock !== undefined) return refused(resLock, { word: "Locked", text: resLock });
            if (resource === undefined) return taken(`to ${slotText(scene, card.lane, card.at)}`, () => scene.commands.fill(grip.booking, reservation));
            // The Table names the reserved row's slot, as its row reads (A33).
            const verb = target.table === true ? `to ${slotText(scene, card.lane, card.at)} on ` : `into the ${one(scene.nouns.reservation)} on `;
            const of = scene.without(reservation);
            return onResource(scene, askOf(scene, grip, of), code, resource, "Not moved", verb, () => scene.commands.fill(grip.booking, reservation), [], "", asking);
        }
        const booking = scene.plan.bookings.get(grip.booking);
        const at = landing(scene.slots, scene.plan, target.lane, target.at, grip.booking);
        const home = booking !== undefined && booking.lane === target.lane && (scene.slots.find(s => s.lane === target.lane && compareDate(s.at, target.at) === 0)?.bookings.includes(grip.booking) ?? false);
        // Its own lane hour: nothing (A37).
        return taken(`to ${slotText(scene, target.lane, home && booking !== undefined ? booking.at : at)}`, home ? () => false : () => scene.commands.move(grip.booking, target.lane, at));
    }
    if (target.kind === "lane") {
        return refused(`drop on ${a(noun)}`, { word: "Not allocated", text: `To allocate ${code}, drop its link on ${a(noun)} row.` });
    }
    const gripLock = scene.commands.bookingLocked(grip.booking);
    if (gripLock !== undefined) return refused(gripLock, { word: "Locked", text: gripLock });
    // A connector's or a link's drop on a resource links what it carries there; its current resource, nothing (A39).
    const current = currentOf(scene.plan, grip);
    if (grip.kind === "link" && current === target.resource) return taken("already on it", () => false);
    return onResource(scene, askOf(scene, grip), code, target.resource, "Not allocated", "to ",
        () => scene.commands.link(grip.booking, target.resource, grip.kind === "link" ? grip.resource : undefined), ranks, "", asking);
}

/** The target a cell's coordinate names. */
export function targetOfCoord(coord: CellCoord): Target | undefined {
    return targetOf({ row: coord.row, slot: coord.slot, event: coord.event === undefined ? none : some(coord.event) });
}

/** The board's drags, as its parts read them. */
export interface AllocationDrag {
    /** The board's one drag surface. */
    surface: string;
    /** The Library's lists: the sources of its drags. */
    libraries: AllocationLibraries;
    /** Whether the day takes drags: an editable day, and not the narrow layout. */
    enabled: boolean;
    /** What is being dragged, while a drag is under way. */
    grip: Grip | undefined;
    /** What the board shows the fit's verdicts for: the drag's grip, or, with none under way, the pick (A11). */
    subject: Grip | undefined;
    /** The subject's question of the fit: what the previews place, of which day (A28). */
    asked: Asked | undefined;
    /** The grip under a pointer-down: the fit is asked about it before the drag needs it (A23). */
    arm: (grip: Grip) => void;
    /** The fit's answer about the subject (A27–A29, A32). */
    answer: FitResult | undefined;
    /** Why none is coming, in the fit's words: the board's fit failed, or the record refused the day it is asked of (F3, rule 10). */
    unavailable: string | undefined;
    /** Its three best fits, best first (A28). */
    ranks: readonly string[];
    /** A drop's verdict where a drag rests, kept for this drag, these drafts and this answer (A35); it asks the fit what it has not answered. */
    verdict: (grip: Grip, target: Target) => Verdict;
    /** The same verdict, asking nothing: what the board draws while it renders. */
    peek: (grip: Grip, target: Target) => Verdict;
    /** The grip a dragged payload carries, if it is the board's or a card of its Library's. */
    gripOfPayload: (payload: DragPayload) => Grip | undefined;
    /** The grip and the target a completed drag names. */
    gripOfEvent: (event: DragEventValue) => Grip | undefined;
    /** Where the drag rests, as its targets report it (`dropTarget`): what the board's marks and its links read. */
    rest: DragRestStore;
    /** A target's name, for what the drag layer says to a screen reader: as the board shows it, never its keys. */
    name: (target: Target) => string;
}

/**
 * A drop target of the board's (A26) — a lane hour, a card, a resource row,
 * the fits marker, a Table cell, a fit in the inspector's drop list — as the
 * shared drag layer takes it: its veto and the ghost's caption, both the
 * board's one verdict for the target (§10), and where the drag rests told to
 * the board as it rests and as it leaves (`rest`). A fit in the drop list is
 * `{ kind: "resource", resource }` at `rowCoord(drag.surface, resource)`, as
 * its row is.
 *
 * @param drag - The board's drags
 * @param target - What the target is
 * @returns The veto and the options a `useDropCell` takes
 */
export function dropTarget(drag: AllocationDrag, target: Target): { veto: DropVeto; options: DropCellOptions } {
    return {
        veto: (candidate: DragEventValue) => { const grip = drag.gripOfEvent(candidate); return grip !== undefined && drag.verdict(grip, target).allowed; },
        options: {
            accepts: (payload: DragPayload) => drag.gripOfPayload(payload) !== undefined,
            caption: (_coord: unknown, payload: DragPayload, allowed: boolean) => {
                const grip = drag.gripOfPayload(payload);
                if (grip === undefined) return undefined;
                drag.rest.rest(target, allowed);
                const verdict = drag.verdict(grip, target);
                return { text: verdict.caption, warn: verdict.warn };
            },
            onLeave: () => drag.rest.leave(target),
            name: () => drag.name(target),
        },
    };
}

/**
 * The board's drags (see the module docs): its one drag target, what is
 * dragged, and each drop's verdict.
 *
 * @param surface - The board's drag surface
 * @param enabled - Whether the day takes drags
 * @param scene - What the board knows
 * @param onRefuse - A refused drop's reason (A40), or `undefined` once a drop is taken
 * @param pick - The picked Library card, if any (A11): its fits show as a drag's do
 * @returns The drags
 */
export function useAllocationDrag(surface: string, enabled: boolean, scene: DropScene, onRefuse: (refusal: Refusal | undefined) => void, pick?: Grip): AllocationDrag {
    const layer = useDragLayerOptional();
    const libraries = useMemo(() => libraryIds(surface), [surface]);
    const [armed, setArmed] = useState<Grip>();
    const grip = layer?.active === true ? armed : undefined;
    const subject = grip ?? (layer?.active === true ? undefined : pick);
    // The questions the armed grip and the pick ask: asked as each is set, and again when the drafts change (A23, F1).
    const { fit } = scene;
    const armedAsk = armed === undefined || armed.kind === "body" ? undefined : askOf(scene, armed);
    const pickAsk = pick === undefined ? undefined : askOf(scene, pick);
    const armedKey = armed === undefined ? "" : gripKey(armed), pickKey = pick === undefined ? "" : gripKey(pick);
    useEffect(() => { if (armedAsk !== undefined) fit.ask(armedAsk.ask, armedAsk.of); },
        // The question stands for the armed grip and the drafts it reads.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [armedKey, scene.plan, fit.ask]);
    useEffect(() => { if (pickAsk !== undefined) fit.ask(pickAsk.ask, pickAsk.of); },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [pickKey, scene.plan, fit.ask]);
    const asked = subject === undefined || subject.kind === "body" ? undefined : askOf(scene, subject);
    const answer = asked === undefined ? undefined : fit.answer(asked.ask, asked.of);
    const unavailableNow = asked === undefined ? undefined : fitFailure(fit, asked.ask, asked.of);
    const ranks = useMemo(() => subject === undefined ? [] : rankOf(answer, currentOf(scene.plan, subject)), [answer, subject, scene.plan]);
    // Verdicts, kept for these drafts and this answer: pointer motion asks again, and nothing is recomputed (A35).
    // What the verdicts read is the cache's key: a new key, a new cache.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const kept = useMemo(() => new Map<string, Verdict>(), [scene.plan, scene.slots, answer, ranks, fit.error]);
    const judge = (asking: boolean) => (g: Grip, target: Target): Verdict => {
        const key = `${gripKey(g)}|${targetKey(target)}`;
        const known = kept.get(key);
        if (known !== undefined && !known.pending) return known;
        const next = verdictOf(scene, g, target, ranks, asking);
        kept.set(key, next);
        return next;
    };
    const gripOfPayload = useMemo(() => (payload: DragPayload): Grip | undefined => {
        if (payload.kind === "item") return libraryGripOf(libraries, payload.from);
        if (payload.kind !== "event") return undefined;
        return gripOf({ row: payload.from.row, slot: payload.from.slot, event: some(payload.from.event) });
    }, [libraries]);
    const gripOfEvent = useMemo(() => (event: DragEventValue): Grip | undefined => event.type === "move" ? gripOf(event.value.from)
        : event.type === "add" ? libraryGripOf(libraries, event.value.from) : undefined, [libraries]);
    // A drop that came before its answer waits for it, then runs or refuses (F2).
    const deferred = useRef<{ grip: Grip; target: Target } | undefined>(undefined);
    useEffect(() => {
        const waiting = deferred.current;
        if (waiting === undefined) return;
        const settled = verdictOf(scene, waiting.grip, waiting.target, ranks);
        if (settled.pending) return;
        deferred.current = undefined;
        if (!settled.allowed) onRefuse(settled.refusal);
        else { onRefuse(undefined); settled.run?.(); }
    });
    // The drop, checked again through the command (A35).
    const live = useRef({ scene, ranks, onRefuse });
    live.current = { scene, ranks, onRefuse };
    // What the drag layer says of a target to a screen reader, in its words for a cell, as the Roster and the Calendar say
    // theirs: a lane hour — a free Table row's too — by its lane's name and its time, a resource's row and the fits marker by
    // the resource's name, a booking's Table row by its request's code; never their keys.
    const words = useDragMessages();
    const name = useMemo(() => (target: Target): string => {
        const now = live.current.scene;
        const hour = (lane: string, at: Date) => words.cell({ row: now.laneLabel(lane), slot: formatDatePattern("HH:mm", at) });
        if (target.kind === "lane") return hour(target.lane, target.at);
        if (target.kind === "resource") return words.cell({ row: nameOf(now, target.resource), slot: "" });
        const row = rowOfKey(target.row);
        if (row === undefined) return words.cell({ row: target.row, slot: "" });
        return "booking" in row ? words.cell({ row: codeOfBooking(now, row.booking), slot: "" }) : hour(row.lane, row.at);
    }, [words]);
    const config = useMemo((): DragTargetConfig => {
        const targetOfEvent = (event: DragEventValue) => event.type === "move" ? targetOf(event.value.to) : event.type === "add" ? targetOf(event.value.into) : undefined;
        return {
            id: surface, sources: [libraries.requests, libraries.resources], kinds: { add: true, move: true, remove: false, resize: false, trash: false },
            onDrag: (event: DragEventValue) => {
                const g = gripOfEvent(event), target = targetOfEvent(event);
                if (g === undefined || target === undefined) return false;
                const now = live.current;
                const drop = verdictOf(now.scene, g, target, now.ranks);
                if (drop.pending) { deferred.current = { grip: g, target }; return true; }
                if (!drop.allowed) { now.onRefuse(drop.refusal); return false; }
                now.onRefuse(undefined);
                return drop.run?.() ?? false;
            },
            // A drop a target's veto refused never reaches `onDrag`: its reason is the inspector's note all the same (A40).
            onRefuse: (event: DragEventValue) => {
                const g = gripOfEvent(event), target = targetOfEvent(event);
                if (g === undefined || target === undefined) return;
                const now = live.current;
                const drop = verdictOf(now.scene, g, target, now.ranks);
                if (!drop.allowed && !drop.pending && drop.refusal !== undefined) now.onRefuse(drop.refusal);
            },
        };
    }, [surface, libraries, gripOfEvent]);
    useDragTarget(enabled ? config : null);
    // Where the drag rests: one store for the board's life, empty once no drag is under way.
    const [rest] = useState(() => new DragRestStore(targetKey));
    useEffect(() => { if (grip === undefined) rest.clear(); }, [grip, rest]);
    return { surface, libraries, enabled, grip, subject, asked, arm: setArmed, answer, unavailable: unavailableNow, ranks, verdict: judge(true), peek: judge(false),
        gripOfPayload, gripOfEvent, rest, name };
}
