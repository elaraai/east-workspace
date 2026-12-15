/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 */

import { describe, expect, test } from "vitest";
import {
    ArrayType, DateTimeType, NullType, OptionType, SortedMap, StringType, StructType, VariantType,
    compareFor, none, printFor, some, toEastTypeValue, variant, type ValueTypeOf,
} from "@elaraai/east";
import { Plan, type PlanLandingType } from "@elaraai/e3-ui/internal";
import { resolveScale } from "./axis.js";
import {
    eventTargetWindow, extractStandingUnder, formatPlanFoundLine, groupPlanEventSources,
    matchEventLandingRow, matchNestedChildRow, owningRowLookupLiteral, planEventHiddenSources, resolveEventRowTarget,
    type PlanEventKindValue, type PlanFoundItem,
} from "./find.js";
import { rowKeyOf, type PlanRowId, type PlanRowValue } from "./model.js";
import { landingRowId } from "./root/landings.js";
import type { PlanSourcePart } from "./root/sources.js";
import { PLAN_WORDS } from "./words.js";
import { asNumberInstant, asTimeInstant } from "../shared/schedule/instant.js";
import { STRING_KEYS, kindKeys } from "../shared/schedule/kind-keys.js";
import type { Found } from "../shared/schedule/search-records.js";

type Landing = ValueTypeOf<typeof PlanLandingType>;

const entry = (series: string, ...path: string[]): PlanRowId => variant("entry", { series, path }) as PlanRowId;
const mockRow = (id: PlanRowId, label: string): PlanRowValue => ({
    id,
    key: rowKeyOf(id),
    parent: none,
    gutter: { label, subLabel: none, icon: none, badge: none, avatar: none },
    kind: variant("group", { summary: none, collapsible: true }),
    collapsed: false,
    pinned: false,
    droppable: false,
    chart: none,
    measures: [],
} as unknown as PlanRowValue);

const makeLanding = (overrides: Partial<Landing> & { key: string }): Landing => ({
    name: overrides.key,
    draws: [variant("buckets", null)],
    kinds: ["press"],
    series: [],
    top: false,
    under: none,
    within: [],
    depth: 1n,
    ...overrides,
});

describe("matchNestedChildRow (#1904)", () => {
    const H1 = '.hall .some "H100"';
    const H2 = '.hall .some "H200"';

    test("matches exact own last path segment, ignoring deeper descendants that only contain the value earlier in their path", () => {
        const hall = mockRow(entry("halls", H1), "Hall 100");
        const line = mockRow(entry("lines", H1, '.line .some "L01"'), "L01");
        const press = mockRow(entry("rows", H1, '.line .some "L01"', "P101"), "P101 · 12.0k");
        const step = mockRow(entry("press_steps", H1, '.line .some "L01"', "P101", "P101", '.work "Print"'), "Print");
        const otherHallPress = mockRow(entry("rows", H2, '.line .some "L01"', "P101"), "P101 · 9.0k");

        // Must land on the Press row (own segment "P101"), never the Step row or another hall's row.
        expect(matchNestedChildRow(H1, "P101", [hall, step, otherHallPress, line, press])?.key).toBe(press.key);
        // Must not match top-level row (path.length === 1) even if label equals value.
        expect(matchNestedChildRow(H1, "Hall 100", [hall, line, press])).toBeUndefined();
    });

    test("matches exact gutter label for Variant/Option-keyed lines and ' · ' prefix when wrapped", () => {
        const line = mockRow(entry("lines", H1, '.line .some "L01"'), "L01");
        const pressWrapped = mockRow(entry("rows", H1, '.line .some "L01"', '.some "P101"'), "P101 · 12.0k");
        const unrelated = mockRow(entry("rows", H1, '.line .some "L01"', "P1010"), "P1010 · 8.0k");

        expect(matchNestedChildRow(H1, "L01", [line, pressWrapped])?.key).toBe(line.key);
        expect(matchNestedChildRow(H1, "P101", [line, unrelated, pressWrapped])?.key).toBe(pressWrapped.key);
        expect(matchNestedChildRow(H1, "P999", [line, pressWrapped])).toBeUndefined();
    });

    test("prioritizes tier (own segment > exact gutter > prefix) and shallowest depth within a tier", () => {
        const shallowPrefix = mockRow(entry("lines", H1, "L1"), "X1 · Line");
        const deepExactLabel = mockRow(entry("rows", H1, "L1", "R1"), "X1");
        const deepExactSegment = mockRow(entry("steps", H1, "L1", "R1", "X1"), "Step");
        expect(matchNestedChildRow(H1, "X1", [shallowPrefix, deepExactLabel, deepExactSegment])?.key).toBe(deepExactSegment.key);
        expect(matchNestedChildRow(H1, "X1", [shallowPrefix, deepExactLabel])?.key).toBe(deepExactLabel.key);

        // Within same tier, shallowest nesting depth wins.
        const depth2 = mockRow(entry("lines", H1, "M1"), "M1");
        const depth3 = mockRow(entry("rows", H1, "L2", "M1"), "M1");
        expect(matchNestedChildRow(H1, "M1", [depth3, depth2])?.key).toBe(depth2.key);
    });
});

