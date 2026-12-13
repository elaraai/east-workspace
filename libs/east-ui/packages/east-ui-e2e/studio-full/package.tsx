/** @jsxImportSource @elaraai/e3-ui */
/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The studio-full lab's package: the whole Studio over a real e3, for trying
 * every setting of it by hand (`studio-full/TEST_SCRIPT.md`).
 *
 * - `studio_full_library`: an author's page library in place — the cards, a
 *   page, and the builder over it, in one frame.
 * - `studio_full_readers`: a readers' library over the same record, given no
 *   write: the published pages alone.
 *
 * Its sources are a trail-gear supplier's, six of them, between them every
 * kind of field a source may hold and every way a source is bound:
 *
 * | Source      | Bound by         | Rows                 | What it is for                                              |
 * | ----------- | ---------------- | -------------------- | ----------------------------------------------------------- |
 * | `orders`    | `Data.bindPaged` | 3,000, an Array      | The large one, never read whole: two years of orders        |
 * | `daily`     | `Data.bind`      | 180, an Array        | A time series: a forecast's bands, and days with no value   |
 * | `readings`  | `Data.bind`      | 240, a Dict          | Keyed rows and a number x axis, with numbers under zero     |
 * | `tickets`   | `Record.bind`    | 60, a record's Dict  | A record as a source: statuses, people, dates that are none |
 * | `shipments` | `Data.bind`      | 48, an Array         | A field of every East type, each with and without an Option |
 * | `returns`   | `Data.bind`      | none                 | A source with no rows: what every visual says of nothing    |
 *
 * Every row is made from its number alone, so a workspace deployed again
 * holds the same rows.
 *
 * @packageDocumentation
 */

import {
    ArrayType, BooleanType, DateTimeType, DictType, East, FloatType, IntegerType, NullType, OptionType, SetType, StringType, StructType, VariantType,
    none, parseJq, some, variant, type ValueTypeOf,
} from "@elaraai/east";
import { Box, Format, Reactive, Slice, Stat, Table, UIComponentType } from "@elaraai/east-ui";
import { Data, Record, Studio, ui } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

// ============================================================================
// The rows' numbers
// ============================================================================

/** A day, in milliseconds. */
const DAY = 86_400_000;

/** Draws in [0, 1) from a seed, the same every build: whole-number arithmetic alone. */
function draws(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6D2B79F5) >>> 0;
        let mixed = state;
        mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
        mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
    };
}

/** One of a list, by a draw. */
function pick<T>(from: readonly T[], at: number): T {
    return from[Math.min(from.length - 1, Math.floor(at * from.length))]!;
}

/** A number kept to two decimals. */
const cents = (value: number): number => Math.round(value * 100) / 100;

/** A jq condition over one row, checked as the package is built. */
function condition(text: string) {
    const parsed = parseJq(text).program;
    if (parsed.type === "none") throw new Error(`The condition does not parse: ${text}`);
    return parsed.value;
}

// ============================================================================
// Orders — the large source, read a window at a time
// ============================================================================

/** Where an order stands: a closed set of names, which a source reads as text. */
const OrderStatus = VariantType({ open: NullType, shipped: NullType, returned: NullType });
/** How an order went out. */
const Carrier = VariantType({ road: NullType, air: NullType, sea: NullType });

/**
 * An order: its number, when it was placed and when it went out — none while it is open — where, how and to whom, what
 * it was of, where it stands and how it went out, its revenue, units, discount and margin — a margin under zero where
 * the discount took it there — whether it is a priority, whether it is a gift, where that was asked, and a note.
 */
const Order = StructType({
    order_id: IntegerType,
    ordered_at: DateTimeType,
    shipped_at: OptionType(DateTimeType),
    region: StringType,
    channel: StringType,
    customer: StringType,
    category: StringType,
    status: OrderStatus,
    carrier: OptionType(Carrier),
    revenue: FloatType,
    units: IntegerType,
    discount: OptionType(FloatType),
    margin: OptionType(FloatType),
    priority: BooleanType,
    gift: OptionType(BooleanType),
    note: OptionType(StringType),
});

const REGIONS = ["North", "South", "East", "West", "Central"] as const;
const CHANNELS = ["store", "store", "store", "online", "online", "phone"] as const;
const CUSTOMERS = [
    "Alder", "Birch", "Cedar", "Dogwood", "Elm", "Fir", "Gum", "Hazel", "Ironbark", "Juniper", "Karri", "Larch",
    "Maple", "Nutmeg", "Oak", "Pine", "Quince", "Rowan", "Spruce", "Tamarind", "Ulmus", "Wattle", "Yew", "Zelkova",
] as const;
/** Each category, how often it sells of ten, a unit's price and its margin. */
const CATEGORIES = [
    { name: "Packs", share: 4, price: 84.0, margin: 0.31 },
    { name: "Tents", share: 2, price: 310.0, margin: 0.24 },
    { name: "Boots", share: 3, price: 145.0, margin: 0.28 },
    { name: "Repairs", share: 1, price: 38.0, margin: 0.52 },
] as const;
const NOTES = ["Leave at the depot", "Call before delivery", "Gift wrap", "Fragile", "Second attempt"] as const;

/** The first day an order was placed: 1 January 2025, and how many days of them there are. */
const ORDERS_FROM = Date.UTC(2025, 0, 1);
const ORDER_DAYS = 730;
const ORDER_COUNT = 3_000;

