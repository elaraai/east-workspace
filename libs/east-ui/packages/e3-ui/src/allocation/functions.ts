/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Allocation's pure functions (`Allocation Spec.md` §5.1, §12): a day's
 * loads, a fit's candidates, the built-in rules, an answer to a fit's
 * question, a greedy look-ahead, the built-in checks and the day's slots, and
 * a booking as the board reads it from the app's row. Tasks, the app's
 * `e3.function` fit and the renderer run these same East functions, so the
 * screen and e3 agree on every figure and every word.
 *
 * Those over a day — the page's and a task's: `Allocation.loads`, `check` and
 * `slots` — take the app's booking row type (#1371, `Builder Interfaces Spec.md`
 * §6.3), as `Editing.apply` takes its source type: `Allocation.loads(KilnBooking)`
 * is an East function over `Allocation.Types.Day(KilnBooking)`. They read each
 * booking's roles, never its row, which they carry for the app's own functions.
 *
 * A fit's — `Allocation.candidates()`, `answer()` and `lookahead()` — are over
 * what the app's function read (`Allocation.Types.FitContext()`,
 * east-workspace#1624): the day's bookings as their roles, and the requests and the
 * resources it asks about, with no row type. `Allocation.fit()` reads one
 * candidate. Each is made over the bookings' key type (east-workspace#1709, ruling
 * 12), String where none is given, as the fit's types are. What a resource
 * holds is one measure ({@link allocationMatesOf}), which the page's loads and
 * a fit's candidates both read.
 *
 * @packageDocumentation
 */

import {
    ArrayType, BooleanType, DateTimeType, DictType, East, FloatType, FunctionType, IntegerType, OptionType, SetType, StringType,
    StructType, none, some, variant, type EastType, type ExprType,
} from "@elaraai/east";
import { StatusTokenType, TimeStepType } from "@elaraai/east-ui";
import { ScheduleAllocationRolesType } from "../schedule/types.js";
import { scheduleNumberText } from "../schedule/words.js";
import {
    AllocationRequestType, AllocationBookingTypeFor, AllocationCandidateTypeFor, AllocationContextType, AllocationDayTypeFor, AllocationFitContextTypeFor,
    AllocationFitRequestTypeFor, AllocationFitResultTypeFor, AllocationFitType, AllocationFixType, AllocationIntervalType, AllocationIssueType, AllocationJobType,
    AllocationLoadType, AllocationResourceLineType, AllocationResourceType, AllocationRulesType, AllocationSlotType, allocationFitKey, type AllocationBookingType,
    type AllocationCandidateType, type AllocationContextType as ContextType, type AllocationDayType, type AllocationFitContextType, type AllocationFitOptions,
    type AllocationFitRequestType, type AllocationFitResultType,
} from "./types.js";

/** A day, in milliseconds. */
const DAY_MS = 86_400_000;

// ============================================================================
// Words and time
// ============================================================================

/**
 * A duration in milliseconds — a month counts 30 days, as Schedule's do.
 *
 * @param step - The duration
 * @returns Its length in milliseconds
 */
export const allocationMilliseconds = East.function([TimeStepType], IntegerType, (_$, step) => East.Float.roundHalf(step.match({
    minutes: (_$2, n) => n.multiply(60_000.0),
    hours: (_$2, n) => n.multiply(3_600_000.0),
    days: (_$2, n) => n.multiply(86_400_000.0),
    weeks: (_$2, n) => n.multiply(604_800_000.0),
    months: (_$2, n) => n.multiply(2_592_000_000.0),
})));

/**
 * A quantity and its unit.
 *
 * @param value - The quantity
 * @param unit - The unit, or empty
 * @returns `21 m³`, or `21` with no unit
 */
export const allocationQuantityText = East.function([FloatType, StringType], StringType, ($, value, unit) => {
    const num = $.const(scheduleNumberText);
    return East.equal(unit, "").ifElse(() => num(value), () => East.str`${num(value)} ${unit}`);
});

/**
 * A day as the board names it.
 *
 * @param at - An instant on the day
 * @returns `Wed 19`
 */
export const allocationDayText = East.function([DateTimeType], StringType, (_$, at) => at.printFormatted("ddd D"));

/**
 * A resource's load, naming the limit it breaks (A19).
 *
 * @param fill - What its bookings put on it
 * @param resource - The resource
 * @param unit - The quantity's unit
 * @returns `11 m³ · max 9 · 2 over`, `16 m³ · min 40 · 24 short`, or `45 m³ · takes 26–48`
 */
export const allocationLoadText = East.function([FloatType, AllocationResourceType, StringType], StringType, ($, fill, resource, unit) => {
    const num = $.const(scheduleNumberText);
    const qty = $.const(allocationQuantityText);
    const f = $.const(East.Float.roundHalf(fill).toFloat());
    const out = $.let(East.str`${qty(f, unit)} · takes ${num(resource.min)}–${num(resource.max)}`);
    $.if(East.greater(f, resource.max), ($2) => {
        $2.assign(out, East.str`${qty(f, unit)} · max ${num(resource.max)} · ${num(f.subtract(resource.max))} over`);
    }).else(($2) => {
        $2.if(East.greater(f, 0.0).and(() => East.less(f, resource.min)), ($3) => {
            $3.assign(out, East.str`${qty(f, unit)} · min ${num(resource.min)} · ${num(resource.min.subtract(f))} short`);
        });
    });
    return out;
});

/**
 * The job that makes a resource busy on a day: one covering the day's start,
 * the latest to end of them.
 *
 * @param resource - The resource
 * @param day - The plan day
 * @returns The job, or `none`
 */
export const allocationBusyJob = East.function([AllocationResourceType, DateTimeType], OptionType(AllocationJobType), ($, resource, day) => {
    const found = $.let(none, OptionType(AllocationJobType));
    $.for(resource.jobs, ($2, job) => {
        $2.if(East.lessEqual(job.start, day).and(() => East.greater(job.end, day)), ($3) => {
            $3.match(found, {
                none: ($4) => { $4.assign(found, some(job)); },
                some: ($4, current) => { $4.if(East.greater(job.end, current.end), ($5) => { $5.assign(found, some(job)); }); },
            });
        });
    });
    return found;
});

/**
 * A resource's next job after a day's start: the first to start.
 *
 * @param resource - The resource
 * @param day - The plan day
 * @returns The job, or `none`
 */
