/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The hand-made board of panels (`panels-chrome.test-utils.tsx`: loads booked
 * into two docks that land on three racks, pulls booked at a gate that are drawn
 * from them), for the tests of the Inspector: its stock over the plan day and
 * the period by the board's own arithmetic, its drops the board's own verdicts,
 * and its commands the board's own, recording into a session kept in memory. A
 * booking's row is its roles, so what a command writes is what the board reads
 * back.
 *
 * @packageDocumentation
 */

import { useMemo, useRef, useState, type ReactNode } from "react";
import { SortedMap, decodeBeast2For, encodeBeast2For, none, some, toEastTypeValue, variant } from "@elaraai/east";
import { ScheduleAllocationBookingType } from "@elaraai/e3-ui/internal";
import { useFormatters, type BuilderFrameDock } from "@elaraai/east-ui-components";
import { periodRange, type Period } from "../shared/schedule/window.js";
import type { ScheduleRefusal } from "../shared/schedule/refusals.js";
import { allocationCommands } from "./actions.js";
import { DragRestStore, type Refusal } from "./drag.js";
import type { AllocationEditing } from "./editing.js";
import { bookingCode } from "./inspector-model.js";
import { binLength } from "./lane-time.js";
import { allocationMessages } from "./messages.js";
import {
    NO_PERIOD, allocationContext, allocationDomain, compareString, kindValue, rolesOf, type AllocationPayload, type Booking, type Day, type Fit, type PlacedPeriod, type Roles, type Selection, type StoredBooking,
} from "./model.js";
import type { Noun } from "./nouns.js";
import type { FitReply, Placement } from "./panel-fit.js";
import { usePanelsInspector } from "./panel-inspector.js";
import { NO_COLORS, holderScale, laneOverlapIssues, stockIssues, type CutPreview, type HolderBoard, type KindBoard, type PanelsBoard } from "./panels-board.js";
import { DAY, payloadOf, useTestColor } from "./panels-chrome.test-utils.js";
import { askedOf, panelTargetKey, panelVerdict, type PanelCardGrip, type PanelGrip, type PanelTarget } from "./panels-drag.js";
import { focusesOf, type PanelSelection } from "./panels-model.js";
import { movesByResource, movesOf, stockViews } from "./stock.js";

export { DAY, booking, on } from "./panels-chrome.test-utils.js";

/** A kind's slot on the board: what lands, and what is drawn. */
export type Slot = "ins" | "outs";
/** Bookings by key, a list a kind. */
export type Rows = Readonly<Partial<Record<Slot, readonly (readonly [string, Booking])[]>>>;

const encodeRoles = encodeBeast2For(ScheduleAllocationBookingType), decodeRoles = decodeBeast2For(ScheduleAllocationBookingType);
const sorted = <V,>(entries: Iterable<readonly [string, V]>) => new SortedMap<string, V>([...entries].map(([key, value]) => [key, value] as [string, V]), compareString);
const dayOf = (rows: Iterable<readonly [string, Booking]>): Day => ({ status: variant("draft", null), bookings: sorted(rows) });

/** A booking whose row is its roles, as the board's own reads and writes make one. */
const rowed = (of: Booking): Booking => ({ ...of, row: rolesOf(of) }) as Booking;
/** A booking that lands on some of its resources later than it starts. */
export const landing = (of: Booking, lands: readonly (readonly [string, Date])[]): Booking => ({ ...of, lands: sorted(lands) });

/** What a world is made of: its bookings as drafted, as the record holds them where they differ, and what the fit says. */
export interface WorldOptions {
    readonly plan: Rows;
    readonly held?: Rows;
    readonly stocked?: boolean;
    readonly period?: Period;
    readonly day?: Date;
    /** What each kind's fit says of a placement; `undefined` for one it does not offer. */
    readonly judge?: (placement: Placement) => Fit | undefined;
    /** What stands for every answer: on its way, or none coming. */
    readonly reply?: Exclude<FitReply, { state: "judged" }>;
    /** What the narrowing shows of the racks. */
    readonly shows?: readonly string[];
    /** The kinds' payload before anything is made of it. */
    readonly payload?: AllocationPayload;
}