/** Two years of orders, in the order they were placed. */
function generateOrders(): ValueTypeOf<typeof Order>[] {
    const next = draws(20_250_101);
    const sold = CATEGORIES.flatMap((category) => Array.from({ length: category.share }, () => category));
    const rows: ValueTypeOf<typeof Order>[] = [];
    for (let i = 0; i < ORDER_COUNT; i += 1) {
        const day = Math.floor((i / ORDER_COUNT) * ORDER_DAYS);
        const at = ORDERS_FROM + day * DAY + Math.floor(next() * DAY);
        const buyer = Math.floor(next() * CUSTOMERS.length);
        const category = pick(sold, next());
        // A season: more sold toward each year's end. Prices a tenth higher in the second year.
        const season = 0.75 + 0.5 * ((day % 365) / 365);
        const units = Math.max(1, Math.round((1 + next() * 11) * season));
        const discount = next() < 0.6 ? undefined : cents(0.05 + next() * 0.4);
        const growth = 1 + 0.1 * (day / 365);
        const revenue = cents(units * category.price * growth * (0.92 + next() * 0.16) * (1 - (discount ?? 0)));
        const open = i >= ORDER_COUNT * 0.96;
        const returned = !open && next() < 0.06;
        const carried = next();
        const gifted = next();
        rows.push({
            order_id: BigInt(10_001 + i),
            ordered_at: new Date(at),
            shipped_at: open ? none : some(new Date(at + (1 + Math.floor(next() * 6)) * DAY)),
            region: REGIONS[buyer % REGIONS.length]!,
            channel: pick(CHANNELS, next()),
            customer: CUSTOMERS[buyer]!,
            category: category.name,
            status: variant(open ? "open" : returned ? "returned" : "shipped", null),
            carrier: open ? none : some(variant(carried < 0.7 ? "road" : carried < 0.9 ? "air" : "sea", null)),
            revenue,
            units: BigInt(units),
            discount: discount === undefined ? none : some(discount),
            // One order in fifty records no margin; a deep discount takes it under zero.
            margin: next() < 0.02 ? none : some(cents(category.margin - (discount ?? 0) + (next() - 0.5) * 0.08)),
            priority: next() < 0.15,
            gift: gifted < 0.5 ? none : some(gifted > 0.9),
            note: next() < 0.8 ? none : some(pick(NOTES, next())),
        });
    }
    return rows;
}

const orders = e3.input("full_orders", ArrayType(Order), variant("value", generateOrders()));

/** The orders' fields, as a page over them lists them. */
const orderFields = {
    ordered_at: { label: "Ordered" },
    shipped_at: { label: "Shipped" },
    order_id: { label: "Order" },
    region: { label: "Region" },
    channel: { label: "Channel" },
    customer: { label: "Customer" },
    category: { label: "Category" },
    status: { label: "Status" },
    carrier: { label: "Carrier" },
    revenue: { label: "Revenue", format: { currency: { code: "USD" } } },
    units: { label: "Units" },
    discount: { label: "Discount", format: "percent" },
    margin: { label: "Margin", format: "percent" },
    priority: { label: "Priority" },
    gift: { label: "Gift" },
    note: { label: "Note" },
} as const;

// ============================================================================
// Daily — a time series: a forecast's bands, and days that hold no value
// ============================================================================

/** Whether a day was measured or is forecast. */
const DayKind = VariantType({ historic: NullType, predicted: NullType });

/**
 * A day: its date, as a date and as text, its weekday, whether it was measured, its units — none where it is
 * forecast — the forecast's median inside its 50% and 90% bands, the price, the temperature, which goes under zero,
 * its revenue, its refunds and how many were returned.
 */
const Day = StructType({
    day: DateTimeType,
    iso: StringType,
    weekday: StringType,
    kind: DayKind,
    units: OptionType(IntegerType),
    median: FloatType,
    p05: FloatType,
    p25: FloatType,
    p75: FloatType,
    p95: FloatType,
    price: FloatType,
    temperature: FloatType,
    revenue: FloatType,
    refunds: FloatType,
    returns: IntegerType,
});

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
/** The first day: 1 July 2026; 180 of them, the last 30 forecast. */
const DAYS_FROM = Date.UTC(2026, 6, 1);
const DAY_COUNT = 180;
const FORECAST_DAYS = 30;

function generateDays(): ValueTypeOf<typeof Day>[] {
    const next = draws(20_260_701);
    return Array.from({ length: DAY_COUNT }, (_unused, i) => {
        const at = new Date(DAYS_FROM + i * DAY);
        const predicted = i >= DAY_COUNT - FORECAST_DAYS;
        const median = cents(120 + 30 * Math.sin(i / 14) + i * 0.2);
        // The bands widen the further out the forecast runs.
        const spread = 6 + (predicted ? (i - (DAY_COUNT - FORECAST_DAYS)) * 0.6 : 0);
        const price = cents(24 + 3 * Math.cos(i / 20) + next());
        const units = Math.round(median + (next() - 0.5) * 18);
        return {
            day: at,
            iso: at.toISOString().slice(0, 10),
            weekday: WEEKDAYS[at.getUTCDay()]!,
            kind: variant(predicted ? "predicted" : "historic", null),
            units: predicted ? none : some(BigInt(units)),
            median,
            p05: cents(median - 2.2 * spread),
            p25: cents(median - spread),
            p75: cents(median + spread),
            p95: cents(median + 2.2 * spread),
            price,
            temperature: cents(11 - 17 * Math.cos(i / 29) + (next() - 0.5) * 4),
            revenue: cents(units * price),
            refunds: cents(next() < 0.3 ? next() * 240 : 0),
            returns: BigInt(Math.floor(next() * 5)),
        };
    });
}

const daily = e3.input("full_daily", ArrayType(Day), variant("value", generateDays()));

const dayFields = {
    day: { label: "Day" },
    iso: { label: "Date as text" },
    weekday: { label: "Weekday" },
    kind: { label: "Kind" },
    units: { label: "Units" },
    median: { label: "Forecast median" },
    p05: { label: "P05" },
    p25: { label: "P25" },
    p75: { label: "P75" },
    p95: { label: "P95" },
    price: { label: "Unit price", format: { currency: { code: "USD" } } },
    temperature: { label: "Temperature" },
    revenue: { label: "Revenue", format: { currency: { code: "USD", compact: true } } },
    refunds: { label: "Refunds", format: { currency: { code: "USD" } } },
    returns: { label: "Returns", format: "compact" },
} as const;

// ============================================================================
// Readings — keyed rows, a number x axis, numbers under zero
// ============================================================================

/**
 * A probe's reading at a step down a bore: its number — a field that holds IDs, by its name — the step, the depth it
 * stands for, the pressure and the temperature there, which goes under zero, the probe, whether the reading is good,
 * and its drift where one was measured.
 */
const Reading = StructType({
    reading_id: IntegerType,
    step: IntegerType,
    depth: FloatType,
    pressure: FloatType,
    temperature: FloatType,
    sensor: StringType,
    ok: BooleanType,
    drift: OptionType(FloatType),
});

const SENSORS = ["Probe A", "Probe B", "Probe C"] as const;
const STEPS = 80;

