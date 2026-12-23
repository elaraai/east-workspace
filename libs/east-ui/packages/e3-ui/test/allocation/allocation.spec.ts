/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Allocation's tag (#1371, `Builder Interfaces Spec.md` §6.1, §2): what it
 * refuses at build, each removed prop naming the form that replaces it (B4),
 * and the examples, compiled. A payload's build reads the app's records — the
 * booking kind's session, the lanes and the resources from their accessors — so
 * what a payload holds is checked on e3 itself, in e3-ui-components; here,
 * what is refused before anything is read, and the board's words and bands as
 * the tag resolves them.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, DateTimeType, DictType, East, FloatType, IntegerType, OptionType, SetType, StringType, StructType, VariantType, none, printType, some, variant,
    type ValueTypeOf,
} from "@elaraai/east";
import { Assert, TestImpl, describeEast } from "@elaraai/east-node-std";
import * as EastUI from "@elaraai/east-ui";
import { Slice, TimeStepType } from "@elaraai/east-ui";
import e3 from "@elaraai/e3";
import { Allocation, Data, Schedule } from "@elaraai/e3-ui";
import {
    AllocationPayloadType, Func, FuncBindingType, Record, allocationBands, allocationEdits, allocationFitBinding, allocationLabels, createAllocationPayload,
    type AllocationProps,
} from "@elaraai/e3-ui/internal";
import { refusingPlatform } from "../refusing-platform.js";
import { Bay, Delivery, Kiln, KilnBooking } from "./kiln-yard.js";
import * as ex from "./allocation.examples.js";

describeEast("Allocation — inline bound examples", test => {
    Assert.examples(test, {
        allocationMinimal: ex.allocationMinimal, allocationViews: ex.allocationViews, allocationKilnYard: ex.allocationKilnYard, allocationTable: ex.allocationTable, allocationLabels: ex.allocationLabels, allocationWording: ex.allocationWording,
        allocationPublished: ex.allocationPublished, allocationWeekly: ex.allocationWeekly, allocationNoPublish: ex.allocationNoPublish, allocationSplit: ex.allocationSplit,
        allocationWindowed: ex.allocationWindowed, allocationMobile: ex.allocationMobile, allocationCustomBooking: ex.allocationCustomBooking,
        allocationFitRule: ex.allocationFitRule, allocationConflicts: ex.allocationConflicts, allocationDeliveries: ex.allocationDeliveries,
        allocationNoSearchRecords: ex.allocationNoSearchRecords, allocationPanels: ex.allocationPanels, allocationWindows: ex.allocationWindows, allocationHalfDays: ex.allocationHalfDays,
    });
}, { platformFns: TestImpl });

/** The props over the kiln yard's records, its bookings' row type theirs. */
type Props = AllocationProps<typeof KilnBooking>;

/** What the props over the kiln yard's records hold before a test changes them: the bookings, the bays, the kilns, the loads and the fit. */
interface Base {
    /** The props. */
    readonly props: Props;
    /** The bookings, bound with their patch door. */
    readonly bookings: unknown;
    /** The kilns, bound. */
    readonly yard: unknown;
}

/**
 * Builds a payload's East function over the kiln yard's records, the props the
 * test gives beside or in place of the base's — refused, if it is, as it is built.
 */
function payload(change: (base: Base) => Partial<Props> | Readonly<Record<string, unknown>> = () => ({})): void {
    East.function([], AllocationPayloadType, ($) => {
        const bookings = $.let(Record.bind(ex.kilnBookings));
        const loads = $.let(Data.bind(ex.requests));
        const yard = $.let(Data.bind(ex.kilns));
        const bays = $.let(Data.bind(ex.yardBays));
        const fit = $.let(Func.bind(ex.yardFit));
        const props: Props = {
            fit,
            events: { booking: Schedule.events(bookings, {
                name: "Booking", icon: "box", at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
            }) },
            resources: {
                bays: Schedule.resources(bays.read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }),
                kilns: Schedule.resources(yard.read(), { name: "Kilns", icon: "fire", label: k => k.name, min: k => k.min, max: k => k.max }),
            },
            requests: Allocation.requests(loads.read(), { label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays) }),
        };
        return createAllocationPayload({ ...props, ...change({ props, bookings, yard }) } as Props);
    });
}

/** The kilns' kind, its accessors as given. */
const kilnsKind = (base: Base, config: object) =>
    Schedule.resources((base.yard as { read: () => never }).read(), { name: "Kilns", icon: "fire", label: (k: { name: unknown }) => k.name, ...config } as never);

test("Allocation is one tag; BuilderFrame, Builder and View are not part of its developer API, and east-ui has no Allocation", () => {
    assert.equal("Builder" in Allocation, false); assert.equal("View" in Allocation, false);
    assert.equal("Allocation" in EastUI, false);
    assert.doesNotThrow(() => payload());
});

