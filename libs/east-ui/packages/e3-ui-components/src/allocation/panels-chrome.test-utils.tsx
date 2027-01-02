/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A small board of panels, made by hand, for the tests of what stands around
 * its panels: the Library, the toolbar and the footer. Loads are booked into
 * two docks and land on three racks; pulls are booked at a gate and are drawn
 * from them. Its values are East values as a payload decodes to, its stock is
 * worked out by e3-ui's own arithmetic, and what is selected, picked and in view
 * moves as the board moves it; its commands, its drags and its slice's sources are
 * a test's own.
 *
 * @packageDocumentation
 */

import { useState, type ReactNode } from "react";
import { ChakraProvider } from "@chakra-ui/react";
import { DateTimeType, NullType, SortedMap, StringType, compareFor, none, some, toEastTypeValue, variant } from "@elaraai/east";
import { system, useFormatters } from "@elaraai/east-ui-components";
import { vi } from "vitest";
import type { ItemColors } from "../shared/color/look.js";
import { useColorBy } from "../shared/color/use-color-by.js";
import { periodRange, type Period } from "../shared/schedule/window.js";
import { bookingCode } from "./inspector-model.js";
import { binLength } from "./lane-time.js";
import { allocationMessages } from "./messages.js";
import { allocationContext, allocationDomain, compareString, kindValue, type AllocationPayload, type Booking, type Day, type Fit, type Issue, type TimeStep } from "./model.js";
import { DEFAULT_NOUNS, type Noun, type Nouns } from "./nouns.js";
import { NO_COLORS, colorKinds, type HolderBoard, type KindBoard, type PanelsBoard, type SlotShown } from "./panels-board.js";
import type { PanelGrip } from "./panels-drag.js";
import { focusesOf, type PanelSelection } from "./panels-model.js";
import { movesByResource, movesOf, stockViews } from "./stock.js";
import { RunPlaces } from "./run-landing.js";
import { stepDay, type PanelsBoardView } from "./window.js";

/** The plan day, Tue 11 May 2027, and an instant some days from it. */
export const DAY = new Date("2027-05-11T00:00:00Z");
export const on = (days: number, hour = 0, minute = 0) => new Date(Date.UTC(2027, 4, 11 + days, hour, minute));

const noun = (one: string, other = `${one}s`): Noun => ({ one, other, article: "a" });
const map = <V,>(entries: readonly (readonly [string, V])[]) => new SortedMap<string, V>(entries.map(([key, value]) => [key, value]), compareString);
const day = (bookings: readonly (readonly [string, Booking])[]): Day => ({ status: variant("draft", null), bookings: map(bookings) });

/** A booking of a kind with an end: its lane, its start, how many minutes, its request, and how much on each rack. */
export function booking(lane: string, at: Date, minutes: number | undefined, request: string | undefined, allocations: readonly (readonly [string, number])[], quantity = allocations.reduce((n, [, q]) => n + q, 0)): Booking {
    return {
        lane, at, end: minutes === undefined ? none : some(new Date(at.getTime() + minutes * 60_000)), request: request === undefined ? none : some(request), quantity, kind: none,
        hold: variant("days", 1), allocations: map(allocations), lands: map<Date>([]), amounts: new SortedMap<Date, number>([], compareFor(DateTimeType)), row: null,
    } as unknown as Booking;
}

/** The bookings the records hold, and as drafted: D-1 on the plan day, D-2 the day after, P-1 drawn that day; D-3 a draft, and D-9 removed. */
export const HELD = {
    ins: [["i1", booking("d1", on(0, 9, 30), 90, "D-1", [["t2", 24]])], ["i2", booking("d2", on(1, 8), 60, "D-2", [["t1", 6]])], ["i9", booking("d2", on(0, 11), 30, "D-9", [["t3", 5]])]],
    outs: [["o1", booking("g1", on(0, 12), 120, "P-1", [["t2", 12]])]],
} as const satisfies Record<string, readonly (readonly [string, Booking])[]>;
export const PLAN = { ins: [HELD.ins[0], HELD.ins[1], ["i3", booking("d1", on(0, 13), 30, "D-3", [["t1", 4], ["t3", 8]])]], outs: HELD.outs } as const satisfies Record<string, readonly (readonly [string, Booking])[]>;