/** The readings, by their key: `A-007`. */
function generateReadings(): Map<string, ValueTypeOf<typeof Reading>> {
    const next = draws(8_080);
    const rows = new Map<string, ValueTypeOf<typeof Reading>>();
    SENSORS.forEach((sensor, probe) => {
        for (let step = 0; step < STEPS; step += 1) {
            const depth = step * 0.5;
            rows.set(`${sensor.slice(-1)}-${String(step).padStart(3, "0")}`, {
                reading_id: BigInt(probe * STEPS + step + 1),
                step: BigInt(step),
                depth,
                pressure: cents(101.3 + depth * 9.8 + (next() - 0.5) * 3),
                temperature: cents(18 - depth * 0.6 + probe * 1.5 + (next() - 0.5) * 2),
                sensor,
                ok: next() < 0.97,
                drift: next() < 0.25 ? some(cents((next() - 0.5) * 0.4)) : none,
            });
        }
    });
    return rows;
}

const readings = e3.input("full_readings", DictType(StringType, Reading), variant("value", generateReadings()));

const readingFields = {
    reading_id: { label: "Reading" },
    step: { label: "Step" },
    depth: { label: "Depth" },
    pressure: { label: "Pressure" },
    temperature: { label: "Temperature" },
    sensor: { label: "Probe" },
    ok: { label: "Good" },
    drift: { label: "Drift" },
} as const;

// ============================================================================
// Tickets — a record as a source
// ============================================================================

const TicketPriority = VariantType({ low: NullType, normal: NullType, high: NullType, urgent: NullType });
const TicketState = VariantType({ open: NullType, waiting: NullType, solved: NullType });

/**
 * A support ticket: its number, what it is about, who raised it, who holds it — none while it is not assigned — its
 * team, its priority and where it stands, when it was opened and closed — none while it is not solved — how many days
 * old it is, whether it was escalated, and how its requester rated it, where they did.
 */
const Ticket = StructType({
    ticket: StringType,
    subject: StringType,
    requester: StringType,
    assignee: OptionType(StringType),
    team: StringType,
    priority: TicketPriority,
    state: TicketState,
    opened_at: DateTimeType,
    closed_at: OptionType(DateTimeType),
    age_days: IntegerType,
    escalated: BooleanType,
    satisfaction: OptionType(FloatType),
});

const SUBJECTS = [
    "Order arrived late", "Wrong size sent", "Refund not received", "Copy of an invoice", "Change of address", "Damaged in transit",
    "Missing a part", "Cancel an order", "Warranty claim", "Bulk order quote", "Tracking does not update", "Charged twice",
] as const;
const AGENTS = ["Ana", "Ben", "Chen", "Dee"] as const;
const TEAMS = ["Billing", "Delivery", "Product"] as const;
const PRIORITIES = ["low", "normal", "normal", "normal", "high", "high", "urgent"] as const;
/** The day the lab's tickets are counted from: 13 December 2026. */
const TICKETS_AT = Date.UTC(2026, 11, 13);
const TICKET_COUNT = 60;

function generateTickets(): Map<string, ValueTypeOf<typeof Ticket>> {
    const next = draws(60_060);
    const rows = new Map<string, ValueTypeOf<typeof Ticket>>();
    for (let i = 0; i < TICKET_COUNT; i += 1) {
        const age = Math.floor(next() * 60);
        const opened = TICKETS_AT - age * DAY - Math.floor(next() * DAY);
        const stands = next();
        const state = stands < 0.3 ? "open" : stands < 0.5 ? "waiting" : "solved";
        const solved = state === "solved";
        const key = `T-${1001 + i}`;
        rows.set(key, {
            ticket: key,
            subject: pick(SUBJECTS, next()),
            requester: pick(CUSTOMERS, next()),
            assignee: next() < 0.15 ? none : some(pick(AGENTS, next())),
            team: pick(TEAMS, next()),
            priority: variant(pick(PRIORITIES, next()), null),
            state: variant(state, null),
            opened_at: new Date(opened),
            closed_at: solved ? some(new Date(Math.min(TICKETS_AT, opened + (1 + Math.floor(next() * 9)) * DAY))) : none,
            age_days: BigInt(age),
            escalated: next() < 0.2,
            satisfaction: solved && next() < 0.8 ? some(Math.round((1 + next() * 4) * 2) / 2) : none,
        });
    }
    return rows;
}

const tickets = e3.record("full_tickets", DictType(StringType, Ticket), {
    initial: generateTickets(),
    mutations: (mutation) => ({
        // The record's one write.
        patch: mutation.patch(),
    }),
});

const ticketFields = {
    ticket: { label: "Ticket" },
    subject: { label: "Subject" },
    requester: { label: "Requester" },
    assignee: { label: "Assignee" },
    team: { label: "Team" },
    priority: { label: "Priority" },
    state: { label: "State" },
    opened_at: { label: "Opened" },
    closed_at: { label: "Closed" },
    age_days: { label: "Age (days)" },
    escalated: { label: "Escalated" },
    satisfaction: { label: "Satisfaction" },
} as const;

// ============================================================================
// Shipments — a field of every East type, with and without an Option
// ============================================================================

const Mode = VariantType({ road: NullType, air: NullType, sea: NullType });
const Hold = VariantType({ customs: NullType, weather: NullType, address: NullType });

/**
 * A shipment, a field of every type: a date and an optional one; text and optional text; a closed set of names and an
 * option of one; a whole number and a decimal, each with an optional twin; a yes-or-no and an optional one; and the
 * types no well takes — a list, a set, a dict, a struct, and a variant whose cases carry data.
 */
const Shipment = StructType({
    sent_at: DateTimeType,
    arrived_at: OptionType(DateTimeType),
    depot: StringType,
    comment: OptionType(StringType),
    mode: Mode,
    hold: OptionType(Hold),
    parcels: IntegerType,
    pallets: OptionType(IntegerType),
    weight: FloatType,
    refund: OptionType(FloatType),
    insured: BooleanType,
    signed: OptionType(BooleanType),
    labels: ArrayType(StringType),
    stops: SetType(StringType),
    charges: DictType(StringType, FloatType),
    destination: StructType({ city: StringType, postcode: StringType }),
    proof: VariantType({ signature: StringType, photo: IntegerType, missing: NullType }),
});

const DEPOTS = ["Harbour", "Ridge", "Junction"] as const;
const CITIES = [["Northam", "6401"], ["Southport", "4215"], ["Eastwood", "2122"], ["Westbury", "7303"]] as const;
const SHIPMENT_COUNT = 48;