describe("the props §2 removed, each refused naming its replacement (B4)", () => {
    test("`days` and `window`: the app's bookings, its days, and the booking kind's source of the slice", () => {
        assert.throws(() => payload(() => ({ days: {} })),
            /Allocation: `days` is gone — the Allocation writes the app's own bookings, events=\{\{ booking: Schedule\.events\(.*periods=\{Schedule\.periods\(.*every: "day"/);
        assert.throws(() => payload(() => ({ window: {} })),
            /Allocation: `window` is gone — the Allocation reads a day's bookings through the booking kind's source of its slice, an interval index from `at` to `at`/);
    });

    test("`events` as Allocation.events: the bookings are a Schedule.events kind, and what the board books from is `requests`", () => {
        assert.throws(() => (Allocation.events as () => never)(),
            /Allocation\.events is gone — what the board books from is requests=\{Allocation\.requests\(rows, \{ label, quantity, hold, … \}\)\}, and its `events` are its bookings/);
        assert.throws(() => payload(() => ({ events: East.value([], ArrayType(StringType)) as never })),
            /Allocation: `events` holds the bookings, one Schedule\.events kind — events=\{\{ booking: Schedule\.events\(.*\}\) \}\}; what the board books from is requests=\{Allocation\.requests/);
    });

    test("`lanes` and `resources` as values: the lanes' and the resources' Schedule.resources kinds", () => {
        assert.throws(() => payload(() => ({ lanes: [] })), /Allocation: `lanes` moves to `resources`: resources=\{\{ <lanes>: Schedule\.resources\(.*offset/);
        assert.throws(() => payload(() => ({ resources: East.value([], ArrayType(Allocation.Types.Resource)) as never })),
            /Allocation: `resources` holds Schedule\.resources kinds by slot — the lanes' \(the booking kind's `resource\.of`\) and the resources' \(its `allocations\.of`\).* — Allocation\.resources values are gone/);
        assert.throws(() => (Allocation.lanes as () => never)(), /Allocation\.lanes is gone — the lanes are a Schedule\.resources kind under the slot the booking kind's `resource` names/);
        assert.throws(() => (Allocation.resources as () => never)(), /Allocation\.resources is gone — the resources are a Schedule\.resources kind under the slot the booking kind's `allocations` name/);
    });

    test("`publish` and `quantity`: the app's days, and the quantity role's unit", () => {
        assert.throws(() => payload(() => ({ publish: false })), /Allocation: `publish` is gone — Publish is the app's own days, periods=\{Schedule\.periods\(.*leave `periods` out for no Publish/);
        assert.throws(() => payload(() => ({ quantity: { unit: "m³" } })), /Allocation: `quantity` is gone — the unit is the booking kind's `quantity` role's: .*quantity: \{ field, unit: "m³" \}/);
    });

    test("`inspector={{ bin }}`: the booking kind's own inspector", () => {
        assert.throws(() => payload(() => ({ inspector: { bin: undefined } })),
            /Allocation: `inspector` is true or false — a booking's own form is the booking kind's `inspector` \(Schedule\.events\(record, \{ …, inspector \}\)\)/);
        assert.doesNotThrow(() => payload(() => ({ inspector: true })));
    });

    test("`labels.event` and the Events tab: `labels.request` and the Requests tab", () => {
        assert.throws(() => payload(() => ({ labels: { event: "Load" } as never })), /Allocation: `labels\.event` is gone — the board's noun for what it books is `labels\.request`, "Request" by default/);
        assert.throws(() => (Allocation.library.events as () => never)(), /Allocation\.library\.events is gone — the Requests tab is Allocation\.library\.requests\(\)/);
        assert.doesNotThrow(() => payload(() => ({ labels: { request: "Load" }, library: [Allocation.library.requests(), Allocation.library.resources()] })));
    });

    test("`arrivals`, Allocation.arrivals and the Arrivals tab (#2090): `requests`, Allocation.requests and the Requests tab", () => {
        assert.throws(() => payload(() => ({ arrivals: [] })),
            /Allocation: `arrivals` is `requests` now — what the board books from: requests=\{Allocation\.requests\(rows, \{ label, quantity, hold, … \}\)\}/);
        assert.throws(() => (Allocation.arrivals as () => never)(), /Allocation\.arrivals is Allocation\.requests now — Allocation\.requests\(rows, \{ label, quantity, hold, … \}\)/);
        assert.throws(() => (Allocation.library.arrivals as () => never)(), /Allocation\.library\.arrivals is Allocation\.library\.requests now/);
    });

    test("`labels.arrival` and `labels.bin` (#2090): `labels.request` and `labels.booking`", () => {
        assert.throws(() => payload(() => ({ labels: { arrival: "Load" } as never })), /Allocation: `labels\.arrival` is `labels\.request` now/);
        assert.throws(() => payload(() => ({ labels: { bin: "Charge" } as never })), /Allocation: `labels\.bin` is `labels\.booking` now/);
    });
});

describe("the board's settings", () => {
    test("`autosave` says where Autosave begins: left out, a literal, or an expression data drives — a Boolean, and nothing else", () => {
        assert.doesNotThrow(() => payload(() => ({ autosave: true })));
        assert.doesNotThrow(() => payload(() => ({ autosave: East.value(1n).greater(0n) })));
        assert.throws(() => payload(() => ({ autosave: "on" } as never)));
        assert.throws(() => payload(() => ({ autosave: East.value(1n) } as never)));
    });

    test("`searchRecords` says whether the toolbar holds Search Records: left out, a literal, or an expression data drives — a Boolean, and nothing else (#1885)", () => {
        assert.doesNotThrow(() => payload(() => ({ searchRecords: false })));
        assert.doesNotThrow(() => payload(() => ({ searchRecords: East.value(1n).greater(0n) })));
        assert.throws(() => payload(() => ({ searchRecords: "off" } as never)));
        assert.throws(() => payload(() => ({ searchRecords: East.value(1n) } as never)));
    });
});

describe("the bookings, the lanes and the resources", () => {
    test("`events` holds one kind, the bookings", () => {
        assert.throws(() => payload((base) => ({ events: { booking: base.props.events.booking!, other: base.props.events.booking! } })),
            /Allocation: `events` holds one kind, the bookings — and it holds 2 \(booking, other\)/);
        assert.throws(() => payload(() => ({ events: {} })), /Allocation: `events` holds the bookings — events=\{\{ booking: Schedule\.events/);
    });

    test("`resources` holds the lanes' kind and the resources' kind, each read whole and keyed by String", () => {
        assert.throws(() => payload((base) => ({ resources: { ...base.props.resources, presses: base.props.resources.bays! } })),
            /Allocation: `resources` holds the lanes' kind \(`bays`, the slot events\.booking's resource names\) and the resources' kind \(`kilns`, the slot its allocations name\) — and it holds `presses`/);
        assert.throws(() => payload((base) => ({ resources: { bays: base.props.resources.bays! } })),
            /Allocation: events\.booking's allocations name the slot "kilns", and `resources` has no slot of that name \(bays\)/);
        assert.throws(() => payload((base) => ({ resources: { kilns: base.props.resources.kilns! } })),
            /Allocation: events\.booking's resource names the slot "bays", and `resources` has no slot of that name \(kilns\)/);
        assert.throws(() => payload((base) => ({ resources: { ...base.props.resources,
            kilns: Schedule.resources(Data.bindPaged(ex.kilns), { name: "Kilns", icon: "fire", label: k => k.name, min: k => k.min, max: k => k.max }) } })),
        /Allocation: resources\.kilns is read whole — fits, checks and totals read every one — so give the rows as a Dict/);
        const numbered = e3.record("allocation_spec_numbered_kilns", DictType(IntegerType, Kiln), { initial: new Map() });
        assert.throws(() => payload((base) => ({ resources: { ...base.props.resources,
            kilns: Schedule.resources(Data.bind(numbered).read(), { name: "Kilns", icon: "fire", label: k => k.name, min: k => k.min, max: k => k.max }) } })),
        /Allocation: events\.booking's allocations hold String keys of resources\.kilns, which is keyed by \.Integer — key the resources by String/);
        assert.throws(() => payload((base) => ({ resources: { ...base.props.resources,
            bays: Schedule.resources(Data.bindPaged(ex.yardBays), { name: "Bays", icon: "warehouse", label: b => b.name }) } })),
        /Allocation: resources\.bays is read whole — the board draws every lane, and slots and checks read every one — so give the rows as a Dict/);
    });

    test("a resources kind with no `min` or `max` accessor is refused", () => {
        const refusal = /Allocation: resources\.kilns gives each resource's `min` and `max` — Schedule\.resources\(kilns\.read\(\), \{ …, min: \(k\) => k\.min, max: \(k\) => k\.max \}\)/;
        assert.throws(() => payload((base) => ({ resources: { ...base.props.resources, kilns: kilnsKind(base, { max: (k: { max: unknown }) => k.max }) } })), refusal);
        assert.throws(() => payload((base) => ({ resources: { ...base.props.resources, kilns: kilnsKind(base, { min: (k: { min: unknown }) => k.min }) } })), refusal);
    });

    test("a booking kind that is no Allocation kind is refused: no lane, no allocations, or a role it lacks, as its build names it", () => {
        const kind = (base: Base, config: object) => ({ events: { booking: Schedule.events(base.bookings as never, {
            name: "Booking", icon: "box", at: "at", request: "load", quantity: { field: "m3" }, hold: "dryFor", ...config,
        } as never) } });
        assert.throws(() => payload((base) => kind(base, { allocations: { field: "kilns", of: "kilns" } })),
            /Allocation: events\.booking books each booking into one lane — give it a `resource`, a String field naming a key of the lanes' kind/);
        assert.throws(() => payload((base) => kind(base, { resource: { field: "bay", of: "bays" } })),
            /Allocation: events\.booking allocates each booking to resources — give it `allocations`, a Dict of String to Float field and the resources' slot/);
        assert.throws(() => payload((base) => kind(base, { resource: { field: "bay", of: "bays" }, allocations: { field: "kilns", of: "kilns" }, request: undefined })),
            /Schedule\.events: "Booking": the Allocation books a booking's `request` — give it/);
    });

    test("a booking kind with a start and an end, and requests with no `hold`, are refused of a board with no `panels`", () => {
        const spans = e3.record("allocation_spec_span_bookings", DictType(StringType, StructType({ ...KilnBooking.fields, until: DateTimeType })), {
            initial: new Map(),
            mutations: (mutation) => ({
                patch: mutation.patch(),
            }),
        });
        assert.throws(() => payload(() => ({ events: { booking: Schedule.events(Record.bind(spans), {
            name: "Booking", icon: "box", start: "at", end: "until", resource: { field: "bay", of: "bays" }, request: "load",
            quantity: { field: "m3" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor",
        }) } })), { message: "Schedule.events: \"Booking\": the Allocation's bookings are an instant kind: give `at` in place of `start` and `end`" });
        assert.throws(() => payload(() => ({ requests: Allocation.requests(Data.bind(ex.requests).read(), { label: l => l.code, quantity: l => l.m3 }) })),
            { message: "Allocation.requests: `hold` is an accessor, (row, key) => …, which the board reads of every request — give it" });
    });

    test("a booking kind whose lane field names a kind per case, or whose slots the slice would name twice, is refused", () => {
        // A lane field with a case per kind: the board books each booking into one lane of one kind.
        const Cased = StructType({
            bay: VariantType({ north: StringType, south: StringType }), at: DateTimeType, load: OptionType(StringType), m3: FloatType,
            kilns: DictType(StringType, FloatType), dryFor: TimeStepType,
        });
        const cased = e3.record("allocation_spec_cased_bookings", DictType(StringType, Cased), {
            initial: new Map(),
            mutations: (mutation) => ({
                patch: mutation.patch(),
            }),
        });
        assert.throws(() => payload((base) => ({
            events: { booking: Schedule.events(Record.bind(cased), {
                name: "Booking", icon: "box", at: "at", resource: { field: "bay", of: { north: "bays", south: "yards" } }, request: "load",
                quantity: { field: "m3" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor",
            }) },
            resources: { ...base.props.resources, yards: base.props.resources.bays! },
        })), /Allocation: events\.booking books each booking into one lane — its `resource` is a String field naming a key of the lanes' kind, and this one names a kind per case \(bays, yards\)/);
        // The slice names a source after the bookings' slot, the lanes', the resources' and the requests, each once.
        const twice = /Allocation: the slice names a source after the bookings' slot \("(requests|bays)"\), the lanes' \("bays"\), the resources' \("kilns"\) and the requests/;
        assert.throws(() => payload((base) => ({ events: { requests: base.props.events.booking! } })), twice);
        assert.throws(() => payload((base) => ({ events: { bays: base.props.events.booking! } })), twice);
    });

    test("`requests` is Allocation.requests over the app's rows", () => {
        assert.throws(() => payload(() => ({ requests: East.value([], ArrayType(Allocation.Types.Request)) as never })),
            /Allocation: `requests` is Allocation\.requests\(rows, \{ label, quantity, hold, … \}\) over the app's rows — every request the day may book/);
        assert.throws(() => payload(() => ({ requests: undefined as never })), /Allocation: `requests` is Allocation\.requests/);
    });

    test("a request's `values` builds the booking kind's own fields, the ones no role maps, or it is refused naming both", () => {
        const loads = () => Data.bind(ex.requests).read();
        assert.doesNotThrow(() => payload(() => ({ requests: Allocation.requests(loads(), { label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays),
            values: l => ({ specBooked: l.spec, specMeasured: l.spec, gradeBooked: l.grade, gradeMeasured: l.grade, instruction: l.instruction }) }) })));
        assert.throws(() => payload(() => ({ requests: Allocation.requests(loads(), { label: l => l.code, quantity: l => l.m3, hold: l => variant("days", l.dryingDays),
            values: l => ({ specBooked: l.spec }) }) })),
        /Allocation\.requests: `values` returns a new booking's own fields, the booking kind's fields no role maps — \.Struct \[.*gradeBooked.*\] — and this one returns/);
    });
});

describe("the fit, asked the question and the scope, and the check, over the bookings' row type", () => {
    test("`fit` is Func.bind of an e3.function from FitRequest to FitResult, refused naming what it asks or answers (#1624)", () => {
        // The yard's fit lists the bookings it reads in `drafts`: the board passes them, and takes the handle.
        assert.doesNotThrow(() => payload(() => ({ fit: Func.bind(ex.yardFit) })));
        assert.doesNotThrow(() => payload(() => ({ fit: Func.bind(ex.bulkFit) })));
        // One that asks for the day itself, as a request once carried it: refused, naming what it asks.
        const AsksDay = StructType({ day: DateTimeType, plan: Allocation.Types.Day(KilnBooking), ask: Allocation.Types.FitAsk() });
        const nothing = { resources: new Map(), bookings: new Map(), requests: new Map(), reserve: none, basis: "none" };
        const asksDay = e3.function("allocation_spec_asks_day", East.function([AsksDay], Allocation.Types.FitResult(), (_$, req) => ({ ask: req.ask, ...nothing })));
        assert.throws(() => payload(() => ({ fit: Func.bind(asksDay) as never })), {
            message: `Allocation: \`fit\` asks ${printType(AsksDay)}, not Allocation.Types.FitRequest() — ` +
                "a request carries the question and the page's scope, and no row: the function reads what it needs from the workspace",
        });
        const answersText = e3.function("allocation_spec_answers_text", East.function([Allocation.Types.FitRequest()], StringType, () => "nowhere"));
        assert.throws(() => payload(() => ({ fit: Func.bind(answersText) as never })), {
            message: "Allocation: `fit` answers .String, not Allocation.Types.FitResult() — a verdict for each resource, booking or request the function considered",
        });
        const notBound = {
            message: "Allocation: `fit` is Func.bind of the app's e3.function from Allocation.Types.FitRequest() to Allocation.Types.FitResult() — " +
                "the question and the page's scope in, a verdict for each resource, booking or request the function considered out",
        };
        assert.throws(() => payload(() => ({ fit: East.value("yard_fit") as never })), notBound);
        assert.throws(() => payload(() => ({ fit: undefined as never })), notBound);
    });

    test("ruling 12 — over bookings keyed by number, `fit` is Func.bind of a function from FitRequest({ key }) to FitResult({ key }), the bookings' key type; one that names its bookings by text is refused, naming the key type", () => {
        const numbered = e3.record("allocation_spec_numbered_bookings", DictType(IntegerType, KilnBooking), { initial: new Map(), mutations: (mutation) => ({ patch: mutation.patch() }) });
        const ByNumber = { key: IntegerType };
        const nothing = { resources: new Map(), bookings: new Map(), requests: new Map(), reserve: none, basis: "none" };
        /** The yard's board over the numbered bookings, the fit the one given. */
        const over = (def: unknown) => payload(() => ({ fit: Func.bind(def as never), events: { booking: Schedule.events(Record.bind(numbered), {
            name: "Booking", icon: "box", at: "at", resource: { field: "bay", of: "bays" }, request: "load",
            quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
        }) } } as never));
        const byNumber = e3.function("allocation_spec_fit_by_number",
            East.function([Allocation.Types.FitRequest(ByNumber)], Allocation.Types.FitResult(ByNumber), (_$, req) => ({ ask: req.ask, ...nothing })));
        assert.doesNotThrow(() => over(byNumber));
        // The yard's fit names its bookings by text: over bookings keyed by number, refused, naming the form and the bookings' key type.
        assert.throws(() => over(ex.yardFit), {
            message: `Allocation: \`fit\` asks ${printType(Allocation.Types.FitRequest())}, not Allocation.Types.FitRequest({ key: K }), K the bookings' key type .Integer — ` +
                "a request carries the question and the page's scope, and no row: the function reads what it needs from the workspace",
        });
        // Asked by number, answering by text: the same.
        const answersText = e3.function("allocation_spec_fit_answers_by_text", East.function([Allocation.Types.FitRequest(ByNumber)], Allocation.Types.FitResult(),
            () => ({ ask: variant("take", { resource: "K-101" }), ...nothing })));
        assert.throws(() => over(answersText), {
            message: `Allocation: \`fit\` answers ${printType(Allocation.Types.FitResult())}, not Allocation.Types.FitResult({ key: K }), K the bookings' key type .Integer — ` +
                "a verdict for each resource, booking or request the function considered",
        });
    });

    test("a `fit` that reads a record the board edits lists it in `drafts`: one that does not fails the page as it is evaluated, naming the record (#1624, rule 4)", () => {
        /** The fit's binding as the tag holds it, evaluated: over the bookings, and the days where the board publishes. */
        const evaluated = (def: unknown, withPeriods: boolean): ValueTypeOf<typeof FuncBindingType> =>
            East.compile(East.function([], FuncBindingType, ($) => {
                const bookings = $.let(Record.bind(ex.kilnBookings));
                const days = $.let(Record.bind(ex.yardDays));
                const fit = $.let(Func.bind(def as never));
                const kind = Schedule.events(bookings, {
                    name: "Booking", icon: "box", at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                    quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor", kind: "spec",
                });
                const periods = withPeriods ? Schedule.periods(days, { every: "day", status: { field: "state", draft: "draft", published: "issued" } }) : undefined;
                return allocationFitBinding(fit, StringType, allocationEdits(kind as never, periods));
            }), refusingPlatform)();
        // The yard's fit reads the bookings, by their index and by key, and lists them: its binding names both.
        const held = evaluated(ex.yardFit, true);
        assert.deepEqual([held.name, held.drafts, held.reads.includes("kiln_bookings")], ["yard_fit", ["kiln_bookings"], true]);
        const answer = { ask: variant("take", { resource: "K-101" }), resources: new Map(), bookings: new Map(), requests: new Map(), reserve: none, basis: "none" };
        // One that reads the bookings and lists no draft would answer around the planner's unsaved bookings.
        const undrafted = e3.function("allocation_spec_fit_undrafted", { inputs: [ex.kilnBookings], args: [Allocation.Types.FitRequest()], output: Allocation.Types.FitResult() }, () => answer);
        assert.throws(() => evaluated(undrafted, false), (error: Error) => error.message.includes(
            "Allocation: `fit` is the function 'allocation_spec_fit_undrafted', which reads the record 'kiln_bookings' that the Allocation edits " +
            "and does not list it in `drafts` — it would answer around edits it cannot see: list it, drafts: [kiln_bookings], beside the function's inputs"));
        // By an index of it, the same.
        const byIndex = e3.function("allocation_spec_fit_by_index", {
            inputs: [e3.index(ex.kilnBookings.indexes.kiln_bookings_by_time)], args: [Allocation.Types.FitRequest()], output: Allocation.Types.FitResult(),
        }, () => answer);
        assert.throws(() => evaluated(byIndex, false), (error: Error) => error.message.includes("which reads the record 'kiln_bookings' that the Allocation edits"));
        // A fit over another record of bookings reads none the board edits: it answers of bookings the board does not show, and nothing refuses that here.
        assert.doesNotThrow(() => evaluated(ex.yardHistoryFit, true));
        // The days are the board's to edit where it publishes: a function that reads them lists them.
        const readsDays = e3.function("allocation_spec_fit_reads_days", { inputs: [ex.yardDays], args: [Allocation.Types.FitRequest()], output: Allocation.Types.FitResult() }, () => answer);
        assert.throws(() => evaluated(readsDays, true), (error: Error) => error.message.includes("which reads the record 'yard_days' that the Allocation edits"));
        assert.doesNotThrow(() => evaluated(readsDays, false));
        // One that reads no record the board edits lists none: the kilns and the loads are not the board's to edit.
        const readsKilns = e3.function("allocation_spec_fit_reads_kilns", { inputs: [ex.kilns, ex.requests], args: [Allocation.Types.FitRequest()], output: Allocation.Types.FitResult() }, () => answer);
        assert.doesNotThrow(() => evaluated(readsKilns, true));
    });

    test("`check` is an East function from CheckContext(R) to Array<Issue>", () => {
        const fine = East.function([Allocation.Types.CheckContext(KilnBooking)], ArrayType(Allocation.Types.Issue), () => []);
        assert.doesNotThrow(() => payload(() => ({ check: fine })));
        const otherRow = East.function([Allocation.Types.CheckContext(IntegerType)], ArrayType(Allocation.Types.Issue), () => []);
        assert.throws(() => payload(() => ({ check: otherRow as never })), /Allocation: `check` is an East function from Allocation\.Types\.CheckContext\(\.Struct \[.*\]\) to Array<Allocation\.Types\.Issue>/);
        assert.throws(() => payload(() => ({ check: East.function([StringType], ArrayType(Allocation.Types.Issue), () => []) as never })), /Allocation: `check` is an East function from Allocation\.Types\.CheckContext/);
    });
});

describe("the narrowing, the library and the columns", () => {
    const bookingSource = () => Data.bindPaged(ex.kilnBookings, { indexes: ["kiln_bookings_by_time"] });
    const baySource = () => Data.bindPaged(ex.yardBays, { indexes: ["yard_bays_by_area"] });
    const kilnSource = () => Data.bindPaged(ex.kilns, { indexes: ["kilns_by_group"] });
    const loadSource = () => Data.bindPaged(ex.requests, { indexes: ["requests_by_spec"] });
    /** The booking kind given `entries`, read by key beside its source of the slice. */
    const withEntries = (base: Base) => ({ booking: Schedule.events(base.bookings as never, {
        name: "Booking", icon: "box", entries: Data.bindPaged(ex.kilnBookings), at: "at", resource: { field: "bay", of: "bays" }, request: "load",
        quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor",
    } as never) });

    test("`slice` is Slice.bindRecords, a source named after the booking kind's slot, the lanes', the resources', `requests` and `reference`", () => {
        assert.throws(() => payload(() => ({ slice: { slice: Slice.bind("spec.local", [{ name: "B-1" }], { fields: { name: { label: "Name" } } }) } as never })),
            /Allocation: `slice` is Slice\.bindRecords\(key, \{ booking, bays, kilns, requests, reference \}\) — name each source after what it narrows/);
        assert.throws(() => payload(() => ({ slice: { slice: Slice.bindRecords("spec.lanes", { lanes: { source: baySource() } }) } })),
            /Allocation: `slice` narrows its bookings \(booking\), its lanes \(bays\), its resources \(kilns\), its requests and the reference record its check reads — its source 'lanes' is none of them; name the sources `booking`, `bays`, `kilns`, `requests` and `reference`/);
        // The bookings' source reads them through their interval index; without `entries` beside it, a booking is never read by its key.
        assert.throws(() => payload(() => ({ slice: { slice: Slice.bindRecords("spec.booking", { booking: { source: bookingSource(), range: "at" } }) } })),
            /the builder's source "booking" reads only its narrowing — and one event, the inspector's or its editing's, is read by its key: give `entries` beside it/);
        // Each source alone, and every one together: the bookings' source beside the kind's `entries`.
        for (const sources of [{ bays: { source: baySource() } }, { kilns: { source: kilnSource() } }, { requests: { source: loadSource() } },
            { booking: { source: bookingSource(), range: "at" } },
            { booking: { source: bookingSource(), range: "at" }, bays: { source: baySource() }, kilns: { source: kilnSource() }, requests: { source: loadSource() } }]) {
            assert.doesNotThrow(() => payload((base) => ({ ...("booking" in sources ? { events: withEntries(base) } : {}),
                slice: { slice: Slice.bindRecords("spec.yard", sources as never) } })), Object.keys(sources).join(", "));
        }
    });

    test("#1696 — the bookings' source over bookings keyed by a struct — a composite's key is a variant — builds as one keyed by String does: the slice refuses no key type", () => {
        const Key = StructType({ bay: StringType, seq: IntegerType });
        const placed = e3.record("allocation_spec_placed_bookings", DictType(Key, KilnBooking), {
            initial: new Map(),
            indexes: (index) => ({ allocation_spec_placed_bookings_by_time: index.interval({ from: "at", to: "at" }) }),
            mutations: (mutation) => ({ patch: mutation.patch() }),
        });
        // The fit asked and answered at the bookings' key type (ruling 12 of #1709).
        const byPlace = e3.function("allocation_spec_fit_by_place", East.function([Allocation.Types.FitRequest({ key: Key })], Allocation.Types.FitResult({ key: Key }),
            (_$, req) => ({ ask: req.ask, resources: new Map(), bookings: new Map(), requests: new Map(), reserve: none, basis: "none" })));
        assert.doesNotThrow(() => payload(() => ({
            fit: Func.bind(byPlace),
            events: { booking: Schedule.events(Record.bind(placed), {
                name: "Booking", icon: "box", entries: Data.bindPaged(placed), at: "at", resource: { field: "bay", of: "bays" }, request: "load",
                quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor",
                // A struct's key is made by the app's own rule (ruling 10 of #1709).
                newKey: East.function([SetType(Key)], Key, (_$, taken) => ({ bay: "new", seq: taken.size() })),
            }) },
            slice: { slice: Slice.bindRecords("spec.placed", { booking: { source: Data.bindPaged(placed, { indexes: ["allocation_spec_placed_bookings_by_time"] }), range: "at" } }) },
        } as never)));
    });

    test("#1696 — the lanes' source over bays keyed by a struct is refused by the Allocation, whose bookings name a lane by a String key — never by the slice", () => {
        const placed = e3.record("allocation_spec_placed_bays", DictType(StructType({ area: StringType, row: IntegerType }), Bay), {
            initial: new Map(),
            indexes: (index) => ({ allocation_spec_placed_bays_by_area: index.on(["area"]) }),
        });
        assert.throws(() => payload((base) => ({
            resources: { ...base.props.resources, bays: Schedule.resources(Data.bind(placed).read(), { name: "Bays", icon: "warehouse", label: b => b.name, offset: b => b.offset }) },
            slice: { slice: Slice.bindRecords("spec.placed.bays", { bays: { source: Data.bindPaged(placed, { indexes: ["allocation_spec_placed_bays_by_area"] }) } }) },
        })), /Allocation: events\.booking's resource field holds String keys of resources\.bays, which is keyed by \.Struct .* — key the resources by String/);
    });

    test("a library tab listed twice is refused, and so is a column key", () => {
        assert.throws(() => payload(() => ({ library: [Allocation.library.requests(), Allocation.library.requests()] })), /Allocation: duplicate library tab requests/);
        assert.throws(() => payload(() => ({ columns: [
            { key: "spec", label: "Spec", text: (b: { specBooked: never }) => b.specBooked }, { key: "spec", label: "Again", text: (b: { specMeasured: never }) => b.specMeasured },
        ] as never })), /Allocation: duplicate column spec/);
        assert.doesNotThrow(() => payload(() => ({ columns: [{ key: "spec", label: "Spec", text: (b: { specBooked: never }) => b.specBooked }] as never })));
    });

    test("`periods` is Schedule.periods over the app's days or weeks, and a library tab one of the board's two", () => {
        assert.throws(() => payload(() => ({ periods: {} as never })),
            /Allocation: `periods` is what the board publishes, the app's days or weeks — periods=\{Schedule\.periods\(Record\.bind\(days\), \{ every: "day", status \}\)\}, or \{ every: "week", … \} over its weeks/);
        assert.doesNotThrow(() => payload(() => ({ periods: Schedule.periods(Record.bind(ex.yardDays), {
            every: "day", status: { field: "state", draft: "draft", published: "issued" },
        }) })));
        // A week at a time (#1550): its rows keyed by each week's first day, the week starting where `week` says.
        assert.doesNotThrow(() => payload(() => ({ week: { start: "sunday" }, periods: Schedule.periods(Record.bind(ex.yardDays), {
            every: "week", status: { field: "state", draft: "draft", published: "issued" },
        }) })));
        assert.throws(() => payload(() => ({ library: [{ kind: "events" }] as never })),
            /Allocation: a library tab is Allocation\.library\.requests\(\) or Allocation\.library\.resources\(\) — and this one is events/);
    });

    test("table.bands and labels are refused at build, naming what is wrong", () => {
        assert.throws(() => payload(() => ({ table: { bands: [] } })), /needs at least one band, from 0/);
        assert.throws(() => payload(() => ({ table: { bands: [{ from: 6 }] } })), /first band starts at 0/);
        assert.throws(() => payload(() => ({ labels: { request: " " } })), /`labels\.request` must not be empty/);
    });
});

describe("the reference record the check reads beside the bookings (#1551)", () => {
    const bookingSource = () => Data.bindPaged(ex.kilnBookings, { indexes: ["kiln_bookings_by_time"] });
    const deliverySource = () => Data.bindPaged(ex.yardDeliveries, { indexes: ["yard_deliveries_by_time"] });
    /** The bookings read through their source of the slice, with `entries` beside it, and the mills' schedule as its `reference` source — or none. */
    const over = (base: Base, reference = true): Partial<Props> => ({
        events: { booking: Schedule.events(base.bookings as never, {
            name: "Booking", icon: "box", entries: Data.bindPaged(ex.kilnBookings), at: "at", resource: { field: "bay", of: "bays" }, request: "load",
            quantity: { field: "m3", unit: "m³" }, allocations: { field: "kilns", of: "kilns" }, hold: "dryFor",
        } as never) },
        slice: { slice: reference
            ? Slice.bindRecords("spec.deliveries", { booking: { source: bookingSource(), range: "at" }, reference: { source: deliverySource(), range: "from" } })
            : Slice.bindRecords("spec.deliveries", { booking: { source: bookingSource(), range: "at" } }) },
    });
    const bookingsAlone = East.function([Allocation.Types.CheckContext(KilnBooking)], ArrayType(Allocation.Types.Issue), () => []);
    const overDeliveries = East.function([Allocation.Types.CheckContext(KilnBooking, Delivery)], ArrayType(Allocation.Types.Issue), () => []);

    test("a check from CheckContext(R, P) reads the slice's `reference` source, P its rows; one from CheckContext(R) the bookings alone", () => {
        assert.doesNotThrow(() => payload((base) => ({ ...over(base), check: overDeliveries })));
        assert.doesNotThrow(() => payload((base) => ({ ...over(base, false), check: bookingsAlone })));
    });

    test("the `reference` source is read for the check alone: beside no check, or a check of the bookings alone, it is refused", () => {
        assert.throws(() => payload((base) => over(base)),
            /Allocation: the slice's `reference` source is read for the check alone — give the Allocation a `check` from Allocation\.Types\.CheckContext\(\.Struct.*, \.Struct.*\), or leave the source out/);
        assert.throws(() => payload((base) => ({ ...over(base), check: bookingsAlone })),
            /Allocation: the slice's `reference` source gives the check its rows, and `check` is from Allocation\.Types\.CheckContext\(\.Struct.*\) — make it from Allocation\.Types\.CheckContext\(/);
    });

    test("a check reading reference rows is refused without the source, and over rows of another type", () => {
        assert.throws(() => payload((base) => ({ ...over(base, false), check: overDeliveries })),
            /Allocation: `check` reads a reference record's rows, Allocation\.Types\.CheckContext\(\.Struct.*, \.Struct.*\), and the slice holds no `reference` source — bind the record as one: Slice\.bindRecords/);
        const otherRows = East.function([Allocation.Types.CheckContext(KilnBooking, StructType({ bay: StringType }))], ArrayType(Allocation.Types.Issue), () => []);
        assert.throws(() => payload((base) => ({ ...over(base), check: otherRows })),
            /Allocation: `check` reads reference rows of \.Struct.*, and the slice's `reference` source reads \.Struct.* — make it from Allocation\.Types\.CheckContext\(/);
    });

    test("no kind takes the reference source's name", () => {
        assert.throws(() => payload((base) => ({ events: { reference: base.props.events.booking! } as never })),
            /Allocation: the slice's `reference` source is the record the check reads beside the bookings — name the bookings' slot \("reference"\), the lanes' \("bays"\) and the resources' \("kilns"\) otherwise/);
    });
});

test("labels: the board's nouns, resolved — regular plurals and articles by default, given ones kept, what it books a Request, the quantity QTY", () => {
    assert.deepEqual(allocationLabels(undefined), {
        lane: { one: "Lane", other: "Lanes", article: "a" }, request: { one: "Request", other: "Requests", article: "a" },
        resource: { one: "Resource", other: "Resources", article: "a" }, quantity: "QTY",
        booking: { one: "Booking", other: "Bookings", article: "a" }, reservation: { one: "Reservation", other: "Reservations", article: "a" }, reserved: "Reserved",
        priorJob: "Prior job", nextJob: "Next job", hold: "Hold",
        groups: { overdue: "Overdue", ready: "Ready around now", removed: "Removed from plan", allocated: "Allocated", free: "Free today", loading: "Loading today", busy: "Busy today" },
    });
    assert.deepEqual(allocationLabels({ lane: "Bay", request: "Order", resource: { one: "Bus", other: "Buses" }, quantity: "Volume" }), {
        lane: { one: "Bay", other: "Bays", article: "a" }, request: { one: "Order", other: "Orders", article: "an" },
        resource: { one: "Bus", other: "Buses", article: "a" }, quantity: "Volume",
        booking: { one: "Booking", other: "Bookings", article: "a" }, reservation: { one: "Reservation", other: "Reservations", article: "a" }, reserved: "Reserved",
        priorJob: "Prior job", nextJob: "Next job", hold: "Hold",
        groups: { overdue: "Overdue", ready: "Ready around now", removed: "Removed from plan", allocated: "Allocated", free: "Free today", loading: "Loading today", busy: "Busy today" },
    });
    // The rest of what the board draws (#1516): each given word kept, each left out its default, a group's beside it.
    const worded = allocationLabels({ booking: { one: "Charge", other: "Charges" }, reservation: "Hold", reserved: "Held", priorJob: "Before", nextJob: "After", hold: "Dwell", groups: { overdue: "Late", busy: "Occupied" } });
    assert.deepEqual([worded.booking, worded.reservation, worded.reserved, worded.priorJob, worded.nextJob, worded.hold],
        [{ one: "Charge", other: "Charges", article: "a" }, { one: "Hold", other: "Holds", article: "a" }, "Held", "Before", "After", "Dwell"]);
    assert.deepEqual(worded.groups, { overdue: "Late", ready: "Ready around now", removed: "Removed from plan", allocated: "Allocated", free: "Free today", loading: "Loading today", busy: "Occupied" });
    assert.deepEqual(allocationLabels({ lane: { one: "Unit", article: "a" } }).lane, { one: "Unit", other: "Units", article: "a" });
    assert.deepEqual(allocationLabels({ request: { one: "Delivery", other: "Deliveries" } }).request, { one: "Delivery", other: "Deliveries", article: "a" });
    assert.throws(() => allocationLabels({ event: "Load" } as never), /`labels\.event` is gone/);
});

test("table.bands: four by default; the app's own, from 0 and rising within the day, labelled or not; refused otherwise", () => {
    assert.deepEqual(allocationBands(undefined), [0, 6, 12, 18].map(from => ({ from, label: none })));
    assert.deepEqual(allocationBands([{ from: 0, label: "Night" }, { from: 7.5 }, { from: 18, label: "Evening" }]),
        [{ from: 0, label: some("Night") }, { from: 7.5, label: none }, { from: 18, label: some("Evening") }]);
    assert.throws(() => allocationBands([]), /needs at least one band, from 0/);
    assert.throws(() => allocationBands([{ from: 6 }]), /first band starts at 0/);
    assert.throws(() => allocationBands([{ from: 0 }, { from: 12 }, { from: 12 }]), /band 3 starts at 12, not after 12/);
    assert.throws(() => allocationBands([{ from: 0 }, { from: 24 }]), /band 2 starts at 24: a band starts within the day/);
});