describe("eventTargetWindow (#1904)", () => {
    const timeAxis = (min: Date, max: Date, resolution: "day" | "week" | "month" = "day") =>
        resolveScale({
            axis: variant("time", {
                mode: variant("resolution", {
                    window: some({ min, max }),
                    resolution: variant(resolution, null),
                    resolutions: [variant("day", null), variant("week", null), variant("month", null)],
                }),
                now: none,
                format: none,
                bounds: none,
            }) as ValueTypeOf<typeof Plan.Types.Axis>,
            sliceWindow: undefined,
            words: PLAN_WORDS,
        })!;

    const numberAxis = (min: number, max: number, step = 10) =>
        resolveScale({
            axis: variant("number", {
                window: some({ min, max }),
                step,
                format: none,
                now: none,
                bounds: none,
            }) as ValueTypeOf<typeof Plan.Types.Axis>,
            sliceWindow: undefined,
            words: PLAN_WORDS,
        })!;

    test("returns undefined when event start is already inside [min, max), unscheduled, ordinal, or mismatched arm", () => {
        const scale = timeAxis(new Date("2026-11-18T00:00:00Z"), new Date("2026-12-02T00:00:00Z"), "day");
        // Exact start boundary and interior stay put.
        expect(eventTargetWindow(scale, some(asTimeInstant(new Date("2026-11-18T00:00:00Z"))))).toBeUndefined();
        expect(eventTargetWindow(scale, some(asTimeInstant(new Date("2026-11-25T14:30:00Z"))))).toBeUndefined();
        // Unscheduled, undefined scale, or number instant on time axis -> undefined.
        expect(eventTargetWindow(scale, none)).toBeUndefined();
        expect(eventTargetWindow(undefined, some(asTimeInstant(new Date("2026-06-01T00:00:00Z"))))).toBeUndefined();
        expect(eventTargetWindow(scale, some(asNumberInstant(50)))).toBeUndefined();
        // Ordinal axis -> undefined.
        const ordinal = resolveScale({
            axis: variant("ordinal", { values: ["A", "B"], now: none }) as ValueTypeOf<typeof Plan.Types.Axis>,
            sliceWindow: undefined,
            words: PLAN_WORDS,
        })!;
        expect(eventTargetWindow(ordinal, some(asTimeInstant(new Date("2026-06-01T00:00:00Z"))))).toBeUndefined();
    });

    test("shifts time window preserving bucket count when event is before min or at/after max", () => {
        const scale = timeAxis(new Date("2026-11-18T00:00:00Z"), new Date("2026-12-02T00:00:00Z"), "day"); // 14 days
        expect(scale.n).toBe(14);
        // Exclusive max boundary (Dec 2) triggers a shift!
        const atEnd = eventTargetWindow(scale, some(asTimeInstant(new Date("2026-12-02T00:00:00Z"))));
        expect(atEnd).toBeDefined();
        const leadDays = Math.floor(14 / 3); // 4 days
        expect(new Date(atEnd![0]).toISOString()).toBe("2026-11-28T00:00:00.000Z");
        expect(new Date(atEnd![1]).toISOString()).toBe("2026-12-12T00:00:00.000Z");
        expect((atEnd![1] - atEnd![0]) / 86_400_000).toBe(14);
        expect(leadDays).toBe(4);

        // Far earlier event (June 15): shifts to June 11 .. June 25 (14 days).
        const earlier = eventTargetWindow(scale, some(asTimeInstant(new Date("2026-06-15T10:00:00Z"))));
        expect(earlier).toBeDefined();
        expect(new Date(earlier![0]).toISOString()).toBe("2026-06-11T00:00:00.000Z");
        expect(new Date(earlier![1]).toISOString()).toBe("2026-06-25T00:00:00.000Z");

        // Single-bucket window (n = 1): lands squarely on the event's bucket.
        const oneDay = timeAxis(new Date("2026-11-18T00:00:00Z"), new Date("2026-11-19T00:00:00Z"), "day");
        const shiftedOne = eventTargetWindow(oneDay, some(asTimeInstant(new Date("2026-12-10T15:00:00Z"))));
        expect(shiftedOne).toEqual([Date.parse("2026-12-10T00:00:00Z"), Date.parse("2026-12-11T00:00:00Z")]);
    });

    test("shifts number-axis windows preserving bucket span", () => {
        const scale = numberAxis(0, 60, 10); // 6 buckets
        expect(eventTargetWindow(scale, some(asNumberInstant(25)))).toBeUndefined();
        const shifted = eventTargetWindow(scale, some(asNumberInstant(105)));
        // floor(105) = 100; lead = floor(6/3) = 2 buckets -> min = 80, max = 140.
        expect(shifted).toEqual([80, 140]);
    });
});