function generateShipments(): ValueTypeOf<typeof Shipment>[] {
    const next = draws(48_048);
    return Array.from({ length: SHIPMENT_COUNT }, (_unused, i) => {
        const sent = Date.UTC(2026, 8, 1) + i * 2 * DAY + Math.floor(next() * DAY);
        const moved = next();
        const held = next();
        const signed = next();
        const [city, postcode] = pick(CITIES, next());
        const proved = next();
        return {
            sent_at: new Date(sent),
            arrived_at: i % 6 === 5 ? none : some(new Date(sent + (1 + Math.floor(next() * 5)) * DAY)),
            depot: pick(DEPOTS, next()),
            comment: i % 4 === 0 ? some(pick(NOTES, next())) : none,
            mode: variant(moved < 0.6 ? "road" : moved < 0.85 ? "air" : "sea", null),
            hold: held < 0.7 ? none : some(variant(held < 0.8 ? "customs" : held < 0.9 ? "weather" : "address", null)),
            parcels: BigInt(1 + Math.floor(next() * 12)),
            pallets: i % 3 === 0 ? some(BigInt(1 + Math.floor(next() * 4))) : none,
            weight: cents(2 + next() * 480),
            refund: i % 8 === 7 ? some(cents(-(10 + next() * 90))) : none,
            insured: next() < 0.6,
            signed: signed < 0.3 ? none : some(signed < 0.85),
            labels: i % 2 === 0 ? ["fragile", "this way up"] : [],
            stops: new Set(i % 3 === 0 ? ["Harbour", "Junction"] : ["Ridge"]),
            charges: new Map([["freight", cents(20 + next() * 200)], ["fuel", cents(next() * 30)]]),
            destination: { city, postcode },
            proof: proved < 0.5 ? variant("signature", pick(AGENTS, next())) : proved < 0.8 ? variant("photo", BigInt(1 + Math.floor(next() * 3))) : variant("missing", null),
        };
    });
}

const shipments = e3.input("full_shipments", ArrayType(Shipment), variant("value", generateShipments()));

// ============================================================================
// Returns — a source with no rows
// ============================================================================

/** A return: when, why, what was refunded and how many units came back. The lab holds none. */
const Return = StructType({ returned_at: DateTimeType, reason: StringType, refund: FloatType, units: IntegerType });

const returns = e3.input("full_returns", ArrayType(Return), variant("value", []));

// ============================================================================
// The developers' components
// ============================================================================

/** The half-year's revenue, as one figure, in a card. */
const revenueTotal = () => Studio.component("revenue_total", {
    name: "Revenue total", category: "Display", icon: "gauge-high", span: 4n, tags: ["money"], collections: ["Sales"],
    description: "The half-year's revenue, every day's added up.",
}, East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const rows = $.let(Data.bind(daily).read());
        return (
            <Box padding="4">
                <Stat label="Revenue" value={rows.map((_$2, row) => row.revenue).sum()} format={Format.Currency({ currency: "USD", maximumFractionDigits: 0n })} />
            </Box>
        );
    }}</Reactive>
)));

/** The days themselves, a row each: as tall as its rows make it, so its placement's height is what holds it. */
const dailyTable = () => Studio.component("daily_table", {
    name: "Daily table", category: "Collections", icon: "table", span: 12n, tags: ["rows"], collections: ["Sales", "Forecast"],
    description: "Every day of the half-year: its date, its weekday, its revenue and its returns.",
}, East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const rows = $.let(Data.bind(daily).read());
        return <Table data={rows} columns={["iso", "weekday", "revenue", "returns"]} />;
    }}</Reactive>
)));

/** The half-year's refunds, drawn bare — no tile frame — and no lower than 80 px where its placement is given a height. */
const refundsBare = () => Studio.component("refunds_bare", {
    name: "Refunds (bare)", category: "Display", icon: "rotate-left", span: 3n, frame: "none", minHeight: 80n, tags: ["money"],
    description: "The half-year's refunds, drawn with no frame.",
}, East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const rows = $.let(Data.bind(daily).read());
        return <Stat label="Refunds" value={rows.map((_$2, row) => row.refunds).sum()} format={Format.Currency({ currency: "USD", maximumFractionDigits: 0n })} />;
    }}</Reactive>
)));

/** A component its developer has withdrawn: no palette offers it, and the placement the lab keeps of it draws on. */
const oldTotal = () => Studio.component("old_total", {
    name: "Old total", category: "Display", icon: "box-archive", deprecated: true,
    description: "The half-year's returns, withdrawn: kept for the pages that still place it.",
}, East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const rows = $.let(Data.bind(daily).read());
        return <Stat label="Returns" value={rows.map((_$2, row) => row.returns).sum()} />;
    }}</Reactive>
)));

/** A component the surfaces list twice, on purpose: a placement of it says so, where a page shows it. */
const twinNote = () => Studio.component("twin_note", {
    name: "Twin note", category: "Display", icon: "clone",
    description: "Listed twice, to show what a placement of a key two components share says.",
}, East.function([], UIComponentType, (_$) => <Stat label="Twin" value="listed twice" />));

// ============================================================================
// The pages the lab starts with
// ============================================================================

const vis = Studio.visual;

/** A share of the room a placement's group gives it. */
const share = (percent: number) => variant("share", percent);
/** A size in px, on the 20 px grid. */
const px = (size: bigint) => variant("fixed", size);
/** As large as what the placement holds. */
const fit = variant("content", null);
/** The room left. */
const fill = variant("fill", null);

/** The project the lab's pages are its author's. */
const PROJECT = "Trail supply";

/** Where every reader of Every visual starts: the last quarter of 2026 — the page's range on the orders' dates. */
const lastQuarter = condition(`.ordered_at >= "2026-10-01" and .ordered_at < "2027-01-01"`);

/**
 * Every visual, over the orders: three KPIs and a donut; stacked columns and the top customers' bars — a click on a
 * bar opens Region orders; a line, an area with a goal and a scatter; a combo against its right axis and a list with
 * its ranking bar; a summary and a pivot; and the records.
 */
