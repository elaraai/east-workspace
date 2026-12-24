/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a request cell's Chooser offers in a panel's table (#2096), pure: its
 * sections (`choices.ts`), over a kind's fit as the board asks it
 * (`panel-fit.ts`) — each request still to book, on the
 * resource the row's booking is on — with a request whose duration the lane has
 * no room for refused in the words its drop there is.
 *
 * @packageDocumentation
 */

import { SortedMap, SortedSet, none, some, variant } from "@elaraai/east";
import type { ChooserOption, ChooserSection } from "@elaraai/east-ui-components/internal";
import { requestChoices, type ChoiceWords } from "./choices.js";
import { codeOf } from "./inspector-model.js";
import { allocationsOf, bookedElsewhere, compareString, type Fit, type FitResult } from "./model.js";
import type { FitReply, KindFit, Placement } from "./panel-fit.js";
import { quantityText, type KindBoard } from "./panels-board.js";
import { binsOfRequest, inTheWay } from "./panels-drag.js";

/** Where a request would be booked: a lane's bin, and the booking it takes the place of. */
export interface RequestPlace { readonly lane: string; readonly at: Date; readonly booking: string | undefined }

/** A request cell's question: the row's booking and the resource it is on, the requests asked about, and a placement of each, in their order. */
export interface RequestAsk { readonly booking: string; readonly resource: string; readonly requests: readonly string[]; readonly placements: readonly Placement[] }

/** The requests a row may book: those that show, less those booked on another day, or out of what the board read. */
function offered(kind: KindBoard): SortedSet<string> {
    const visible = kind.requestsShown.keys, elsewhere = new Set<string>(bookedElsewhere(kind.value.booked, kind.held));
    for (const [id, booking] of kind.plan.bookings) if (booking.request.type === "some" && !kind.today.plan.bookings.has(id)) elsewhere.add(booking.request.value);
    for (const booking of kind.today.plan.bookings.values()) if (booking.request.type === "some") elsewhere.delete(booking.request.value);
    return new SortedSet([...kind.context.requests.keys()].filter(key => !elsewhere.has(key) && (visible.type === "none" || visible.value.has(key))), compareString);
}

/**
 * What a request cell asks its kind's fit: each request still to book in place of the row's booking, on the resource that
 * booking is on, so what it has there is not counted twice.
 *
 * @param kind - The row's kind
 * @param booking - The row's booking
 * @returns The question; `undefined` for a row on no resource, whose requests no fit judges
 */
export function requestAsk(kind: KindBoard, booking: string | undefined): RequestAsk | undefined {
    const own = booking === undefined ? undefined : kind.plan.bookings.get(booking), resource = own === undefined ? undefined : allocationsOf(own)[0]?.key;
    if (own === undefined || booking === undefined || resource === undefined) return undefined;
    const booked = new Set([...kind.plan.bookings.values()].flatMap(({ request }) => request.type === "some" ? [request.value] : []));
    const requests = [...offered(kind)].filter(key => !booked.has(key));
    return { booking, resource, requests, placements: requests.map((request): Placement => ({
        booking, request, label: codeOf(kind.context, request), resource, quantity: kind.context.requests.get(request)!.quantity, at: own.at, from: resource,
    })) };
}

/**
 * Asks a kind's fit a request cell's question: where it answers what a resource takes, that once, of the day without the
 * row's booking; else each request's placement.
 */
export function askRequests({ takes, ask }: Pick<KindFit, "takes" | "ask">, { booking, resource, placements }: RequestAsk): void {
    if (takes === undefined) ask(placements); else takes.ask(resource, booking);
}

/** What is known of a request cell's question, as {@link askRequests} asked it. */
export function requestsReply({ takes, reply }: Pick<KindFit, "takes" | "reply">, { booking, resource, requests, placements }: RequestAsk): FitReply {
    if (takes === undefined) return reply(placements);
    const said = takes.reply(resource, booking);
    return said.state === "judged" ? { state: "judged", verdicts: requests.map(said.request), basis: said.basis } : said;
}

/** An answer about each request, as a Chooser's sections read it. */
function answerOf({ resource, requests }: RequestAsk, reply: Extract<FitReply, { state: "judged" }>): FitResult {
    const verdicts = requests.flatMap((request, i): [string, Fit][] => { const fit = reply.verdicts[i]; return fit === undefined ? [] : [[request, fit]]; });
    return { ask: variant("take", { resource }), resources: new SortedMap<string, Fit>([], compareString), bookings: new SortedMap<string, Fit>([], compareString),
        requests: new SortedMap(verdicts, compareString), reserve: none, basis: reply.basis };
}

/** The options a lane has no room for, refused, saying what is there; they stand with those that do not fit. */
function withRoom(sections: readonly ChooserSection[], kind: KindBoard, { lane, at, booking }: RequestPlace): ChooserSection[] {
    const except = new Set(booking === undefined ? [] : [booking]), refused: ChooserOption[] = [];
    const left = sections.map((section): ChooserSection => ({ label: section.label, options: section.options.filter(option => {
        const there = option.state === "enabled" ? inTheWay(kind, lane, at, binsOfRequest(kind, option.key), except) : undefined;
        if (there !== undefined) refused.push({ ...option, line: there, state: "refused", warn: false });
        return there === undefined;
    }) }));
    if (refused.length === 0) return left;
    const stands = left.findIndex(({ options }) => options.some(({ state }) => state === "refused"));
    if (stands >= 0) return left.map((section, i) => i === stands ? { label: "Doesn’t fit", options: [...section.options, ...refused] } : section);
    const allocated = left.findIndex(({ label }) => compareString(label, kind.value.labels.groups.allocated) === 0), before = allocated < 0 ? left.length : allocated;
    return [...left.slice(0, before), { label: "Doesn’t fit", options: refused }, ...left.slice(before)];
}

/**
 * A request cell's sections: the row's own request, the requests still to book that fit, those that do not, and those on the
 * plan day already, which say where they are.
 *
 * @param kind - The row's kind
 * @param place - Where the request would go
 * @param day - The plan day
 * @param ask - The cell's question ({@link requestAsk})
 * @param reply - What the fit says of it; `undefined` with no question
 * @returns The sections, in order
 */
export function requestSections(kind: KindBoard, place: RequestPlace, day: Date, ask: RequestAsk | undefined, reply: FitReply | undefined): ChooserSection[] {
    const { value, context } = kind, { unit } = context;
    const words: ChoiceWords = { quantity: n => quantityText(n, unit), number: n => quantityText(n, ""), nouns: value.labels,
        lane: key => value.lanes.find(lane => compareString(lane.key, key) === 0)?.label ?? key };
    return withRoom(requestChoices({
        plan: kind.today.plan, context, day, words, booking: place.booking, resource: ask?.resource, shown: some(offered(kind)),
        answer: ask !== undefined && reply?.state === "judged" ? answerOf(ask, reply) : undefined, failure: reply?.state === "unavailable" ? reply.why : undefined,
    }), kind, place).filter(({ options }) => options.length > 0);
}
