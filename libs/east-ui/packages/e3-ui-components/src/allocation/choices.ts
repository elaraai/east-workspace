/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a Table cell's Chooser offers (`Allocation Spec.md` A48), pure: an
 * request cell's requests and a resource cell's resources, in sections, each
 * option's line and its state the fit's answer (F4). The board's own words say
 * only what the answer does not: the current choice, a request's meta, and
 * where a request already on the board is.
 *
 * @packageDocumentation
 */

import type { ChooserOption, ChooserSection } from "@elaraai/east-ui-components/internal";
import { formatDatePattern } from "@elaraai/east-ui-components/internal";
import type { option } from "@elaraai/east";
import { requestVerdict, compareDate, compareFloat, compareString, allocationsOf, unavailableLine, type Context, type Day, type Fit, type FitResult } from "./model.js";
import { DEFAULT_NOUNS, lower, type Nouns } from "./nouns.js";

/** The words a Chooser's lines are written with: a quantity with its unit and without, and a lane's name. */
export interface ChoiceWords {
    quantity: (value: number) => string;
    number: (value: number) => string;
    lane: (key: string) => string;
    /** The board's words for what it holds; the defaults' with none given. */
    nouns?: Nouns | undefined;
}

/** A pending answer's line: the fit has not said yet (F2). */
const CHECKING = "checking fits…";

/** An option from a verdict: its line the fit's reason, refused when the fit refuses it. */
function judged(base: Omit<ChooserOption, "state" | "line">, verdict: Fit): ChooserOption {
    return verdict.type === "fits" ? { ...base, line: verdict.value.why, state: "enabled" } : { ...base, line: verdict.value.reason, state: "refused" };
}

/**
 * A request cell's Chooser (A48): the row's own request (Current), the
 * requests the plan has not booked — fitting the row's resource, or all of
 * them where the row has none — those that don't fit, and the requests
 * already on the board, which cannot be chosen; of the requests the narrowing
 * shows (#1339), as the rest of the board shows them. The current one is
 * offered whatever it hides. Onto a resource, a request the fit's answer
 * names no verdict for has none, and is left out (east-workspace#1624, rule
 * 6), as a resource is from a resource cell's, and from a reservation's Book
 * list (`requestVerdict`); while the answer is on its way each reads `checking
 * fits…`, and where none is coming `fits unavailable · …` (F3, rule 10).
 *
 * @param args - The row and what the board knows
 * @returns The sections, in order
 */
export function requestChoices(args: {
    plan: Day; context: Context; day: Date; words: ChoiceWords;
    /** The row's booking, when it shows one (a booking or a reservation). */
    booking: string | undefined;
    /** The resource the row's booking is on, if any: what the requests are asked onto. */
    resource: string | undefined;
    /** The fit's answer to `take` the resource, asked of the day without the row's booking. */
    answer: FitResult | undefined;
    /** Why no answer is coming (`fitFailure`): each request says so, and none can be chosen; `undefined` while one may come. */
    failure?: string | undefined;
    /** The requests the narrowing shows; `none`, every one. */
    shown?: option<ReadonlySet<string>> | undefined;
}): ChooserSection[] {
    const { plan, context, day, words, booking, resource, answer } = args;
    const shows = (key: string) => args.shown === undefined || args.shown.type === "none" || args.shown.value.has(key);
    const own = booking === undefined ? undefined : plan.bookings.get(booking);
    const booked = new Set<string>();
    for (const [, b] of plan.bookings) if (b.request.type === "some") booked.add(b.request.value);
    // The requests still to book, overdue first, each in the requests' key order.
    const overdue = (key: string) => { const due = context.requests.get(key)?.due; return due?.type === "some" && compareDate(due.value, day) < 0; };
    const free = [...context.requests.keys()].filter(key => !booked.has(key) && shows(key)).sort((a, b) => Number(overdue(b)) - Number(overdue(a)));
    const name = resource === undefined ? undefined : context.resources.get(resource)?.label ?? resource;
    const sections: ChooserSection[] = [];
    if (own !== undefined && own.request.type === "some") {
        const request = context.requests.get(own.request.value);
        sections.push({ label: "Current", options: [{ key: own.request.value, label: request?.label ?? own.request.value, state: "current",
            line: request?.meta.type === "some" ? request.meta.value : undefined, range: words.quantity(own.quantity) }] });
    }
    const options = free.flatMap((key): ChooserOption[] => {
        const request = context.requests.get(key)!;
        const base = { key, label: request.label, range: words.quantity(request.quantity), warn: overdue(key) };
        const meta = [request.meta.type === "some" ? request.meta.value : "", overdue(key) ? lower((words.nouns ?? DEFAULT_NOUNS).groups.overdue) : ""].filter(p => p !== "").join(" · ") || undefined;
        if (resource === undefined) return [{ ...base, line: meta, state: "enabled" }];
        const reading = requestVerdict(answer, args.failure, key);
        // A request the answer names no verdict for has none: the fit considered it for nothing, and it is not offered (rule 6).
        if (reading === undefined) return [];
        if (reading.state === "judged") return [judged(base, reading.verdict)];
        // The answer on its way (F2), or none coming (F3, rule 10): nothing to choose yet.
        return [{ ...base, line: reading.state === "pending" ? CHECKING : unavailableLine(reading.why), state: "disabled" }];
    });
    const fits = options.filter(o => o.state !== "refused"), refused = options.filter(o => o.state === "refused");
    if (fits.length > 0) sections.push({ label: name !== undefined ? `Fits ${name}` : own !== undefined && own.request.type === "some" ? "Replace with" : "Book here", options: fits });
    if (refused.length > 0) sections.push({ label: `Doesn’t fit ${name}`, options: refused });
    // The requests already on the board, where they are: not to be chosen.
    const where = new Map<string, { id: string; at: Date; lane: string; resource: string | undefined; quantity: number; more: number }>();
    for (const [id, b] of plan.bookings) {
        if (b.request.type !== "some" || id === booking || !shows(b.request.value)) continue;
        const was = where.get(b.request.value);
        if (was === undefined) where.set(b.request.value, { id, at: b.at, lane: b.lane, resource: allocationsOf(b)[0]?.key, quantity: b.quantity, more: 0 });
        else {
            const first = compareDate(b.at, was.at) < 0;
            where.set(b.request.value, { ...(first ? { id, at: b.at, lane: b.lane, resource: allocationsOf(b)[0]?.key } : was), quantity: was.quantity + b.quantity, more: was.more + 1 });
        }
    }
    const labelOf = (key: string) => context.requests.get(key)?.label ?? key;
    const allocated = [...where].sort(([a], [b]) => compareString(labelOf(a), labelOf(b))).map(([key, w]): ChooserOption => ({
        key: `allocated:${key}`, label: context.requests.get(key)?.label ?? key, range: words.quantity(w.quantity), state: "disabled",
        line: `in ${words.lane(w.lane)} ${formatDatePattern("HH:mm", w.at)}${w.resource === undefined ? " · not linked" : ` on ${context.resources.get(w.resource)?.label ?? w.resource}`}${w.more > 0 ? ` · +${w.more} more` : ""}`,
    }));
    if (allocated.length > 0) sections.push({ label: (words.nouns ?? DEFAULT_NOUNS).groups.allocated, options: allocated });
    return sections;
}