export const allocationNextJob = East.function([AllocationResourceType, DateTimeType], OptionType(AllocationJobType), ($, resource, day) => {
    const found = $.let(none, OptionType(AllocationJobType));
    $.for(resource.jobs, ($2, job) => {
        $2.if(East.greater(job.start, day), ($3) => {
            $3.match(found, {
                none: ($4) => { $4.assign(found, some(job)); },
                some: ($4, current) => { $4.if(East.less(job.start, current.start), ($5) => { $5.assign(found, some(job)); }); },
            });
        });
    });
    return found;
});

/**
 * A resource's line on the plan day (A19), and the marks its bookings' cards carry
 * (A16).
 *
 * @param day - The plan day
 * @param resource - The resource
 * @param load - Its load
 * @param unit - The quantity's unit
 * @param reserved - The board's word for what a slot held with nothing booked in it is (`reserved`)
 * @returns Its line, its tone, whether it is over its maximum, under its minimum, or held into its next job, and that job
 *
 * @remarks
 * Loading, the line is its load (`45 m³ · takes 26–48`; `reserved · takes
 * 26–48` with only reservations) and `· 2 d into next job` when its hold runs
 * into the job; busy, `busy until Fri 14`; free, its meta (or its group) and
 * what it takes (`Hall B · 40 m³ · takes 20–40 m³`).
 */
export const allocationResourceLine = East.function([DateTimeType, AllocationResourceType, AllocationLoadType, StringType, StringType], AllocationResourceLineType, ($, day, resource, load, unit, reserved) => {
    const busyOf = $.const(allocationBusyJob);
    const nextOf = $.const(allocationNextJob);
    const dayText = $.const(allocationDayText);
    const num = $.const(scheduleNumberText);
    const qty = $.const(allocationQuantityText);
    const loadText = $.const(allocationLoadText);
    const over = $.const(East.greater(load.fill, resource.max));
    const under = $.const(East.greater(load.fill, 0.0).and(() => East.less(load.fill, resource.min)));
    const next = $.const(nextOf(resource, day));
    const overlap = $.let(false, BooleanType);
    const into = $.let(0.0, FloatType);
    $.match(load.hold, {
        some: ($2, hold) => {
            $2.match(next, {
                some: ($3, job) => {
                    $3.if(East.greater(hold.to, job.start), ($4) => {
                        $4.assign(overlap, true);
                        $4.assign(into, job.start.durationMilliseconds(hold.to).toFloat().divide(DAY_MS));
                    });
                },
            });
        },
    });
    const text = $.let("", StringType);
    $.match(load.state, {
        loading: ($2) => {
            const held = $2.const(East.greater(load.fill, 0.0).ifElse(
                () => loadText(load.fill, resource, unit),
                () => East.str`${reserved} · takes ${num(resource.min)}–${num(resource.max)}`));
            $2.assign(text, overlap.ifElse(() => East.str`${held} · ${num(into)} d into next job`, () => held));
        },
        busy: ($2) => {
            $2.assign(text, busyOf(resource, day).match({
                some: (_$3, job) => East.str`busy until ${dayText(job.end)}`,
                none: (_$3) => East.str`busy`,
            }));
        },
        free: ($2) => {
            const takes = $2.const(East.str`takes ${num(resource.min)}–${qty(resource.max, unit)}`);
            $2.assign(text, resource.meta.match({
                some: (_$3, meta) => East.str`${meta} · ${takes}`,
                none: (_$3) => resource.group.match({ some: (_$4, group) => East.str`${group} · ${takes}`, none: (_$4) => takes }),
            }));
        },
    });
    return {
        text,
        tone: over.ifElse(
            () => East.value(variant("danger", null), StatusTokenType),
            () => overlap.or(() => under).ifElse(() => East.value(variant("warning", null), StatusTokenType), () => East.value(variant("neutral", null), StatusTokenType))),
        over, under, overlap, next,
    };
});

// ============================================================================
// A booking, as the board reads it from the app's row
// ============================================================================

/**
 * One booking, as the board reads it on its plan day (#1371, B12): its kind's
 * roles beside its row — a stored booking's roles as the kind's `rows` gives them,
 * a drafted one's as its `read` does.
 *
 * @typeParam R - The app's booking row type
 * @param row - The app's booking row type
 * @returns An East function `(roles, row, day) → Option<Booking(R)>`: the booking, when its `at` falls in the day `[day, day + 1 d)`; `none` for a booking of another day
 *
 * @remarks
 * A booking's UTC day is its plan day (`Builder Interfaces Spec.md` §6.2), so the
 * board's day holds the bookings whose `at` falls in it, `day` its UTC midnight.
 * Each booking's `at` is read as it is, so a batch's bookings, booked a minute apart,
 * read back a minute apart, in one slot (`Allocation.slots`).
 * @internal
 */
export function allocationBookingOf<R extends EastType>(row: R) {
    const Booking = AllocationBookingTypeFor(row as EastType);
    return East.function([ScheduleAllocationRolesType, row as EastType, DateTimeType], OptionType(Booking), ($, roles, value, day) => {
        $.if(East.less(roles.at, day).or(() => East.greaterEqual(roles.at, day.addDays(1n))), ($2) => { $2.return(none); });
        return some({
            lane: roles.lane, at: roles.at, request: roles.request, quantity: roles.quantity, kind: roles.kind, hold: roles.hold, allocations: roles.allocations,
            row: value,
        });
    }) as unknown as ExprType<FunctionType<[ScheduleAllocationRolesType, R, DateTimeType], OptionType<AllocationBookingType<R>>>>;
}

// ============================================================================
// Mates: what a resource already holds, without the app's rows
// ============================================================================

/**
 * One booking's allocation on one resource, as loads and candidates read it.
 *
 * @property booking - The booking, by its key's East text — what tells one booking's allocation from another's, whatever the
 *   bookings' key type; empty for a placement the look-ahead adds
 * @property quantity - Its quantity
 * @property hold - Its hold, in milliseconds
 * @property kind - Its kind
 * @property reserve - Whether it is a reservation
 * @internal
 */
export const AllocationMateType = StructType({ booking: StringType, quantity: FloatType, hold: IntegerType, kind: OptionType(StringType), reserve: BooleanType });

/** The bookings' allocations on every resource, by the resource's key. @internal */
const MatesType = DictType(StringType, ArrayType(AllocationMateType));