/** The board's payload, its kinds reading and writing rows that are their roles. */
export function inspectorPayload(stocked = true, change: (part: AllocationPayload["kinds"][number]) => object = () => ({})): AllocationPayload {
    const payload = payloadOf({ stocked });
    return {
        ...payload,
        kinds: payload.kinds.map(part => {
            const kind = {
                ...part, initial: () => none,
                booking: {
                    ...part.booking, rowType: toEastTypeValue(ScheduleAllocationBookingType), read: (bytes: Uint8Array) => ({ roles: decodeRoles(bytes), colors: [] }), write: (_was: Uint8Array, roles: Roles) => encodeRoles(roles),
                    create: (roles: Roles) => encodeRoles(roles), kind: { ...part.booking.kind, editing: { ...part.booking.kind.editing, sourceId: part.source }, externalSources: [], solutionSource: none, inspector: none, schedule: { quantity: none } },
                },
            } as unknown as AllocationPayload["kinds"][number];
            return { ...kind, ...change(kind) };
        }),
    };
}

/** A fit that takes everything, the first of what it is asked best. */
export const fitsAll = (why = "room for it") => (_placement: Placement): Fit => variant("fits", { score: 1, why, warn: none }) as Fit;
export const fits = (score: number, why: string): Fit => variant("fits", { score, why, warn: none }) as Fit;
export const refuses = (reason: string): Fit => variant("refused", { group: "Over max", reason, measure: none }) as unknown as Fit;

/** The kinds and the resources of a board, as the frame makes them, over some bookings; `commands` the kinds' own where a test gives them. */
export function world(options: WorldOptions, commands: (slot: Slot, kind: Omit<KindBoard, "commands">) => object = () => ({ canEdit: () => true, bookingLocked: () => undefined })): {
    readonly payload: AllocationPayload; readonly kinds: readonly KindBoard[]; readonly holder: HolderBoard; readonly ins: KindBoard; readonly outs: KindBoard; readonly asked: Placement[];
} {
    const { day = DAY, period = "day", stocked = true, judge = fitsAll() } = options, payload = options.payload ?? inspectorPayload(stocked), asked: Placement[] = [];
    const all = { keys: none, chosen: false, ready: true }, racks = options.shows === undefined ? all : { ...all, keys: some(new Set(options.shows)) };
    const today = (of: Day) => dayOf([...of.bookings].filter(([, b]) => b.at.getTime() >= day.getTime() && b.at.getTime() < day.getTime() + 86_400_000));
    const kinds = payload.kinds.map((part, i): KindBoard => {
        const slot = part.booking.kind.key as Slot, value = kindValue(payload, i), domain = allocationDomain(part.booking.rowType);
        const plan = dayOf((options.plan[slot] ?? []).map(([id, b]) => [id, rowed(b)] as const)), held = dayOf((options.held ?? options.plan)[slot]?.map(([id, b]) => [id, rowed(b)] as const) ?? []);
        const kind = {
            slot, value, domain, context: allocationContext(value), lanes: part.booking.lanes, holder: part.booking.allocations, flow: part.booking.flow.type, bin: binLength(part.every), across: false, plan, held,
            today: { plan: today(plan), held: today(held) }, drafted: undefined, colorsOf: () => NO_COLORS, lanesShown: all, requestsShown: all, conflicted: () => false, bounded: () => false,
            stored: new Map([...held.bookings].map(([id, b]): [string, StoredBooking] => [id, { roles: rolesOf(b), colors: NO_COLORS, bytes: encodeRoles(rolesOf(b)), row: b.row }])),
            fit: {
                ask: (placements: readonly Placement[]) => { asked.push(...placements); }, error: undefined, retry: () => {},
                reply: (placements: readonly Placement[]): FitReply => options.reply ?? { state: "judged", verdicts: placements.map(judge), basis: "" },
            },
        } as unknown as Omit<KindBoard, "commands">;
        return { ...kind, commands: commands(slot, kind) } as KindBoard;
    });
    const { resources, stocks } = payload.holders.get("racks")!, panel = payload.panels.find(({ slot }) => slot === "racks")!, noun: Noun = kinds[0]!.value.labels.resource;
    const { scale, bins } = holderScale(panel, period, periodRange(day, period, false), undefined);
    const moves = movesByResource(kinds.flatMap(kind => movesOf(kind.value.booking, kind.plan.bookings, b => bookingCode(kind.context, b, kind.value.labels))));
    const counted = stocks.type === "some" ? stocks.value : undefined;
    const over = counted === undefined ? undefined : stockViews(resources, counted, moves, bins, undefined);
    const through = counted === undefined ? undefined : stockViews(resources, counted, moves, [{ from: day, to: new Date(day.getTime() + 86_400_000) }], undefined);
    const holder = {
        slot: "racks", panel, noun, kinds, resources, byKey: new Map(resources.map(r => [r.key, r] as const)), unit: "t", shown: racks, source: racks, scale, bins, stocked: counted !== undefined,
        stock: (key: string) => over?.get(key)?.view, today: (key: string) => through?.get(key)?.view, moves: (key: string) => moves.get(key) ?? [],
        loads: counted === undefined ? kinds[0]!.domain.loads(day, kinds[0]!.today.plan, kinds[0]!.context) : undefined,
    } as unknown as HolderBoard;
    return { payload, kinds, holder, ins: kinds.find(({ slot }) => slot === "ins")!, outs: kinds.find(({ slot }) => slot === "outs")!, asked };
}