describe("groupPlanEventSources & planEventHiddenSources (#1904)", () => {
    const fakePart = (key: string, range?: string): PlanSourcePart => ({
        key,
        config: {
            fields: [],
            indexes: [],
            range: range === undefined ? none : some(range),
            search: [],
            presets: [],
            scope: new SortedMap([], compareFor(StringType)),
        },
    } as unknown as PlanSourcePart);

    const fakeKind = (key: string, source: string, paged: boolean): PlanEventKindValue => ({
        key,
        name: key,
        source,
        entries: paged ? some({} as never) : none,
        editing: { keyType: some(toEastTypeValue(StringType)) },
    } as unknown as PlanEventKindValue);

    test("deduplicates shared-source kinds, keeps read-whole kinds, skips un-sliced paged kinds, and marks window range field", () => {
        const sharedEventPart = fakePart("lab.event", "start");
        const secondPart = fakePart("lab.maint");
        const press = fakeKind("press", "event", true);
        const shared = fakeKind("shared", "event", true);
        const machine = fakeKind("machine", "event", true);
        const maint = fakeKind("maint", "maint", true);
        const whole = fakeKind("whole", "whole", false);
        const unslicedPaged = fakeKind("orphan", "orphan", true);

        const kinds = [press, shared, machine, maint, whole, unslicedPaged];
        const parts = [
            { kind: press, part: sharedEventPart },
            { kind: shared, part: sharedEventPart },
            { kind: machine, part: sharedEventPart },
            { kind: maint, part: secondPart },
        ];

        const groups = groupPlanEventSources(kinds, parts);
        expect(groups).toHaveLength(3);
        expect(groups[0]).toMatchObject({ kind: "slice", source: "event", part: sharedEventPart });
        expect(groups[0]?.kind === "slice" ? groups[0].kinds.map((k) => k.key) : []).toEqual(["press", "shared", "machine"]);
        expect(groups[1]).toMatchObject({ kind: "slice", source: "maint", part: secondPart });
        expect(groups[2]).toMatchObject({ kind: "whole", eventKind: whole });

        const hiddenSources = planEventHiddenSources(kinds, parts, [{ source: "event", part: sharedEventPart }]);
        expect(hiddenSources).toHaveLength(2);
        expect(hiddenSources[0]).toMatchObject({ key: "event", part: sharedEventPart, window: "start" });
        expect(hiddenSources[1]).toMatchObject({ key: "maint", part: secondPart, window: undefined });
    });
});