/** A day's bookings by key, each its roles: what the page's own bookings are without their rows. */
const BookingsType = DictType(StringType, ScheduleAllocationRolesType);

/**
 * Every resource's allocations of the bookings given, an entry for every resource: the
 * one measure of what a resource holds, which the page's loads and its checks
 * ({@link allocationMates}) and a fit's candidates ({@link allocationCandidates},
 * east-workspace#1624) both read.
 *
 * @param key - The bookings' key type (east-workspace#1709): each allocation names its booking by its key's East text
 * @returns An East function `(bookings, resources) → Dict<String, Array<Mate>>`: the day's bookings by key, each its roles, and
 *   the resources by key, to the allocations on each resource, by the resource's key; a booking's allocation on a resource not
 *   given is on none
 * @internal
 */
export function allocationMatesOf(key: EastType) {
    return East.function([DictType(key, ScheduleAllocationRolesType), DictType(StringType, AllocationResourceType)], MatesType, ($, bookings, resources) => {
        const step = $.const(allocationMilliseconds);
        const out = $.let(resources.map((_$2, _resource) => East.value([], ArrayType(AllocationMateType))));
        $.for(bookings, ($2, booking, id) => {
            const hold = $2.const(step(booking.hold));
            const reserve = $2.const(booking.request.hasTag("none"));
            const named = $2.const(East.str`${id}`);
            $2.for(booking.allocations, ($3, quantity, resource) => {
                $3.if(out.has(resource), ($4) => {
                    $4(out.get(resource).pushLast({ booking: named, quantity, hold, kind: booking.kind, reserve }));
                });
            });
        });
        return out;
    });
}

/**
 * Every resource's allocations of the day's bookings, an entry for every resource.
 *
 * @typeParam R - The app's booking row type
 * @param row - The app's booking row type
 * @returns An East function from the day and the context to the allocations on each resource
 * @internal
 */
export function allocationMates<R extends EastType>(row: R) {
    const matesOf = allocationMatesOf(StringType);
    return East.function([AllocationDayTypeFor(row), AllocationContextType], MatesType, ($, plan, context) => {
        const allocations = $.const(matesOf);
        // The bookings as their roles: the measure reads no row.
        const bookings = $.const(plan.bookings.map((_$2, booking) => ({
            at: booking.at, lane: booking.lane, request: booking.request, quantity: booking.quantity, allocations: booking.allocations, hold: booking.hold, kind: booking.kind,
        })), BookingsType);
        return allocations(bookings, context.resources);
    }) as unknown as ExprType<FunctionType<[AllocationDayType<R>, ContextType], typeof MatesType>>;
}

/**
 * A resource's load from its allocations.
 *
 * @param day - The plan day
 * @param resource - The resource
 * @param mates - Its allocations
 * @returns Its load
 * @internal
 */
export const allocationLoadOf = East.function([DateTimeType, AllocationResourceType, ArrayType(AllocationMateType)], AllocationLoadType, ($, day, resource, mates) => {
    const step = $.const(allocationMilliseconds);
    const busyOf = $.const(allocationBusyJob);
    const fill = $.let(0.0, FloatType);
    const longest = $.let(none, OptionType(IntegerType));
    $.for(mates, ($2, mate) => {
        $2.assign(fill, fill.add(mate.quantity));
        $2.if(mate.reserve.not(), ($3) => {
            $3.match(longest, {
                none: ($4) => { $4.assign(longest, some(mate.hold)); },
                some: ($4, held) => { $4.assign(longest, some(East.max(held, mate.hold))); },
            });
        });
    });
    // A resource holding only reservations is held for its own hold.
    const length = $.const(longest.unwrap("some", () => step(resource.hold)));
    const hold = $.let(none, OptionType(AllocationIntervalType));
    $.if(East.greater(mates.size(), 0n), ($2) => { $2.assign(hold, some({ from: day, to: day.addMilliseconds(length) })); });
    const busy = $.const(busyOf(resource, day).hasTag("some"));
    return {
        resource: resource.key, fill, bookings: mates.size(), hold,
        state: East.greater(mates.size(), 0n).ifElse(
            () => East.value(variant("loading", null), AllocationLoadType.fields.state),
            () => busy.ifElse(() => East.value(variant("busy", null), AllocationLoadType.fields.state), () => East.value(variant("free", null), AllocationLoadType.fields.state))),
    };
});

/**
 * One candidate: a quantity on a resource, against the allocations it already holds.
 *
 * @param key - The bookings' key type (east-workspace#1709): the candidate names its booking by a key of it
 * @returns An East function `(day, booking, reserve, quantity, request, kind, hold, resource, mates, load, rules, unit) →
 *   Candidate`: the plan day, the booking it is for if any, whether it reserves a slot, what the resource would hold of it,
 *   its request if any, its kind, its hold in milliseconds, the resource, the resource's other allocations, its load, the
 *   built-in rules and the quantity's unit, to the candidate
 * @internal
 */
export function allocationCandidateOf(key: EastType) {
    // The booking's key is the bookings' own; nothing here reads it.
    const Booking = OptionType(key) as unknown as OptionType<StringType>;
    return East.function([
        DateTimeType, Booking, BooleanType, FloatType, OptionType(AllocationRequestType), OptionType(StringType), IntegerType,
        AllocationResourceType, ArrayType(AllocationMateType), AllocationLoadType, AllocationRulesType, StringType,
    ], AllocationCandidateTypeFor({ key }) as unknown as AllocationCandidateType, ($, day, booking, reserve, quantity, request, kind, hold, resource, mates, load, rules, unit) => {
        const nextOf = $.const(allocationNextJob);
        const fill = $.let(0.0, FloatType);
        const length = $.let(hold, IntegerType);
        const kindMates = $.let(false, BooleanType);
        $.for(mates, ($2, mate) => {
            $2.assign(fill, fill.add(mate.quantity));
            $2.assign(length, East.max(length, mate.hold));
            $2.if(kind.hasTag("some").and(() => East.equal(mate.kind, kind)), ($3) => { $3.assign(kindMates, true); });
        });
        const to = $.const(day.addMilliseconds(length));
        const spare = $.let(none, OptionType(FloatType));
        $.match(nextOf(resource, day), {
            some: ($2, job) => { $2.assign(spare, some(to.durationMilliseconds(job.start).toFloat().divide(DAY_MS))); },
        });
        return {
            day, booking, reserve, quantity, request, kind, resource, load, after: fill.add(quantity), hold: { from: day, to }, spare, kindMates,
            otherMates: East.greater(mates.size(), 0n).and(() => kindMates.not()), rules, unit,
        };
    });
}

