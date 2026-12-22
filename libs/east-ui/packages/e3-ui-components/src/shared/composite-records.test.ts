/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * Pure unit tests for PR 5A composite-record UI primitives:
 * - `caseKeys`: scoping String & Integer key generators to a composite record's single solution source;
 * - `landOptimiseEvents`: unconditional external-source refusal on add, chg, and del while preserving
 *   writable solution-source inserts;
 * - `scheduleIssueName` & the Plan's `linkEndTitle` and `rowKeyWords`: a row with no name to say it by is said by its key
 *   inside its source, never as East prints it (east-workspace#2079);
 * - `deleteEdits` & `planDrop`/`planEnter` in Schematic: per-row lock gating and locked-link cascade refusal.
 */

import { describe, expect, test } from "vitest";
import {
    DateTimeType, DictType, IntegerType, OptionType, SortedMap, StringType, StructType, VariantType,
    compareFor, defaultValue, diffFor, none, printFor, some, toEastTypeValue, variant, type ValueTypeOf, type option,
} from "@elaraai/east";
import { Schematic } from "@elaraai/e3-ui/internal";
import { madeFromKeys, nextIntegerKeys, optimiseMessages, randomKeys, type KnownKeys } from "@elaraai/east-ui-components";
import { caseKeys } from "./case-keys.js";
import { asTimeInstant, type ScheduleInstantValue } from "./schedule/instant.js";
import { scheduleIssueName } from "./schedule/editing-types.js";
import { editedKeysOf } from "./schedule/kind-keys.js";
import { landOptimiseEvents, type OptimiseEventsLanding } from "./schedule/optimise-events.js";
import { drawnItem, drawnLink, entityId, type ItemRoles, type LinkRoles } from "../schematic/canvas/drawn.js";
import { deleteEdits, type EditKinds } from "../schematic/edits.js";
import { planDrop, planEnter, type SchematicDropContext } from "../schematic/drop.js";
import { linkEndTitle } from "../plan/links/kinds.js";
import { rowKeyOf, rowKeyWords } from "../plan/row-key.js";
import { deleteDecision, deleteStates, dropLane } from "../flowchart/edits.js";
import { planDrop as planFlowchartDrop, type FlowchartDropContext } from "../flowchart/drop.js";
import { decisionRow, holdingOf, laneRow, rowsOf, stateRow, transitionRow } from "../flowchart/rows.test-utils.js";

function knownOf(ids: readonly string[]): KnownKeys {
    const set = new Set(ids);
    return { has: (id) => set.has(id), ids: () => set.values() };
}

describe("caseKeys", () => {
    test("wraps and unwraps String solution source keys, avoids collisions, and derives duplicates from external String rows", () => {
        const CompositeKey = VariantType({ erp: StringType, own: StringType });
        const keyType = toEastTypeValue(CompositeKey);
        const policy = caseKeys("own", keyType, madeFromKeys(randomKeys()));
        const known = knownOf(['.erp "ORD-1"', '.own "ORD-1"', '.own "ORD-1-2"']);

        // Duplicating an external `.erp "ORD-1"` row derives from `"ORD-1"` into `.own`, avoiding collisions.
        const fromErp = policy.make(known, '.erp "ORD-1"', undefined);
        expect(fromErp).toBe('.own "ORD-1-3"');

        // Fresh key with no `from` still lands in `.own "..."`.
        const fresh = policy.make(known, undefined, undefined);
        expect(fresh).toBeDefined();
        expect(fresh!.startsWith('.own "')).toBe(true);
    });

    test("scopes Integer nextIntegerKeys to the solution source even when another case sorts alphabetically after it", () => {
        // `own` sorts BEFORE `wms` — `nextIntegerKeys` only considers `own`'s integers.
        const CompositeKey = VariantType({ erp: StringType, own: IntegerType, wms: IntegerType });
        const keyType = toEastTypeValue(CompositeKey);
        const policy = caseKeys("own", keyType, nextIntegerKeys());
        const known = knownOf(['.erp "X"', ".own 5", ".own 9", ".wms 999"]);

        expect(policy.make(known, undefined, undefined)).toBe(".own 10");
        // Retrying once `.own 10` is also taken in `known` advances to `.own 11`.
        const knownWith10 = knownOf(['.erp "X"', ".own 5", ".own 9", ".own 10", ".wms 999"]);
        expect(policy.make(knownWith10, undefined, ".own 10")).toBe(".own 11");
    });

    test("returns undefined without hanging on non-String randomKeys against Integer case, MAX_INT64 overflow, or prototype case names", () => {
        const IntComposite = toEastTypeValue(VariantType({ erp: StringType, own: IntegerType }));
        // String generator against Integer solution case must terminate immediately with undefined (never infinite loop).
        const wrongPolicy = caseKeys("own", IntComposite, randomKeys());
        expect(wrongPolicy.make(knownOf([]), undefined, undefined)).toBeUndefined();

        // MAX_INT64 already present in `own` cannot advance further — must return undefined immediately.
        const MAX_INT64 = (1n << 63n) - 1n;
        const intPolicy = caseKeys("own", IntComposite, nextIntegerKeys());
        expect(intPolicy.make(knownOf([`.own ${MAX_INT64}`]), undefined, undefined)).toBeUndefined();

        // Prototype property name (`toString`) is never treated as a valid Variant case.
        expect(() => caseKeys("toString", IntComposite, randomKeys())).toThrow(/declares no case "toString"/);
    });
});

describe("landOptimiseEvents: composite externalLock refusal", () => {
    const CompositeKey = VariantType({ erp: StringType, own: StringType });
    const Job = StructType({ title: StringType, start: OptionType(DateTimeType), end: OptionType(DateTimeType) });
    const Jobs = DictType(CompositeKey, Job);
    type JobValue = ValueTypeOf<typeof Job>;
    const keyCmp = compareFor(CompositeKey);
    const printKey = printFor(CompositeKey);
    const diff = diffFor(Jobs);
    const at = (day: number, hour: number): Date => new Date(Date.UTC(2026, 9, day, hour));
    const job = (title: string, from?: Date, to?: Date): JobValue => ({
        title, start: from === undefined ? none : some(from), end: to === undefined ? none : some(to),
    });
    const week = { from: at(5, 0), to: at(12, 0) };

    type JobEvent = {
        readonly title: string;
        readonly start: option<ScheduleInstantValue>;
        readonly end: option<ScheduleInstantValue>;
        readonly locked?: option<string>;
    };
    const asEvent = (row: JobValue, locked: option<string> = none): JobEvent => ({
        title: row.title,
        start: row.start.type === "some" ? some(asTimeInstant(row.start.value)) : none,
        end: row.end.type === "some" ? some(asTimeInstant(row.end.value)) : none,
        locked,
    });
    const drawnKey = (_kind: string, id: string) =>
        editedKeysOf({ editing: { keyType: some(toEastTypeValue(CompositeKey)) }, externalSources: ["erp"], solutionSource: some("own") }).drawnOfText(id);
    const externalLock = (_kind: string, id: string) => (id.startsWith(".erp ") ? "Locked: from erp" : undefined);

    const kErp = variant("erp", "ORD-1");
    const kErpNew = variant("erp", "ORD-NEW");
    const kOwn = variant("own", "PLAN-1");
    const kOwnNew = variant("own", "PLAN-NEW");

    const baseRows = new SortedMap<ValueTypeOf<typeof CompositeKey>, JobValue>([
        [kErp, job("ERP Job", at(5, 8), at(5, 10))],
        [kOwn, job("Plan Job", at(6, 8), at(6, 10))],
    ], keyCmp);

    function runLanding(
        nextRows: SortedMap<ValueTypeOf<typeof CompositeKey>, JobValue>,
        lockPredicate: (id: string) => option<string> = () => none,
    ) {
        const mapById = new Map<string, JobValue>([...baseRows].map(([k, v]) => [printKey(k), v]));
        const args: OptimiseEventsLanding<JobEvent> = {
            kinds: ["job"],
            records: { job: Jobs },
            events: { job: diff(baseRows, nextRows) },
            held: (_kind, id) => {
                const r = mapById.get(id);
                return r === undefined ? none : some(r);
            },
            eventOf: (_kind, id, row) => asEvent(row as JobValue, lockPredicate(id)),
            externalLock,
            window: week,
            period: "Oct 5 – 11",
            drawnKey,
        };
        return landOptimiseEvents(args);
    }

    test("unconditionally refuses add, chg, and del targeting an external composite source", () => {
        // Brand-new INSERT into external source `.erp "ORD-NEW"` MUST be refused even though `was` is undefined.
        const withExternalAdd = new SortedMap(baseRows, keyCmp);
        withExternalAdd.set(kErpNew, job("Injected ERP", at(7, 8), at(7, 10)));
        const addRes = runLanding(withExternalAdd);
        expect(addRes && "refused" in addRes).toBe(true);
        if (addRes && "refused" in addRes) expect(addRes.refused).toMatch(/Injected ERP.*locked/i);

        // Modifying existing external row is refused.
        const withExternalChg = new SortedMap(baseRows, keyCmp);
        withExternalChg.set(kErp, job("ERP Job", at(5, 9), at(5, 11)));
        const chgRes = runLanding(withExternalChg);
        expect(chgRes && "refused" in chgRes).toBe(true);

        // Deleting existing external row is refused.
        const withExternalDel = new SortedMap(baseRows, keyCmp);
        withExternalDel.delete(kErp);
        const delRes = runLanding(withExternalDel);
        expect(delRes && "refused" in delRes).toBe(true);
    });

    test("allows inserting a new writable solution-source row even if user locked callback evaluates truthy on the after row, while refusing changes to existing user-locked rows", () => {
        const withOwnAdd = new SortedMap(baseRows, keyCmp);
        withOwnAdd.set(kOwnNew, job("Auto-created", at(7, 8), at(7, 10)));
        const okAdd = runLanding(withOwnAdd, (id) => (id === printKey(kOwnNew) ? some("Approved") : none));
        expect(okAdd && "diff" in okAdd).toBe(true);

        const withOwnChg = new SortedMap(baseRows, keyCmp);
        withOwnChg.set(kOwn, job("Moved", at(6, 9), at(6, 11)));
        const refusedChg = runLanding(withOwnChg, (id) => (id === printKey(kOwn) ? some("Approved by finance") : none));
        expect(refusedChg && "refused" in refusedChg).toBe(true);
    });

    test("checks externalLock before calling eventOf so a throwing eventOf on an external key still cleanly refuses", () => {
        const withExternalAdd = new SortedMap(baseRows, keyCmp);
        withExternalAdd.set(kErpNew, job("Injected ERP", at(7, 8), at(7, 10)));
        const mapById = new Map<string, JobValue>([...baseRows].map(([k, v]) => [printKey(k), v]));
        const res = landOptimiseEvents<JobEvent>({
            kinds: ["job"],
            records: { job: Jobs },
            events: { job: diff(baseRows, withExternalAdd) },
            held: (_kind, id) => {
                const r = mapById.get(id);
                return r === undefined ? none : some(r);
            },
            eventOf: () => { throw new Error("eventOf must not crash on external key"); },
            externalLock,
            window: week,
            period: "Oct 5 – 11",
            drawnKey,
        });
        // The event its kind reads no title of is named by its key inside its source, never as East prints it.
        expect(res).toEqual({ refused: optimiseMessages.refusedLocked({ row: "ORD-NEW" }) });
    });
});

describe("a composite record's row with no name to say it by", () => {
    const CompositeKey = VariantType({ erp: StringType, own: StringType });
    const keys = editedKeysOf({ editing: { keyType: some(toEastTypeValue(CompositeKey)) }, externalSources: ["erp"], solutionSource: some("own") });
    const key = keys.textOf(variant("erp", "ORD-1"));
    const drawnKey = (_kind: string, id: string) => keys.drawnOfText(id);

    test("an issue's event, still read or whose read fails, and a link's end the page does not hold, are said by the key inside its source", () => {
        const unread = { read: () => undefined, heldEvent: () => undefined, drawnKey };
        const failing = { ...unread, read: () => { throw new Error("the read failed"); } };
        expect([scheduleIssueName(unread, "jobs", key), scheduleIssueName(failing, "jobs", key), linkEndTitle(unread, { kind: "jobs", key })]).toEqual(["ORD-1", "ORD-1", "ORD-1"]);
        // The source as a whole has no key.
        expect(scheduleIssueName(unread, "jobs", "")).toBe("");
    });

    test("a Plan's row not at hand is said by its entry's key inside its source; one beneath it, whose own key names no type, by that key's text", () => {
        const row = (...path: string[]) => rowKeyOf(variant("entry", { series: "presses", path }));
        expect([rowKeyWords(row(key), keys.drawnOfText), rowKeyWords(row(key, "job-1"), keys.drawnOfText)]).toEqual(["ORD-1", "job-1"]);
    });
});

describe("Schematic deleteEdits & drop plans: per-row lock gating", () => {
    const rackA = { kind: "racks", key: '.own "A"' };
    const rackB = { kind: "racks", key: '.erp "B"' };
    const linkAB = { kind: "fibre", key: '.erp "L1"' };
    const itemRoles = (label: string, x: number, y: number): ItemRoles => ({
        ...defaultValue<typeof Schematic.Types.Item>(Schematic.Types.Item),
        position: some({ x, y }),
        label,
    });
    const linkRoles = (from: typeof rackA, to: typeof rackB): LinkRoles => ({
        ...defaultValue<typeof Schematic.Types.Link>(Schematic.Types.Link),
        from,
        to,
    });
    const drawn = {
        items: [drawnItem(rackA, itemRoles("Rack A", 1, 1), undefined)!, drawnItem(rackB, itemRoles("Rack B", 4, 1), undefined)!],
        links: [drawnLink(linkAB, linkRoles(rackA, rackB))],
        nets: [],
    };
    const kinds: EditKinds = {
        items: new Set(["racks"]),
        itemKeys: new Map(),
        links: new Map([["fibre", { name: "Fibre", editable: true, from: ["racks"], to: ["racks"] }]]),
        nets: new Map(),
        keyOf: (ref) => ref.key,
    };
    const isErp = (ref: { kind: string; key: string }) => ref.key.startsWith(".erp ");

    test("deleteEdits skips locked items, says why where every one selected is locked, and refuses deleting an unlocked item referenced by a locked link", () => {
        const lockOf = (ref: { kind: string; key: string }) => (isErp(ref) ? "Locked: from erp" : undefined);
        // Selecting only the locked item, or only the locked link, deletes nothing and says why.
        expect(deleteEdits(kinds, drawn, { items: new Set([entityId(rackB)]), link: null }, lockOf)).toEqual({ edits: [], left: ["Locked: from erp"] });
        expect(deleteEdits(kinds, drawn, { items: new Set(), link: { key: entityId(linkAB), leg: null } }, lockOf)).toEqual({ edits: [], left: ["Locked: from erp"] });
        // With no lock at all, nothing selected says nothing.
        expect(deleteEdits(kinds, drawn, { items: new Set(), link: null }, lockOf)).toEqual({ edits: [], left: [] });

        // Selecting unlocked Rack A which is referenced by locked Link L1 refuses with `named`!
        const cascadeLocked = deleteEdits(kinds, drawn, { items: new Set([entityId(rackA)]), link: null }, lockOf);
        expect("refusal" in cascadeLocked && cascadeLocked.refusal.why === "named").toBe(true);

        // Without the locked link, selecting both unlocked A and locked B deletes ONLY A.
        const mixed = deleteEdits(kinds, { ...drawn, links: [] }, { items: new Set([entityId(rackA), entityId(rackB)]), link: null }, lockOf);
        expect("edits" in mixed && mixed.edits.length === 1 && mixed.edits[0]!.ref.key === rackA.key).toBe(true);
        expect("left" in mixed && mixed.left).toEqual(["Locked: from erp"]);
    });

    test("planDrop and planEnter refuse placing locked backlog items or dropping onto locked entities", () => {
        const ctx: SchematicDropContext = {
            extent: { width: 10, height: 10 },
            kinds: new Map([["racks", { name: "Rack", writes: true }]]),
            available: () => true,
            untyped: () => undefined,
            nameOf: (ref) => (ref.key === rackA.key ? "Rack A" : "Rack B"),
            zoneAt: () => undefined,
            locked: (ref) => (isErp(ref) ? "Locked: from erp" : undefined),
        };
        const placeLocked = planDrop({ does: "place", ref: rackB, label: "Rack B" }, variant("point", { x: 2, y: 2, digits: 0n }), ctx);
        expect(placeLocked).toEqual({ kind: "refused", why: { why: "locked", reason: "Locked: from erp" } });

        const setLocked = planDrop({ does: "set", kind: "racks", label: "Tag", sets: [] }, variant("entity", rackB), ctx);
        expect(setLocked).toEqual({ kind: "refused", why: { why: "locked", reason: "Locked: from erp" } });

        // Multi-select Enter filters out locked Rack B and applies only to unlocked Rack A.
        const multiEnter = planEnter({ does: "set", kind: "racks", label: "Tag", sets: [] }, [rackA, rackB], undefined, ctx);
        expect(multiEnter.kind).toBe("set");
        if (multiEnter.kind === "set") expect(multiEnter.refs).toEqual([rackA]);
    });
});

describe("Flowchart edits & drops: lock gating and cascade refusals", () => {
    const flowRows = rowsOf({
        lanes: [laneRow("l1", "Lane 1", 1), laneRow("l2", "Lane 2", 2)],
        states: [
            stateRow("S1", "State 1", { lane: "l1", order: 1 }),
            stateRow("S2", "State 2", { lane: "l2", order: 1 }),
        ],
        transitions: [transitionRow("T1", "S1", "S2", { decision: "D1" })],
        decisions: [decisionRow("D1", "Decide", ["S1"])],
    });

    test("deleteStates refuses when all selected are locked, skips locked in mixed selection, and refuses cascade onto locked transition", () => {
        const lockedS2 = holdingOf(flowRows, {
            isLocked: (sort, key) => (sort === "states" && key === "S2" ? "Locked: from erp" : undefined),
        });
        const onlyLocked = deleteStates(lockedS2, ["S2"]);
        expect(onlyLocked?.refused).toEqual({ refusal: "locked", sort: "states", key: "S2", reason: "Locked: from erp" });

        // Mixed selection with S1 unlocked & S2 locked deletes S1 (plus unlocked T1 & unqueue D1) and leaves S2 untouched.
        const mixed = deleteStates(lockedS2, ["S1", "S2"]);
        expect([mixed?.refused, mixed?.left]).toEqual([undefined, ["Locked: from erp"]]);
        expect(mixed?.edits.some((e) => e.op === "remove" && e.sort === "states" && e.key === "S1")).toBe(true);
        expect(mixed?.edits.some((e) => e.op === "remove" && e.sort === "states" && e.key === "S2")).toBe(false);

        // Deleting unlocked S1 when incident transition T1 is locked returns a lock refusal instead of failing silently.
        const lockedEdge = holdingOf(flowRows, {
            isLocked: (sort, key) => (sort === "transitions" && key === "T1" ? "Locked edge" : undefined),
        });
        const cascadeRefused = deleteStates(lockedEdge, ["S1"]);
        expect(cascadeRefused?.refused).toEqual({ refusal: "locked", sort: "transitions", key: "T1", reason: "Locked edge" });
    });

    test("deleteDecision and dropLane refuse when cascading to a locked transition or shifting a locked lane", () => {
        const lockedEdge = holdingOf(flowRows, {
            isLocked: (sort, key) => (sort === "transitions" && key === "T1" ? "Locked edge" : undefined),
        });
        expect(deleteDecision(lockedEdge, "D1")?.refused).toEqual({ refusal: "locked", sort: "transitions", key: "T1", reason: "Locked edge" });

        const lockedLane = holdingOf(flowRows, {
            wholeLaneOrders: true,
            isLocked: (sort, key) => (sort === "lanes" && key === "l2" ? "Locked lane" : undefined),
        });
        expect(dropLane(lockedLane, 1, new Uint8Array([1]))?.refused).toEqual({ refusal: "locked", sort: "lanes", key: "l2", reason: "Locked lane" });
    });

    test("planDrop refuses retype and set onto locked Flowchart entities", () => {
        const h = holdingOf(flowRows);
        const ctx: FlowchartDropContext = {
            model: h.model,
            editable: () => true,
            available: () => true,
            kindName: (sort) => sort,
            untyped: () => undefined,
            locked: (sort, key) => (sort === "transitions" && key === "T1" ? "Locked edge" : sort === "states" && key === "S2" ? "Locked state" : undefined),
        };
        const retypeLocked = planFlowchartDrop({ does: "retype", label: "Observed", values: new Uint8Array([1]) }, variant("transition", "T1"), ctx);
        expect(retypeLocked).toEqual({ kind: "refused", why: { why: "locked", reason: "Locked edge" } });

        const setLocked = planFlowchartDrop({ does: "set", sort: "states", label: "Flag", sets: [] }, variant("state", "S2"), ctx);
        expect(setLocked).toEqual({ kind: "refused", why: { why: "locked", reason: "Locked state" } });
    });
});