const everyVisualCells = [
    ...Studio.across([
        { key: "e-revenue", width: share(25.0), height: fit, title: none, content: vis.of("orders", vis.kpi({
            value: vis.sum("revenue", { goal: 250_000 }), compare: vis.sum("revenue", { period: "year_ago" }), trend: "ordered_at",
        })) },
        { key: "e-orders", width: share(25.0), height: fit, title: none, content: vis.of("orders", vis.kpi({
            value: vis.count(), compare: vis.count({ period: "previous" }), trend: "ordered_at",
        })) },
        { key: "e-margin", width: share(25.0), height: fit, title: some("Mean margin"), content: vis.of("orders", vis.kpi({ value: vis.mean("margin") })) },
        { key: "e-share", width: share(25.0), height: px(220n), title: none, content: vis.of("orders", vis.pie({ slice: vis.group("category"), value: vis.sum("revenue"), donut: true })) },
    ], { height: fit }),
    ...Studio.across([
        { key: "e-months", width: share(50.0), height: px(260n), title: none, content: vis.of("orders", vis.column({
            x: vis.group("ordered_at", { bucket: "month" }), values: [vis.sum("revenue")], split: "region", stack: "stacked",
        })) },
        { key: "e-customers", width: share(50.0), height: px(260n), title: some("Top customers"), content: vis.of("orders", vis.bar({
            x: vis.group("customer", { sort: "high", top: 6n }), values: [vis.sum("revenue")],
        }), { click: variant("open", { project: PROJECT, page: "Region orders" }) }) },
    ], { height: fit }),
    ...Studio.across([
        { key: "e-units", width: share(33.33), height: px(240n), title: none, content: vis.of("orders", vis.line({ x: vis.group("ordered_at", { bucket: "week" }), values: [vis.sum("units")] })) },
        { key: "e-trend", width: share(33.33), height: px(240n), title: none, content: vis.of("orders", vis.area({
            x: vis.group("ordered_at", { bucket: "month" }), values: [vis.sum("revenue", { goal: 90_000 })],
        })) },
        { key: "e-scatter", width: share(33.34), height: px(240n), title: none, content: vis.of("orders", vis.scatter({ point: "customer", x: vis.sum("units"), y: vis.sum("revenue"), split: "region" })) },
    ], { height: fit }),
    ...Studio.across([
        { key: "e-combo", width: share(50.0), height: px(260n), title: none, content: vis.of("orders", vis.combo({
            x: vis.group("region"), columns: [vis.left(vis.sum("revenue"))], lines: [vis.right(vis.mean("margin"))],
        })) },
        { key: "e-list", width: share(50.0), height: px(260n), title: none, content: vis.of("orders", vis.list({
            item: vis.group("customer", { sort: "high" }), caption: "region", values: [vis.sum("revenue"), vis.count()], bar: true,
        })) },
    ], { height: fit }),
    ...Studio.across([
        { key: "e-summary", width: share(50.0), height: px(320n), title: none, content: vis.of("orders", vis.summary({
            rows: [vis.group("region", { sort: "high" }), vis.group("category")],
            values: [vis.sum("revenue"), vis.ratio("revenue", "units", { goal: 120 })], total: true,
        })) },
        { key: "e-pivot", width: share(50.0), height: px(320n), title: none, content: vis.of("orders", vis.pivot({
            rows: vis.group("region"), columns: vis.group("ordered_at", { bucket: "month" }), value: vis.count(), heat: true,
        })) },
    ], { height: fit }),
    { key: "e-records", width: share(100.0), height: px(340n), title: none, content: vis.of("orders", vis.records({
        columns: ["ordered_at", "order_id", "customer", "region", "status", "carrier", "revenue", "units", "discount", "margin", "priority", "gift", "note", "shipped_at"],
        sort: "ordered_at", descending: true,
    })) },
];

const everyVisualFilters = [{ key: "f-quarter", source: "orders", where: lastQuarter }];

/** Region orders: what a click on a customer's bar opens, narrowed to that customer — the orders' revenue, and the orders. */
const regionOrderCells = [
    { key: "o-revenue", width: share(100.0), height: fit, title: none, content: vis.of("orders", vis.kpi({ value: vis.sum("revenue") })) },
    { key: "o-records", width: share(100.0), height: px(360n), title: none, content: vis.of("orders", vis.records({
        columns: ["ordered_at", "customer", "region", "channel", "category", "revenue", "units"], sort: "ordered_at", descending: true,
    })) },
];

/** The forecast's combo: its 90% band, kept out of the legend, and its 50% band behind a dashed median; the days' units split by kind, the forecast's dashed; the price as points against the right axis. */
const forecastCombo = vis.of("daily", vis.combo({
    x: vis.group("day", { bucket: "day" }),
    series: [
        vis.series(vis.sum("p05"), { mark: "band", high: vis.sum("p95"), fill: 0.15, legend: false }),
        vis.series(vis.sum("p25"), { mark: "band", high: vis.sum("p75"), fill: 0.3 }),
        vis.series(vis.mean("median"), { dash: "dashed" }),
        vis.series(vis.max("units"), { mark: "line_points", split: { field: "kind", styles: { predicted: { dash: "dashed", opacity: 0.6 } } } }),
        vis.series(vis.mean("price"), { mark: "points", right: true }),
    ],
}));

/** The temperature down each probe's bore: a line over a number x axis — the depth, in its values' order — which runs under zero. */
const boreLine = vis.of("readings", vis.line({ x: vis.group("depth"), values: [vis.mean("temperature")], split: "sensor" }));

/** Forecast, as published: the combo and the half-year's revenue. */
const forecastLiveCells = [
    { key: "f-combo", width: share(100.0), height: px(320n), title: some("Units and forecast"), content: forecastCombo },
    { key: "f-revenue", width: share(100.0), height: fit, title: none, content: vis.of("daily", vis.kpi({ value: vis.sum("revenue"), trend: "day" })) },
];

/** Forecast, as drafted since: the temperature by week beside the bore's line, under the combo — so the page is live and edited. */
const forecastDraftCells = [
    { key: "f-combo", width: share(100.0), height: px(320n), title: some("Units and forecast"), content: forecastCombo },
    ...Studio.across([
        { key: "f-temperature", width: share(50.0), height: px(240n), title: none, content: vis.of("daily", vis.area({ x: vis.group("day", { bucket: "week" }), values: [vis.mean("temperature")] })) },
        { key: "f-bore", width: share(50.0), height: px(240n), title: some("Temperature down the bore"), content: boreLine },
    ], { height: fit }),
    { key: "f-revenue", width: share(100.0), height: fit, title: none, content: vis.of("daily", vis.kpi({ value: vis.sum("revenue"), trend: "day" })) },
];

