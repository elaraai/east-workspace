/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** @jsxImportSource @elaraai/east-ui */

/**
 * A Record's inspector taken to the frame's whole body: a fleet's vehicle
 * register, wider than any pane. Nine plain columns lead it — a title, a
 * stamped plate, an enum, a reference, a person, text, a set, a boolean and a
 * toggle — then six column groups of different sizes hold the rest, integers,
 * quantities with their units, dates and cycles among more of those kinds:
 * Service (4), Fuel (3), Tyres (4), Compliance (5), Telematics (3) and an
 * unlabelled group (2); an age and the last change end the row.
 * How the fleet holds each vehicle — owned, leased or hired — is a variant no
 * column shows, hinted as a select whose cases hold the lease's and the
 * hire's fields. Pressed, the control beside the inspector's collapse lays
 * the pane across the frame's whole body, and its form lays the fields out on
 * a grid: the plain fields cell by cell, each group a band across it with a
 * grid of its own, the case's fields a band under the choice, and the row's
 * age and last change on the same grid.
 */

import { ArrayType, BooleanType, DateTimeType, DictType, East, FloatType, IntegerType, NullType, OptionType, StringType, StructType, VariantType, example, none, some, variant } from "@elaraai/east";
import { Box, Reactive, StatusValueType, UIComponentType } from "@elaraai/east-ui";
import { Record } from "@elaraai/e3-ui";
import e3 from "@elaraai/e3";

/** How the fleet holds a vehicle: owned outright, leased until a date at a monthly charge, or hired from an agency until a date. */
export const Ownership = VariantType({
    owned: NullType,
    leased: StructType({ lessor: StringType, ends: DateTimeType, monthly: FloatType }),
    hired: StructType({ agency: StringType, until: DateTimeType }),
});

/**
 * A vehicle of the fleet, its fields in the register's column order: the
 * plain columns', each group's in turn, then how the fleet holds it, which no
 * column shows, and the last change the fleet's own processes kept.
 */
export const Vehicle = StructType({
    // The plain columns.
    name: StringType, plate: OptionType(StringType), status: StringType, depot: StringType, driver: OptionType(StringType),
    notes: StringType, features: Record.Types.Link, pool_car: BooleanType, after_hours: BooleanType,
    // Service.
    odometer: IntegerType, service_interval: FloatType, last_service: OptionType(DateTimeType), next_service: DateTimeType,
    // Fuel.
    fuel: StringType, economy: OptionType(FloatType), capacity: OptionType(FloatType),
    // Tyres.
    tyre: StringType, tread_front: FloatType, tread_rear: FloatType, tread_condition: StringType,
    // Compliance.
    registration_due: DateTimeType, insurer: OptionType(StringType), policy: StringType, inspection: StringType, hazardous: BooleanType,
    // Telematics.
    last_ping: OptionType(DateTimeType), speed_alerts: IntegerType, tracker: BooleanType,
    // The unlabelled group.
    priority: StringType, running_cost: FloatType,
    // No column: the inspector chooses its case, and draws the case's fields under the choice.
    ownership: Ownership,
    // The last change, which the age counts from and the audit shows.
    updated: OptionType(Record.Types.Change),
});

/**
 * The fleet, keyed by fleet number. Courier van 3 is being fitted out, so it
 * has no plate yet and no change kept; the electric pool car has no economy
 * or fuel capacity; the sold ute has no insurer and no tracker.
 */