// ============================================================================
// The built-in rules
// ============================================================================

/**
 * The built-in rules (§12.3): one verdict for one candidate, made over the bookings' key type (east-workspace#1709, ruling
 * 12), String where none is given.
 *
 * @typeParam K - The bookings' key type
 * @param options - The bookings' key type, `key`, where they are keyed by other than String: `{ key: IntegerType }`
 * @returns An East function `(candidate) → Fit`: a quantity on a resource, against the drafted day, to its verdict
 * @throws {Error} When the options are no `{ key }`, or `key` is no East type
 *
 * @remarks
 * In order: a job covering the day's start refuses it (`busy until Fri 14`);
 * a hold running past the next job's start refuses it (`gap too short · next
 * job Wed 19`); a fill over the maximum refuses it (`over max by 4 m³`); a
 * reservation on a resource already at its maximum is refused (`full · …`).
 * Otherwise it fits: its score is what it fills of the maximum, plus 0.25 when
 * a booking of its kind is already there, less 0.1 when only other kinds are, less
 * 0.5 under the minimum, less 0.04 a spare day up to six; its reason the spare
 * days and the load it leaves; under the minimum it warns, when the rules ask.
 */
export function allocationFit<K extends EastType = StringType>(options?: AllocationFitOptions<K>): ExprType<FunctionType<[AllocationCandidateType<K>], typeof AllocationFitType>> {
    // The candidate's booking is keyed by the bookings' own type; the rules read none of it.
    const Candidate = AllocationCandidateTypeFor({ key: allocationFitKey(options, "Allocation.fit") }) as unknown as AllocationCandidateType;
    return East.function([Candidate], AllocationFitType, ($, candidate) => {
        const busyOf = $.const(allocationBusyJob);
        const nextOf = $.const(allocationNextJob);
        const dayText = $.const(allocationDayText);
        const qty = $.const(allocationQuantityText);
        const num = $.const(scheduleNumberText);
        const loadText = $.const(allocationLoadText);
        const resource = $.const(candidate.resource);
        $.match(busyOf(resource, candidate.day), {
            some: ($2, job) => {
                $2.return(variant("refused", { group: "Busy", reason: East.str`busy until ${dayText(job.end)}`, measure: variant("day", { lead: "until", at: job.end }) }));
            },
        });
        const next = $.const(nextOf(resource, candidate.day));
        $.match(next, {
            some: ($2, job) => {
                $2.if(East.greater(candidate.hold.to, job.start), ($3) => {
                    $3.return(variant("refused", {
                        group: "Gap too short", reason: East.str`gap too short · next job ${dayText(job.start)}`,
                        measure: variant("day", { lead: "next job", at: job.start }),
                    }));
                });
            },
        });
        $.if(East.greater(candidate.after, resource.max), ($2) => {
            const by = $2.const(East.Float.roundHalf(candidate.after.subtract(resource.max)).toFloat());
            $2.return(variant("refused", { group: "Over max", reason: East.str`over max by ${qty(by, candidate.unit)}`, measure: variant("amount", { lead: "by", value: by }) }));
        });
        const fill = $.const(candidate.after.subtract(candidate.quantity));
        $.if(candidate.reserve.and(() => East.greaterEqual(fill, resource.max)), ($2) => {
            $2.return(variant("refused", { group: "Full", reason: East.str`full · ${loadText(fill, resource, candidate.unit)}`, measure: variant("none", null) }));
        });
        // The score, term for term in the mock's order, so equal fits tie exactly.
        const spare = $.const(candidate.spare.unwrap("some", () => 9.0));
        const score = $.const(candidate.after.divide(resource.max)
            .add(candidate.kindMates.ifElse(() => 0.25, () => 0.0))
            .subtract(candidate.otherMates.ifElse(() => 0.1, () => 0.0))
            .subtract(East.less(candidate.after, resource.min).ifElse(() => 0.5, () => 0.0))
            .subtract(East.min(spare, $.const(6.0, FloatType)).multiply(0.04)));
        const gap = $.const(next.match({
            some: (_$2, job) => East.str`${num(spare)} d spare to ${dayText(job.start)}`,
            none: (_$2) => East.str`open gap`,
        }));
        return variant("fits", {
            score, why: East.str`${gap} · leaves ${loadText(candidate.after, resource, candidate.unit)}`,
            warn: East.less(candidate.after, resource.min).and(() => candidate.rules.under).ifElse(
                () => East.value(some("under min"), OptionType(StringType)), () => East.value(none, OptionType(StringType))),
        });
    }) as unknown as ExprType<FunctionType<[AllocationCandidateType<K>], typeof AllocationFitType>>;
}

// ============================================================================
// Loads, candidates and answers
// ============================================================================

/**
 * Every resource's load on the plan day.
 *
 * @typeParam R - The app's booking row type
 * @param row - The app's booking row type
 * @returns An East function `(day, plan, context) → Dict<String, Load>`: an entry for every resource, by key
 */
export function allocationLoads<R extends EastType>(row: R) {
    const matesOf = allocationMates(row);
    return East.function([DateTimeType, AllocationDayTypeFor(row), AllocationContextType], DictType(StringType, AllocationLoadType), ($, day, plan, context) => {
        const allocations = $.const(matesOf);
        const loadOf = $.const(allocationLoadOf);
        const mates = $.const(allocations(plan, context));
        return context.resources.map(($2, resource, key) => loadOf(day, resource, mates.get(key)));
    }) as unknown as ExprType<FunctionType<[DateTimeType, AllocationDayType<R>, ContextType], DictType<StringType, typeof AllocationLoadType>>>;
}