/**
 * Tickets desk, over the tickets record: the tickets as a list, 320 px wide, whose click selects; beside it, down a
 * column, the teams as a deck — each one's worst priority its status — the picked ticket's rating, which asks for a
 * pick first, and the tickets' records, which follow the list and show every ticket until one is picked.
 */
const ticketCells = Studio.across([
    { key: "t-list", width: px(320n), height: share(100.0), title: some("Tickets"), content: vis.of("tickets", vis.list({
        item: vis.group("ticket"), caption: "subject", values: [vis.max("age_days")],
    })) },
    Studio.down([
        { key: "t-deck", width: share(100.0), height: px(240n), title: some("Teams"), content: vis.of("tickets", vis.deck({
            item: vis.group("team"), values: [vis.count(), vis.mean("age_days")], status: "priority", read: "ranked",
            statuses: [
                { value: "urgent", color: "danger", pulse: true },
                { value: "high", color: "warning" },
                { value: "normal", color: "info" },
                { value: "low", color: "neutral" },
            ],
            fill: vis.mean("satisfaction", { goal: 5 }),
        })) },
        { key: "t-rating", width: share(100.0), height: fit, title: none, content: vis.of("tickets", vis.kpi({ value: vis.mean("satisfaction") }), {
            follow: { leader: "t-list", from: "ticket", to: "ticket", empty: variant("prompt", null) },
        }) },
        { key: "t-records", width: share(100.0), height: fill, title: none, content: vis.of("tickets", vis.records({
            columns: ["ticket", "subject", "requester", "assignee", "team", "priority", "state", "opened_at", "closed_at", "age_days", "escalated", "satisfaction"],
            sort: "opened_at", descending: true,
        }), { follow: { leader: "t-list", from: "ticket", to: "ticket", empty: variant("all", null) } }) },
    ], { width: fill }),
], { height: px(720n) });

/**
 * Every field, over the shipments: the fields a well takes as records, the ones none takes — a list, a set, a dict, a
 * struct, a variant whose cases carry data — as records of their own, parcels by how they moved, and what holds them.
 */
const everyFieldCells = [
    { key: "s-intro", width: share(100.0), height: fit, title: none, content: vis.text(
        "A field of every type East has, each beside its optional twin.\n\nThe second table holds the types no well takes. It is here to show what a records table makes of them.",
        "Shipments",
    ) },
    { key: "s-scalars", width: share(100.0), height: px(320n), title: some("Every field a well takes"), content: vis.of("shipments", vis.records({
        columns: ["sent_at", "arrived_at", "depot", "comment", "mode", "hold", "parcels", "pallets", "weight", "refund", "insured", "signed"], sort: "sent_at",
    })) },
    { key: "s-others", width: share(100.0), height: px(260n), title: some("The types no well takes"), content: vis.of("shipments", vis.records({
        columns: ["sent_at", "labels", "stops", "charges", "destination", "proof"], sort: "sent_at",
    })) },
    ...Studio.across([
        { key: "s-modes", width: share(50.0), height: px(240n), title: none, content: vis.of("shipments", vis.column({ x: vis.group("mode"), values: [vis.sum("parcels"), vis.sum("pallets")] })) },
        { key: "s-holds", width: share(50.0), height: px(240n), title: none, content: vis.of("shipments", vis.pie({ slice: vis.group("hold"), value: vis.count() })) },
    ], { height: fit }),
];

/**
 * Layout lab, never published: a text block 320 px wide beside a column — a component as tall as its content over one
 * that fills the room left; then three placements a row, a fifth, three tenths and a half of it, each sized another
 * way; then the empty source's visuals, which hold no rows.
 */
const layoutCells = [
    ...Studio.across([
        { key: "l-text", width: px(320n), height: share(100.0), title: none, content: vis.text(
            "This page is never published.\n\nIts placements are sized every way a placement can be: a share of the room, a size in px, as large as its content, and the room left.",
            "Layout lab",
        ) },
        Studio.down([
            { key: "l-total", width: share(100.0), height: fit, title: none, content: vis.component("revenue_total") },
            { key: "l-table", width: share(100.0), height: fill, title: some("Fills the room left"), content: vis.component("daily_table") },
        ], { width: fill }),
    ], { height: px(480n) }),
    ...Studio.across([
        { key: "l-fifth", width: share(20.0), height: px(160n), title: none, content: vis.component("refunds_bare") },
        { key: "l-third", width: share(30.0), height: fit, title: some("As tall as its content"), content: vis.component("revenue_total") },
        { key: "l-half", width: share(50.0), height: share(100.0), title: some("As tall as its row"), content: vis.of("daily", vis.column({ x: vis.group("weekday"), values: [vis.sum("returns")] })) },
    ], { height: fit }),
    ...Studio.across([
        { key: "l-empty-kpi", width: share(33.33), height: fit, title: some("No rows: a KPI"), content: vis.of("returns", vis.kpi({ value: vis.sum("refund") })) },
        { key: "l-empty-chart", width: share(33.33), height: px(200n), title: some("No rows: a chart"), content: vis.of("returns", vis.column({ x: vis.group("reason"), values: [vis.sum("units")] })) },
        { key: "l-empty-table", width: share(33.34), height: px(200n), title: some("No rows: a table"), content: vis.of("returns", vis.records({ columns: ["returned_at", "reason", "refund", "units"] })) },
    ], { height: fit }),
];

/** The returned orders alone: a visual's own filter, which narrows it before the page's. A closed set is compared by its case's name. */
const returnedOnly = condition(`.status.type == "returned"`);

/** A condition that parses and its source refuses: it compares a closed set with text. What a tile says of a read that fails. */
const refused = condition(`.status == "returned"`);

/**
 * States on purpose: what a tile says when it cannot draw — a source no surface lists, a component none lists, a
 * component listed twice, a field its source lacks, a period compared on a source with no date and on a page with no
 * date filter, a follower whose leader is gone, a filter its source refuses — beside a withdrawn component that draws
 * on, a visual narrowed by its own filter, and a series in a colour no swatch holds.
 */
