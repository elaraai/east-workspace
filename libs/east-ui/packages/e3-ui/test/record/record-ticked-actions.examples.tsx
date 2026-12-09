/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * An action taken on the ticked rows (east-workspace#1915): a print works'
 * press plan, each press's day an action — Close day, Hold… (a form of a
 * reason and a date) and Hand over (a menu of the crew leads) — with Reopen
 * for a press whose day is closed. Ticking presses puts the cases every
 * ticked press is offered in the toolbar, before Add and Delete: a press
 * Close day takes all of them at once, Hold… asks once for them all, and
 * Hand over's menu chooses one lead for every one. Close day writes the
 * moment it was taken into the press's Closed at column, read only, and the
 * day's cell says it. A press the upstream
 * planner owns is read only, and one waiting on something can't act until it
 * comes: ticked, each turns the cases off, and the footer names it and why,
 * with a link that unticks it.
 *
 * - `recordTickedActions`, the press plan of ten presses, read whole.
 * - `recordTickedActionsLong`, the same actions over 2,400 presses read a
 *   window at a time: a tick outlives its row's place among the rows the
 *   Record read, so presses ticked at the plan's top and scrolled far away
 *   from are counted with the rest and taken with them.
 */

import {
    ArrayType, DateTimeType, DictType, East, FloatType, IntegerType, NullType, OptionType, StringType, StructType, VariantType,
    example, none, some, variant, type ValueTypeOf,
} from "@elaraai/east";
import { Box, Reactive, Slice, StatusValueType, UIComponentType } from "@elaraai/east-ui";
import { Data, Record, Sheet } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** Why a press is held. */
export const HoldReason = VariantType({ ink_late: NullType, plates_missing: NullType, crew_short: NullType });

/** What Hold asks: why the press is held, and until when. */
export const Hold = StructType({ reason: HoldReason, until: DateTimeType });

/**
 * Where a press's day stands, each case the action into it: planned — Reopen, from a closed day — closed, held for a
 * reason, handed over to a crew lead, or owned by the upstream planner, which nothing here takes.
 */
export const PressDay = VariantType({ planned: NullType, closed: NullType, held: Hold, handed: StringType, owned: NullType });

/** The process inks a press has loaded, in kg, each where it is weighed. */
export const PressInks = StructType({ cyan: OptionType(FloatType), magenta: OptionType(FloatType), yellow: OptionType(FloatType) });

/**
 * A press on the day's plan: its name, its hall, who leads its crew, its status, the jobs planned on it, what it waits
 * on before it can act, when its day was closed, its day and its inks.
 */
export const ActedPress = StructType({
    name: StringType, hall: StringType, lead: StringType, status: StringType, jobs: IntegerType,
    waiting: OptionType(StringType), closedAt: OptionType(DateTimeType), day: PressDay, inks: PressInks,
});

/** A press's row, as the record holds it. */
type ActedPressValue = ValueTypeOf<typeof ActedPress>;

/** A press planned with jobs on it, nothing waited on and no day closed. */
function planned(name: string, hall: string, lead: string, status: string, jobs: bigint, cyan: number, magenta: number, yellow: number): ActedPressValue {
    return { name, hall, lead, status, jobs, waiting: none, closedAt: none, day: variant("planned", null), inks: { cyan: some(cyan), magenta: some(magenta), yellow: some(yellow) } };
}

/**
 * The presses. Press 4's day is the upstream planner's; Press 6's was closed at 07:40; Press 8 is held for a late ink
 * delivery and waits on the ink.
 */