/**
 * The candidates for a fit's question (§12.3, east-workspace#1624), over what
 * the app's function read: made over the bookings' key type (east-workspace#1709,
 * ruling 12), String where none is given.
 *
 * @typeParam K - The bookings' key type
 * @param options - The bookings' key type, `key`, where they are keyed by other than String: `{ key: IntegerType }`
 * @returns An East function `(request, context) → Array<Candidate>`: the question — the plan day and what is asked of
 *   it — and what the function read — the day's bookings as their roles, the requests, the resources, the rules and the unit
 *   — to a place's subject on every resource of the context, in the resources' key order; or for a take, every booking on
 *   its resource, then every request the context's bookings have not booked, then a reservation
 * @throws {Error} When the options are no `{ key }`, or `key` is no East type; and as it runs, an East runtime error if a
 *   place's booking is not among the context's bookings, or a place's request or a take's resource is not in the context
 *
 * @remarks
 * A booking is placed with its own kind and hold, a request with its, and a booking
 * booking no request — a reservation — with no quantity and each resource's
 * own hold (§12.3, rule 4); the resource's other allocations are every booking's but
 * the subject's. A take places each booking's unallocated quantity (with its allocation
 * already there), or the whole booking when it has none; then each request no booking
 * of the day books, whole, as a place of it would; and last a reservation with
 * the resource's hold.
 *
 * @example
 * ```ts
 * // Inside an e3.function's body: the built-in rule over each candidate of the question.
 * const candidates = $.const(Allocation.candidates());
 * const rule = $.const(Allocation.fit());
 * $.for(candidates(request, context), ($2, candidate) => { $2(verdicts.insert(candidate.resource.key, rule(candidate))); });
 * ```
 */
export function allocationCandidates<K extends EastType = StringType>(options?: AllocationFitOptions<K>): ExprType<FunctionType<
    [AllocationFitRequestType<K>, AllocationFitContextType<K>], ArrayType<AllocationCandidateType<K>>>> {
    const key = allocationFitKey(options, "Allocation.candidates");
    // A booking is named by a key of the bookings' own type: the subject's allocations are told from the others' by its key's text.
    const Request = AllocationFitRequestTypeFor({ key }) as unknown as AllocationFitRequestType;
    const Context = AllocationFitContextTypeFor({ key }) as unknown as AllocationFitContextType;
    const Candidate = AllocationCandidateTypeFor({ key }) as unknown as AllocationCandidateType;
    const matesOf = allocationMatesOf(key), candidateFor = allocationCandidateOf(key);
    return East.function([Request, Context], ArrayType(Candidate), ($, request, context) => {
        const allocations = $.const(matesOf);
        const loadOf = $.const(allocationLoadOf);
        const candidateOf = $.const(candidateFor);
        const step = $.const(allocationMilliseconds);
        const day = $.const(request.day);
        const mates = $.const(allocations(context.bookings, context.resources));
        const out = $.let([], ArrayType(Candidate));
        $.match(request.ask, {
            place: ($2, place) => {
                const booking = $2.let(none, Candidate.fields.booking);
                const request = $2.let(none, OptionType(AllocationRequestType));
                const kind = $2.let(none, OptionType(StringType));
                const hold = $2.let(0n, IntegerType);
                const reserve = $2.let(false, BooleanType);
                $2.match(place.subject, {
                    booking: ($3, id) => {
                        const subject = $3.const(context.bookings.get(id));
                        $3.assign(booking, some(id));
                        $3.match(subject.request, { some: ($4, key) => { $4.assign(request, context.requests.tryGet(key)); } });
                        $3.assign(kind, subject.kind);
                        $3.assign(hold, step(subject.hold));
                        $3.assign(reserve, subject.request.hasTag("none"));
                    },
                    request: ($3, key) => {
                        const subject = $3.const(context.requests.get(key));
                        $3.assign(request, some(subject));
                        $3.assign(kind, subject.kind);
                        $3.assign(hold, step(subject.hold));
                    },
                });
                const subject = $2.const(booking.match({ some: (_$3, id) => East.str`${id}`, none: (_$3) => "" }));
                $2.for(context.resources, ($3, resource, key) => {
                    const all = $3.const(mates.get(key));
                    const others = $3.const(all.filter(($4, mate) => East.notEqual(mate.booking, subject)));
                    const length = $3.const(reserve.ifElse(() => step(resource.hold), () => hold));
                    $3(out.pushLast(candidateOf(day, booking, reserve, place.quantity, request, kind, length, resource, others, loadOf(day, resource, all), context.rules, context.unit)));
                });
            },
            take: ($2, take) => {
                const resource = $2.const(context.resources.get(take.resource));
                const all = $2.const(mates.get(take.resource));
                const load = $2.const(loadOf(day, resource, all));
                $2.for(context.bookings, ($3, booking, id) => {
                    const allocated = $3.let(0.0, FloatType);
                    $3.for(booking.allocations, ($4, allocation) => { $4.assign(allocated, allocated.add(allocation)); });
                    const reserve = $3.const(booking.request.hasTag("none"));
                    const quantity = $3.let(booking.quantity, FloatType);
                    $3.if(reserve, ($4) => { $4.assign(quantity, 0.0); }).else(($4) => {
                        $4.if(East.less(allocated, booking.quantity), ($5) => {
                            $5.assign(quantity, booking.quantity.subtract(allocated).add(booking.allocations.get(take.resource, () => 0.0)));
                        });
                    });
                    const request = $3.let(none, OptionType(AllocationRequestType));
                    $3.match(booking.request, { some: ($4, key) => { $4.assign(request, context.requests.tryGet(key)); } });
                    const named = $3.const(East.str`${id}`);
                    const others = $3.const(all.filter(($4, mate) => East.notEqual(mate.booking, named)));
                    $3(out.pushLast(candidateOf(day, some(id), reserve, quantity, request, booking.kind, step(booking.hold), resource, others, load, context.rules, context.unit)));
                });
                // Every request the day has not booked, whole on the resource.
                const booked = $2.let(new Set<string>(), SetType(StringType));
                $2.for(context.bookings, ($3, booking) => {
                    $3.match(booking.request, { some: ($4, key) => { $4.if(booked.has(key).not(), ($5) => { $5(booked.insert(key)); }); } });
                });
                $2.for(context.requests, ($3, request, key) => {
                    $3.if(booked.has(key).not(), ($4) => {
                        $4(out.pushLast(candidateOf(day, none, false, request.quantity, some(request), request.kind, step(request.hold), resource, all, load, context.rules, context.unit)));
                    });
                });
                $2(out.pushLast(candidateOf(day, none, true, 0.0, none, none, step(resource.hold), resource, all, load, context.rules, context.unit)));
            },
        });
        return out;
    }) as unknown as ExprType<FunctionType<[AllocationFitRequestType<K>, AllocationFitContextType<K>], ArrayType<AllocationCandidateType<K>>>>;
}

