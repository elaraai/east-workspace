/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Library's cards (#2094, #2095), in the shapes `library.tsx` draws:
 * a kind's requests in the kind's own
 * nouns and groups, over every booking the board read — so a request booked on
 * another day is allocated, its line naming the day, and never to book again —
 * and a slot's resources, each with what it has at the end of the plan day and
 * how it came to it, or, where they keep no stock, with its load.
 *
 * Pure: no React, no DOM.
 *
 * @packageDocumentation
 */

import { STRING_KEYS, kindKeys } from "../shared/schedule/kind-keys.js";
import { joinedWords } from "../shared/schedule/words.js";
import { binsOf } from "./lane-time.js";
import { requestCards, resourceCards, type LibraryWords, type RequestCard, type ResourceCard } from "./library.js";
import { allocationWords, compareFloat, type Booking } from "./model.js";
import { a, counted, lower, one, other } from "./nouns.js";
import { binNoun, lengthText, quantityText, startText, troubleText, type HolderBoard, type KindBoard, type PanelsBoard } from "./panels-board.js";
import { binsOfRequest, panelGripKey, type PanelCardGrip } from "./panels-drag.js";
import type { StockView } from "./stock.js";

/** One card of a requests tab: a request of a kind, or a booking of its the drafts removed. */
export interface PanelRequestCard extends Omit<RequestCard, "grip"> {
    /** Its booking kind's `events` slot. */
    readonly slot: string;
    /** What a drag or a pick of it carries; `undefined` for one allocated already. */
    readonly grip: PanelCardGrip | undefined;
}

/** What the cards' words are in, whichever tab they are of. */
const wordsOf = ({ value, context, flow }: KindBoard, layout: LibraryWords["layout"], onto: string): LibraryWords => ({
    nouns: value.labels, layout, flow, onto, lane: key => value.lanes.find(lane => lane.key === key)?.label ?? key,
    quantity: n => quantityText(n, context.unit), number: n => quantityText(n, ""),
});

/** What a request's card is dropped on: a bin of a lane or a resource; a lane's own bin alone, where its panel runs across; or, in the Table, a free row. */
export const requestOnto = ({ value: { labels }, across, bin }: Pick<KindBoard, "value" | "across" | "bin">, layout: LibraryWords["layout"]): string =>
    layout === "table" ? "a free row" : across ? `${a(labels.lane)}’s bin` : `${a(labels.lane)} ${one(binNoun(bin))} or ${a(labels.resource)}`;

/**
 * A kind's requests (§5.12): overdue, ready, removed from the plan and allocated.
 *
 * @param kind - The kind
 * @param day - The plan day
 * @param layout - The layout shown, which says what a card is dropped on
 * @returns The cards, in their groups' order; each one's key is its grip's
 */
export function panelRequestCards(kind: KindBoard, day: Date, layout: LibraryWords["layout"]): PanelRequestCard[] {
    const { value, context, slot, bin, across } = kind, { booking } = value, { keyType } = booking.kind.editing;
    const long = (request: string, bookings: readonly Booking[]): number => bookings.length === 0 ? binsOfRequest(kind, request) : bookings.reduce((n, held) => n + binsOf(held, bin), 0);
    // Over stock nothing is held: a booking takes its lane, and one with no end takes a moment of it. Across, it takes its bins.
    const takes = across ? (request: string, bookings: readonly Booking[]): string => counted(long(request, bookings), binNoun(bin))
        : value.stocks.type === "none" ? undefined : (request: string, bookings: readonly Booking[]): string => !booking.span ? "" : lengthText(bin * long(request, bookings));
    const words = wordsOf(kind, layout, requestOnto(kind, layout));
    const cards = requestCards({
        context, day, plan: kind.plan, held: kind.held, booked: value.booked,
        words: { ...words, takes, ...(across ? { place: (held: Booking) => `${words.lane(held.lane)} from ${startText(kind, held.at)}`, here: (id: string) => kind.today.plan.bookings.has(id) } : {}) }, keys: keyType.type === "some" ? kindKeys(keyType.value) : STRING_KEYS,
    });
    return cards.map(({ grip, ...card }): PanelRequestCard => {
        const carries: PanelCardGrip = grip !== undefined && "booking" in grip ? { type: "removed", kind: slot, booking: grip.booking } : { type: "request", kind: slot, request: card.request };
        return { ...card, slot, key: panelGripKey(carries), grip: grip === undefined ? undefined : carries };
    });
}