export const recordWholeVehicles = e3.record("record_whole_vehicles", DictType(StringType, Vehicle), {
    initial: new Map([
        ["V-101", {
            name: "Courier van 1", plate: some("XKD-214"), status: "in_service", depot: "Northgate", driver: some("R. Okafor"),
            notes: "Shelving fitted in the load bay",
            features: { from: [], to: [variant("identified", { key: "GPS" }), variant("identified", { key: "Dash cam" }), variant("identified", { key: "Cargo barrier" })] },
            pool_car: false, after_hours: true,
            odometer: 84210n, service_interval: 15000.0, last_service: some(new Date("2026-09-14T00:00:00Z")), next_service: new Date("2027-01-20T00:00:00Z"),
            fuel: "diesel", economy: some(8.4), capacity: some(80.0),
            tyre: "Light truck", tread_front: 6.2, tread_rear: 5.8, tread_condition: "good",
            registration_due: new Date("2027-03-31T00:00:00Z"), insurer: some("Northline Cover"), policy: "NC-448120", inspection: "passed", hazardous: false,
            last_ping: some(new Date("2026-12-08T07:42:00Z")), speed_alerts: 2n, tracker: true,
            priority: "normal", running_cost: 31.5,
            ownership: variant("leased", { lessor: "Tarnwood Leasing", ends: new Date("2028-06-30T00:00:00Z"), monthly: 1180.0 }),
            updated: some({ at: new Date("2026-11-28T09:12:00Z"), by: "K. Lund", verb: "checked" }),
        }],
        ["V-102", {
            name: "Courier van 2", plate: some("YRT-508"), status: "workshop", depot: "Northgate", driver: none,
            notes: "Clutch replacement, back on Friday",
            features: { from: [], to: [variant("identified", { key: "GPS" }), variant("identified", { key: "Cargo barrier" })] },
            pool_car: false, after_hours: false,
            odometer: 131870n, service_interval: 15000.0, last_service: some(new Date("2026-06-02T00:00:00Z")), next_service: new Date("2026-12-12T00:00:00Z"),
            fuel: "diesel", economy: some(9.1), capacity: some(80.0),
            tyre: "Light truck", tread_front: 3.9, tread_rear: 3.1, tread_condition: "fair",
            registration_due: new Date("2027-02-28T00:00:00Z"), insurer: some("Northline Cover"), policy: "NC-448121", inspection: "due", hazardous: false,
            last_ping: some(new Date("2026-12-05T16:20:00Z")), speed_alerts: 0n, tracker: true,
            priority: "high", running_cost: 38.2,
            ownership: variant("owned", null),
            updated: some({ at: new Date("2026-12-04T14:05:00Z"), by: "D. Fenn", verb: "changed" }),
        }],
        ["V-103", {
            name: "Tray ute 1", plate: some("ZLM-331"), status: "in_service", depot: "Riverside", driver: some("T. Nguyen"),
            notes: "Carries gas cylinders for the site crews",
            features: { from: [], to: [variant("identified", { key: "Tow bar" }), variant("identified", { key: "Roof rack" }), variant("identified", { key: "GPS" })] },
            pool_car: false, after_hours: true,
            odometer: 56402n, service_interval: 10000.0, last_service: some(new Date("2026-10-21T00:00:00Z")), next_service: new Date("2027-02-15T00:00:00Z"),
            fuel: "diesel", economy: some(9.8), capacity: some(76.0),
            tyre: "All-terrain", tread_front: 7.4, tread_rear: 7.1, tread_condition: "good",
            registration_due: new Date("2027-08-31T00:00:00Z"), insurer: some("Bramblewood Mutual"), policy: "BM-20931", inspection: "passed", hazardous: true,
            last_ping: some(new Date("2026-12-08T06:58:00Z")), speed_alerts: 5n, tracker: true,
            priority: "normal", running_cost: 34.0,
            ownership: variant("owned", null),
            updated: some({ at: new Date("2026-10-21T11:30:00Z"), by: "K. Lund", verb: "checked" }),
        }],
        ["V-104", {
            name: "Pool car 1", plate: some("QPA-772"), status: "in_service", depot: "Eastfield", driver: none,
            notes: "Book through the front desk",
            features: { from: [], to: [variant("identified", { key: "Reversing camera" }), variant("identified", { key: "GPS" })] },
            pool_car: true, after_hours: false,
            odometer: 22915n, service_interval: 15000.0, last_service: some(new Date("2026-08-03T00:00:00Z")), next_service: new Date("2027-08-03T00:00:00Z"),
            fuel: "hybrid", economy: some(4.1), capacity: some(43.0),
            tyre: "Highway", tread_front: 6.8, tread_rear: 6.9, tread_condition: "good",
            registration_due: new Date("2027-05-31T00:00:00Z"), insurer: some("Saltmarsh Fleet Cover"), policy: "SF-7710-2", inspection: "passed", hazardous: false,
            last_ping: some(new Date("2026-12-07T17:45:00Z")), speed_alerts: 0n, tracker: true,
            priority: "low", running_cost: 14.6,
            ownership: variant("owned", null),
            updated: some({ at: new Date("2026-08-03T08:40:00Z"), by: "D. Fenn", verb: "checked" }),
        }],
        ["V-105", {
            name: "Pool car 2", plate: some("VHN-090"), status: "in_service", depot: "Riverside", driver: none,
            notes: "",
            features: { from: [], to: [variant("identified", { key: "Reversing camera" })] },
            pool_car: true, after_hours: false,
            odometer: 8120n, service_interval: 25000.0, last_service: none, next_service: new Date("2027-04-30T00:00:00Z"),
            fuel: "electric", economy: none, capacity: none,
            tyre: "Highway", tread_front: 7.9, tread_rear: 7.9, tread_condition: "good",
            registration_due: new Date("2027-01-15T00:00:00Z"), insurer: some("Saltmarsh Fleet Cover"), policy: "SF-7710-5", inspection: "passed", hazardous: false,
            last_ping: some(new Date("2026-12-08T08:10:00Z")), speed_alerts: 1n, tracker: true,
            priority: "low", running_cost: 9.8,
            ownership: variant("hired", { agency: "Ferrow Vehicle Hire", until: new Date("2027-01-15T00:00:00Z") }),
            updated: some({ at: new Date("2026-11-02T10:00:00Z"), by: "P. Arden", verb: "changed" }),
        }],
        ["V-106", {
            name: "Tipper truck", plate: some("WBS-615"), status: "off_road", depot: "Eastfield", driver: some("M. Castell"),
            notes: "Hydraulic leak, awaiting parts",
            features: { from: [], to: [variant("identified", { key: "Tow bar" }), variant("identified", { key: "Dash cam" }), variant("identified", { key: "GPS" })] },
            pool_car: false, after_hours: true,
            odometer: 241380n, service_interval: 20000.0, last_service: some(new Date("2026-03-18T00:00:00Z")), next_service: new Date("2026-11-18T00:00:00Z"),
            fuel: "diesel", economy: some(21.5), capacity: some(200.0),
            tyre: "Light truck", tread_front: 2.1, tread_rear: 1.8, tread_condition: "replace",
            registration_due: new Date("2027-06-30T00:00:00Z"), insurer: some("Bramblewood Mutual"), policy: "BM-20977", inspection: "failed", hazardous: false,
            last_ping: some(new Date("2026-11-30T15:02:00Z")), speed_alerts: 7n, tracker: true,
            priority: "high", running_cost: 72.4,
            ownership: variant("owned", null),
            updated: some({ at: new Date("2026-07-02T13:25:00Z"), by: "P. Arden", verb: "changed" }),
        }],
        ["V-107", {
            name: "Tray ute 2", plate: some("KTC-447"), status: "sold", depot: "Riverside", driver: none,
            notes: "Sold at auction, 14 Nov",
            features: { from: [], to: [variant("identified", { key: "Tow bar" })] },
            pool_car: false, after_hours: false,
            odometer: 198004n, service_interval: 10000.0, last_service: some(new Date("2026-05-11T00:00:00Z")), next_service: new Date("2026-11-11T00:00:00Z"),
            fuel: "petrol", economy: some(11.6), capacity: some(70.0),
            tyre: "All-terrain", tread_front: 4.4, tread_rear: 4.0, tread_condition: "fair",
            registration_due: new Date("2026-11-30T00:00:00Z"), insurer: none, policy: "", inspection: "due", hazardous: false,
            last_ping: none, speed_alerts: 0n, tracker: false,
            priority: "low", running_cost: 41.3,
            ownership: variant("owned", null),
            updated: some({ at: new Date("2026-11-14T16:45:00Z"), by: "P. Arden", verb: "changed" }),
        }],
        ["V-108", {
            name: "Courier van 3", plate: none, status: "workshop", depot: "Northgate", driver: some("L. Brandt"),
            notes: "Fit-out before registration",
            features: { from: [], to: [variant("identified", { key: "Cargo barrier" }), variant("identified", { key: "Reversing camera" }), variant("identified", { key: "Dash cam" })] },
            pool_car: false, after_hours: false,
            odometer: 12n, service_interval: 15000.0, last_service: none, next_service: new Date("2027-12-01T00:00:00Z"),
            fuel: "diesel", economy: none, capacity: some(80.0),
            tyre: "Light truck", tread_front: 8.0, tread_rear: 8.0, tread_condition: "good",
            registration_due: new Date("2026-12-19T00:00:00Z"), insurer: some("Northline Cover"), policy: "NC-448139", inspection: "due", hazardous: false,
            last_ping: none, speed_alerts: 0n, tracker: false,
            priority: "normal", running_cost: 0.0,
            ownership: variant("leased", { lessor: "Tarnwood Leasing", ends: new Date("2029-11-30T00:00:00Z"), monthly: 1240.0 }),
            updated: none,
        }],
    ]),
    mutations: (mutation) => ({
        // The fleet's patch door — every Save commits through it.
        patch: mutation.patch(),
    }),
});