/**
 * Answers a fit's question with a fit per candidate (east-workspace#1624),
 * over what the app's function read: made over the bookings' key type
 * (east-workspace#1709, ruling 12), String where none is given.
 *
 * @typeParam K - The bookings' key type
 * @param options - The bookings' key type, `key`, where they are keyed by other than String: `{ key: IntegerType }`
 * @returns An East function `(request, context, fit, basis) → FitResult`: the question, what the function read, the rule
 *   — asked one candidate at a time — and how it ranks in words (`ranked by load, kind and spare days`), to a place's
 *   verdict for every resource of the context, or a take's for every booking, every request the context's bookings have not
 *   booked, and reserving
 * @throws {Error} When the options are no `{ key }`, or `key` is no East type; and as it runs, an East runtime error as
 *   {@link allocationCandidates} does, where the question's own subject is not in the context
 *
 * @example
 * ```ts
 * const answer = $.const(Allocation.answer());
 * const context = $.const({ bookings: day, requests: loads, resources, rules: { under: true }, unit: "m³" }, Allocation.Types.FitContext());
 * return answer(request, context, Allocation.fit(), "ranked by load, kind and spare days");
 * ```
 */
export function allocationAnswer<K extends EastType = StringType>(options?: AllocationFitOptions<K>): ExprType<FunctionType<[
    AllocationFitRequestType<K>, AllocationFitContextType<K>, FunctionType<[AllocationCandidateType<K>], typeof AllocationFitType>, StringType,
], AllocationFitResultType<K>>> {
    const key = allocationFitKey(options, "Allocation.answer");
    // The answer names a booking by a key of the bookings' own type, as its question does.
    const Request = AllocationFitRequestTypeFor({ key }) as unknown as AllocationFitRequestType;
    const Context = AllocationFitContextTypeFor({ key }) as unknown as AllocationFitContextType;
    const Candidate = AllocationCandidateTypeFor({ key }) as unknown as AllocationCandidateType;
    const Result = AllocationFitResultTypeFor({ key }) as unknown as AllocationFitResultType;
    const candidatesFor = allocationCandidates({ key });
    return East.function([Request, Context, FunctionType([Candidate], AllocationFitType), StringType], Result, ($, request, context, fit, basis) => {
        const candidates = $.const(candidatesFor as unknown as ExprType<FunctionType<[AllocationFitRequestType, AllocationFitContextType], ArrayType<AllocationCandidateType>>>);
        const resources = $.let(new Map(), DictType(StringType, AllocationFitType));
        const bookings = $.let(new Map(), Result.fields.bookings);
        const requests = $.let(new Map(), DictType(StringType, AllocationFitType));
        const reserve = $.let(none, OptionType(AllocationFitType));
        $.for(candidates(request, context), ($2, candidate) => {
            $2.match(request.ask, {
                place: ($3) => { $3(resources.insert(candidate.resource.key, fit(candidate))); },
                take: ($3) => {
                    $3.match(candidate.booking, {
                        some: ($4, id) => { $4(bookings.insert(id, fit(candidate))); },
                        none: ($4) => {
                            $4.match(candidate.request, {
                                some: ($5, request) => { $5(requests.insert(request.key, fit(candidate))); },
                                none: ($5) => { $5.assign(reserve, some(fit(candidate))); },
                            });
                        },
                    });
                },
            });
        });
        return { ask: request.ask, resources, bookings, requests, reserve, basis };
    }) as unknown as ExprType<FunctionType<[
        AllocationFitRequestType<K>, AllocationFitContextType<K>, FunctionType<[AllocationCandidateType<K>], typeof AllocationFitType>, StringType,
    ], AllocationFitResultType<K>>>;
}

/**
 * A greedy look-ahead over a fit (§12.4, east-workspace#1624): what a
 * placement leaves for the day's other requests, over what the app's function
 * read — made over the bookings' key type (east-workspace#1709, ruling 12), String
 * where none is given.
 *
 * @typeParam K - The bookings' key type
 * @param options - The bookings' key type, `key`, where they are keyed by other than String: `{ key: IntegerType }`
 * @returns An East function `(context, candidate, fit) → Fit`: what the function read — the day's bookings, every request
 *   the look-ahead places, and every resource — the placement and the rule, to the rule's verdict, lowered by what the
 *   placement leaves with nowhere to go
 * @throws {Error} When the options are no `{ key }`, or `key` is no East type
 *
 * @remarks
 * A refusal is returned as `fit` gives it. A fit places the candidate — a booking
 * moves whole onto the candidate's resource with the candidate's quantity —
 * then each of the context's unbooked requests, largest first (ties in key
 * order), on the resource `fit` scores best for it (ties in key order), and
 * lowers the score by one for each request left with nowhere to go, adding
 * `· leaves 1 load with no fit` to its reason. The plan day is the
 * candidate's.
 *
 * @example
 * ```ts
 * const ahead = $.const(Allocation.lookahead());
 * const rule = $.const(Allocation.fit());
 * return answer(request, context, East.function([Allocation.Types.Candidate()], Allocation.Types.Fit, (_$2, c) => ahead(context, c, rule)),
 *     "ranked by load, kind and spare days, and what it leaves for the day's other loads");
 * ```
 */