/** What moves on a resource over a day, one way. */
const movedOf = (view: StockView, flow: "in" | "out"): number => view.steps.reduce((n, { move }) => move.flow.type === flow ? n + move.quantity : n, 0);

/** How a resource came to what it has at the day's end, in the board's stock words: `On hand 10 · lands 24 · drawn 12`; its trouble in its place. */
function stockLine(view: StockView, unit: string, words: PanelsBoard["payload"]["stock"]): ResourceCard["line"] {
    const trouble = troubleText(view, unit, "day");
    if (trouble !== undefined) return { text: trouble, tone: "danger" };
    const landed = movedOf(view, "in"), drawn = movedOf(view, "out"), part = (word: string, n: number) => compareFloat(n, 0) === 0 ? [] : [`${lower(word)} ${quantityText(n, "")}`];
    return { text: [`${words.before} ${quantityText(view.opening, "")}`, ...part(words.in, landed), ...part(words.out, drawn)].join(" · ") };
}

/** What a resource's card is dropped on: a booking of any kind on the slot, or, in the Table, its own cell of one's row; and, to hold it for no request yet, a free bin of a kind whose fit judges that. */
export function resourceOnto(holder: Pick<HolderBoard, "noun" | "kinds">, layout: LibraryWords["layout"]): string {
    const holds = holder.kinds.filter(kind => !kind.across && kind.fit.takes !== undefined);
    const onto = layout === "table" ? [`a row’s ${one(holder.noun)} cell`, ...(holds.length > 0 ? ["a free row"] : [])]
        : [...holder.kinds.map(kind => a(kind.value.labels.booking)), ...holds.map(kind => `a free ${one(kind.value.labels.lane)} ${one(binNoun(kind.bin))}`)];
    return joinedWords([...new Set(onto)], "or");
}

/**
 * A slot's resources (§5.12): over stock, in their own order and groups, each with what it has at the plan day's end of its
 * most, `22 of 60 pal`, and how it came to it; with none, by their loads that day.
 *
 * @param holder - The slot that holds
 * @param board - The plan day, the layout shown and the board's words for stock
 * @returns The cards, in order, each under its resource's key
 */
export function panelResourceCards(holder: HolderBoard, { day, layout, stock }: { readonly day: Date; readonly layout: LibraryWords["layout"]; readonly stock: PanelsBoard["payload"]["stock"] }): ResourceCard[] {
    const { resources, kinds, unit, loads } = holder, onto = resourceOnto(holder, layout);
    if (loads !== undefined) {
        const kind = kinds[0]!, reserved = lower(kind.value.labels.reserved);
        const lines = new Map(resources.map(resource => [resource.key, allocationWords().line(day, resource, loads.get(resource.key)!, unit, reserved)] as const));
        return resourceCards({ resources: [...resources], plan: kind.today.plan, loads, lines, words: wordsOf(kind, layout, onto) });
    }
    const lit = joinedWords([...new Set(kinds.map(kind => other(kind.value.labels.booking)))], "and");
    return resources.map((resource): ResourceCard => {
        const view = holder.today(resource.key), group = resource.group.type === "some" ? resource.group.value : "", meta = resource.meta.type === "some" ? resource.meta.value : group;
        return {
            key: resource.key, group, label: resource.label, sub: meta, line: view === undefined ? { text: "" } : stockLine(view, unit, stock),
            figure: view === undefined ? `max ${quantityText(resource.max, unit)}` : `${quantityText(view.left, "")} of ${quantityText(resource.max, unit)}`,
            tip: `Click to highlight its ${lit} · drag ${resource.label} onto ${onto}`, search: `${resource.label} ${meta} ${group}`,
        };
    });
}
