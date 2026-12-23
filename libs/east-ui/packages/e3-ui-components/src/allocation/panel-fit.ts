/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the board asks a kind's fit (#2094, #2095): a list of
 * placements — so much of a booking, or of a request not yet booked, on a
 * resource at a time — and a verdict for each. A chooser of resources asks
 * every resource the booking is not on; one of landings, one resource at every
 * later bin; one of bookings, one resource for each of them.
 *
 * Where the resources keep stock the kind's function takes the list as it is
 * (`Allocation.Types.StockFitRequest`), and answers each by its index; a
 * placement it leaves out is not offered. Where they keep none it is today's
 * fit (`fit.ts`): a question a subject and a quantity, answered for every
 * resource at once.
 *
 * Both go through the shared fit (`shared/func/use-fit.ts`), so the board's
 * unsaved edits are asked with, answers are kept by what they were asked of,
 * one question is in flight at a time, and a failure says why. The board
 * judges nothing itself.
 *
 * @packageDocumentation
 */

import { useCallback, useMemo } from "react";
import {
    ArrayType, DateTimeType, FloatType, OptionType, StringType, StructType, none, printFor, some, variant, type EastType, type ValueTypeOf,
} from "@elaraai/east";
import { AllocationStockFitRequestTypeFor, AllocationStockFitResultType } from "@elaraai/e3-ui/internal";
import { optimiseKeyOf } from "../shared/func/optimise-diff.js";
import { useFit, useFitScope, type FitQuestions } from "../shared/func/use-fit.js";
import { PLAIN_FUNC_BINDING } from "../shared/func/use-func-call.js";
import { fitFailure, useAllocationFit, type AllocationFitAsked } from "./fit.js";
import type { AllocationDomain, AllocationValue, Context, Day, Fit, FitAsk } from "./model.js";

/** One placement: so much of a booking, or of a request, on a resource, landing or drawn at a time. */
export interface Placement {
    /** The booking whose allocation it is, by its key; `undefined` for a request not yet booked. */
    readonly booking: string | undefined;
    /** The request it books, or would. */
    readonly request: string | undefined;
    /** What a refusal calls it. */
    readonly label: string;
    readonly resource: string;
    readonly quantity: number;
    readonly at: Date;
    /** The resource the allocation leaves; `undefined` for one on none yet. */
    readonly from: string | undefined;
}

/** What a kind's fit says of a list of placements. */
export type FitReply =
    /** The answer has landed: a verdict for each placement, `undefined` for one that is not offered, and how the fits are ranked. */
    | { readonly state: "judged"; readonly verdicts: readonly (Fit | undefined)[]; readonly basis: string }
    | { readonly state: "pending" }
    /** No answer is coming, and why. */
    | { readonly state: "unavailable"; readonly why: string };

/** What one resource can take, as its fit answered: whether each booking of the day fits on it, whether each request does, and whether a free bin may be held on it for no request yet. */
export interface TakeVerdicts { readonly state: "judged"; readonly booking: (id: string) => Fit | undefined; readonly request: (key: string) => Fit | undefined; readonly reserve: Fit | undefined; readonly basis: string }

/** What one resource can take, asked once. `without` is a reservation on it that would be filled (A38), by its key: the day is asked about without it. */
export interface TakeFit {
    readonly ask: (resource: string, without?: string) => void;
    readonly reply: (resource: string, without?: string) => TakeVerdicts | Exclude<FitReply, { state: "judged" }>;
}

/** A kind's fit, as the board's parts ask it: ask in an effect, and read as they draw. A new one as an answer lands, so what reads it draws again. */
export interface KindFit {
    /** Asks about some placements, of the bookings as drafted: a new `ask` where they, or what the board reads, have changed. */
    readonly ask: (placements: readonly Placement[]) => void;
    /** What is known of them; none is asked by reading. */
    readonly reply: (placements: readonly Placement[]) => FitReply;
    /** What one resource can take; `undefined` where the resources keep stock, whose fit judges a placement at a time and holds nothing for no request. */
    readonly takes?: TakeFit | undefined;
    /** Why the last call failed, and what asks it again. */
    readonly error: string | undefined;
    readonly retry: () => void;
    /** How many of its questions have settled. */
    readonly settled: number;
}