export function allocationLookahead<K extends EastType = StringType>(options?: AllocationFitOptions<K>): ExprType<FunctionType<[
    AllocationFitContextType<K>, AllocationCandidateType<K>, FunctionType<[AllocationCandidateType<K>], typeof AllocationFitType>,
], typeof AllocationFitType>> {
    const key = allocationFitKey(options, "Allocation.lookahead");
    // The candidate's booking is keyed by the bookings' own type: its allocations are told from the others' by its key's text.
    const Context = AllocationFitContextTypeFor({ key }) as unknown as AllocationFitContextType;
    const Candidate = AllocationCandidateTypeFor({ key }) as unknown as AllocationCandidateType;
    const matesOf = allocationMatesOf(key), candidateFor = allocationCandidateOf(key);
    return East.function([Context, Candidate, FunctionType([Candidate], AllocationFitType)], AllocationFitType, ($, context, candidate, fit) => {
        const allocations = $.const(matesOf);
        const loadOf = $.const(allocationLoadOf);
        const candidateOf = $.const(candidateFor);
        const step = $.const(allocationMilliseconds);
        const day = $.const(candidate.day);
        const verdict = $.const(fit(candidate));
        $.match(verdict, { refused: ($2) => { $2.return(verdict); } });
        const fits = $.const(verdict.unwrap("fits"));
        // The candidate placed: its booking off every resource, its quantity on its resource.
        const subject = $.const(candidate.booking.match({ some: (_$2, id) => East.str`${id}`, none: (_$2) => "" }));
        const placed = $.const(allocations(context.bookings, context.resources).map(($2, list) => list.filter(($3, mate) => East.notEqual(mate.booking, subject))));
        $(placed.get(candidate.resource.key).pushLast({
            booking: "", quantity: candidate.quantity, hold: day.durationMilliseconds(candidate.hold.to), kind: candidate.kind, reserve: candidate.reserve,
        }));
        // The day's unbooked requests, largest first.
        const booked = $.let(new Set<string>(), SetType(StringType));
        $.for(context.bookings, ($2, booking) => {
            $2.match(booking.request, { some: ($3, key) => { $3.if(booked.has(key).not(), ($4) => { $4(booked.insert(key)); }); } });
        });
        $.match(candidate.request, { some: ($2, request) => { $2.if(booked.has(request.key).not(), ($3) => { $3(booked.insert(request.key)); }); } });
        const waiting = $.const(context.requests.filter(($2, _request, key) => booked.has(key).not()).toArray(($2, request) => request)
            .sort(($2, request) => ({ quantity: request.quantity.negate(), key: request.key })));
        const left = $.let(0n, IntegerType);
        $.for(waiting, ($2, request) => {
            const hold = $2.const(step(request.hold));
            const best = $2.let(none, OptionType(StringType));
            const bestScore = $2.let(0.0, FloatType);
            $2.for(context.resources, ($3, resource, key) => {
                const mates = $3.const(placed.get(key));
                const there = $3.const(candidateOf(day, none, false, request.quantity, some(request), request.kind, hold, resource, mates, loadOf(day, resource, mates), context.rules, context.unit));
                $3.match(fit(there), {
                    fits: ($4, it) => {
                        $4.if(best.hasTag("none").or(() => East.greater(it.score, bestScore)), ($5) => {
                            $5.assign(best, some(key));
                            $5.assign(bestScore, it.score);
                        });
                    },
                });
            });
            $2.match(best, {
                some: ($3, key) => { $3(placed.get(key).pushLast({ booking: "", quantity: request.quantity, hold, kind: request.kind, reserve: false })); },
                none: ($3) => { $3.assign(left, left.add(1n)); },
            });
        });
        const leaves = $.const(East.equal(left, 1n).ifElse(() => East.str` · leaves 1 load with no fit`, () => East.str` · leaves ${left} loads with no fit`));
        return East.greater(left, 0n).ifElse(
            () => East.value(variant("fits", { score: fits.score.subtract(left.toFloat()), why: East.str`${fits.why}${leaves}`, warn: fits.warn }), AllocationFitType),
            () => verdict);
    }) as unknown as ExprType<FunctionType<[
        AllocationFitContextType<K>, AllocationCandidateType<K>, FunctionType<[AllocationCandidateType<K>], typeof AllocationFitType>,
    ], typeof AllocationFitType>>;
}

// ============================================================================
// The built-in checks
// ============================================================================

/**
 * The built-in checks (§12.3), over committed and drafted bookings alike.
 *
 * @typeParam R - The app's booking row type
 * @param row - The app's booking row type
 * @returns An East function `(day, plan, context) → Array<Issue>`: bookings not linked, then partly allocated, then resources whose hold overlaps their next job, over their maximum, and under their minimum when the rules ask
 *
 * @remarks
 * Issues never block Save or Publish. A resource's issue offers to move its
 * latest booking; the app's `check` follows these wherever issues show.
 */