const stateCells = [
    { key: "x-intro", width: share(100.0), height: fit, title: none, content: vis.text(
        "Each tile below is wrong on purpose, or holds a setting no builder control sets. The tile says what is wrong; nothing here is a defect of the lab.",
        "States on purpose",
    ) },
    ...Studio.across([
        { key: "x-nosource", width: share(25.0), height: px(180n), title: some("A source no surface lists"), content: vis.of("stock", vis.kpi({ value: vis.count() })) },
        { key: "x-nocomponent", width: share(25.0), height: px(180n), title: some("A component no surface lists"), content: vis.component("retired_widget") },
        { key: "x-twin", width: share(25.0), height: px(180n), title: some("A component listed twice"), content: vis.component("twin_note") },
        { key: "x-deprecated", width: share(25.0), height: px(180n), title: some("A withdrawn component"), content: vis.component("old_total") },
    ], { height: fit }),
    ...Studio.across([
        { key: "x-missing", width: share(34.0), height: px(220n), title: some("A field the source lacks"), content: vis.of("orders", vis.column({ x: vis.group("warehouse"), values: [vis.sum("revenue")] })) },
        { key: "x-norange", width: share(33.0), height: px(220n), title: some("A period, on a source with no date"), content: vis.of("readings", vis.kpi({
            value: vis.mean("temperature"), compare: vis.mean("temperature", { period: "previous" }),
        })) },
        { key: "x-nowindow", width: share(33.0), height: px(220n), title: some("A period, on a page with no date filter"), content: vis.of("orders", vis.kpi({
            value: vis.sum("revenue"), compare: vis.sum("revenue", { period: "previous" }),
        })) },
    ], { height: fit }),
    ...Studio.across([
        { key: "x-leaderless", width: share(50.0), height: px(240n), title: some("A follower whose leader is gone"), content: vis.of("tickets", vis.records({
            columns: ["ticket", "subject", "state"], sort: "ticket",
        }), { follow: { leader: "x-removed", from: "ticket", to: "ticket", empty: variant("all", null) } }) },
        { key: "x-unreadable", width: share(50.0), height: px(240n), title: some("A filter its source refuses"), content: vis.of("orders", vis.records({
            columns: ["order_id", "customer", "status", "revenue"], sort: "revenue", descending: true,
        }), { where: refused }) },
    ], { height: fit }),
    ...Studio.across([
        { key: "x-returned", width: share(50.0), height: px(240n), title: some("Its own filter: returned orders"), content: vis.of("orders", vis.records({
            columns: ["order_id", "customer", "status", "revenue"], sort: "revenue", descending: true,
        }), { where: returnedOnly }) },
        { key: "x-custom", width: share(50.0), height: px(240n), title: some("A colour no swatch holds"), content: vis.of("daily", vis.combo({
            x: vis.group("day", { bucket: "week" }),
            series: [vis.series(vis.sum("revenue"), { mark: "area", color: "#b45309", fill: 0.2 }), vis.series(vis.sum("refunds"), { mark: "column", right: true })],
        })) },
    ], { height: fit }),
];

/** The template: a KPI over a chart, each to be pointed at a source. */
const templateCells = [
    { key: "k-kpi", width: share(100.0), height: fit, title: none, content: vis.of("orders", vis.kpi({ value: vis.sum("revenue") })) },
    { key: "k-chart", width: share(100.0), height: px(280n), title: none, content: vis.of("orders", vis.column({ x: vis.group("ordered_at", { bucket: "month" }), values: [vis.sum("revenue")] })) },
];

/** Another project's page: the orders' records alone. */
const ledgerCells = [
    { key: "g-records", width: share(100.0), height: px(360n), title: none, content: vis.of("orders", vis.records({ columns: ["ordered_at", "order_id", "customer", "revenue"], sort: "ordered_at" })) },
];

/**
 * The pages record: Every visual and Region orders live as drafted, Forecast live and edited since, Tickets desk,
 * Every field and States on purpose live, Layout lab never published, a template, and another project's page. Its
 * indexes are led by what an entry is, for an author's library, and by whether a page is published too, for a
 * readers'.
 */
const pages = e3.record("full_pages", Studio.Types.Pages, {
    initial: Studio.value([
        {
            key: { project: PROJECT, page: "Every visual" },
            tags: ["orders", "weekly"],
            draft: { title: "Every visual", cells: everyVisualCells, filters: everyVisualFilters },
            live: { version: 1n, page: { title: "Every visual", cells: everyVisualCells, filters: everyVisualFilters } },
        },
        {
            key: { project: PROJECT, page: "Region orders" },
            tags: ["orders"],
            draft: { title: "Region orders", cells: regionOrderCells, filters: [] },
            live: { version: 1n, page: { title: "Region orders", cells: regionOrderCells, filters: [] } },
        },
        {
            key: { project: PROJECT, page: "Forecast" },
            tags: ["forecast", "weekly"],
            draft: { title: "Forecast", cells: forecastDraftCells, filters: [] },
            live: { version: 3n, page: { title: "Forecast", cells: forecastLiveCells, filters: [] } },
        },
        {
            key: { project: PROJECT, page: "Tickets desk" },
            tags: ["support"],
            draft: { title: "Tickets desk", cells: ticketCells, filters: [] },
            live: { version: 1n, page: { title: "Tickets desk", cells: ticketCells, filters: [] } },
        },
        {
            key: { project: PROJECT, page: "Every field" },
            tags: ["shipments"],
            draft: { title: "Every field", cells: everyFieldCells, filters: [] },
            live: { version: 1n, page: { title: "Every field", cells: everyFieldCells, filters: [] } },
        },
        {
            key: { project: PROJECT, page: "States on purpose" },
            tags: ["states"],
            draft: { title: "States on purpose", cells: stateCells, filters: [] },
            live: { version: 1n, page: { title: "States on purpose", cells: stateCells, filters: [] } },
        },
        {
            key: { project: PROJECT, page: "Layout lab" },
            tags: ["layout"],
            draft: { title: "Layout lab", cells: layoutCells, filters: [] },
        },
        {
            key: { project: PROJECT, page: "KPI over a chart" },
            template: { title: "KPI over a chart", cells: templateCells, filters: [] },
        },
        {
            key: { project: "Finance", page: "Ledger" },
            draft: { title: "Ledger", cells: ledgerCells, filters: [] },
            live: { version: 1n, page: { title: "Ledger", cells: ledgerCells, filters: [] } },
        },
    ]),
    mutations: (mutation) => ({
        // The record's one write.
        patch: mutation.patch(),
    }),
    indexes: (index) => ({
        pages_by_kind: index.on(["kind"]),
        pages_by_kind_project: index.on(["kind", "project"]),
        pages_by_kind_tag: index.on(["kind", "tags"]),
        pages_by_kind_title: index.on(["kind", "title"]),
        pages_by_kind_published: index.on(["kind", "published"]),
        pages_by_kind_published_project: index.on(["kind", "published", "project"]),
        pages_by_kind_published_tag: index.on(["kind", "published", "tags"]),
        pages_by_kind_published_title: index.on(["kind", "published", "title"]),
    }),
});