describe("extractStandingUnder & resolveEventRowTarget (#1904)", () => {
    const NestHallKey = VariantType({ finishing: NullType, hall: OptionType(StringType), shared: StringType });
    const NestLineKey = VariantType({ kind: StringType, line: OptionType(StringType) });
    const NestJobRow = StructType({ hall: NestHallKey, line: NestLineKey, holder: StringType, optGroup: OptionType(StringType) });
    // Simulate a copy-backed kind (#1725) whose `cellsType` omits leading `on` fields while `editing.entryType` carries full `NestJobRow`.
    const NestCopyRow = StructType({ title: StringType });
    const NestCopyCellsType = toEastTypeValue(ArrayType(StructType({ key: StringType, row: NestCopyRow })));
    const NestEntryType = toEastTypeValue(NestJobRow);
    const scheduledStart = some(asTimeInstant(new Date("2026-11-19T08:00:00Z")));

    const seriesIndex = (fields: string[]) => ({
        name: "jobs_by_holder",
        fields,
        sets: new Set<string>(),
        structured: false,
        interval: none,
        area: none,
        series: some({ key: "on", from: "start", to: "end", tile: variant("week", null), order: variant("time", null), copy: true }),
        summary: none,
        entries: false,
    });

    const pressLanding = makeLanding({ key: "press", draws: [], depth: 4n, top: false, under: none });
    const stepLanding = makeLanding({ key: "press_steps", draws: [variant("buckets", null)], depth: 5n, top: false, under: some("press") });
    const topLanding = makeLanding({ key: "bays", draws: [variant("span", null)], depth: 1n, top: true, under: none });
    const topChildLanding = makeLanding({ key: "bay_steps", draws: [variant("span", null)], depth: 2n, top: false, under: some("bays") });

    const nestedKind = {
        key: "press",
        draw: variant("buckets", null),
        child: some({ field: "step", of: "press_steps" }),
        cellsType: NestCopyCellsType,
        editing: { entryType: NestEntryType },
    } as unknown as PlanEventKindValue;

    const eventPartWithStanding = {
        config: { indexes: [seriesIndex(["hall", "line", "holder"])] },
    } as unknown as PlanSourcePart;

    test("extractStandingUnder formats complex Variant+Option and String standing fields using editing.entryType (even on copy-backed kinds)", () => {
        const hallVal = variant("hall", some("H100"));
        const lineVal = variant("line", some("L01"));
        const rowObj = { hall: hallVal, line: lineVal, holder: "P101", optGroup: some("G1") };
        const under = extractStandingUnder(nestedKind, eventPartWithStanding, stepLanding, rowObj);
        expect(under).toEqual([printFor(NestHallKey)(hallVal), printFor(NestLineKey)(lineVal), "P101"]);

        // Option<String> standing field unwraps `some` and fails cleanly on `none`.
        const optPart = { config: { indexes: [seriesIndex(["optGroup"])] } } as unknown as PlanSourcePart;
        const depth2Landing = makeLanding({ key: "machines", depth: 2n, under: none });
        expect(extractStandingUnder(nestedKind, optPart, depth2Landing, { ...rowObj, optGroup: some("G1") })).toEqual(["G1"]);
        expect(extractStandingUnder(nestedKind, optPart, depth2Landing, { ...rowObj, optGroup: none })).toBeUndefined();
    });

    test("resolveEventRowTarget handles backlog, unassigned, top-level, nested standingFields, resident, and fallback lookup", () => {
        const hallVal = variant("hall", some("H100"));
        const lineVal = variant("line", some("L01"));
        const hallText = printFor(NestHallKey)(hallVal);
        const lineText = printFor(NestLineKey)(lineVal);

        // 0. Backlog event (`start: none`) NEVER maps to a timeline row, even if it carries a resource.
        expect(resolveEventRowTarget({
            eventKind: nestedKind,
            item: { start: none, resource: some({ kind: "press", key: "P101" }), child: some('.work "Print"') },
            rowObj: { hall: hallVal, line: lineVal, holder: "P101", optGroup: none },
            landings: [pressLanding, stepLanding],
            eventPart: eventPartWithStanding,
            residentRows: [],
            pagedRows: true,
        })).toEqual({ kind: "none" });

        // 1. Unassigned: inline returns unassigned row; paged returns none.
        expect(resolveEventRowTarget({
            eventKind: nestedKind, item: { start: scheduledStart, resource: none, child: none }, rowObj: undefined,
            landings: [pressLanding, stepLanding], eventPart: undefined, residentRows: [], pagedRows: false,
        })).toEqual({ kind: "exact", entryId: undefined, rowKey: rowKeyOf(landingRowId("press.unassigned", ["buckets"])) });
        expect(resolveEventRowTarget({
            eventKind: nestedKind, item: { start: scheduledStart, resource: none, child: none }, rowObj: undefined,
            landings: [pressLanding, stepLanding], eventPart: undefined, residentRows: [], pagedRows: true,
        })).toEqual({ kind: "none" });

        // 2. Top-level landing (with and without child).
        const topKind = {
            key: "run", draw: variant("span", null), child: some({ field: "step", of: "bay_steps" }),
            editing: { entryType: NestEntryType },
        } as unknown as PlanEventKindValue;
        expect(resolveEventRowTarget({
            eventKind: topKind, item: { start: scheduledStart, resource: some({ kind: "bays", key: "B-1" }), child: none }, rowObj: undefined,
            landings: [topLanding, topChildLanding], eventPart: undefined, residentRows: [], pagedRows: true,
        })).toEqual({ kind: "exact", entryId: "B-1", rowKey: rowKeyOf(landingRowId("bays", ["B-1"])) });
        expect(resolveEventRowTarget({
            eventKind: topKind, item: { start: scheduledStart, resource: some({ kind: "bays", key: "B-1" }), child: some("Print") }, rowObj: undefined,
            landings: [topLanding, topChildLanding], eventPart: undefined, residentRows: [], pagedRows: true,
        })).toEqual({ kind: "exact", entryId: "B-1", rowKey: rowKeyOf(landingRowId("bay_steps", ["B-1", "Print"])) });

        // 3. Nested landing with standingFields -> exact 5-step rowKey and top-level hall entryId.
        const exactNested = resolveEventRowTarget({
            eventKind: nestedKind,
            item: { start: scheduledStart, resource: some({ kind: "press", key: "P101" }), child: some('.work "Print"') },
            rowObj: { hall: hallVal, line: lineVal, holder: "P101", optGroup: none },
            landings: [pressLanding, stepLanding],
            eventPart: eventPartWithStanding,
            residentRows: [],
            pagedRows: true,
        });
        expect(exactNested).toEqual({
            kind: "exact",
            entryId: hallText,
            rowKey: rowKeyOf(landingRowId("press_steps", [hallText, lineText, "P101", "P101", '.work "Print"'])),
        });

        // 4. Nested landing without standingFields, resident -> finds resident row.
        const residentStep = mockRow(entry("press_steps", hallText, lineText, "P101", "P101", '.work "Print"'), "Print");
        expect(matchEventLandingRow([residentStep], stepLanding, "press_steps", "press", "P101", '.work "Print"')?.key).toBe(residentStep.key);
        expect(resolveEventRowTarget({
            eventKind: nestedKind,
            item: { start: scheduledStart, resource: some({ kind: "press", key: "P101" }), child: some('.work "Print"') },
            rowObj: undefined,
            landings: [pressLanding, stepLanding],
            eventPart: undefined,
            residentRows: [residentStep],
            pagedRows: true,
        })).toEqual({ kind: "exact", entryId: hallText, rowKey: residentStep.key });

        // 5. Nested landing without standingFields and NOT resident on paged rows -> returns lookup descriptor.
        expect(resolveEventRowTarget({
            eventKind: nestedKind,
            item: { start: scheduledStart, resource: some({ kind: "press", key: "P101" }), child: some('.work "Print"') },
            rowObj: undefined,
            landings: [pressLanding, stepLanding],
            eventPart: undefined,
            residentRows: [],
            pagedRows: true,
        })).toEqual({
            kind: "lookup",
            resourceSlot: "press",
            resourceKey: "P101",
            childKey: '.work "Print"',
            targetLanding: stepLanding,
            targetSeries: "press_steps",
        });
    });

    test("owningRowLookupLiteral wraps optional scalar fields in .some and leaves plain/set fields bare", () => {
        expect(owningRowLookupLiteral("P101", false)).toBe('"P101"');
        expect(owningRowLookupLiteral("P101", true)).toBe('.some "P101"');
    });
});

