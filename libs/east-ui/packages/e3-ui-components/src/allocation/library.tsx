/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Library (`Allocation Spec.md` §8, A50–A54, A83, A87, #1330, #1372): the
 * start pane's two shared Library tabs, Requests and Resources, each with its
 * count and its search. Requests are grouped Overdue · Ready around now ·
 * Removed from plan · Allocated; Resources by the day's states, Free · Loading · Busy today, the
 * shared Library's groups. Each tab follows the rail (A98, A99, #1339): its
 * source's narrowing shows its cards as it shows the board's rows, its count
 * `10 of 33`; every filter is the rail's, and a tab has none of its own. Each card is the shared compact card with the
 * board's figure, its ready line, its look and its tooltip; under the cards the
 * foot's hint, and the picked card's action. A card drags as a board's grip
 * does (§10), and a click picks it (A9, A10). Collapsed, the rail: the open
 * tab's count, the overdue mark, the label. A Find a fit's result (A74,
 * #1332) is the Resources tab's: the resources the app's fit says take the
 * booking's unallocated quantity, among what the rail shows, best first, each
 * card's line the fit's reason, under a chip that clears it — the tab's, not
 * a filter, so the rail and the board stay as they are (A98).
 *
 * A board of panels has a tab for each kind's requests (`panel-library.tsx`):
 * its cards, its pane and what its resources' fits show are these.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useMemo, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Box, Button } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faInbox } from "@fortawesome/free-solid-svg-icons";
import { none, some, type SortedMap } from "@elaraai/east";
import {
    EastChakraLibrary, useFormatters, type BuilderFrameDock, type LibraryCardExtras, type LibraryGroupMark, type LibraryItemValue, type LibraryNarrowing,
} from "@elaraai/east-ui-components";
import { SliceFieldChip, formatDatePattern, narrowedCount } from "@elaraai/east-ui-components/internal";
import { STRING_KEYS, kindKeys, type KindKeys } from "../shared/schedule/kind-keys.js";
import { scheduleLibrary, scheduleLibraryCard } from "../shared/schedule/library.js";
import { sourceTab, type SourceShown, type SourceTab } from "../shared/schedule/source-tab.js";
import { sameDay } from "../shared/schedule/window.js";
import type { AllocationCommands } from "./actions.js";
import { requestCardKey, libraryGripOf, type AllocationDrag, type LibraryGrip, type Target, type Verdict } from "./drag.js";
import {
    allocationWords, bookedElsewhere, compareDate, compareFloat, compareString, allocationsOf, type AllocationStyles, type AllocationValue, type Booking, type Context, type Day, type Fit, type FitResult,
    type Load, type ResourceLine, type Selection, type TimeStep,
} from "./model.js";
import { a, counted, lower, one, other, type Noun, type Nouns } from "./nouns.js";

/** A day, in milliseconds. */
const DAY_MS = 86_400_000;

/** What the viewer picked in the Library (A9, A10): a card to book or reserve, or a request whose bookings it highlights. */
export type Pick = LibraryGrip | { kind: "bookings"; request: string };

/** The Requests groups' kinds (A51): what a card's look and the overdue mark go by, whatever the app calls them. */
type RequestKind = "overdue" | "ready" | "removed" | "allocated";

/** A duration's unit as a card writes it: `8 d`. */
const UNIT = { minutes: "min", hours: "h", days: "d", weeks: "wk", months: "mo" } as const;

/**
 * A hold as a card writes it.
 *
 * @param step - The hold
 * @returns `8 d`, `12 h`
 */
export function holdText(step: TimeStep): string {
    return allocationWords().quantity(step.value, UNIT[step.type]);
}

/** One Requests card (A51): what it shows, and what a click or a drag does with it. */
export interface RequestCard {
    /** Its key in the Requests list: `request:LD-2231`, or `removed:3113`. */
    key: string;
    /** Its group's words, the board's. */
    group: string;
    /** Its group's kind. */
    kind: RequestKind;
    /** The request's key. */
    request: string;
    /** A card that drags: a request to book, or a removed booking to book again. */
    grip: Extract<LibraryGrip, { kind: "request" | "removed" }> | undefined;
    /** An Allocated card's bookings, in time order. */
    bookings: string[];
    /** An Allocated card whose every booking is a draft: its × returns it (A51). */
    draft: boolean;
    label: string;
    /** Its quantity: `21 m³`. */
    figure: string;
    /** Its meta and its hold: `BRK · R2 · spec MC12 · 8 d`. */
    sub: string;
    /** Its ready line, in warn when it is overdue or a booking of it is not linked. */
    ready: { text: string; tone?: "warning" | undefined } | undefined;
    /** Its tooltip (A83). */
    tip: string;
    /** What the search finds it by. */
    search: string;
}

/** What the Library's cards are written from. */
export interface LibraryWords {
    nouns: Nouns;
    layout: "timeline" | "table";
    /** A lane's label. */
    lane: (key: string) => string;
    /** A quantity with the board's unit, and without. */
    quantity: (value: number) => string;
    number: (value: number) => string;
    /** Whether what the bookings take lands on its resource, or is drawn from it (#2095); it lands where it is not given. */
    flow?: "in" | "out" | undefined;
    /** What a card is dropped on, after its article: a lane's hour or a resource, or what the layout has, where it is not given. */
    onto?: string | undefined;
    /** What a request takes, or its bookings do, after its meta: its hold where it is not given; `""` for nothing. */
    takes?: ((request: string, bookings: readonly Booking[]) => string) | undefined;
    /** Where a booking is, where its lane and its time of day on a resource do not say it: `North DC from Mon 10`. */
    place?: ((booking: Booking) => string) | undefined;
    /** Whether a booking is in view, whose requests come first: on the plan day, where it is not given. */
    here?: ((id: string) => boolean) | undefined;
}

/**
 * A booking's place, as a card says it: `B-1 06:15 on K-203`, `K-203 + 1` for a split booking, `· not linked` with none;
 * `L-2 12:00 from T-4` where it draws; and its day before its time where that is not the plan day.
 */
function whereOf(context: Context, words: LibraryWords, day: Date, booking: Booking): string {
    if (words.place !== undefined) return words.place(booking);
    const allocations = allocationsOf(booking);
    const first = allocations[0] === undefined ? undefined : context.resources.get(allocations[0].key)?.label ?? allocations[0].key;
    return `${words.lane(booking.lane)} ${formatDatePattern(sameDay(booking.at, day) ? "HH:mm" : "ddd D HH:mm", booking.at)}${first === undefined ? " · not linked"
        : ` ${words.flow === "out" ? "from" : "on"} ${first}${allocations.length > 1 ? ` + ${allocations.length - 1}` : ""}`}`;
}

/** A card's second line: its meta, then what it takes. */
const subOf = (meta: AllocationValue["requests"][number]["meta"] | undefined, takes: string) =>
    [meta?.type === "some" ? meta.value : "", takes].filter(part => part !== "").join(" · ");

/**
 * The Requests cards (A51), in their groups' order: the requests still to
 * book — Overdue (due before the plan day), then Ready around now — each with
 * its ready line; the day's committed bookings the drafts removed (Removed from
 * plan, `was B-1 06:15 on K-203`); and the requests the day books (Allocated,
 * `in B-1 06:15 on K-203` or `2 bookings · …`), the draft bookings first, then by
 * their first booking's time. A request's bookings go by their times, and those at one
 * time by their keys, in the order of the bookings' key type: bookings keyed by number
 * put 9 before 10. Over more than the plan day's bookings (#2093) a request booked on
 * another day is allocated too, after the plan day's, its line naming the day.
 *
 * @param args - The day as drafted and as the record holds it, the words, and the bookings' keys
 * @returns The cards, in order
 */
export function requestCards(args: { context: Context; day: Date; plan: Day; held: Day | undefined; words: LibraryWords; keys: KindKeys; booked?: ReadonlySet<string> | undefined }): RequestCard[] {
    const { context, day, plan, held, words, keys } = args;
    const { lane, resource } = words.nouns;
    const onto = words.onto ?? (words.layout === "table" ? "a free row" : `${a(lane)} hour or ${a(resource)}`);
    const takes = words.takes ?? ((request: string, bookings: readonly Booking[]) => holdText(bookings[0]?.hold ?? context.requests.get(request)!.hold));
    const booked = new Map<string, string[]>();
    for (const [id, booking] of plan.bookings) {
        if (booking.request.type !== "some") continue;
        booked.set(booking.request.value, [...(booked.get(booking.request.value) ?? []), id]);
    }
    // The day's committed bookings with a request that the drafts removed.
    const removed = [...(held?.bookings ?? [])].filter(([id, booking]) => booking.request.type === "some" && !plan.bookings.has(id));
    const removedRequests = new Set(removed.map(([, booking]) => booking.request.type === "some" ? booking.request.value : ""));
    const overdue = (key: string) => { const due = context.requests.get(key)?.due; return due?.type === "some" && compareDate(due.value, day) < 0; };
    const readyOf = (key: string): RequestCard["ready"] => {
        const request = context.requests.get(key)!;
        const due = request.due.type === "some" ? request.due.value : undefined;
        if (due !== undefined && compareDate(due, day) < 0) return { text: `was due ${formatDatePattern("ddd D", due)} · ${lower(words.nouns.groups.overdue)}`, tone: "warning" };
        const window = request.window.type === "some" ? request.window.value : undefined;
        const parts = [due === undefined ? "" : `due ${formatDatePattern("ddd D", due)}`,
            window === undefined ? "" : `window ${formatDatePattern("ddd", window.from)}–${formatDatePattern("ddd", new Date(window.to.getTime() - 1))}`].filter(p => p !== "");
        return parts.length === 0 ? undefined : { text: parts.join(" · ") };
    };
    const elsewhere = bookedElsewhere(args.booked, held), toBook = [...context.requests.keys()].filter(key => !booked.has(key) && !removedRequests.has(key) && !elsewhere.has(key));
    const cards: RequestCard[] = [];
    for (const late of [true, false]) {
        for (const key of toBook.filter(k => overdue(k) === late)) {
            const request = context.requests.get(key)!;
            cards.push({ key: requestCardKey({ kind: "request", request: key }), group: late ? words.nouns.groups.overdue : words.nouns.groups.ready, kind: late ? "overdue" : "ready", request: key, grip: { kind: "request", request: key },
                bookings: [], draft: false, label: request.label, figure: words.quantity(request.quantity), sub: subOf(request.meta, takes(key, [])), ready: readyOf(key),
                tip: `Click to see where ${request.label} fits · drag it onto ${onto}`, search: `${request.label} ${request.meta.type === "some" ? request.meta.value : ""}` });
        }
    }
    for (const [id, booking] of removed) {
        const key = booking.request.type === "some" ? booking.request.value : "";
        const request = context.requests.get(key);
        const label = request?.label ?? key;
        cards.push({ key: requestCardKey({ kind: "removed", booking: id }), group: words.nouns.groups.removed, kind: "removed", request: key, grip: { kind: "removed", booking: id }, bookings: [id], draft: false,
            label, figure: words.quantity(booking.quantity), sub: subOf(request?.meta, takes(key, [booking])), ready: { text: `was ${whereOf(context, words, day, booking)}` },
            tip: `Click to see where it fits · drag ${label} back onto ${words.onto ?? `${a(lane)} hour or ${a(resource)}`}`, search: `${label} ${request?.meta.type === "some" ? request.meta.value : ""}` });
    }
    const allocated = [...booked].map(([key, ids]) => {
        const rank = keys.ranks(ids);
        const bookings = ids.map(id => ({ id, booking: plan.bookings.get(id)! })).sort((x, y) => compareDate(x.booking.at, y.booking.at) || rank.get(x.id)! - rank.get(y.id)!);
        return { key, bookings, draft: bookings.every(b => held?.bookings.has(b.id) !== true), today: bookings.some(b => words.here?.(b.id) ?? sameDay(b.booking.at, day)) };
    }).sort((x, y) => Number(y.draft) - Number(x.draft) || Number(y.today) - Number(x.today) || (x.draft ? 0 : compareDate(x.bookings[0]!.booking.at, y.bookings[0]!.booking.at)) || compareString(x.key, y.key));
    for (const { key, bookings, draft } of allocated) {
        const request = context.requests.get(key);
        const label = request?.label ?? key;
        const where = bookings.map(b => whereOf(context, words, day, b.booking));
        const unlinked = bookings.some(b => b.booking.allocations.size === 0);
        cards.push({ key: requestCardKey({ kind: "request", request: key }), group: words.nouns.groups.allocated, kind: "allocated", request: key, grip: undefined, bookings: bookings.map(b => b.id), draft,
            label, figure: words.quantity(bookings.reduce((n, b) => n + b.booking.quantity, 0)), sub: subOf(request?.meta, takes(key, bookings.map(b => b.booking))),
            ready: { text: bookings.length > 1 ? `${counted(bookings.length, words.nouns.booking)} · ${where.join(" · ")}` : `${words.flow === "out" ? "on" : "in"} ${where[0]}`, ...(unlinked ? { tone: "warning" as const } : {}) },
            tip: draft ? `${words.nouns.groups.allocated} · click to show its ${one(words.nouns.booking)}` : `In the plan · click to highlight its ${bookings.length > 1 ? counted(bookings.length, words.nouns.booking) : one(words.nouns.booking)}`,
            search: `${label} ${request?.meta.type === "some" ? request.meta.value : ""}` });
    }
    return cards;
}

/** One Resources card (A52). */
export interface ResourceCard {
    key: string;
    group: string;
    label: string;
    /** What it takes: `20–40 m³`. */
    figure: string;
    /** Its meta, or its group. */
    sub: string;
    /** Its line today, over max in danger, held into its next job in warn. */
    line: { text: string; tone?: "warning" | "danger" | undefined };
    tip: string;
    search: string;
}

/**
 * The Resources cards (A52), grouped by the day's states — free, then loading
 * (by their first booking's time), then busy — each its line: `31 m³ today · to Tue
 * 18` with `· 4 m³ over` or `· 1 d into next job`, `busy until Fri 14`, `free ·
 * next job Wed 19`, `free · no next job`.
 *
 * @param args - Every resource, its load and its line, the drafts, and the words
 * @returns The cards, in order
 */
export function resourceCards(args: {
    resources: AllocationValue["resources"]; plan: Day; loads: SortedMap<string, Load>; lines: ReadonlyMap<string, ResourceLine>; words: LibraryWords;
}): ResourceCard[] {
    const { resources, plan, loads, lines, words } = args;
    const { lane, resource: noun, booking: bookingNoun, groups } = words.nouns;
    const onto = words.onto ?? (words.layout === "table" ? `a row’s ${one(noun)} cell` : `${a(bookingNoun)} or an empty ${one(lane)} hour`);
    // Each resource's first booking today: the loading ones' order.
    const first = new Map<string, Date>();
    for (const [, booking] of plan.bookings) {
        for (const key of booking.allocations.keys()) { const was = first.get(key); if (was === undefined || compareDate(booking.at, was) < 0) first.set(key, booking.at); }
    }
    const cardOf = (resource: AllocationValue["resources"][number]): ResourceCard => {
        const load = loads.get(resource.key)!, line = lines.get(resource.key)!;
        const hold = load.hold.type === "some" ? load.hold.value : undefined;
        let text: string, tone: ResourceCard["line"]["tone"];
        if (load.state.type === "loading") {
            const over = line.over ? ` · ${words.quantity(Math.round(load.fill - resource.max))} over` : "";
            const into = !line.over && line.overlap && line.next.type === "some" && hold !== undefined
                ? ` · ${words.number((hold.to.getTime() - line.next.value.start.getTime()) / DAY_MS)} d into next job` : "";
            text = `${words.quantity(Math.round(load.fill))} today${hold === undefined ? "" : ` · to ${formatDatePattern("ddd D", new Date(hold.to.getTime() - 1))}`}${over}${into}`;
            tone = line.over ? "danger" : line.overlap ? "warning" : undefined;
        } else if (load.state.type === "busy") text = line.text;
        else text = line.next.type === "some" ? `free · next job ${formatDatePattern("ddd D", line.next.value.start)}` : "free · no next job";
        const meta = resource.meta.type === "some" ? resource.meta.value : resource.group.type === "some" ? resource.group.value : "";
        return { key: resource.key, group: groups[load.state.type], label: resource.label, figure: `${words.number(resource.min)}–${words.quantity(resource.max)}`,
            sub: meta, line: { text, ...(tone === undefined ? {} : { tone }) }, tip: `Click to highlight its ${other(bookingNoun)} · drag ${resource.label} onto ${onto}`,
            search: `${resource.label} ${meta} ${resource.group.type === "some" ? resource.group.value : ""}` };
    };
    const state = (r: AllocationValue["resources"][number]) => loads.get(r.key)!.state.type;
    const loading = resources.filter(r => state(r) === "loading")
        .map((r, i) => ({ r, i })).sort((x, y) => compareDate(first.get(x.r.key) ?? new Date(0), first.get(y.r.key) ?? new Date(0)) || x.i - y.i).map(x => x.r);
    return [...resources.filter(r => state(r) === "free"), ...loading, ...resources.filter(r => state(r) === "busy")].map(cardOf);
}

/** A Find a fit's result in the Resources tab (A74): its booking, the chip's words, the fit's answer, and whether that answer is on its way. */
export interface ResourceFind {
    /** The booking it finds a fit for. */
    booking: string;
    /** What it finds a fit for, as the chip says it: `LD-2210 · 4 m³`. */
    label: string;
    /** The fit's answer for the drafts as they are, which the tab shows; `undefined` while it is on its way, or failed. */
    shown: FitResult | undefined;
    /** Whether that answer is on its way: the tab is busy, showing what the rail shows, and no verdict (F2). */
    busy: boolean;
}

/** What a fit says of each resource, by its key: its answer's, or a drag's fits as a board of panels holds them. */
export interface ResourceFits { readonly resources: { get(resource: string): Fit | undefined } }

/**
 * The resources a fit's answer says fit, best first — its scores, ties kept in
 * the tab's order: the fit ranks, never the board (F4).
 *
 * @param cards - The cards the rail shows, in the tab's order
 * @param answer - The fit's answer
 * @returns The cards that fit, best first
 */
export function foundCards<C extends { key: string }>(cards: readonly C[], answer: ResourceFits): C[] {
    const scored = cards.flatMap(card => { const verdict = answer.resources.get(card.key); return verdict?.type === "fits" ? [{ card, score: verdict.value.score }] : []; });
    return scored.sort((a, b) => compareFloat(b.score, a.score)).map(fit => fit.card);
}

/** A found card's line (A74): the fit's reason, its warning after it in the warning's tone; its tooltip the whole, which a narrow card cuts. */
export function reasonOf(answer: ResourceFits, card: { readonly key: string; readonly figure: string }): LibraryCardExtras | undefined {
    const verdict = answer.resources.get(card.key);
    if (verdict?.type !== "fits") return undefined;
    const { why, warn } = verdict.value;
    const text = warn.type === "some" ? `${why} · ${warn.value}` : why;
    return { title: text, figure: card.figure, note: warn.type === "some" ? { text, tone: "warning" } : { text } };
}

/** What of a card its item shows, whichever tab it is of. */
export interface CardFace { readonly key: string; readonly group: string; readonly label: string; readonly sub: string; readonly search: string }

/** A card as the shared Library's item: its face, whether it drags, and whether it is the one picked or selected. */
export function libraryItem(card: CardFace, state: { readonly draggable: boolean; readonly placed: boolean }): LibraryItemValue {
    return scheduleLibraryCard({
        key: card.key, label: card.label, sublabel: card.sub === "" ? none : some(card.sub), icon: none, status: none, trailing: none, draggable: state.draggable, filtered: false,
        placed: state.placed, search: some(card.search), groups: new Map([["group", card.group]]),
    });
}

/**
 * What a request's card says beside its face: its figure, its ready line, its tooltip, its look, and the × that returns one
 * whose every booking is a draft.
 *
 * @param card - The card
 * @param onReturn - Returns its request to the list; `undefined` where the board takes no edit
 * @returns What the shared card draws of it
 */
export function requestCardExtras(card: Omit<RequestCard, "grip">, onReturn: ((request: string) => void) | undefined): LibraryCardExtras {
    return {
        title: card.tip, figure: card.figure, ...(card.ready === undefined ? {} : { note: card.ready }),
        ...(card.kind === "removed" ? { look: "dashed" as const } : card.kind === "allocated" ? { look: "sunken" as const } : {}),
        ...(card.draft && onReturn !== undefined ? { remove: { label: `Return ${card.label} to the list`, onRemove: () => onReturn(card.request) } } : {}),
    };
}

/** What a tab's foot says of the card picked, and its button. */
export interface PaneAction { readonly note: string; readonly tone?: "warning" | undefined; readonly button?: { readonly label: string; readonly disabled: boolean } | undefined }

/** Props of {@link LibraryPane}. */
export interface LibraryPaneProps {
    readonly styles: AllocationStyles;
    /** Which tab it is: `requests`, `resources`, or, on a board of panels, its slot. */
    readonly name: string;
    /** The list's id: what its cards' drags name, and what its toolbar is kept under. */
    readonly library: string;
    /** What it lists. */
    readonly noun: Noun;
    readonly items: readonly LibraryItemValue[];
    /** What the rail says of it: its narrowing, its own empty state, and its pane while its source is read. */
    readonly tab: Omit<SourceTab<unknown>, "cards" | "count">;
    readonly extras: (item: LibraryItemValue) => LibraryCardExtras | undefined;
    readonly groupMark?: ((label: string) => LibraryGroupMark | undefined) | undefined;
    /** Its search box's words. */
    readonly search: string;
    readonly onClick: (key: string) => null;
    /** A card about to be dragged — its pointer-down, or its pick-up key — by its key; `undefined` where no card drags. */
    readonly onArm: ((key: string) => void) | undefined;
    /** What stands over its cards: a find's chip. */
    readonly head?: ReactNode;
    readonly hint: string;
    readonly action: PaneAction | undefined;
    readonly onAction: () => void;
}

/** One tab's pane: its cards, its hint, and the picked card's action. */
export function LibraryPane({ styles, name, library, noun, items, tab, extras, groupMark, search, onClick, onArm, head, hint, action, onAction }: LibraryPaneProps) {
    // A card's pointer-down or its pick-up key arms its grip: the fit is asked before the drag needs it (A23).
    const arm = (event: PointerEvent | KeyboardEvent) => {
        if (onArm === undefined || ("key" in event && event.key !== " " && event.key !== "Enter")) return;
        const key = (event.target as Element).closest?.("[data-library-item]")?.getAttribute("data-library-item");
        if (key !== null && key !== undefined) onArm(key);
    };
    const value = scheduleLibrary({ id: library, items: [...items], groupOptions: [{ key: "group", label: "Group" }],
        noun: some({ singular: one(noun), plural: other(noun) }), onCardClick: some(onClick) }, true);
    return <Box css={styles.pane} data-allocation-library={name} {...tab.pane} onPointerDownCapture={arm} onKeyDownCapture={arm}>
        {head}
        {/* Every filter is the rail's (ruled 18 Oct): the tab has its search, and no filter of its own. */}
        <EastChakraLibrary value={value} storageKey={library} extras={extras} groupMark={groupMark} search={search} empty={tab.empty} narrowing={tab.narrowing}
            noMatch={{ title: `No ${other(noun)} match`, description: `Clear the search to see all ${items.length} ${other(noun)}.` }} />
        <Box css={[styles.paneFoot, styles.paneHint]} data-allocation-library-hint="">{hint}</Box>
        {action !== undefined && <Box css={[styles.paneFoot, styles.paneAction]} data-allocation-library-action="">
            <Box as="span" css={styles.paneHint} data-tone={action.tone}>{action.note}</Box>
            {/* A tab its source reads again holds its cards retained (#1398, CL8): its action waits until it lands. */}
            {action.button !== undefined && <Button size="xs" variant="outline" onClick={onAction} disabled={action.button.disabled || tab.pane["aria-disabled"] === true}>
                <FontAwesomeIcon icon={faInbox} />{action.button.label}
            </Button>}
        </Box>}
    </Box>;
}

/** The Library's args. */
export interface LibraryArgs {
    value: AllocationValue;
    context: Context;
    day: Date;
    plan: Day;
    held: Day | undefined;
    loads: SortedMap<string, Load>;
    lines: ReadonlyMap<string, ResourceLine>;
    styles: AllocationStyles;
    layout: "timeline" | "table";
    narrow: boolean;
    drag: AllocationDrag;
    commands: AllocationCommands;
    selection: Selection | undefined;
    pick: Pick | undefined;
    /** A click on a card to book (A9): it picks it, or unpicks it. */
    onRequest: (grip: Extract<LibraryGrip, { kind: "request" | "removed" }>) => void;
    /** A click on a resource's card (A9): it picks it for the selected free slot, or selects it. */
    onResource: (resource: string) => void;
    /** A click on an Allocated card (A10): its first booking selected, every booking of it highlighted. */
    onAllocated: (request: string, bookings: readonly string[]) => void;
    /** The picked card's action ran its verdict: what it refused, if anything. */
    onVerdict: (verdict: Verdict) => void;
    /** The open tab, the host's: Find a fit opens Resources (A74). */
    tab: string;
    onTab: (tab: string) => void;
    /** What the rail shows of each tab's source: the requests' and the resources'. */
    shown: { requests: SourceShown; resources: SourceShown };
    /** A Find a fit's result, shown in the Resources tab until its chip clears it (A74). */
    find?: ResourceFind | undefined;
    onClearFind?: (() => void) | undefined;
    /** Whether the Requests tab's count flashes (#1409): the latest run booked a request or returned one, and its highlight is on. */
    requestsFlash?: boolean | undefined;
}

/** The picked card's action (A53, A87): its note, and its button. */
interface Action { note: string; tone?: "warning" | undefined; button?: { label: string; disabled: boolean; target: Target; grip: LibraryGrip } | undefined }

/**
 * The start pane (see the module docs).
 *
 * @param args - See {@link LibraryArgs}
 * @returns The pane, or `undefined` when the board has no Library
 */
export function useAllocationLibrary(args: LibraryArgs): BuilderFrameDock | undefined {
    const { value, context, day, plan, held, loads, lines, styles, layout, narrow, drag, commands, selection, pick, nouns } = { ...args, nouns: args.value.labels };
    const board = allocationWords();
    const unit = context.unit;
    const words = useMemo((): LibraryWords => ({
        nouns, layout, lane: key => value.lanes.find(l => l.key === key)?.label ?? key, quantity: v => board.quantity(v, unit), number: v => board.quantity(v, ""),
    }), [nouns, layout, value.lanes, board, unit]);
    const bookingKeyType = value.booking.kind.editing.keyType;
    const bookingKeys = useMemo(() => (bookingKeyType.type === "some" ? kindKeys(bookingKeyType.value) : STRING_KEYS), [bookingKeyType]);
    const requests = useMemo(() => requestCards({ context, day, plan, held, words, keys: bookingKeys, booked: value.booked }), [context, day, plan, held, words, bookingKeys, value.booked]);
    const resources = useMemo(() => resourceCards({ resources: value.resources, plan, loads, lines, words }), [value.resources, plan, loads, lines, words]);
    // What each tab's source shows (A98, A99): a request's cards in every group while its source shows it, a resource's while its source does;
    // each tab's count, what it says when its source empties it, with that source's Clear filters, and its busy pane.
    const { shown } = args;
    const format = useFormatters();
    const requestTab = useMemo(() => sourceTab({ cards: requests, keyOf: card => card.request, shown: shown.requests, noun: other(nouns.request), words: format }),
        [requests, shown.requests, nouns.request, format]);
    const resourceTab = useMemo(() => sourceTab({ cards: resources, keyOf: card => card.key, shown: shown.resources, noun: other(nouns.resource), words: format }),
        [resources, shown.resources, nouns.resource, format]);
    const shownRequests = requestTab.cards, shownResources = resourceTab.cards;
    // A Find a fit's result (A74): the fits among what the rail shows, best first. Until its answer for the drafts as they are
    // lands, the tab shows what the rail shows, busy, and no verdict (F2).
    const find = args.find, answer = find?.shown;
    const found = useMemo(() => answer === undefined ? undefined : foundCards(shownResources, answer), [answer, shownResources]);
    const listedResources = found ?? shownResources;
    const editable = commands.canEdit();
    const draggable = drag.enabled && !narrow;
    const selectedRequest = selection?.type === "booking" ? plan.bookings.get(selection.id)?.request : undefined;

    // The cards: the shared face, with the board's figure, ready line, look, tooltip and × beside it.
    const requestItems = useMemo(() => shownRequests.map((card): LibraryItemValue => {
        const placed = card.grip !== undefined
            ? pick !== undefined && pick.kind === card.grip.kind && requestCardKey(card.grip) === (pick.kind === "request" || pick.kind === "removed" ? requestCardKey(pick) : "")
            : (pick?.kind === "bookings" && pick.request === card.request) || (selectedRequest?.type === "some" && selectedRequest.value === card.request);
        return libraryItem(card, { draggable: draggable && card.grip !== undefined, placed });
    }), [shownRequests, pick, selectedRequest, draggable]);
    const resourceItems = useMemo(() => listedResources.map((card): LibraryItemValue => libraryItem(card, {
        draggable, placed: (selection?.type === "resource" && selection.key === card.key) || (pick?.kind === "resource" && pick.resource === card.key),
    })), [listedResources, selection, pick, draggable]);
    const unbook = commands.unbook;
    const requestExtras = useMemo(() => {
        const byKey = new Map(requests.map((card): [string, LibraryCardExtras] => [card.key, requestCardExtras(card, editable ? unbook : undefined)]));
        return (item: LibraryItemValue) => byKey.get(item.key);
    }, [requests, editable, unbook]);
    // A found card's line is the fit's reason (A74); every other card's, its line today.
    const resourceExtras = useMemo(() => {
        const byKey = new Map(resources.map((card): [string, LibraryCardExtras] => [card.key,
            (answer === undefined ? undefined : reasonOf(answer, card)) ?? { title: card.tip, figure: card.figure, note: card.line }]));
        return (item: LibraryItemValue) => byKey.get(item.key);
    }, [resources, answer]);
    const overdueMark = useCallback((label: string): LibraryGroupMark | undefined => label === nouns.groups.overdue ? { icon: "triangle-exclamation", label, tone: "warning" } : undefined, [nouns.groups.overdue]);

    // A card's click (A9, A10).
    const { onRequest, onResource, onAllocated } = args;
    const requestClick = useCallback((key: string): null => {
        const card = requests.find(c => c.key === key);
        if (card === undefined) return null;
        if (card.grip !== undefined) onRequest(card.grip); else onAllocated(card.request, card.bookings);
        return null;
    }, [requests, onRequest, onAllocated]);
    const resourceClick = useCallback((key: string): null => { onResource(key); return null; }, [onResource]);

    // A card's grip, armed as it is about to be dragged.
    const arm = (library: string) => !draggable ? undefined : (key: string) => {
        const grip = libraryGripOf(drag.libraries, { library, key });
        if (grip !== undefined) drag.arm(grip);
    };

    // The picked card's action (A53, A87): its question asked, its verdict peeked while the pane renders.
    const action = useMemo((): Action | undefined => {
        if (!editable) return undefined;
        const slot = (laneKey: string, at: Date) => `${words.lane(laneKey)} ${formatDatePattern("HH:mm", at)}`;
        if (pick?.kind === "request" || pick?.kind === "removed") {
            const card = requests.find(c => c.grip !== undefined && requestCardKey(c.grip) === requestCardKey(pick));
            if (card === undefined) return undefined;
            if (selection?.type === "slot") {
                const at = new Date(selection.at);
                return { note: `${card.label} · ${card.figure} · then choose its ${one(nouns.resource)}`,
                    button: { label: `Book into ${slot(selection.lane, at)}`, disabled: false, grip: pick, target: { kind: "lane", lane: selection.lane, at, card: undefined } } };
            }
            const reservation = selection?.type === "booking" ? plan.bookings.get(selection.id) : undefined;
            if (selection?.type === "booking" && reservation !== undefined && reservation.request.type === "none") {
                const target: Target = { kind: "lane", lane: reservation.lane, at: reservation.at, card: selection.id };
                const resource = [...reservation.allocations.keys()][0];
                const name = resource === undefined ? "" : context.resources.get(resource)?.label ?? resource;
                const verdict = drag.peek(pick, target);
                const button = { label: `Book into ${slot(reservation.lane, reservation.at)}`, grip: pick, target };
                if (verdict.pending) return { note: "checking fits…", button: { ...button, disabled: true } };
                if (!verdict.allowed) return { note: `Doesn’t fit ${name}: ${verdict.reason ?? verdict.caption}`, tone: "warning", button: { ...button, disabled: true } };
                return { note: resource === undefined ? `${card.label} · ${card.figure}` : `${nouns.reserved} on ${name}${verdict.reason === undefined ? "" : ` · ${verdict.reason}`}`, button: { ...button, disabled: false } };
            }
            return { note: layout === "table" ? `Click a highlighted ${one(nouns.request)} cell to book ${card.label} there, or select a free slot first.`
                : `Click a free ${one(nouns.lane)} hour or a ranked ${one(nouns.resource)} to book ${card.label} there, or select a free slot first.` };
        }
        if (pick?.kind === "resource" && selection?.type === "slot") {
            const at = new Date(selection.at);
            const target: Target = { kind: "lane", lane: selection.lane, at, card: undefined };
            const name = context.resources.get(pick.resource)?.label ?? pick.resource;
            const verdict = drag.peek(pick, target);
            const button = { label: `Reserve ${slot(selection.lane, at)} on ${name}`, grip: pick, target };
            if (verdict.pending) return { note: "checking fits…", button: { ...button, disabled: true } };
            if (!verdict.allowed) return { note: `Can’t: ${verdict.reason ?? verdict.caption}`, tone: "warning", button: { ...button, disabled: true } };
            return { note: verdict.reason ?? "", button: { ...button, disabled: false } };
        }
        return undefined;
        // The verdict stands for the pick, the selection, these drafts and the fit's answers.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editable, pick, selection, requests, plan, layout, nouns, words, context, drag.peek]);
    // Its question, asked once the pane has rendered, and again when the drafts change or the requests and resources it reads (F1).
    const asking = action?.button;
    const { verdict } = drag;
    useEffect(() => { if (asking !== undefined) verdict(asking.grip, asking.target); },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [asking?.label, asking?.grip, plan, context]);
    const { onVerdict } = args;
    const runAction = () => { if (asking === undefined || asking.disabled) return; onVerdict(drag.verdict(asking.grip, asking.target)); };

    if (value.library.length === 0) return undefined;
    // The foot's hint, the tab's and the layout's (A53).
    const hint = (tab: "requests" | "resources") => narrow ? `Select ${a(nouns.request)}, then Book`
        : tab === "requests" ? (layout === "table" ? `Drag onto a row’s ${one(nouns.request)} cell` : `Drag onto ${a(nouns.lane)} hour or ${a(nouns.resource)}`)
            : (layout === "table" ? `Drag onto a row’s ${one(nouns.resource)} cell` : `Drag onto ${a(nouns.booking)} or an empty ${one(nouns.lane)} hour`);
    const tabs = value.library.map(tab => {
        if (tab.type === "requests") {
            return { key: "requests", label: nouns.request.other, count: requestTab.count, flash: args.requestsFlash === true,
                body: <LibraryPane styles={styles} name="requests" library={drag.libraries.requests} noun={nouns.request} items={requestItems} tab={requestTab} extras={requestExtras}
                    groupMark={overdueMark} search={`Find ${a(nouns.request)} or site`} onClick={requestClick} onArm={arm(drag.libraries.requests)} hint={hint("requests")} action={action} onAction={runAction} /> };
        }
        // A find counts its fits of every resource; with none that fit, it says so — its chip, not Clear filters, clears it — unless
        // the rail left the tab nothing, which the rail's Clear filters clears.
        const count = found === undefined ? resourceTab.count : narrowedCount(format, found.length, resources.length, true);
        const narrowing: LibraryNarrowing | undefined = found === undefined || resourceTab.narrowing?.emptied === true ? resourceTab.narrowing
            : { empty: { title: `No ${one(nouns.resource)} has a gap that fits`, description: `Clear the find to see the ${other(nouns.resource)} the rail shows.` }, emptied: found.length === 0 };
        const pane = find?.busy === true ? { ...resourceTab.pane, "aria-busy": true as const } : resourceTab.pane;
        return { key: "resources", label: nouns.resource.other, count,
            // Grouped by the day's states.
            body: <LibraryPane styles={styles} name="resources" library={drag.libraries.resources} noun={nouns.resource} items={resourceItems} tab={{ narrowing, empty: resourceTab.empty, pane }} extras={resourceExtras}
                search={`Find ${a(nouns.resource)} or group`} onClick={resourceClick} onArm={arm(drag.libraries.resources)} hint={hint("resources")} action={action} onAction={runAction}
                // Pressed, the chip clears the find: its name says so, its face what the find is for (A74).
                head={find !== undefined && args.onClearFind !== undefined && <Box css={styles.paneFoot} data-allocation-find="">
                    <SliceFieldChip label={`Find · ${find.label}`} aria-label={`Clear find · ${find.label}`} active removeLabel="Clear find" onRemove={args.onClearFind} onClick={args.onClearFind} />
                </Box>} /> };
    });
    const open = args.tab === "resources" && tabs.some(t => t.key === "resources") ? "resources" : tabs[0]!.key;
    const late = shownRequests.some(card => card.kind === "overdue");
    return {
        label: "Library", icon: "layer-group", size: "264px", tabs, tab: open, onTabChange: args.onTab, persist: "local",
        badge: open === "resources" ? listedResources.length : shownRequests.length,
        ...(open === "requests" && late ? { mark: { icon: "triangle-exclamation", label: `${nouns.groups.overdue} ${one(nouns.request)}`, tone: "warning" as const } } : {}),
    };
}