export const recordTickedActionsPresses = e3.record("record_ticked_actions_presses", DictType(StringType, ActedPress), {
    initial: new Map<string, ActedPressValue>([
        ["P-01", planned("Press 1", "Hall 1", "A. Morgan", "running", 6n, 12.4, 11.9, 10.6)],
        ["P-02", planned("Press 2", "Hall 1", "B. Ellis", "make_ready", 4n, 9.8, 10.2, 8.7)],
        ["P-03", planned("Press 3", "Hall 1", "C. Patel", "running", 5n, 14.1, 13.4, 12.8)],
        ["P-04", { ...planned("Press 4", "Hall 2", "D. Okafor", "idle", 0n, 0, 0, 0), day: variant("owned", null) }],
        ["P-05", planned("Press 5", "Hall 2", "E. Novak", "running", 3n, 11.6, 12.0, 9.9)],
        ["P-06", { ...planned("Press 6", "Hall 2", "F. Grant", "closed", 0n, 0, 0, 0), closedAt: some(new Date("2026-12-07T07:40:00Z")), day: variant("closed", null) }],
        ["P-07", planned("Press 7", "Hall 3", "G. Sato", "running", 4n, 13.2, 12.7, 11.5)],
        ["P-08", {
            ...planned("Press 8", "Hall 3", "H. Reyes", "make_ready", 4n, 8.5, 9.1, 7.6),
            waiting: some("ink"), day: variant("held", { reason: variant("ink_late", null), until: new Date("2026-12-14T00:00:00Z") }),
        }],
        ["P-09", planned("Press 9", "Hall 3", "I. Lund", "running", 5n, 10.9, 11.3, 10.1)],
        ["P-10", planned("Press 10", "Hall 3", "J. Ward", "idle", 2n, 0, 0, 0)],
    ]),
    mutations: (mutation) => ({
        // The presses' patch door — every Save commits through it.
        patch: mutation.patch(),
    }),
});

/**
 * How many presses the long plan holds: a dozen windows of the rows the Record reads at once, so a scroll from its top
 * to its end reads its end afresh and lets the first presses go — at half as many it reads its way there and keeps them.
 */
const LONG_PLAN = 2400;

/** The long plan's twelve halls, its presses standing in each in turn: what the rail offers to choose a hall by. */
const LONG_HALLS = Array.from({ length: 12 }, (_unused, i) => `Hall ${i + 1}`);

/** What the long plan's presses take in turn: who leads their crews, their statuses and the jobs planned on them. */
const LONG_LEADS = ["A. Morgan", "B. Ellis", "C. Patel", "D. Okafor", "E. Novak", "F. Grant", "G. Sato", "H. Reyes", "I. Lund", "J. Ward"];
const LONG_STATUSES = ["running", "make_ready", "idle"];
const LONG_JOBS = [1n, 2n, 3n, 4n, 5n, 6n];

/**
 * The long plan's presses (`recordTickedActionsLong`): 2,400 in twelve halls, each keyed `P-` and its number to four
 * places, so the record's order is the presses', and each planned with jobs on it, waiting on nothing.
 */
export const recordTickedActionsLongPresses = e3.record("record_ticked_actions_long_presses", DictType(StringType, ActedPress), {
    initial: () => new Map(Array.from({ length: LONG_PLAN }, (_unused, i): [string, ActedPressValue] => [
        `P-${`${i + 1}`.padStart(4, "0")}`,
        planned(`Press ${i + 1}`, LONG_HALLS[i % LONG_HALLS.length]!, LONG_LEADS[i % LONG_LEADS.length]!, LONG_STATUSES[i % LONG_STATUSES.length]!,
            LONG_JOBS[i % LONG_JOBS.length]!, 10 + (i % 5), 9 + (i % 4), 8 + (i % 3)),
    ])),
    indexes: (index) => ({
        // What the rail searches and filters by.
        record_ticked_actions_long_by_name: index.on(["name"]),
        record_ticked_actions_long_by_hall: index.on(["hall"]),
    }),
    mutations: (mutation) => ({
        // The presses' patch door — every Save commits through it.
        patch: mutation.patch(),
    }),
});

/** The jobs planned on a press, in words: `1 job`, `6 jobs`. */
export const jobsWords = East.function([IntegerType], StringType, (_$, jobs) =>
    jobs.equal(1n).ifElse(() => "1 job", () => East.str`${jobs} jobs`));

/** Why a press is held, in the words its day's cell says it in. */
export const holdWords = East.function([HoldReason], StringType, (_$, reason) =>
    reason.match({ ink_late: () => "ink delivery", plates_missing: () => "plates", crew_short: () => "crew" }));

/** Why a press can't act now: what it waits on, where it waits on anything. */
export const waitingOn = East.function([ActedPress], OptionType(StringType), (_$, press) =>
    press.waiting.match({
        some: (_$2, what) => East.value(some(East.str`waiting on ${what}`), OptionType(StringType)),
        none: () => East.value(none, OptionType(StringType)),
    }));