describe("formatPlanFoundLine (#1812, #1903, #1904)", () => {
    const ComplexHallKey = VariantType({ hall: OptionType(StringType) });
    const complexHallKeys = kindKeys(toEastTypeValue(ComplexHallKey));
    const JobId = StructType({ order: StringType, on: VariantType({ press: StringType }) });
    const jobKeys = kindKeys(toEastTypeValue(JobId));

    test("formats nested child rows cleanly without raw .east syntax and disambiguates colliding complex-key parents", () => {
        const key1 = variant("hall", some("H100"));
        const key2 = variant("hall", some("H200"));
        const child1: Extract<PlanFoundItem, { kind: "child" }> = {
            kind: "child",
            id: complexHallKeys.textOf(key1),
            key: key1,
            keyLabel: complexHallKeys.labelOf(key1),
            named: "Main Hall",
            keys: complexHallKeys,
            field: "code",
            fieldLabel: "Press",
            value: "P101",
        };
        const hit1: Found<PlanFoundItem> = { at: 0, hidden: undefined, item: child1 };
        const siblingSameParent: Found<PlanFoundItem> = {
            at: 1,
            hidden: undefined,
            item: { ...child1, value: "P102" },
        };
        // Two children of the SAME parent do not collide with each other.
        expect(formatPlanFoundLine(hit1, [hit1, siblingSameParent], PLAN_WORDS)).toEqual({
            label: "P101 · Press · Main Hall",
            text: "P101",
        });
        // Two children of DIFFERENT complex-keyed parents sharing the same display name disambiguate with keyLabel.
        const collidingParentHit: Found<PlanFoundItem> = {
            at: 2,
            hidden: undefined,
            item: {
                ...child1,
                id: complexHallKeys.textOf(key2),
                key: key2,
                keyLabel: complexHallKeys.labelOf(key2),
                value: "P201",
            },
        };
        expect(formatPlanFoundLine(hit1, [hit1, collidingParentHit], PLAN_WORDS)).toEqual({
            label: "P101 · Press · Main Hall · Hall: H100",
            text: "P101",
        });
    });

    test("formats scalar and complex-key events with kind name and start time (or backlog)", () => {
        const workKind = { key: "press", name: "Work" } as unknown as PlanEventKindValue;
        const jobKey = { order: "O-00001234", on: variant("press", "P101") };
        const start = new Date("2026-11-19T08:00:00Z");
        const complexEvent: Found<PlanFoundItem> = {
            at: 0,
            hidden: undefined,
            item: {
                kind: "event",
                eventKind: workKind,
                item: { key: jobKeys.textOf(jobKey), kind: "press", title: "Print P101", start: some(asTimeInstant(start)) } as never,
                keyLabel: jobKeys.labelOf(jobKey),
                keys: jobKeys,
                sourceName: "event",
                part: undefined,
                rowObj: undefined,
                rowBytes: undefined,
                drafted: false,
            },
        };
        const formatted = formatPlanFoundLine(complexEvent, [complexEvent], PLAN_WORDS);
        expect(formatted.text).toBe("O-00001234, Press: P101");
        expect(formatted.label).toBe(
            `O-00001234, Press: P101 · Print P101 · Work · ${PLAN_WORDS.weekdayDate(start)} ${PLAN_WORDS.time(start)}`,
        );
        expect(formatted.label).not.toContain(".press");

        // Scalar backlog event and number-axis event.
        const backlogEvent: Found<PlanFoundItem> = {
            at: 1,
            hidden: undefined,
            item: {
                kind: "event",
                eventKind: workKind,
                item: { key: "WO-42", kind: "press", title: "Cover run", start: none } as never,
                keyLabel: "WO-42",
                keys: STRING_KEYS,
                sourceName: "event",
                part: undefined,
                rowObj: undefined,
                rowBytes: undefined,
                drafted: false,
            },
        };
        expect(formatPlanFoundLine(backlogEvent, [backlogEvent], PLAN_WORDS)).toEqual({
            label: "WO-42 · Cover run · Work · backlog",
            text: "WO-42",
        });

        const numEvent: Found<PlanFoundItem> = {
            at: 2,
            hidden: undefined,
            item: {
                kind: "event",
                eventKind: workKind,
                item: { key: "WO-99", kind: "press", title: "WO-99", start: some(asNumberInstant(1250)) } as never,
                keyLabel: "WO-99",
                keys: STRING_KEYS,
                sourceName: "event",
                part: undefined,
                rowObj: undefined,
                rowBytes: undefined,
                drafted: false,
            },
        };
        expect(formatPlanFoundLine(numEvent, [numEvent], PLAN_WORDS)).toEqual({
            label: `WO-99 · Work · ${PLAN_WORDS.number(1250)}`,
            text: "WO-99",
        });
    });
});