/** What a question's id is made of: its placements, as text. */
const PlacementsType = ArrayType(StructType({
    booking: OptionType(StringType), request: OptionType(StringType), resource: StringType, quantity: FloatType, at: DateTimeType, from: OptionType(StringType),
}));
const printPlacements = printFor(PlacementsType);
const optional = (text: string | undefined) => text === undefined ? none : some(text);

/** A question's id, which its answer echoes: the placements it is about, but what a refusal calls each. */
const idOf = (placements: readonly Placement[]): string => printPlacements(placements.map(({ booking, request, resource, quantity, at, from }) =>
    ({ booking: optional(booking), request: optional(request), resource, quantity, at, from: optional(from) })));

type StockFitRequest = ValueTypeOf<AllocationStockFitRequestTypeOf>;
type AllocationStockFitRequestTypeOf = ReturnType<typeof AllocationStockFitRequestTypeFor<EastType>>;
type StockFitResult = ValueTypeOf<typeof AllocationStockFitResultType>;

/** What every stock question is asked in; a change of any asks again. */
interface Facts { readonly day: Date; readonly scope: StockFitRequest["scope"]; readonly drafts: object; readonly page: Context }

/** What a kind's fit is asked over. */
export interface KindFitArgs {
    readonly value: AllocationValue;
    readonly domain: AllocationDomain;
    /** The bookings' key type: what a question names a booking by. */
    readonly keyType: EastType;
    readonly day: Date;
    /** The bookings as drafted: every one the board read, or the plan day's where the resources keep no stock. */
    readonly plan: Day;
    readonly context: Context;
    readonly asked: AllocationFitAsked;
}

/** A kind's fit over resources that keep stock. */
function useStockFit({ value, keyType, day, plan, context, asked: { sessions, drafts } }: KindFitArgs): KindFit {
    const scope = useFitScope(value.slice.type === "some" ? value.slice.value : undefined);
    const facts = useMemo<Facts>(() => ({ day, scope, drafts, page: context }), [day, scope, drafts, context]);
    const keyOf = useMemo(() => optimiseKeyOf(keyType), [keyType]);
    const requestType = useMemo(() => AllocationStockFitRequestTypeFor({ key: keyType }), [keyType]);
    const { kind, flow } = value.booking, bound = value.fit.type === "some" ? value.fit.value : undefined;
    const questions = useMemo((): FitQuestions<readonly Placement[], Day, Facts, StockFitResult> => ({
        name: bound === undefined ? null : bound.name, binding: bound ?? PLAIN_FUNC_BINDING, sessions, requestType, resultType: AllocationStockFitResultType,
        key: idOf, answers: result => result.ask,
        request: (placements, within): StockFitRequest => ({
            ask: idOf(placements), day: within.day, kind: kind.key, flow, scope: within.scope,
            candidates: placements.map(({ booking, request, label, resource, quantity, at, from }) => ({
                booking: booking === undefined ? none : some(keyOf(booking)), request: optional(request), label, resource, quantity, at, from: optional(from),
            })) as StockFitRequest["candidates"],
        }),
        // A booking whose text no key of the bookings' type prints as is asked of no fit over them.
        complete: placements => placements.length > 0 && placements.every(({ booking }) => booking === undefined || keyOf(booking) !== undefined),
        further: () => undefined,
    }), [bound, sessions, requestType, kind.key, flow, keyOf]);
    const { answer, ask, error, retry, settled } = useFit(questions, plan, facts);
    const reply = useCallback((placements: readonly Placement[]): FitReply => {
        if (placements.length === 0) return { state: "judged", verdicts: [], basis: "" };
        const landed = answer(placements);
        if (landed !== undefined) return { state: "judged", verdicts: placements.map((_, i) => landed.fits.get(BigInt(i))), basis: landed.basis };
        return error === undefined ? { state: "pending" } : { state: "unavailable", why: error };
    }, [answer, error]);
    const askAbout = useCallback((placements: readonly Placement[]) => { if (placements.length > 0) ask(placements); }, [ask]);
    return useMemo(() => ({ ask: askAbout, reply, error, retry, settled }), [askAbout, reply, error, retry, settled]);
}