/** What a test's board starts from, and what it takes. */
export interface InspectorOptions extends Omit<WorldOptions, "plan" | "held"> {
    /** What the records hold. */
    readonly held: Rows;
    readonly selection?: PanelSelection;
    readonly tab?: "details" | "issues";
    readonly pick?: PanelCardGrip;
    readonly refusal?: Refusal;
    readonly refusals?: readonly ScheduleRefusal[];
    /** Why a booking is locked, by its key. */
    readonly locked?: Readonly<Record<string, string>>;
    /** Whether the plan day takes an edit. */
    readonly closed?: boolean;
    readonly retained?: boolean;
}

/** What a render of the board made, for a test to read. */
export interface InspectorProbe {
    board: PanelsBoard;
    /** The steps recorded, by their label; what was refused over the board; and the refusals gone to. */
    readonly steps: string[];
    readonly said: string[];
    readonly gone: ScheduleRefusal[];
}
export const inspectorProbe = (): InspectorProbe => ({ board: undefined as unknown as PanelsBoard, steps: [], said: [], gone: [] });

/** The Inspector over the board: its open tab's body, under its tabs' counts; and what else a test draws of the board beside it. */
export function InspectorHost({ options, probe, beside }: { readonly options: InspectorOptions; readonly probe: InspectorProbe; readonly beside?: (board: PanelsBoard) => ReactNode }): ReactNode {
    const format = useFormatters(), [plan, setPlan] = useState<Rows>(options.held), [selection, setSelection] = useState(options.selection), [tab, setTab] = useState<string>(options.tab ?? "details");
    const [cut, setCut] = useState<CutPreview>(), [chooser, setChooser] = useState<PanelsBoard["chooser"]>(), [pick, setPick] = useState(options.pick), [refusal, setRefusal] = useState(options.refusal);
    const minted = useRef(0), rest = useMemo(() => new DragRestStore<PanelTarget>(panelTargetKey), []);
    const day = options.day ?? DAY, period = options.period ?? "day";
    const select = (next: PanelSelection | undefined) => { setSelection(next); setCut(undefined); setRefusal(undefined); setPick(undefined); setChooser(undefined); };
    const inspect = (next: PanelSelection | undefined) => { select(next); if (next !== undefined) setTab("details"); };
    const choose = (of: PanelsBoard["chooser"]) => { if (of !== undefined) inspect({ type: "booking", ...of }); setChooser(of); };
    const refuse = (why: string) => { probe.said.push(why); };
    // The session, in memory: a gesture's rows read back into the bookings as drafted, one step each.
    const schedule = {
        available: () => true, keyRefusal: () => undefined, movedFrom: () => new Map<string, string>(), locked: (_kind: string, id: string) => options.locked?.[id], drawnKey: (_kind: string, id: string) => id,
        mint: (kind: string) => `${kind}-new-${++minted.current}`,
        record: (changes: readonly { kind: string; id: string; remove?: true; row?: Uint8Array }[], _origin: string, label: string) => {
            probe.steps.push(label);
            setPlan(was => {
                const next = { ins: new Map(was.ins), outs: new Map(was.outs) };
                for (const { kind, id, row } of changes) { if (row === undefined) next[kind as Slot].delete(id); else next[kind as Slot].set(id, decodeRoles(row) as unknown as Booking); }
                return { ins: [...next.ins], outs: [...next.outs] };
            });
            return true;
        },
    };
    const editing = { schedule } as unknown as AllocationEditing;
    const status: PlacedPeriod = options.closed === true ? { ...NO_PERIOD, status: variant("published", { at: none }) } : NO_PERIOD;
    const made = world({ ...options, plan, held: options.held }, (slot, kind) => allocationCommands({
        value: kind.value, domain: kind.domain, day, plan: kind.plan, held: kind.held, period: status, heldPeriod: status, read: kind.stored, editing, ready: true, retained: options.retained, editableAt: () => options.closed !== true,
    }, (next: Selection | undefined) => select(next === undefined ? undefined : next.type === "booking" ? { type: "booking", kind: slot, id: next.id } : next.type === "resource" ? { type: "resource", slot: "racks", key: next.key }
        : { type: "slot", kind: slot, lane: next.lane, at: new Date(next.at) }), () => {}, refuse));
    const color = useTestColor(made.payload);
    const { payload, kinds, holder } = made, bookings = new Map(kinds.map(kind => [kind.slot, { slot: kind.slot, lanes: kind.lanes, holder: kind.holder, flow: kind.flow, across: false, bin: kind.bin, bookings: kind.plan.bookings }] as const));
    const base = {
        payload, storageKey: "test", styles: {}, format, words: { ...format, m: allocationMessages }, day, period, range: periodRange(day, period, false), kinds, holders: [holder], bookings, editing, selection, select, inspect,
        kindOf: (slot: string) => kinds.find(kind => kind.slot === slot), holderOf: (slot: string) => slot === "racks" ? holder : undefined, focus: focusesOf(selection, bookings), editable: options.closed !== true, current: true,
        retained: options.retained ?? false, read: { state: "held" }, refusals: options.refusals ?? [], cut, setCut, bars: undefined, color, refuse, refusal, dismissRefusal: () => setRefusal(undefined), pick, setPick, chooser, choose, toDay: () => {}, reveal: () => {},
        issues: [...kinds.flatMap(kind => [...kind.domain.check(day, kind.today.plan, kind.context).filter(({ kind: { type } }) => type === "unlinked" || type === "unallocated").map(issue => ({ kind: kind.slot, issue })), ...laneOverlapIssues(kind)]), ...stockIssues(holder, period)],
    } as unknown as Omit<PanelsBoard, "drag">;
    const verdict = (grip: PanelGrip, target: PanelTarget) => panelVerdict(base, askedOf(base, grip), grip, target), judge = options.judge ?? fitsAll();
    const asked = pick === undefined || pick.type === "resource" ? [] : askedOf(base, pick).flatMap(({ placements }) => placements), found = new Map(asked.flatMap(placement => { const fit = judge(placement); return fit === undefined ? [] : [[placement.resource, fit] as const]; }));
    const ranks = [...found].flatMap(([key, fit]) => fit.type === "fits" ? [{ key, score: fit.value.score }] : []).sort((x, y) => y.score - x.score).slice(0, 3).map(({ key }) => key);
    const board = { ...base, drag: { surface: "test", enabled: false, grip: undefined, subject: pick, arm: () => {}, askAt: () => {}, basis: "", verdict, fits: found, ranks, pending: false, gripOfPayload: () => undefined, gripOfEvent: () => undefined, rest, name: () => "" } } as unknown as PanelsBoard;
    probe.board = board;
    const dock: BuilderFrameDock | undefined = usePanelsInspector(board, { tab, onTab: setTab, onRefusal: refused => { probe.gone.push(refused); } });
    if (dock === undefined) return <div data-test-dock="none" />;
    return <div data-test-dock={dock.tab} data-badge={dock.badge} data-active={dock.active ? "" : undefined}>
        {dock.tabs?.map(({ key, label, count }) => <button key={key} type="button" data-test-tab={key} onClick={() => dock.onTabChange?.(key)}>{label}{count === undefined ? "" : ` ${count}`}</button>)}
        {dock.tabs?.find(({ key }) => key === dock.tab)?.body}
        {beside?.(board)}
    </div>;
}