export function allocationCheck<R extends EastType>(row: R) {
    const loadsOf = allocationLoads(row);
    return East.function([DateTimeType, AllocationDayTypeFor(row), AllocationContextType], ArrayType(AllocationIssueType), ($, day, plan, context) => {
        const loadsFor = $.const(loadsOf);
        const nextOf = $.const(allocationNextJob);
        const qty = $.const(allocationQuantityText);
        const num = $.const(scheduleNumberText);
        const dayText = $.const(allocationDayText);
        const loadText = $.const(allocationLoadText);
        const loads = $.const(loadsFor(day, plan, context));
        const lanes = $.const(context.lanes.toDict(($2, lane) => lane.key, ($2, lane) => lane.label));
        const issues = $.let([], ArrayType(AllocationIssueType));
        const where = $.const(East.function([StringType, DateTimeType], StringType, ($2, lane, at) =>
            East.str`${lanes.get(lane, () => lane)} ${at.printFormatted("HH:mm")}`));
        const labelOf = $.const(East.function([StringType], StringType, ($2, key) => context.requests.tryGet(key).match({
            some: (_$3, request) => request.label, none: (_$3) => key,
        })));
        // Bookings: not linked, then partly allocated.
        $.for(plan.bookings, ($2, booking, id) => {
            $2.match(booking.request, {
                some: ($3, key) => {
                    $3.if(East.equal(booking.allocations.size(), 0n), ($4) => {
                        $4(issues.pushLast({ kind: variant("unlinked", null), tone: variant("warning", null),
                            title: East.str`${labelOf(key)} · ${qty(booking.quantity, context.unit)}`, detail: East.str`${where(booking.lane, booking.at)} · no resource yet`,
                            booking: some(id), resource: none, flag: none, fix: some(variant("choose", null)) }));
                    });
                },
            });
        });
        $.for(plan.bookings, ($2, booking, id) => {
            $2.match(booking.request, {
                some: ($3, key) => {
                    const allocated = $3.let(0.0, FloatType);
                    $3.for(booking.allocations, ($4, allocation) => { $4.assign(allocated, allocated.add(allocation)); });
                    $3.if(East.greater(booking.allocations.size(), 0n).and(() => East.less(allocated, booking.quantity)), ($4) => {
                        $4(issues.pushLast({ kind: variant("unallocated", null), tone: variant("warning", null),
                            title: East.str`${labelOf(key)} · ${qty(booking.quantity, context.unit)}`,
                            detail: East.str`${qty(booking.quantity.subtract(allocated), context.unit)} unallocated · ${where(booking.lane, booking.at)}`,
                            booking: some(id), resource: none, flag: none, fix: some(variant("find", null)) }));
                    });
                },
            });
        });
        // The latest booking of a request on each resource: what its issues offer to move.
        const lastOf = $.const(East.function([StringType], OptionType(StringType), ($2, resource) => {
            const last = $2.let(none, OptionType(StringType));
            const lastAt = $2.let(day, DateTimeType);
            $2.for(plan.bookings, ($3, booking, id) => {
                $3.if(booking.request.hasTag("some").and(() => booking.allocations.has(resource)), ($4) => {
                    $4.if(last.hasTag("none").or(() => East.greaterEqual(booking.at, lastAt)), ($5) => {
                        $5.assign(last, some(id));
                        $5.assign(lastAt, booking.at);
                    });
                });
            });
            return last;
        }));
        const moveOf = $.const(East.function([StringType], OptionType(AllocationFixType), ($2, resource) => {
            const fix = $2.let(none, OptionType(AllocationFixType));
            $2.match(lastOf(resource), { some: ($3, id) => { $3.assign(fix, some(variant("move", id))); } });
            return fix;
        }));
        $.for(context.resources, ($2, resource, key) => {
            const load = $2.const(loads.get(key));
            $2.match(load.hold, {
                some: ($3, hold) => {
                    $3.match(nextOf(resource, day), {
                        some: ($4, job) => {
                            $4.if(East.greater(hold.to, job.start), ($5) => {
                                const length = $5.const(day.durationMilliseconds(hold.to).toFloat().divide(DAY_MS));
                                const into = $5.const(job.start.durationMilliseconds(hold.to).toFloat().divide(DAY_MS));
                                $5(issues.pushLast({ kind: variant("overlap", null), tone: variant("warning", null), title: resource.label,
                                    detail: East.str`${num(length)}-day hold to ${dayText(hold.to.addMilliseconds(-1n))} · runs ${num(into)} d into the job planned ${dayText(job.start)}`,
                                    booking: none, resource: some(key), flag: none, fix: moveOf(key) }));
                            });
                        },
                    });
                },
            });
        });
        $.for(context.resources, ($2, resource, key) => {
            const load = $2.const(loads.get(key));
            $2.if(East.greater(load.fill, resource.max), ($3) => {
                $3(issues.pushLast({ kind: variant("over", null), tone: variant("danger", null), title: resource.label,
                    detail: East.str`${loadText(load.fill, resource, context.unit)} · over max`, booking: none, resource: some(key), flag: none, fix: moveOf(key) }));
            });
        });
        $.for(context.resources, ($2, resource, key) => {
            const load = $2.const(loads.get(key));
            $2.if(context.rules.under.and(() => East.greater(load.fill, 0.0)).and(() => East.less(load.fill, resource.min))
                .and(() => East.lessEqual(load.fill, resource.max)), ($3) => {
                $3(issues.pushLast({ kind: variant("under", null), tone: variant("warning", null), title: resource.label,
                    detail: East.str`${loadText(load.fill, resource, context.unit)} · a warning, Save still works`,
                    booking: none, resource: some(key), flag: none, fix: moveOf(key) }));
            });
        });
        return issues;
    }) as unknown as ExprType<FunctionType<[DateTimeType, AllocationDayType<R>, ContextType], ArrayType<typeof AllocationIssueType>>>;
}

// ============================================================================
// Slots
// ============================================================================

/**
 * The plan day's lane slots: one per lane per `every`, in time then lane order.
 *
 * @typeParam R - The app's booking row type
 * @param row - The app's booking row type
 * @returns An East function `(day, plan, context) → Array<Slot>`
 *
 * @remarks
 * A booking is in the slot whose time it follows: from ten minutes before the
 * slot's time to ten minutes before the next one's, as a batch follows its
 * slot by a minute a booking. A slot holding a booking of a request is booked,
 * one holding only reservations reserved, an empty one free. A booking in a lane
 * the context does not have is in no slot.
 */
export function allocationSlots<R extends EastType>(row: R) {
    return East.function([DateTimeType, AllocationDayTypeFor(row), AllocationContextType], ArrayType(AllocationSlotType), ($, day, plan, context) => {
        const step = $.const(allocationMilliseconds);
        const every = $.const(step(context.every));
        $.if(East.lessEqual(every, 0n), ($2) => { $2.error("Allocation: `every` must be longer than no time"); });
        const count = $.const(East.value(BigInt(DAY_MS)).divide(every));
        const laneIndex = $.const(context.lanes.toDict(($2, lane) => lane.key, ($2, _lane, i) => i));
        // Each lane's slots, each its bookings' ids.
        const held = $.let(context.lanes.map((_$2) => East.Array.generate(count, ArrayType(StringType), (_$3) => East.value([], ArrayType(StringType)))));
        $.for(plan.bookings, ($2, booking, id) => {
            $2.match(laneIndex.tryGet(booking.lane), {
                some: ($3, lane) => {
                    const offset = $3.const(step(context.lanes.get(lane).offset));
                    const since = $3.const(day.durationMilliseconds(booking.at).subtract(offset).add(600_000n));
                    const index = $3.const(East.max(since, $3.const(0n, IntegerType)).divide(every).remainder(count));
                    $3(held.get(lane).get(index).pushLast(id));
                },
            });
        });
        const out = $.let([], ArrayType(AllocationSlotType));
        $.for(context.lanes, ($2, lane, li) => {
            const offset = $2.const(step(lane.offset));
            $2.for(held.get(li), ($3, ids, k) => {
                const sorted = $3.const(ids.sort(($4, id) => ({ at: plan.bookings.get(id).at, id })));
                const booked = $3.const(sorted.some(($4, id) => plan.bookings.get(id).request.hasTag("some")));
                $3(out.pushLast({
                    lane: lane.key, at: day.addMilliseconds(k.multiply(every).add(offset)),
                    status: booked.ifElse(
                        () => East.value(variant("booked", null), AllocationSlotType.fields.status),
                        () => East.greater(sorted.size(), 0n).ifElse(
                            () => East.value(variant("reserved", null), AllocationSlotType.fields.status),
                            () => East.value(variant("free", null), AllocationSlotType.fields.status))),
                    bookings: sorted,
                }));
            });
        });
        return out.sort(($2, slot) => ({ at: slot.at, lane: laneIndex.get(slot.lane) }));
    }) as unknown as ExprType<FunctionType<[DateTimeType, AllocationDayType<R>, ContextType], ArrayType<typeof AllocationSlotType>>>;
}