export const recordTickedActions = example({
    keywords: ["Record", "action", "ticked rows", "ticks", "select column", "bulk action", "several rows", "Record.column.action",
        "Sheet.action.form", "Sheet.action.menu", "register menu", "blocked", "owned", "read only", "can't act", "Untick", "Shift-click", "#1915"],
    description: "An action taken on the ticked rows: wherever a Record has an action column, its select column shows, and ticking rows puts the cases every ticked row is offered in the toolbar, before Add and Delete, in the column's order — a button, a form's verb ending in …, a menu's with its caret. A press takes every ticked row as one step of the history, the ticks staying; a form asks once, hung from its button, its head counting the rows; a menu's choice goes to every one. A print works' press plan: Close day closes each ticked press's day, writing the moment into its read-only Closed at column, Hold… holds them for one reason until one date, and Hand over gives them one crew lead from the leads register, with Reopen for a press whose day is closed. Press 4 is the upstream planner's (`owned`), read only, and Press 8 waits on its ink (`blocked`): ticked, either turns the cases off, the status line counts them, and the footer names each and why with a link that unticks exactly those. Ticked rows with nothing in common draw no case, and ⇧-click ticks a run of rows from the box last ticked",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const presses = $.let(Record.bind(recordTickedActionsPresses));
            const StatusType = StructType({ key: StringType, label: StringType, tone: StatusValueType });
            const statuses = $.let([
                { key: "running",    label: "Running",    tone: variant("success", null) },
                { key: "make_ready", label: "Make-ready", tone: variant("warning", null) },
                { key: "idle",       label: "Idle",       tone: variant("neutral", null) },
                { key: "closed",     label: "Closed",     tone: variant("info", null) },
            ], ArrayType(StatusType));
            // The crew leads a press's day may be handed to, each by name.
            const LeadType = StructType({ name: StringType });
            const leads = $.let([
                { name: "A. Morgan" }, { name: "B. Ellis" }, { name: "C. Patel" }, { name: "D. Okafor" }, { name: "E. Novak" },
                { name: "F. Grant" }, { name: "G. Sato" }, { name: "H. Reyes" }, { name: "I. Lund" }, { name: "J. Ward" },
            ], ArrayType(LeadType));
            // A press Add drafts starts planned, with no jobs on it yet.
            const newRow = $.const(East.function([Record.Types.NewRow], Record.Types.Patch(ActedPress), (_$2) =>
                Record.patch(ActedPress, { jobs: 0n, day: variant("planned", null) })));
            return (
                <Box height="560px">
                    <Record
                        record={presses}
                        title="Press plan"
                        noun={{ singular: "press", plural: "presses" }}
                        // A press whose day the upstream planner owns is read only here.
                        owned={(press) => press.day.hasTag("owned")}
                        newRow={newRow}
                        registers={{
                            statuses: Record.register.members(statuses, { kind: "status", key: s => s.key, label: s => s.label, tone: s => some(s.tone) }),
                            leads: Record.register.members(leads, { kind: "lead", key: l => l.name, label: l => l.name }),
                        }}
                        columns={{
                            name:    Record.column.title(ActedPress, { header: "Press", width: "152px", avatar: true }),
                            hall:    Record.column.text(ActedPress, { header: "Hall", width: "96px" }),
                            lead:    Record.column.text(ActedPress, { header: "Crew lead", width: "136px" }),
                            status:  Record.column.enum(ActedPress, "statuses", { header: "Status", width: "128px" }),
                            waiting: Record.column.text(ActedPress, { header: "Waiting on", width: "112px" }),
                            day:     Record.column.action(ActedPress, PressDay, {
                                header: "Day plan", width: "312px",
                                // How the toolbar's form and the footer name a press.
                                name: (press) => press.name,
                                // A press waiting on something can't act until it comes.
                                blocked: (ctx) => waitingOn(ctx.row),
                                cases: {
                                    planned: {
                                        label: "Reopen", state: "Planned", icon: "rotate-left", next: ["closed", "held", "handed"],
                                        summary: (_planned, press) => jobsWords(press.jobs),
                                        updates: () => ({ row: Record.patch(ActedPress, { status: "idle" }) }),
                                    },
                                    closed: {
                                        label: "Close day", state: "Closed", tone: "success", icon: "check", next: ["planned"],
                                        summary: (_closed, press) => press.closedAt.match({ some: (_$2, at) => at.printFormatted("HH:mm") }, () => ""),
                                        // The moment it was taken, into the Closed at column, and the status the day leaves.
                                        updates: (_closed, _ctx, at) => ({ row: Record.patch(ActedPress, { status: "closed", closedAt: some(at) }) }),
                                    },
                                    held: {
                                        label: "Hold", state: "On hold", tone: "warning", icon: "pause", next: ["planned", "closed"],
                                        take: Sheet.action.form({
                                            fields: {
                                                reason: Sheet.field.select({ label: "Reason", labels: { ink_late: "Ink delivery late", plates_missing: "Plates missing", crew_short: "Crew short" } }),
                                                until: Sheet.field.date({ label: "Until", precision: "date" }),
                                            },
                                            // A press held from its cell opens at a week from the Record's day.
                                            initial: (ctx) => ({ reason: variant("ink_late", null), until: ctx.day.addDays(7n) }),
                                        }),
                                        summary: (hold) => holdWords(hold.reason),
                                    },
                                    handed: {
                                        label: "Hand over", state: "Handed over", tone: "info", icon: "people-arrows", next: ["closed", "held", "handed"],
                                        take: Sheet.action.menu({ of: "leads" }),
                                        summary: (lead) => lead,
                                        // The lead chosen leads the press's crew.
                                        updates: (lead) => ({ row: Record.patch(ActedPress, { lead }) }),
                                    },
                                    owned: { label: "Plan upstream", state: "Owned", summary: () => "upstream" },
                                },
                            }),
                            // When the press's day was closed: Close day writes it, and no one types it.
                            closedAt: Record.column.date(ActedPress, { header: "Closed at", width: "104px", level: () => "time", format: "HH:mm", editable: false }),
                            inks:    Record.column.quantity(ActedPress, { each: { cyan: "Cyan", magenta: "Magenta", yellow: "Yellow" }, width: "96px" }),
                        }}
                        columnGroups={[
                            { label: "Setup", columnKeys: ["hall", "lead", "status"] },
                            { label: "Process inks · kg", columnKeys: ["inks"] },
                        ]}
                        name="recordTickedActions"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});

export const recordTickedActionsLong = example({
    keywords: ["Record", "action", "ticked rows", "ticks", "select column", "bulk action", "several rows", "Record.column.action",
        "Slice.bindRecords", "rows", "Data.bindPaged", "indexes", "paging", "large record", "scrolled away", "off screen", "#1915"],
    description: "The press plan's actions on the ticked rows over a long record read a window at a time: 2,400 presses in twelve halls, the rail's rows source paging them through the record's indexes and the Record reading only the rows near its view. A tick outlives its row's place among the rows read: tick Press 1 and Press 2, scroll to the plan's end and tick Press 2400, and the status line says 3 selected of 2,400, the toolbar offers the cases all three are offered, Hold…'s form is headed Hold · 3 presses, and Close day closes all three as one step of the history — scrolled back, the first two stand drafted closed, and Save commits each by key through the record's patch door",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const presses = $.let(Record.bind(recordTickedActionsLongPresses));
            // One rail over the presses: its `rows` source pages them through the record's indexes, and the Record reads those near its view.
            const slice = $.let(Slice.bindRecords("record.tickedActionsLong", {
                rows: {
                    source: Data.bindPaged(recordTickedActionsLongPresses, { indexes: ["record_ticked_actions_long_by_name", "record_ticked_actions_long_by_hall"] }),
                    label: "Presses",
                    fields: { name: { label: "Press" }, hall: { label: "Hall", hints: LONG_HALLS } },
                    search: ["name"],
                },
            }));
            const StatusType = StructType({ key: StringType, label: StringType, tone: StatusValueType });
            const statuses = $.let([
                { key: "running",    label: "Running",    tone: variant("success", null) },
                { key: "make_ready", label: "Make-ready", tone: variant("warning", null) },
                { key: "idle",       label: "Idle",       tone: variant("neutral", null) },
                { key: "closed",     label: "Closed",     tone: variant("info", null) },
            ], ArrayType(StatusType));
            // The crew leads a press's day may be handed to, each by name.
            const LeadType = StructType({ name: StringType });
            const leads = $.let([
                { name: "A. Morgan" }, { name: "B. Ellis" }, { name: "C. Patel" }, { name: "D. Okafor" }, { name: "E. Novak" },
                { name: "F. Grant" }, { name: "G. Sato" }, { name: "H. Reyes" }, { name: "I. Lund" }, { name: "J. Ward" },
            ], ArrayType(LeadType));
            return (
                <Box height="560px">
                    <Record
                        slice={{ slice }}
                        record={presses}
                        title="Press plan"
                        noun={{ singular: "press", plural: "presses" }}
                        // The presses are planned where they stand: this page acts on them, and adds none.
                        edits={{ insertRows: false }}
                        registers={{
                            statuses: Record.register.members(statuses, { kind: "status", key: s => s.key, label: s => s.label, tone: s => some(s.tone) }),
                            leads: Record.register.members(leads, { kind: "lead", key: l => l.name, label: l => l.name }),
                        }}
                        columns={{
                            name:   Record.column.title(ActedPress, { header: "Press", width: "152px", avatar: true }),
                            hall:   Record.column.text(ActedPress, { header: "Hall", width: "96px" }),
                            lead:   Record.column.text(ActedPress, { header: "Crew lead", width: "136px" }),
                            status: Record.column.enum(ActedPress, "statuses", { header: "Status", width: "128px" }),
                            day:    Record.column.action(ActedPress, PressDay, {
                                header: "Day plan", width: "312px",
                                // How the toolbar's form and the footer name a press.
                                name: (press) => press.name,
                                cases: {
                                    planned: {
                                        label: "Reopen", state: "Planned", icon: "rotate-left", next: ["closed", "held", "handed"],
                                        summary: (_planned, press) => jobsWords(press.jobs),
                                        updates: () => ({ row: Record.patch(ActedPress, { status: "idle" }) }),
                                    },
                                    closed: {
                                        label: "Close day", state: "Closed", tone: "success", icon: "check", next: ["planned"],
                                        summary: (_closed, press) => press.closedAt.match({ some: (_$2, at) => at.printFormatted("HH:mm") }, () => ""),
                                        // The moment it was taken, into the Closed at column, and the status the day leaves.
                                        updates: (_closed, _ctx, at) => ({ row: Record.patch(ActedPress, { status: "closed", closedAt: some(at) }) }),
                                    },
                                    held: {
                                        label: "Hold", state: "On hold", tone: "warning", icon: "pause", next: ["planned", "closed"],
                                        take: Sheet.action.form({
                                            fields: {
                                                reason: Sheet.field.select({ label: "Reason", labels: { ink_late: "Ink delivery late", plates_missing: "Plates missing", crew_short: "Crew short" } }),
                                                until: Sheet.field.date({ label: "Until", precision: "date" }),
                                            },
                                            // Presses held together open at a week from the Record's day, for the ink.
                                            initial: (ctx) => ({ reason: variant("ink_late", null), until: ctx.day.addDays(7n) }),
                                        }),
                                        summary: (hold) => holdWords(hold.reason),
                                    },
                                    handed: {
                                        label: "Hand over", state: "Handed over", tone: "info", icon: "people-arrows", next: ["closed", "held", "handed"],
                                        take: Sheet.action.menu({ of: "leads" }),
                                        summary: (lead) => lead,
                                        // The lead chosen leads the press's crew.
                                        updates: (lead) => ({ row: Record.patch(ActedPress, { lead }) }),
                                    },
                                    owned: { label: "Plan upstream", state: "Owned", summary: () => "upstream" },
                                },
                            }),
                            // When the press's day was closed: Close day writes it, and no one types it.
                            closedAt: Record.column.date(ActedPress, { header: "Closed at", width: "104px", level: () => "time", format: "HH:mm", editable: false }),
                        }}
                        columnGroups={[{ label: "Setup", columnKeys: ["hall", "lead", "status"] }]}
                        name="recordTickedActionsLong"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