/**
 * The alerts record: two alerts on Every visual's top customers — a customer over 40,000, and one over 500,000, which
 * none is, paused — what a delete of that page removes with it.
 */
const alerts = e3.record("full_alerts", Studio.Types.Alerts, {
    initial: new Map<string, ValueTypeOf<typeof Studio.Types.Alert>>([
        ["Customer over 40,000", { page: { project: PROJECT, page: "Every visual" }, cell: "e-customers", condition: condition(`.revenue > 40000`), filters: [], paused: false, firing: none }],
        ["Customer over 500,000", { page: { project: PROJECT, page: "Every visual" }, cell: "e-customers", condition: condition(`.revenue > 500000`), filters: [], paused: true, firing: none }],
    ]),
    mutations: (mutation) => ({
        // The record's one write.
        patch: mutation.patch(),
    }),
});

// ============================================================================
// The surfaces
// ============================================================================

/** An author's page library, in place: browse, read and edit in its one frame, over all six sources. */
const studioFullLibrary = ui("studio_full_library", [], East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const components = $.let([revenueTotal(), dailyTable(), refundsBare(), oldTotal(), twinNote(), twinNote()]);
        // The record bound to write, and its rows paged through its indexes: the library never reads it whole.
        const bound = $.let(Record.bind(pages));
        const rows = $.let(Data.bindPaged(pages, { indexes: ["pages_by_kind", "pages_by_kind_project", "pages_by_kind_tag", "pages_by_kind_title"] }));
        const slice = $.let(Slice.bindRecords("lab.studio_full", {
            rows: {
                source: rows, label: "Pages", scope: { kind: ["page"] }, search: ["title", "project", "tags"],
                fields: { title: { label: "Name" }, project: { label: "Project" }, tags: { label: "Tag" } },
            },
            templates: { source: rows, label: "Templates", scope: { kind: ["template"] }, search: ["title"], fields: { title: { label: "Name" } } },
        }));
        const sold = $.let(Data.bindPaged(orders));
        const days = $.let(Data.bind(daily));
        const bore = $.let(Data.bind(readings));
        const desk = $.let(Record.bind(tickets));
        const sent = $.let(Data.bind(shipments));
        const back = $.let(Data.bind(returns));
        const held = $.let(Record.bind(alerts));
        return (
            <Box height="calc(100dvh - 48px)">
                <Studio.Library pages={bound} components={components} project={PROJECT} slice={{ slice }}
                    inPlace={{
                        sources: {
                            orders: Studio.source(sold, { name: "Orders", icon: "receipt", description: "One row per order, two years of them, read a window at a time", fields: orderFields, range: "ordered_at" }),
                            daily: Studio.source(days, { name: "Daily units", icon: "chart-line", description: "One row per day: what was sold, and the forecast", fields: dayFields, range: "day" }),
                            readings: Studio.source(bore, { name: "Bore readings", icon: "temperature-half", description: "One row per reading down a bore, by its key", fields: readingFields }),
                            tickets: Studio.source(desk, { name: "Tickets", icon: "ticket", description: "One row per support ticket, a record", fields: ticketFields, range: "opened_at" }),
                            shipments: Studio.source(sent, { name: "Shipments", icon: "truck", description: "One row per shipment: a field of every type", range: "sent_at" }),
                            returns: Studio.source(back, { name: "Returns", icon: "rotate-left", description: "One row per return: none yet" }),
                        },
                        alerts: held,
                        edit: true,
                    }} />
            </Box>
        );
    }}</Reactive>
)));

/** A readers' page library: the published pages, each opened to read; nothing writes. */
const studioFullReaders = ui("studio_full_readers", [], East.function([], UIComponentType, (_$) => (
    <Reactive>{$ => {
        const components = $.let([revenueTotal(), dailyTable(), refundsBare(), oldTotal(), twinNote(), twinNote()]);
        const rows = $.let(Data.bindPaged(pages, {
            indexes: ["pages_by_kind_published", "pages_by_kind_published_project", "pages_by_kind_published_tag", "pages_by_kind_published_title"],
        }));
        const slice = $.let(Slice.bindRecords("lab.studio_full.readers", {
            rows: {
                source: rows, label: "Pages", scope: { kind: ["page"], published: [true] }, search: ["title", "project", "tags"],
                fields: { title: { label: "Name" }, project: { label: "Project" }, tags: { label: "Tag" } },
            },
        }));
        const sold = $.let(Data.bindPaged(orders));
        const days = $.let(Data.bind(daily));
        const bore = $.let(Data.bind(readings));
        const desk = $.let(Data.bind(tickets));
        const sent = $.let(Data.bind(shipments));
        const back = $.let(Data.bind(returns));
        return (
            <Box height="calc(100dvh - 48px)">
                <Studio.Library components={components} project={PROJECT} slice={{ slice }}
                    inPlace={{
                        sources: {
                            orders: Studio.source(sold, { name: "Orders", icon: "receipt", description: "One row per order, two years of them, read a window at a time", fields: orderFields, range: "ordered_at" }),
                            daily: Studio.source(days, { name: "Daily units", icon: "chart-line", description: "One row per day: what was sold, and the forecast", fields: dayFields, range: "day" }),
                            readings: Studio.source(bore, { name: "Bore readings", icon: "temperature-half", description: "One row per reading down a bore, by its key", fields: readingFields }),
                            tickets: Studio.source(desk, { name: "Tickets", icon: "ticket", description: "One row per support ticket, a record", fields: ticketFields, range: "opened_at" }),
                            shipments: Studio.source(sent, { name: "Shipments", icon: "truck", description: "One row per shipment: a field of every type", range: "sent_at" }),
                            returns: Studio.source(back, { name: "Returns", icon: "rotate-left", description: "One row per return: none yet" }),
                        },
                    }} />
            </Box>
        );
    }}</Reactive>
)));

export default e3.package("studio_full_lab", "1.0.0", studioFullLibrary, studioFullReaders, pages, alerts, tickets, orders, daily, readings, shipments, returns);