export const recordVehicleRegister = example({
    keywords: ["Record", "inspector", "whole", "full width", "expand", "grid", "columnGroups", "layout", "band", "unlabelled group",
        "column kinds", "Record.field.select", "cases", "variant", "block"],
    description: "A wide vehicle register to lay its inspector out by: nine plain columns — a title, a stamped plate, an enum, a reference, a person, text, a set, a boolean and a toggle — then six column groups of different sizes (Service 4, Fuel 3, Tyres 4, Compliance 5, Telematics 3 and an unlabelled 2) holding integers, quantities with their units, dates and cycles among more of those kinds, and an age and the last change; and how the fleet holds each vehicle, a variant no column shows, hinted with `Record.field.select` so its case's fields draw in a block under the choice. Expanded to the frame's full width by the control beside its collapse, the inspector lays the fields out on a grid, each group a band across it",
    fn: East.function([], UIComponentType, (_$) => (
        <Reactive>{$ => {
            const vehicles = $.let(Record.bind(recordWholeVehicles));
            const StatusType = StructType({ key: StringType, label: StringType, tone: StatusValueType });
            const statuses = $.let([
                { key: "in_service", label: "In service", tone: variant("success", null) },
                { key: "workshop",   label: "Workshop",   tone: variant("warning", null) },
                { key: "off_road",   label: "Off road",   tone: variant("danger", null) },
                { key: "sold",       label: "Sold",       tone: variant("neutral", null) },
            ], ArrayType(StatusType));
            const fuels = $.let([
                { key: "diesel",   label: "Diesel",   tone: variant("neutral", null) },
                { key: "petrol",   label: "Petrol",   tone: variant("neutral", null) },
                { key: "hybrid",   label: "Hybrid",   tone: variant("info", null) },
                { key: "electric", label: "Electric", tone: variant("success", null) },
            ], ArrayType(StatusType));
            const StepType = StructType({ key: StringType, label: StringType, name: StringType, tone: StatusValueType });
            const treads = $.let([
                { key: "good",    label: "good",    name: "Good",        tone: variant("success", null) },
                { key: "fair",    label: "fair",    name: "Fair",        tone: variant("warning", null) },
                { key: "replace", label: "replace", name: "Replace now", tone: variant("danger", null) },
            ], ArrayType(StepType));
            const inspections = $.let([
                { key: "passed", label: "passed", name: "Passed", tone: variant("success", null) },
                { key: "due",    label: "due",    name: "Due",    tone: variant("warning", null) },
                { key: "failed", label: "failed", name: "Failed", tone: variant("danger", null) },
            ], ArrayType(StepType));
            const depots = $.let(["Northgate", "Riverside", "Eastfield"], ArrayType(StringType));
            const drivers = $.let(["R. Okafor", "L. Brandt", "T. Nguyen", "S. Ivers", "M. Castell", "J. Pereira"], ArrayType(StringType));
            const features = $.let(["Tow bar", "GPS", "Dash cam", "Roof rack", "Cargo barrier", "Reversing camera"], ArrayType(StringType));
            const tyres = $.let(["Highway", "All-terrain", "Light truck"], ArrayType(StringType));
            const insurers = $.let(["Northline Cover", "Bramblewood Mutual", "Saltmarsh Fleet Cover"], ArrayType(StringType));
            const priorities = $.let(["low", "normal", "high"], ArrayType(StringType));
            return (
                <Box height="720px">
                    <Record
                        record={vehicles}
                        title="Fleet"
                        noun={{ singular: "vehicle", plural: "vehicles" }}
                        registers={{
                            statuses:    Record.register.members(statuses, { kind: "status", key: s => s.key, label: s => s.label, tone: s => some(s.tone) }),
                            depots:      Record.register.members(depots, { kind: "depot", key: d => d, label: d => d }),
                            drivers:     Record.register.members(drivers, { kind: "driver", key: d => d, label: d => d }),
                            features:    Record.register.members(features, { kind: "feature", key: f => f, label: f => f }),
                            fuels:       Record.register.members(fuels, { kind: "fuel", key: f => f.key, label: f => f.label, tone: f => some(f.tone) }),
                            tyres:       Record.register.members(tyres, { kind: "tyre", key: t => t, label: t => t }),
                            treads:      Record.register.members(treads, { kind: "tread", key: t => t.key, label: t => t.label, meta: t => some(t.name), tone: t => some(t.tone) }),
                            insurers:    Record.register.members(insurers, { kind: "insurer", key: i => i, label: i => i }),
                            inspections: Record.register.members(inspections, { kind: "inspection", key: i => i.key, label: i => i.label, meta: i => some(i.name), tone: i => some(i.tone) }),
                            priorities:  Record.register.members(priorities, { kind: "priority", key: p => p, label: p => p }),
                        }}
                        columns={{
                            // The plain columns, in no group.
                            name:             Record.column.title(Vehicle, { header: "Vehicle", width: "176px" }),
                            plate:            Record.column.stamped(Vehicle, { header: "Plate", width: "104px", owner: "Registry" }),
                            status:           Record.column.enum(Vehicle, "statuses", { header: "Status", width: "120px" }),
                            depot:            Record.column.reference(Vehicle, "depots", { header: "Depot", width: "128px" }),
                            driver:           Record.column.person(Vehicle, "drivers", { header: "Driver", width: "152px", unassigned: "No fixed driver" }),
                            notes:            Record.column.text(Vehicle, { header: "Notes", width: "224px" }),
                            features:         Record.column.set(Vehicle, "features", { header: "Features", width: "248px" }),
                            pool_car:         Record.column.boolean(Vehicle, { header: "Pool car", width: "80px" }),
                            after_hours:      Record.column.toggle(Vehicle, { header: "After hours", width: "96px", on: "yes", off: "no" }),
                            // Service.
                            odometer:         Record.column.integer(Vehicle, { header: "Odometer", sub: "km", width: "104px" }),
                            service_interval: Record.column.quantity(Vehicle, { header: "Interval", width: "112px", unit: "km" }),
                            last_service:     Record.column.date(Vehicle, { header: "Last service", width: "112px" }),
                            next_service:     Record.column.date(Vehicle, { header: "Next service", width: "112px" }),
                            // Fuel.
                            fuel:             Record.column.enum(Vehicle, "fuels", { header: "Fuel", width: "104px" }),
                            economy:          Record.column.quantity(Vehicle, { header: "Economy", width: "128px", unit: "L/100km" }),
                            capacity:         Record.column.quantity(Vehicle, { header: "Capacity", width: "96px", unit: "L" }),
                            // Tyres.
                            tyre:             Record.column.reference(Vehicle, "tyres", { header: "Tyre", width: "136px" }),
                            tread_front:      Record.column.quantity(Vehicle, { header: "Front tread", width: "104px", unit: "mm" }),
                            tread_rear:       Record.column.quantity(Vehicle, { header: "Rear tread", width: "104px", unit: "mm" }),
                            tread_condition:  Record.column.cycle(Vehicle, "treads", { header: "Tread", width: "96px" }),
                            // Compliance.
                            registration_due: Record.column.date(Vehicle, { header: "Registration due", width: "136px" }),
                            insurer:          Record.column.reference(Vehicle, "insurers", { header: "Insurer", width: "176px" }),
                            policy:           Record.column.text(Vehicle, { header: "Policy no.", width: "120px" }),
                            inspection:       Record.column.cycle(Vehicle, "inspections", { header: "Inspection", width: "96px" }),
                            hazardous:        Record.column.toggle(Vehicle, { header: "Hazardous goods", width: "120px", on: "yes", off: "no" }),
                            // Telematics.
                            last_ping:        Record.column.date(Vehicle, { header: "Last ping", width: "112px" }),
                            speed_alerts:     Record.column.integer(Vehicle, { header: "Speed alerts", sub: "last 30 days", width: "112px" }),
                            tracker:          Record.column.boolean(Vehicle, { header: "Tracker fitted", width: "104px" }),
                            // The unlabelled group: the first of its cycle's members draws empty, the rest step up the heat ramp.
                            priority:         Record.column.cycle(Vehicle, "priorities", { header: "Priority", width: "88px", scale: true }),
                            running_cost:     Record.column.quantity(Vehicle, { header: "Running cost", sub: "fuel, tyres and service", width: "120px", unit: "c/km" }),
                            // The row's facts, in no group.
                            days_since:       Record.column.age(Vehicle, { header: "Days since", width: "96px", since: v => v.updated, stale: 90n, absent: "never" }),
                            updated:          Record.column.audit(Vehicle, { header: "Last updated", width: "232px", mode: "blame" }),
                        }}
                        columnGroups={[
                            { label: "Service", columnKeys: ["odometer", "service_interval", "last_service", "next_service"] },
                            { label: "Fuel", columnKeys: ["fuel", "economy", "capacity"] },
                            { label: "Tyres", columnKeys: ["tyre", "tread_front", "tread_rear", "tread_condition"] },
                            { label: "Compliance", columnKeys: ["registration_due", "insurer", "policy", "inspection", "hazardous"] },
                            { label: "Telematics", columnKeys: ["last_ping", "speed_alerts", "tracker"] },
                            { label: "", columnKeys: ["priority", "running_cost"] },
                        ]}
                        fields={{
                            // No column shows it: chosen among its cases, the lease's and the hire's fields in a block under the choice.
                            ownership: Record.field.select({
                                help: "How the fleet holds it",
                                labels: { owned: "Owned", leased: "Leased", hired: "Hired" },
                                cases: {
                                    leased: {
                                        lessor:  Record.field.text({ label: "Lessor" }),
                                        ends:    Record.field.date({ label: "Lease ends", precision: "date" }),
                                        monthly: Record.field.number({ label: "Monthly charge", unit: "$ a month", min: 0 }),
                                    },
                                    hired: {
                                        agency: Record.field.text({ label: "Hired from" }),
                                        until:  Record.field.date({ label: "Hired until", precision: "date" }),
                                    },
                                },
                            }),
                        }}
                        inspector
                        name="vehicleRegister"
                    />
                </Box>
            );
        }}</Reactive>
    )),
    inputs: [],
});