const request = (key: string, quantity: number, due: Date | undefined) => ({
    key, label: key, meta: some("Bulk"), quantity, hold: variant("days", 1), kind: none, due: due === undefined ? none : some(due), window: none, details: [],
});
const rack = (key: string, label: string, max: number, group: string) => ({
    key, label, group: group === "" ? none : some(group), meta: none, note: none, min: 0, max, hold: variant("days", 1), jobs: [],
});
const HOURS: TimeStep = variant("hours", 1);
const kindPart = (slot: string, name: string, lanes: string, flow: "in" | "out", every: unknown, parts: object, labels: Partial<Nouns>) => ({
    booking: {
        kind: { key: slot, name, icon: "box", editing: { keyType: none }, entries: none, fields: [], colorings: [] }, lanes, allocations: "racks", kinded: false, unit: some("t"),
        values: toEastTypeValue(NullType), rowType: toEastTypeValue(NullType), flow: variant(flow, null), span: true, landing: flow === "in",
    },
    every, narrowed: { lanes: none, requests: none }, requestColorings: [], requestColors: map<ItemColors>([]), check: none, columns: [], labels: { ...DEFAULT_NOUNS, ...labels }, ...parts,
});

/** What a test makes its board of, in place of the board's own. */
export interface BoardOptions {
    readonly plan?: Readonly<Record<"ins" | "outs", readonly (readonly [string, Booking])[]>>;
    /** The kinds it has: both unless said. */
    readonly kinds?: readonly ("ins" | "outs")[];
    readonly stocked?: boolean;
    readonly layout?: "timeline" | "table";
    readonly period?: Period;
    readonly settings?: Partial<Record<keyof AllocationPayload["settings"], unknown>>;
    readonly library?: AllocationPayload["library"];
    readonly labels?: Partial<Record<"ins" | "outs", Partial<Nouns>>>;
    /** What the rail shows of a slot, by its name, where it narrows it. */
    readonly shows?: Readonly<Record<string, readonly string[]>>;
    readonly fits?: ReadonlyMap<string, Fit>;
    readonly pending?: boolean;
    readonly verdict?: PanelsBoard["drag"]["verdict"];
    /** What a drag carries, over what is picked. */
    readonly grip?: PanelGrip;
    readonly editable?: boolean;
    readonly issues?: readonly Issue[];
}

/** The payload of the board: decoded values, but its functions, which no part of the chrome calls. */
export function payloadOf(options: BoardOptions = {}): AllocationPayload {
    const parts = {
        ins: () => kindPart("ins", "Arrival", "docks", "in", variant("minutes", 30), {
            lanes: [{ key: "d1", label: "Dock 1", offset: variant("minutes", 0) }, { key: "d2", label: "Dock 2", offset: variant("minutes", 0) }], source: "loads",
            requests: [request("D-1", 24, on(0)), request("D-2", 6, on(1)), request("D-3", 12, on(0)), request("D-4", 9, on(-1)), request("D-5", 18, on(0)), request("D-9", 5, on(0))],
            durations: map<TimeStep>([["D-4", HOURS], ["D-5", variant("minutes", 90)]]),
        }, { lane: noun("Dock"), request: noun("Load"), resource: noun("Rack"), ...options.labels?.ins }),
        outs: () => kindPart("outs", "Transfer", "gates", "out", HOURS, {
            lanes: [{ key: "g1", label: "Gate 1", offset: variant("minutes", 0) }], source: "pulls", requests: [request("P-1", 12, on(0)), request("P-2", 7, on(0))], durations: map<TimeStep>([["P-2", variant("hours", 2)]]),
        }, { lane: noun("Gate"), request: noun("Pull"), resource: noun("Rack"), booking: noun("Transfer"), groups: { ...DEFAULT_NOUNS.groups, ready: "Due today" }, ...options.labels?.outs }),
    };
    const panel = (slot: string, name: string, axis: "vertical" | "horizontal", every: unknown) => ({ slot, name, icon: "box", axis: variant(axis, null), every: { day: every, week: every, month: every }, hours: { from: 6, to: 22 }, summary: none });
    const kinds = options.kinds ?? ["ins", "outs"];
    return {
        kinds: kinds.map(slot => parts[slot]()),
        holders: map([["racks", {
            resources: [rack("t1", "Rack A", 40, "North"), rack("t2", "Rack B", 60, "North"), rack("t3", "Rack C", 20, "South")], narrowed: none,
            stocks: options.stocked === false ? none : some(map([["t1", { at: on(-1), quantity: 0 }], ["t2", { at: on(-1), quantity: 10 }], ["t3", { at: on(-1), quantity: 15 }]])),
        }]]),
        panels: [...(kinds.includes("ins") ? [panel("docks", "Docks", "vertical", variant("minutes", 30))] : []), panel("racks", "Racks", "horizontal", variant("hours", 4)),
            ...(kinds.includes("outs") ? [panel("gates", "Gates", "vertical", HOURS)] : [])],
        periods: none, optimise: [], reference: none, rules: { under: true }, initialColor: none, colorReadOnly: false, toolbarItems: [], inspector: true, slice: none, id: none, table: { bands: [] },
        library: options.library ?? [...(kinds.includes("ins") ? [variant("requests", "loads")] : []), ...(kinds.includes("outs") ? [variant("requests", "pulls")] : []), variant("resources", null)],
        labels: { ...DEFAULT_NOUNS, resource: noun("Rack") }, stock: { name: "Stock", before: "On hand", in: "Lands", out: "Drawn", left: "Left" },
        settings: {
            layout: variant("timeline", null), views: [variant("timeline", null), variant("table", null)], date: some(DAY), period: variant("day", null),
            viewPeriods: [variant("day", null), variant("week", null), variant("month", null)], open: [], title: "Yard", readOnly: false, autosave: false, weekStart: variant("monday", null), searchRecords: true,
            ...options.settings,
        },
    } as unknown as AllocationPayload;
}

