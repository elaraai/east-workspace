/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * One command path for the Timeline, the Table, the Library, the Inspector and
 * the narrow cards (A75, #1372, `Builder Interfaces Spec.md` §6, §7): each
 * command works out the day as it leaves it, on a detached copy of the day as
 * drafted, then records the bookings it changed as one step of the history — a
 * changed booking's row written through the booking kind's `write`, every field no
 * role maps as it was (B1); a booking gone removed; a new one's row the kind's
 * `create`, a booking's with its request's `values` or the fields' defaults, a
 * reservation's with the booking kind's `values` of it (#1526) or the defaults
 * (B13), under a key its record's session makes (B15, #1583: made up at
 * random, through `ScheduleEditing.mint`). The inspector's
 * form edits the row's own fields through the kind's `write` of a field, and
 * the kind's own form writes the row whole. Publish runs Save, then writes the
 * status of the period holding the day — the day's, or its week's (#1550) —
 * once every record reads back as saved (B7, `publishPeriod`). A gesture a
 * booking's key refuses (east-workspace#1709) — the key its fields build is
 * another booking's, or its kind's rule makes none — records nothing, and says why;
 * and so does one on a locked booking (east-workspace#2063), naming the booking, so the
 * board says it there too (east-workspace#2079).
 *
 * @packageDocumentation
 */

import { SortedMap, StringType, equalFor, none, some, variant, type option } from "@elaraai/east";
import type { Origin } from "@elaraai/east-ui-components";
import { lockText, rowOrigin, sourceLock, type LockedRecord, type RowOrigin } from "../shared/lock.js";
import type { ScheduleChange } from "../shared/schedule/editing.js";
import { fieldChange, madeFromValues, periodPublishChange } from "../shared/schedule/records.js";
import { keyRefusedText } from "../shared/schedule/words.js";
import { PERIODS, type AllocationEditing } from "./editing.js";
import { allocationMessages } from "./messages.js";
import { one } from "./nouns.js";
import {
    compareFloat, compareString, dayKey, editableStatus, allocationsOf, rolesOf, sameRowBytes, type AllocationDomain, type AllocationValue, type Booking, type Day,
    type PlacedPeriod, type Roles, type Selection, type StoredBooking,
} from "./model.js";

/**
 * What a booking's allocations leave unallocated (A70): its quantity less what its allocations
 * hold — all of it with no allocation; none for a reservation.
 *
 * @param booking - The booking
 * @returns The remainder, never below zero
 */
export function remainderOf(booking: Booking): number {
    if (booking.request.type === "none") return 0;
    const left = booking.quantity - [...booking.allocations.values()].reduce((n, q) => n + q, 0);
    return compareFloat(left, 0) > 0 ? left : 0;
}

/** What `Split…` takes of a booking (A71): from where, how much there is, and the quantity's bounds and default. */
export interface SplitTake {
    /** The allocation it takes off, or `undefined` for what the allocations leave unallocated. */
    from: string | undefined;
    /** What there is to take: the allocation, or the remainder. */
    held: number;
    /** The least and the most it takes, and what it takes unless told otherwise. */
    least: number;
    most: number;
    initial: number;
}

/**
 * What `Split…` takes of a booking (A71, #1362): with some of it unallocated, that
 * — all of it by default and at most, at least 1 of it (all of it, under 1);
 * with none, a quantity off an allocation — its largest, or the one named — half of
 * it by default, at least 1 (half of it, for an allocation under 2) and at most the
 * allocation less that, so both keep some. A reservation, a booking with nothing on a
 * resource and nothing left, and an allocation it does not have split nothing.
 *
 * @param booking - The booking
 * @param from - The allocation to take off when nothing is left; its largest by default
 * @returns What it takes, or `undefined` for nothing to split
 */
export function splitOf(booking: Booking, from?: string): SplitTake | undefined {
    if (booking.request.type === "none") return undefined;
    const remainder = remainderOf(booking);
    if (compareFloat(remainder, 0) > 0) return { from: undefined, held: remainder, least: compareFloat(remainder, 1) < 0 ? remainder : 1, most: remainder, initial: remainder };
    const key = from ?? allocationsOf(booking)[0]?.key;
    const part = key === undefined ? undefined : booking.allocations.get(key);
    if (key === undefined || part === undefined || compareFloat(part, 0) <= 0) return undefined;
    const half = part / 2, least = compareFloat(half, 1) < 0 ? half : 1;
    return { from: key, held: part, least, most: part - least, initial: half };
}

/**
 * What a drag onto a resource carries of a booking (A39, A73): a link's allocation, or
 * a connector's remainder — all of it with no allocation — or, with nothing left
 * over, its largest allocation.
 *
 * @param booking - The booking
 * @param from - The link's resource, for a link's drag
 * @returns The quantity and the allocation it leaves, or `undefined` for an allocation the booking no longer has
 */
export function linkedQuantity(booking: Booking, from: string | undefined): { quantity: number; from: string | undefined } | undefined {
    if (from !== undefined) { const quantity = booking.allocations.get(from); return quantity === undefined ? undefined : { quantity, from }; }
    const allocated = [...booking.allocations.values()].reduce((n, q) => n + q, 0);
    if (booking.quantity - allocated > 0 || booking.allocations.size === 0) return { quantity: booking.quantity - allocated, from: undefined };
    const largest = allocationsOf(booking)[0]!;
    return { quantity: largest.quantity, from: largest.key };
}

/** What the commands read: the day as drafted and as stored, its rows, and the editing they record through. */
export interface AllocationState {
    readonly value: AllocationValue;
    readonly domain: AllocationDomain;
    /** The plan day. */
    readonly day: Date;
    /**
     * The day as drafted, and as the records hold it — a booking an edit moved under the key its fields build filed under
     * that key, the booking it was (east-workspace#1709).
     */
    readonly plan: Day;
    readonly held: Day;
    /** The own row of the period holding the day — the day's, or its week's (#1550) — as drafted, and as stored. */
    readonly period: PlacedPeriod;
    readonly heldPeriod: PlacedPeriod;
    /** The bookings the day's window read, by key — filed as `held` is: each stored booking's bytes. */
    readonly read: ReadonlyMap<string, StoredBooking>;
    /** The editing; `undefined` for a read-only board. */
    readonly editing: AllocationEditing | undefined;
    /** Whether the day's reads have landed and no Publish is under way: a gesture waits for them. */
    readonly ready: boolean;
    /**
     * Whether what main shows is retained while a narrowing of it is read (#1398, CL8): readable, focusable and
     * selectable, its controls in place, and every gesture refused until it lands.
     */
    readonly retained?: boolean | undefined;
}

/** The board's commands. */
export interface AllocationCommands {
    /** Whether the day takes a gesture now: editable, its reads landed, its records' sessions writable. */
    readonly available: boolean;
    /** The same, as the board's parts ask it. */
    canEdit: () => boolean;
    /** Whether a booking row is locked (composite external source or `locked` rule): reason string, or `undefined`. */
    bookingLocked: (id: string) => string | undefined;
    /**
     * Where a booking came from, if a load wrote it (east-workspace#2079), read only or not: what its tag says. The same
     * object for the same record and source; `undefined` for a booking of one's own, whatever the app's rule locks.
     */
    bookingOrigin: (id: string) => RowOrigin | undefined;
    /** Why a booking takes no edit, as its tag and its notice say it: its lock's reason, and a loaded booking's read only too. */
    bookingSays: (id: string) => string | undefined;
    /** Removes a booking (A76): a committed one stays under Removed from plan until Save; a new one is gone. */
    remove(id: string): void;
    /** Reverts a booking (A76): a committed one back as the day holds it, its row whole; a new one's request back to Requests. */
    revert(id: string): void;
    /** Unlinks one allocation of a booking (A68), or every allocation with no resource named (the inspector's Unlink, A56): what it held there is unallocated again. */
    unlink(id: string, resource?: string): void;
    /**
     * Sets a booking's quantity (A57, A75: the inspector's quantity field): a booking
     * wholly on one resource stays wholly there; a split or partly allocated
     * booking keeps its allocations, its remainder changing, and never holds less than
     * they take.
     */
    setQuantity(id: string, quantity: number): boolean;
    /** Takes a booking's row as the booking kind's own form wrote it: one transaction, as every gesture is (A75). */
    row(id: string, bytes: Uint8Array): boolean;
    /** Edits one of the booking row's own fields, as the inspector's form over the kind's `fields` does. */
    field(id: string, path: readonly string[], next: unknown): boolean;
    /**
     * Splits a booking (A71, #1362): a new allocation on a resource it is not on, of
     * what {@link splitOf} takes — of what its allocations leave unallocated, more
     * than nothing and no more than all of it; with nothing left, off an allocation
     * (its largest, or `from`), more than nothing and less than all of it, so
     * both keep some. One step.
     */
    split(id: string, resource: string, quantity: number, from?: string): boolean;
    /**
     * Sets one allocation's quantity (A71, the inspector's field in Assigned to): no
     * more than the allocation and the remainder together; nothing unlinks it, what
     * it held unallocated again. The booking's quantity never changes.
     */
    setAllocation(id: string, resource: string, quantity: number): boolean;
    /** Moves a booking to a lane slot, after the slot's bookings by a minute each (A37); its resource never changes. */
    move(id: string, lane: string, at: Date): boolean;
    /**
     * Links a booking on a resource (A39): a link's allocation moves there (`from`), or a
     * connector's quantity goes there — its remainder, or, with none, its
     * largest allocation.
     */
    link(id: string, resource: string, from: string | undefined): boolean;
    /** Fills a reservation with a booking (A38): the booking takes its lane, time and resource, and the reservation goes. */
    fill(id: string, reservation: string): boolean;
    /** Books a request into a lane slot (A49): a new booking of it, its row's other fields the request's `values`, on a resource or not linked yet. */
    book(request: string, lane: string, at: Date, resource: string | undefined): boolean;
    /** Replaces a booking's request (A49): a booking of the other request takes its lane, time and resource; the replaced one goes back to Requests. */
    replace(id: string, request: string): boolean;
    /** Books a request into a reservation (A38, A49): its booking takes the reservation's lane, time and resource, and the reservation goes. */
    fillWith(reservation: string, request: string): boolean;
    /** Reserves a lane slot on a resource (A49): a booking with no request, no quantity and no hold, its row's other fields the booking kind's `values` of it, or their defaults. */
    reserve(lane: string, at: Date, resource: string): boolean;
    /** Books a committed booking the drafts removed again (A51), as the day holds it, into a lane slot: on a resource, or not linked yet. */
    restore(id: string, lane: string, at: Date, resource: string | undefined): boolean;
    /** Books a committed booking the drafts removed again into a reservation (A38): it takes the reservation's lane, time and resource, and the reservation goes. */
    restoreInto(id: string, reservation: string): boolean;
    /** Returns a draft booking's request to Requests (A51): every booking of it the day does not hold yet goes. */
    unbook(request: string): void;
    /** Publishes the period holding the day, the day or its week (A4, B7, #1550): Save, then its status. */
    publish(): void;
}

/**
 * The board's commands over the day (see the module docs).
 *
 * @param state - The day, its rows and the editing
 * @param select - Sets what is selected, keeping the panes as they are
 * @param publish - Publishes the period holding the day: Save, then its status
 * @param refused - Told why a gesture a booking's key or its lock refuses recorded nothing, and of a lock's the booking; nothing unless given
 * @returns The commands
 */
export function allocationCommands(state: AllocationState, select: (next: Selection | undefined, soft?: boolean) => void, publish: () => void,
    refused: (why: string, booking?: string) => void = () => undefined): AllocationCommands {
    const { value, domain, day, plan, held, editing } = state;
    const schedule = editing?.schedule;
    const bookings = value.booking.kind.key;
    const available = editing !== undefined && schedule !== undefined && state.ready && !value.settings.readOnly
        && editableStatus(state.heldPeriod.status) && editableStatus(state.period.status) && schedule.available(bookings);
    // Retained, the board keeps its controls and takes no gesture (#1398, CL8).
    const takes = available && state.retained !== true;
    /** Says why the key just asked for, or the gesture just refused, made no row: its key's refusal, in the shared words. */
    const sayKeyRefused = (): void => {
        const refusal = schedule?.keyRefusal();
        if (refusal !== undefined) refused(keyRefusedText(refusal.name, refusal.why));
    };
    const record = (changes: readonly ScheduleChange[], origin: Origin, label: string): boolean => {
        if (schedule === undefined || changes.length === 0) return false;
        if (schedule.record(changes, origin, label)) return true;
        sayKeyRefused();
        return false;
    };
    /**
     * The rows a day as it leaves a gesture changes, from the day as drafted: each booking gone removed; each new or changed one's
     * row written through the kind's `write` over its own row, every field no role maps as it was (B1) — a booking back as the day
     * holds it its stored row whole — and one under a key the record has never held a new row.
     */
    const changesOf = (next: Day): ScheduleChange[] => {
        const changes: ScheduleChange[] = [];
        for (const id of plan.bookings.keys()) if (!next.bookings.has(id)) changes.push({ kind: bookings, id, remove: true });
        for (const [id, booking] of next.bookings) {
            const was = plan.bookings.get(id);
            if (was !== undefined && domain.sameBooking(was, booking)) continue;
            const stored = held.bookings.get(id);
            const row = stored !== undefined && domain.sameBooking(stored, booking) ? state.read.get(id)?.bytes : undefined;
            const bytes = row ?? value.booking.write(domain.encodeRow(booking.row), rolesOf(booking));
            changes.push(was === undefined && stored === undefined ? { kind: bookings, id, row: bytes, created: true } : { kind: bookings, id, row: bytes });
        }
        return changes;
    };
    /** One gesture, one transaction (A75): on a copy of the day as drafted, never what the board read; its bookings recorded as one step. */
    const write = (label: string, origin: Origin, change: (next: Day) => void): boolean => {
        if (!takes) return false;
        const next = domain.copyDay(plan);
        change(next);
        return record(changesOf(next), origin, label);
    };
    /**
     * A new booking of the day: its row the kind's `create` of its roles and the values given, its roles as the kind reads
     * them back; its key its session's to make (#1583), past those this gesture has made. `undefined` where the app's
     * `values` fail to make it, or the history holds no session to make its key yet.
     */
    const created = (roles: Roles, values: option<Uint8Array>, minted: Set<string>): { id: string; booking: Booking } | undefined => {
        const bytes = madeFromValues("Allocation", `a new ${one(value.labels.booking)}`, () => value.booking.create(roles, values));
        if (bytes === undefined) return undefined;
        const booking = domain.bookingOf(value.booking.read(bytes), domain.decodeRow(bytes), day);
        if (booking.type !== "some") return undefined;
        const id = schedule?.mint(bookings, "", minted);
        if (id === undefined) { sayKeyRefused(); return undefined; }
        minted.add(id);
        return { id, booking: booking.value };
    };
    /** A booking of a request (§6.4): its key, quantity, kind and hold, on a resource or not linked yet, its row's other fields its `values`. */
    const booking = (request: string, lane: string, at: Date, resource: string | undefined) => {
        const of = value.requests.find(a => a.key === request);
        if (of === undefined) return undefined;
        return created({ at, lane, request: some(request), quantity: of.quantity, kind: of.kind, hold: of.hold,
            allocations: new SortedMap<string, number>(resource === undefined ? [] : [[resource, of.quantity]], compareString) }, value.initial(request), new Set());
    };
    const bookingLockReason = (id: string): string | undefined => {
        const booking = plan.bookings.get(id);
        const bytes = booking !== undefined ? domain.encodeRow(booking.row) : state.read.get(id)?.bytes;
        return schedule?.locked(bookings, id, bytes);
    };
    /** Whether a booking is locked, saying why: nothing of a gesture on it is made (east-workspace#2063). */
    const heldLocked = (id: string): boolean => {
        const why = bookingLockReason(id);
        if (why !== undefined) refused(why, id);
        return why !== undefined;
    };
    // The bookings' record, as the lock reads it: what a read-only board, which holds no session, tells a loaded booking by.
    const bookingRecord: LockedRecord = { sourceId: value.booking.kind.editing.sourceId, keyType: value.booking.kind.editing.keyType, externalSources: value.booking.kind.externalSources };
    const bookingSourceReason = (id: string): string | undefined => {
        const reason = sourceLock(bookingRecord, id);
        return reason === undefined ? undefined : lockText(reason, allocationMessages);
    };
    return {
        available, canEdit: () => available, bookingLocked: bookingLockReason,
        bookingOrigin: id => rowOrigin(bookingRecord, id), bookingSays: id => bookingLockReason(id) ?? bookingSourceReason(id),
        remove(id) {
            if (!plan.bookings.has(id) || heldLocked(id)) return;
            const committed = held.bookings.has(id);
            // One an edit moved under the key its fields build stays under Removed from plan by the key it had (east-workspace#1709).
            const kept = schedule?.movedFrom(bookings).get(id) ?? id;
            if (write(`Back to ${value.labels.request.other}`, "remove", next => { next.bookings.delete(id); })) select(committed ? { type: "booking", id: kept } : undefined);
        },
        revert(id) {
            if (heldLocked(id)) return;
            if (!held.bookings.has(id)) {
                if (plan.bookings.has(id) && write(`Return to ${value.labels.request.other}`, "remove", next => { next.bookings.delete(id); })) select(undefined);
                return;
            }
            // One an edit moved under the key its fields build goes back under the key it had, its stored row whole
            // (east-workspace#1709): a row its record holds there stays there, whatever key its fields build.
            const home = schedule?.movedFrom(bookings).get(id);
            if (home !== undefined) {
                const stored = state.read.get(id)?.bytes;
                if (takes && stored !== undefined && record([{ kind: bookings, id, remove: true }, { kind: bookings, id: home, row: stored }], "typed", "Revert")) {
                    select({ type: "booking", id: home });
                }
                return;
            }
            if (write("Revert", "typed", next => { next.bookings.set(id, domain.copyDay(held).bookings.get(id)!); })) select({ type: "booking", id });
        },
        move(id, lane, at) {
            if (!plan.bookings.has(id) || heldLocked(id)) return false;
            const done = write("Move", "move", next => { const booking = next.bookings.get(id)!; booking.lane = lane; booking.at = at; });
            // A selection a command makes follows softly: the row stays where it is when it is in view (A12).
            if (done) select({ type: "booking", id }, true);
            return done;
        },
        link(id, resource, from) {
            const booking = plan.bookings.get(id);
            if (booking === undefined || heldLocked(id)) return false;
            const moved = linkedQuantity(booking, from);
            if (moved === undefined || moved.from === resource) return false;
            const done = write("Link", "drop", next => {
                const allocations = next.bookings.get(id)!.allocations;
                if (moved.from !== undefined) allocations.delete(moved.from);
                allocations.set(resource, (allocations.get(resource) ?? 0) + moved.quantity);
            });
            if (done) select({ type: "booking", id }, true);
            return done;
        },
        fill(id, reservation) {
            const booking = plan.bookings.get(id), into = plan.bookings.get(reservation);
            if (booking === undefined || into === undefined || into.request.type !== "none"
                || heldLocked(id) || heldLocked(reservation)) return false;
            const resource = [...into.allocations.keys()][0];
            const done = write(`Fill the ${one(value.labels.reservation)}`, "drop", next => {
                const moved = next.bookings.get(id)!;
                moved.lane = into.lane; moved.at = into.at;
                moved.allocations.clear();
                if (resource !== undefined) moved.allocations.set(resource, moved.quantity);
                next.bookings.delete(reservation);
            });
            if (done) select({ type: "booking", id }, true);
            return done;
        },
        book(request, lane, at, resource) {
            const made = booking(request, lane, at, resource);
            if (made === undefined) return false;
            const done = write("Book", "drop", next => { next.bookings.set(made.id, made.booking); });
            if (done) select({ type: "booking", id: made.id }, true);
            return done;
        },
        replace(id, request) {
            const was = plan.bookings.get(id);
            if (was === undefined || was.request.type === "none" || heldLocked(id)) return false;
            const made = booking(request, was.lane, was.at, allocationsOf(was)[0]?.key);
            if (made === undefined) return false;
            const done = write("Replace", "typed", next => { next.bookings.delete(id); next.bookings.set(made.id, made.booking); });
            if (done) select({ type: "booking", id: made.id }, true);
            return done;
        },
        fillWith(reservation, request) {
            const into = plan.bookings.get(reservation);
            if (into === undefined || into.request.type !== "none" || heldLocked(reservation)) return false;
            const made = booking(request, into.lane, into.at, [...into.allocations.keys()][0]);
            if (made === undefined) return false;
            const done = write(`Book into the ${one(value.labels.reservation)}`, "drop", next => { next.bookings.delete(reservation); next.bookings.set(made.id, made.booking); });
            if (done) select({ type: "booking", id: made.id }, true);
            return done;
        },
        reserve(lane, at, resource) {
            // A reservation's row: no request, no quantity, no hold, its other fields the booking kind's `values` of it, or their defaults (B13, #1526).
            const made = created({ at, lane, request: none, quantity: 0, kind: none, hold: variant("days", 0), allocations: new SortedMap<string, number>([[resource, 0]], compareString) },
                none, new Set());
            if (made === undefined) return false;
            const done = write("Reserve", "drop", next => { next.bookings.set(made.id, made.booking); });
            if (done) select({ type: "booking", id: made.id }, true);
            return done;
        },
        unlink(id, resource) {
            const booking = plan.bookings.get(id);
            if (booking === undefined || heldLocked(id) || (resource === undefined ? booking.allocations.size === 0 : !booking.allocations.has(resource))) return;
            if (write("Unlink", "remove", next => {
                const allocations = next.bookings.get(id)!.allocations;
                if (resource === undefined) allocations.clear(); else allocations.delete(resource);
            })) select({ type: "booking", id });
        },
        setQuantity(id, quantity) {
            const booking = plan.bookings.get(id);
            if (booking === undefined || heldLocked(id) || booking.request.type === "none" || !Number.isFinite(quantity) || compareFloat(quantity, 0) < 0 || compareFloat(quantity, booking.quantity) === 0) return false;
            const allocations = allocationsOf(booking);
            const whole = allocations.length === 1 && compareFloat(allocations[0]!.quantity, booking.quantity) === 0;
            if (!whole && compareFloat(quantity, allocations.reduce((n, p) => n + p.quantity, 0)) < 0) return false;
            return write(`Edit ${one(value.labels.booking)}`, "typed", next => {
                const into = next.bookings.get(id)!;
                into.quantity = quantity;
                if (whole) into.allocations.set(allocations[0]!.key, quantity);
            });
        },
        row(id, bytes) {
            const was = plan.bookings.get(id);
            if (!takes || was === undefined || heldLocked(id) || sameRowBytes(bytes, domain.encodeRow(was.row))) return false;
            return record([{ kind: bookings, id, row: bytes }], "typed", `Edit ${one(value.labels.booking)}`);
        },
        field(id, path, next) {
            if (!takes || !plan.bookings.has(id) || heldLocked(id)) return false;
            const change = fieldChange(value.booking.kind, id, path, next);
            return change !== undefined && record([change], "typed", `Edit ${one(value.labels.booking)}`);
        },
        split(id, resource, quantity, from) {
            const booking = plan.bookings.get(id);
            const take = booking === undefined ? undefined : splitOf(booking, from);
            if (booking === undefined || heldLocked(id) || take === undefined || booking.allocations.has(resource) || !Number.isFinite(quantity) || compareFloat(quantity, 0) <= 0
                || (take.from === undefined ? compareFloat(quantity, take.held) > 0 : compareFloat(quantity, take.held) >= 0)) return false;
            const done = write("Split", "typed", next => {
                const allocations = next.bookings.get(id)!.allocations;
                if (take.from !== undefined) allocations.set(take.from, take.held - quantity);
                allocations.set(resource, quantity);
            });
            if (done) select({ type: "booking", id }, true);
            return done;
        },
        setAllocation(id, resource, quantity) {
            const booking = plan.bookings.get(id);
            const part = booking?.allocations.get(resource);
            if (booking === undefined || heldLocked(id) || part === undefined || !Number.isFinite(quantity) || compareFloat(quantity, 0) < 0
                || compareFloat(quantity, part) === 0 || compareFloat(quantity, part + remainderOf(booking)) > 0) return false;
            // Nothing on it unlinks it (A71): what it held is unallocated again.
            if (compareFloat(quantity, 0) === 0) return write("Unlink", "remove", next => { next.bookings.get(id)!.allocations.delete(resource); });
            return write(`Edit ${one(value.labels.booking)}`, "typed", next => { next.bookings.get(id)!.allocations.set(resource, quantity); });
        },
        restore(id, lane, at, resource) {
            if (!held.bookings.has(id) || plan.bookings.has(id) || heldLocked(id)) return false;
            const done = write("Book", "drop", next => {
                const booking = domain.copyDay(held).bookings.get(id)!;
                booking.lane = lane; booking.at = at;
                booking.allocations.clear();
                if (resource !== undefined) booking.allocations.set(resource, booking.quantity);
                next.bookings.set(id, booking);
            });
            if (done) select({ type: "booking", id }, true);
            return done;
        },
        restoreInto(id, reservation) {
            const into = plan.bookings.get(reservation);
            if (!held.bookings.has(id) || plan.bookings.has(id) || into === undefined || into.request.type !== "none"
                || heldLocked(id) || heldLocked(reservation)) return false;
            const resource = [...into.allocations.keys()][0];
            const done = write(`Book into the ${one(value.labels.reservation)}`, "drop", next => {
                const booking = domain.copyDay(held).bookings.get(id)!;
                booking.lane = into.lane; booking.at = into.at;
                booking.allocations.clear();
                if (resource !== undefined) booking.allocations.set(resource, booking.quantity);
                next.bookings.delete(reservation);
                next.bookings.set(id, booking);
            });
            if (done) select({ type: "booking", id }, true);
            return done;
        },
        unbook(request) {
            const ids = [...plan.bookings].flatMap(([id, booking]) => booking.request.type === "some" && equalFor(StringType)(booking.request.value, request) && !held.bookings.has(id) && bookingLockReason(id) === undefined ? [id] : []);
            if (ids.length === 0) return;
            if (write(`Return to ${value.labels.request.other}`, "remove", next => { for (const id of ids) next.bookings.delete(id); })) select(undefined);
        },
        publish() { if (available && value.periods.type === "some") publish(); },
    };
}

/**
 * The row of the period holding the day as Publish writes it — the day's, or
 * its week's (#1550): its status the published case, at the time given, over
 * its row as the Save left it (`periodPublishChange`).
 *
 * @param value - The payload: its periods
 * @param start - The period's first day: the plan day, or its week's first
 * @param at - When it is published
 * @returns The change; `undefined` without periods
 */
export function publishChange(value: AllocationValue, start: Date, at: Date): ScheduleChange | undefined {
    if (value.periods.type !== "some") return undefined;
    return periodPublishChange(value.periods.value, PERIODS, dayKey(start), start, at, "Allocation");
}