/**
 * A resource cell's Chooser (A48): the row's resource (Current), the
 * resources that fit — `Gaps that fit` a booking, `Can be reserved` for a free row
 * or a reservation — best first, and those that don't; of the resources the
 * narrowing shows, as a drop lands only on a shown row (#1336). A split's
 * (A71) leaves out the resources the booking is on already: each is an allocation of it.
 *
 * @param args - The row and what the board knows
 * @returns The sections, in order
 */
export function resourceChoices(args: {
    context: Context; words: ChoiceWords;
    /** Whether the row is a booking with a request: its fits are gaps, a free row's or a reservation's reservations. */
    bookingRow: boolean;
    /** The resource the row's booking is on, if any. */
    current: string | undefined;
    /** The fit's answer to placing the row's booking, or a reservation in its slot. */
    answer: FitResult | undefined;
    /** Why no answer is coming (`fitFailure`): each resource says so, and none can be chosen; `undefined` while one may come. */
    failure?: string | undefined;
    /** The resources the narrowing shows; `none`, every one. The current one is offered whatever it hides. */
    shown: option<ReadonlySet<string>>;
    /** Resources not to offer: a split's booking's own (A71). */
    except?: ReadonlySet<string> | undefined;
}): ChooserSection[] {
    const { context, words, bookingRow, current, answer, failure, shown, except } = args;
    const range = (key: string) => { const r = context.resources.get(key)!; return `${words.number(r.min)}–${words.quantity(r.max)}`; };
    const sections: ChooserSection[] = [];
    if (current !== undefined && context.resources.has(current)) {
        sections.push({ label: "Current", options: [{ key: current, label: context.resources.get(current)!.label, line: "current", range: range(current), state: "current" }] });
    }
    const others = [...context.resources.keys()].filter(key => key !== current && except?.has(key) !== true && (shown.type === "none" || shown.value.has(key)));
    const heading = bookingRow ? "Gaps that fit" : `Can be ${lower((words.nouns ?? DEFAULT_NOUNS).reserved)}`;
    if (answer === undefined) {
        // On its way (F2), or none coming (F3, rule 10): nothing to choose yet.
        const line = failure === undefined ? CHECKING : unavailableLine(failure);
        sections.push({ label: heading, options: others.map(key => ({ key, label: context.resources.get(key)!.label, line, range: range(key), state: "disabled" })) });
        return sections;
    }
    const fits: { option: ChooserOption; score: number }[] = [];
    const refused: ChooserOption[] = [];
    for (const key of others) {
        const verdict = answer.resources.get(key);
        if (verdict === undefined) continue;
        const option = judged({ key, label: context.resources.get(key)!.label, range: range(key) }, verdict);
        if (verdict.type === "fits") fits.push({ option, score: verdict.value.score }); else refused.push(option);
    }
    fits.sort((a, b) => compareFloat(b.score, a.score));
    if (fits.length > 0) sections.push({ label: heading, options: fits.map(f => f.option) });
    if (refused.length > 0) sections.push({ label: "Doesn’t fit", options: refused });
    return sections;
}