/** A placement as today's fit is asked it: its subject and its quantity, whatever the resource. */
const placeOf = ({ booking, request, quantity }: Placement): FitAsk =>
    variant("place", { subject: booking !== undefined ? variant("booking", booking) : variant("request", request ?? ""), quantity });

/** A kind's fit over resources that keep no stock: today's, a question a subject and a quantity. */
function useLoadFit({ value, domain, keyType, day, plan, context, asked }: KindFitArgs): KindFit {
    const { answer, refused, ask, error, retry, settled } = useAllocationFit(value, domain, keyType, day, plan, context, asked);
    // The day without a reservation, one a reservation for these drafts: what is asked of it is kept by it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const derived = useMemo(() => new Map<string, Day>(), [domain, plan]);
    const dayWithout = useCallback((reservation: string | undefined): Day | undefined => {
        if (reservation === undefined) return undefined;
        let of = derived.get(reservation);
        if (of === undefined) { of = domain.copyDay(plan); of.bookings.delete(reservation); derived.set(reservation, of); }
        return of;
    }, [derived, domain, plan]);
    const askAbout = useCallback((placements: readonly Placement[]) => { for (const placement of placements) ask(placeOf(placement)); }, [ask]);
    const reply = useCallback((placements: readonly Placement[]): FitReply => {
        const verdicts: (Fit | undefined)[] = [];
        let basis = "";
        for (const placement of placements) {
            const asks = placeOf(placement), landed = answer(asks);
            if (landed === undefined) {
                const why = fitFailure({ error, refused }, asks);
                return why === undefined ? { state: "pending" } : { state: "unavailable", why };
            }
            verdicts.push(landed.resources.get(placement.resource));
            basis = landed.basis;
        }
        return { state: "judged", verdicts, basis };
    }, [answer, refused, error]);
    const takes = useMemo((): TakeFit => {
        const takeOf = (resource: string): FitAsk => variant("take", { resource });
        return {
            ask: (resource, without) => ask(takeOf(resource), dayWithout(without)),
            reply: (resource, without) => {
                const asks = takeOf(resource), of = dayWithout(without), landed = answer(asks, of), why = landed === undefined ? fitFailure({ error, refused }, asks, of) : undefined;
                if (landed === undefined) return why === undefined ? { state: "pending" } : { state: "unavailable", why };
                return { state: "judged", booking: id => landed.bookings.get(id), request: key => landed.requests.get(key), reserve: landed.reserve.type === "some" ? landed.reserve.value : undefined, basis: landed.basis };
            },
        };
    }, [ask, answer, refused, error, dayWithout]);
    return useMemo(() => ({ ask: askAbout, reply, takes, error, retry, settled }), [askAbout, reply, takes, error, retry, settled]);
}

/**
 * A kind's fit (see the module docs). Both forms are held, and the one its resources call for is asked: a kind's resources
 * keep stock or they do not, for the board's life, and the other form asks nothing.
 *
 * @param args - The kind, its bookings as drafted, and the board's sessions
 * @returns The fit
 */
export function useKindFit(args: KindFitArgs): KindFit {
    const stock = useStockFit(args), load = useLoadFit(args);
    return args.value.stocks.type === "some" ? stock : load;
}