/** The commands a test reads: each kind's, by its slot. */
export type TestCommands = Record<string, Record<"unbook", ReturnType<typeof vi.fn>>>;

/** What a render of the board made, for a test to read and press. */
export interface TestBoard { board: PanelsBoard; readonly commands: TestCommands; readonly drop: ReturnType<typeof vi.fn>; readonly arm: ReturnType<typeof vi.fn>; readonly publish: ReturnType<typeof vi.fn> }

const NOTHING_FITS: ReadonlyMap<string, Fit> = new Map();

/** Colour by over a board made by hand, whose payload says what it lists. */
export const useTestColor = (payload: AllocationPayload): PanelsBoard["color"] => useColorBy({ kinds: colorKinds(payload), initialColor: payload.initialColor, readOnly: payload.colorReadOnly, chrome: undefined, storageKey: "test" });

/** The board a render makes: its view, its selection and its pick live, all else the options'. */
function useTestBoard(payload: AllocationPayload, options: BoardOptions, made: TestBoard): PanelsBoard {
    const format = useFormatters(), color = useTestColor(payload);
    const [view, setView] = useState<PanelsBoardView>({ layout: options.layout ?? "timeline", date: DAY.getTime(), period: options.period ?? "day", panels: { timeline: [], table: [], last: "" } });
    const [selection, select] = useState<PanelSelection>(), [pick, setPick] = useState<PanelsBoard["pick"]>(), [runPlaces] = useState(() => new RunPlaces());
    const planDay = new Date(view.date), plan = options.plan ?? PLAN, editable = options.editable ?? true;
    const visible = (slot: string) => options.shows?.[slot] === undefined ? none : some(new Set(options.shows[slot]));
    const slotShown = (slot: string, named: Noun): SlotShown => {
        const keys = visible(slot), shown = { keys, chosen: keys.type === "some", held: undefined, ready: true, loading: false, error: undefined, retry: () => {} };
        return { slot, noun: named, shown, source: { keys, chosen: shown.chosen, busy: false, ready: true, clear: undefined }, hidden: { rows: { stateOf: () => undefined }, part: undefined } } as unknown as SlotShown;
    };
    const kinds = payload.kinds.map((part, i): KindBoard => {
        const slot = part.booking.kind.key as "ins" | "outs", value = kindValue(payload, i), today = (of: Day) => day([...of.bookings].filter(([, b]) => b.at.getTime() >= planDay.getTime() && b.at.getTime() < planDay.getTime() + 86_400_000));
        const drafted = day(plan[slot]), held = day(HELD[slot]);
        return {
            slot, value, domain: allocationDomain(part.booking.rowType), context: allocationContext(value), keyType: StringType, lanes: part.booking.lanes, holder: part.booking.allocations, flow: part.booking.flow.type,
            bin: binLength(part.every), plan: drafted, held, today: { plan: today(drafted), held: today(held) }, stored: new Map(), drafted: undefined, colorsOf: () => NO_COLORS,
            commands: { canEdit: () => editable, bookingLocked: () => undefined, ...made.commands[slot] }, fit: { ask: () => {}, reply: () => ({ state: "pending" }), error: undefined, retry: () => {} },
            lanesShown: slotShown(part.booking.lanes, value.labels.lane).shown, requestsShown: slotShown(part.source, value.labels.request).shown, conflicted: () => false, bounded: () => false,
        } as unknown as KindBoard;
    });
    const holder = payload.holders.get("racks")!, moves = movesByResource(kinds.flatMap(kind => movesOf(kind.value.booking, kind.plan.bookings, b => bookingCode(kind.context, b, kind.value.labels))));
    const range = periodRange(planDay, view.period, false), stocks = holder.stocks.type === "some" ? holder.stocks.value : undefined;
    const seen = stocks === undefined ? undefined : stockViews(holder.resources, stocks, moves, [{ from: planDay, to: new Date(planDay.getTime() + 86_400_000) }], undefined), racks = slotShown("racks", kinds[0]!.value.labels.resource);
    const holders = [{
        slot: "racks", panel: payload.panels.find(p => p.slot === "racks")!, noun: racks.noun, kinds, resources: holder.resources, byKey: new Map(holder.resources.map(r => [r.key, r] as const)), unit: "t",
        shown: racks.shown, source: racks.source, scale: undefined, bins: [], stocked: stocks !== undefined, stock: () => undefined, today: (key: string) => seen?.get(key)?.view, moves: () => [],
        loads: stocks === undefined ? kinds[0]!.domain.loads(planDay, kinds[0]!.today.plan, kinds[0]!.context) : undefined,
    }] as unknown as HolderBoard[];
    const bookings = new Map(kinds.map(kind => [kind.slot, { slot: kind.slot, lanes: kind.lanes, holder: kind.holder, flow: kind.flow, across: false, bin: kind.bin, bookings: kind.plan.bookings }] as const));
    const change = (make: (was: PanelsBoardView) => PanelsBoardView) => setView(make);
    const choose = (next: PanelSelection | undefined) => { select(next); setPick(undefined); }, fits = options.fits ?? NOTHING_FITS;
    return {
        payload, storageKey: "test", styles: {}, format, words: { ...format, m: allocationMessages }, day: planDay, period: view.period, range, kinds, holders, bookings, editing: undefined, selection, select: choose, inspect: choose,
        window: { view, layouts: payload.settings.views.map(v => v.type), periods: payload.settings.viewPeriods.map(p => p.type), setView, change, day: planDay, range, step: (by: number) => change(was => ({ ...was, date: stepDay(new Date(was.date), was.period, by).getTime() })) },
        kindOf: (slot: string) => kinds.find(kind => kind.slot === slot), holderOf: (slot: string) => holders.find(held => held.slot === slot),
        slots: new Map([...kinds.flatMap(kind => [slotShown(kind.lanes, kind.value.labels.lane), slotShown(kind.value.source, kind.value.labels.request)]), racks].map(slot => [slot.slot, slot] as const)),
        focus: focusesOf(selection, bookings), editable, current: true, retained: false, issues: (options.issues ?? []).map(issue => ({ kind: "ins", issue })), summaries: { of: () => undefined, failed: [], hold: () => {} }, bars: undefined, color, refusals: [], refuse: () => {}, pick, setPick, toDay: () => {}, reveal: () => {}, focusBooking: () => {},
        drag: {
            surface: "test", enabled: editable, grip: options.grip, subject: options.grip ?? pick, arm: made.arm, askAt: () => {}, basis: "", fits, ranks: [...fits.keys()], pending: options.pending ?? false,
            verdict: options.verdict ?? (() => ({ allowed: true, caption: "to there", warn: false, refusal: undefined, pending: false, run: () => true })),
        },
        drop: made.drop, runPlaces,
    } as unknown as PanelsBoard;
}

/** What a test's board is read from as it renders, before its first render. */
export const testBoard = (): TestBoard => ({
    board: undefined as unknown as PanelsBoard, commands: { ins: { unbook: vi.fn() }, outs: { unbook: vi.fn() } }, drop: vi.fn(), arm: vi.fn(), publish: vi.fn(),
});

/** The board, and what a test draws of it: `made` holds the last board rendered. */
export function PanelsHost({ options = {}, payload, made, children }: { readonly options?: BoardOptions; readonly payload: AllocationPayload; readonly made: TestBoard; readonly children: (board: PanelsBoard) => ReactNode }) {
    const board = useTestBoard(payload, options, made);
    made.board = board;
    return <>{children(board)}</>;
}

/** Gives every element a height, as jsdom lays nothing out: a list that draws only what is in view draws all of it. */
export function layOut(): void {
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(2000);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1600);
}

/** The app's theme around what a test renders. */
export const themed = (children: ReactNode) => <ChakraProvider value={system}>{children}</ChakraProvider>;
