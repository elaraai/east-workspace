/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A kind of one case of its record drawn from the copies a series index holds
 * of its events (#1826), over the case copies fixture's steps on e3 itself: a
 * kind per case of the steps' `kind` field (`Schedule.events.kinds`), every
 * kind read through the one source of the rail they share. The payload
 * compiles against the platform a UI task's preview gives it, as
 * `plan-series.spec.ts`' does, and every read is counted from the harness's
 * request log.
 *
 * - Built over copies holding the field, every kind's cells are the copies,
 *   and each kind draws its own case's steps alone from the copies a reader
 *   read of every case — held to its case by the copy's own field, a draft by
 *   its row's, and one its session cannot read by its copy's — and its own
 *   case's backlog alone, every case's steps with no time read whole beside
 *   the cells and drawn as their copies.
 * - Refused where the copy leaves the field out, naming it; and, as for every
 *   kind drawn from copies, where the source lists another series index beside
 *   the copies', before anything else is asked of the copy.
 *
 * What the Plan draws of them, on e3, is the DOM's (`src/plan/frame/plan-case-copies.dom.test.tsx`).
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
    ArrayType, East, SortedMap, StringType, StructType, compareFor, encodeBeast2For, fromEastTypeValue, isTypeEqual, none, some, variant,
    type BlockBuilder, type ExprType, type ValueTypeOf,
} from "@elaraai/east";
import { Slice } from "@elaraai/east-ui";
import { Editing } from "@elaraai/east-ui/internal";
import { StateRuntime, UIStore, createRecordSliceImplementation } from "@elaraai/east-ui-components/platform";
import { Data, Plan, PlanPayloadType, Record, Schedule, type ScheduleCellReadType } from "@elaraai/e3-ui/internal";
import * as fx from "@elaraai/e3-ui/fixtures/plan/plan-case-copies";
import { datasetPathToString } from "../src/platform/dataset-store.js";
import { ScheduleCellRowsImpl, holdCellRows } from "../src/shared/schedule/cell-rows.js";
import { asTimeInstant } from "../src/shared/schedule/instant.js";
import { e3Spec } from "./fixtures/e3.js";

const h = e3Spec({ "plan/plan-case-copies.fixtures": fx });

type Step = ValueTypeOf<typeof fx.CopyStep>;
type Tile = ValueTypeOf<typeof fx.CopyStepTile>;
type Payload = ValueTypeOf<typeof PlanPayloadType>;

const MONDAY = new Date("2026-10-05T00:00:00Z");
const NEXT_MONDAY = new Date("2026-10-12T00:00:00Z");
const compareString = compareFor(StringType);

/** The steps' record, as the request log names it. */
const STEPS = datasetPathToString(fx.copySteps.path);
/** The steps' reads of the record and its indexes so far: every search, page and read of runs or rows. */
const stepReads = () => h.requests().filter((request) => request.dataset === STEPS && ["find", "page", "runs", "rows", "read"].includes(request.kind));

/** A step's draft, as a kind's seams take it. */
const stepDraft = encodeBeast2For(Editing.Types.DraftField(fx.CopyStep));
const draftsOf = (entries: [string, Uint8Array][]) => new SortedMap(entries, compareString);
const NO_DRAFTS = draftsOf([]);

/** The steps as e3 holds them. */
const heldSteps = async () => (await h.read(fx.copySteps)) as ReadonlyMap<string, Step>;

const TIME = "plan_copy_steps_by_time";
const MONTH = "plan_copy_steps_by_machine_month";
/** The copies holding each step's `kind`. */
const TILES = "plan_copy_step_tiles_by_machine_week";
/** The copies that leave each step's `kind` out. */
const LABELS = "plan_copy_step_labels_by_machine_week";
/** The steps' own rows, filed by machine and week. */
const ROWS = "plan_copy_steps_by_machine_week";

/** A step's tile, as its index holds it: written from the index's `value`. Only a step with a time is in a cell. */
const tileOf = (step: Step): Tile => ({ on: step.on, start: step.start, end: step.end, state: step.state, kind: step.kind });

/**
 * A Plan over the works' machines, a page at a time, and a kind per case of the steps' `kind`, every kind read through
 * the one `step` source listing `indexes` — `planCaseKinds`' Plan, over the fixture's records.
 */
function copiesPayload($: BlockBuilder<typeof PlanPayloadType>, indexes: readonly string[]): ExprType<typeof PlanPayloadType> {
    const machines = $.let(Data.bindPaged(fx.copyMachines));
    const steps = $.let(Record.bind(fx.copySteps, ["patch"]));
    const entries = $.let(Data.bindPaged(fx.copySteps));
    const slice = $.let(Slice.bindRecords("spec.plan.case.copies", {
        step: { source: Data.bindPaged(fx.copySteps, { indexes: indexes as never }), range: "start" },
    } as never));
    return Plan.Payload({
        axis: Plan.axis({ window: { min: MONDAY, max: NEXT_MONDAY }, resolution: "day" }),
        slice: { slice: slice as never },
        data: machines,
        series: [Plan.series.kinds(fx.CopyMachine, "what", {
            press: { title: "Presses", icon: "print", label: (press) => press.name },
            crew: { title: "Crews", icon: "users", label: (crew) => crew.name },
        })],
        events: Schedule.events.kinds(steps, "kind", {
            run: {
                name: "Print run", icon: "print", title: (_step, _key, run) => run.title, start: "start", end: "end",
                resource: { field: "on", of: { press: "press" } },
                // An hour each 8,000 sheets, which a run waiting in the backlog is sized by: the row's, no tile's.
                backlog: { duration: (_step, _key, run) => variant("hours", run.sheets.divide(8000.0)) },
            },
            setup: {
                name: "Setup", icon: "wrench", draw: "marks", title: (_step, _key, setup) => East.str`${setup.plates} plates`,
                start: "start", end: "end", resource: { field: "on", of: { press: "press" } },
            },
            shift: {
                name: "Crew shift", icon: "users", draw: "cards", title: (_step, _key, shift) => East.str`Crew of ${shift.people}`,
                start: "start", end: "end", resource: { field: "on", of: { crew: "crew" } },
            },
        }, { state: "state", entries, source: "step" }),
    });
}

/** The payload, built over e3 as a UI task's preview builds it, its slice made on the record Slice's platform over e3's pages. */
async function payloadOf(indexes: readonly string[]): Promise<Payload> {
    const program = East.function([], PlanPayloadType, ($) => copiesPayload($, indexes));
    const { platform } = await h.platform(program);
    StateRuntime.initializeStore(new UIStore());
    // And the rows a builder's reader holds, which a kind's seams read through `schedule_cell_rows` (#1771).
    const implementations = [...platform, ...ScheduleCellRowsImpl];
    implementations.push(...createRecordSliceImplementation(() => implementations));
    return East.compile(program, implementations)() as Payload;
}

/**
 * The tiles a reader read of every step with a time, every case's, as it hands them to each kind of the record (#1771):
 * one set of rows under one handle, which the kinds read through their one source share.
 */
function tilesOf(steps: ReadonlyMap<string, Step>): ValueTypeOf<typeof ScheduleCellReadType> {
    const rows = [...steps].filter(([, step]) => step.start.type === "some").map(([key, step]) => ({ key, row: tileOf(step) }));
    return variant("rows", holdCellRows(() => rows));
}

/** A kind's events over the week, as it draws them from the tiles: each one's key and title. */
const drawn = (kind: Payload["events"][number], cells: ValueTypeOf<typeof ScheduleCellReadType>, drafts = NO_DRAFTS) => {
    const items = kind.planItems(asTimeInstant(MONDAY), asTimeInstant(NEXT_MONDAY), drafts, cells);
    assert.equal(items.type, "some");
    return items.type === "some" ? items.value.map((item) => [item.key, item.title]) : [];
};

describe("a kind of one case drawn from the copies a series index holds (#1826)", () => {
    test("built over copies holding the steps' `kind`: every kind's cells are the tiles, and building reads no step", async () => {
        const payload = await payloadOf([TIME, TILES, MONTH]);
        assert.deepEqual(payload.events.map((kind) => kind.key), ["run", "setup", "shift"]);
        for (const kind of payload.events) {
            assert.ok(isTypeEqual(fromEastTypeValue(kind.cellsType), ArrayType(StructType({ key: StringType, row: fx.CopyStepTile }))), kind.key);
        }
        assert.deepEqual(stepReads(), [], "building the payload reads no step");
    });

    test("each kind draws its own case's steps alone from the tiles of every case, held to it by each tile's `kind`", async () => {
        const [run, setup, shift] = (await payloadOf([TIME, TILES, MONTH])).events;
        const held = await heldSteps();
        const cells = tilesOf(held);
        assert.deepEqual(drawn(run!, cells), [["S-02", "Brochures"], ["S-04", "Catalogues"], ["S-06", "Posters"]]);
        assert.deepEqual(drawn(setup!, cells), [["S-01", "4 plates"], ["S-03", "2 plates"], ["S-05", "8 plates"]]);
        assert.deepEqual(drawn(shift!, cells), [["S-07", "Crew of 3"], ["S-08", "Crew of 3"], ["S-09", "Crew of 2"]]);
    });

    test("a draft is held to its case by its row — a setup made a run moves kinds, a shift deleted and a shift made anew — and one its session cannot read by its tile", async () => {
        const [run, setup, shift] = (await payloadOf([TIME, TILES, MONTH])).events;
        const held = await heldSteps();
        const cells = tilesOf(held);
        // The setup S-03 drafted into a run — its tile still a setup's — the shift S-09 deleted, and a shift no tile holds;
        // and the setup S-01's draft one its session cannot read, which leaves the tile held: drawn by its tile's kind alone.
        const proofs: Step = { ...held.get("S-03")!, kind: variant("run", { title: "Proofs", sheets: 2000 }) };
        const added: Step = { ...held.get("S-09")!, start: some(new Date("2026-10-07T06:00:00Z")), end: some(new Date("2026-10-07T14:00:00Z")),
            kind: variant("shift", { people: 4n }), operator: none, notes: "" };
        const drafts = draftsOf([
            ["S-01", stepDraft(variant("invalid", "not a step"))],
            ["S-03", stepDraft(variant("value", proofs))],
            ["S-09", stepDraft(variant("missing", null))],
            ["S-12", stepDraft(variant("value", added))],
        ]);
        assert.deepEqual(drawn(run!, cells, drafts), [["S-02", "Brochures"], ["S-03", "Proofs"], ["S-04", "Catalogues"], ["S-06", "Posters"]]);
        assert.deepEqual(drawn(setup!, cells, drafts), [["S-01", "4 plates"], ["S-05", "8 plates"]]);
        assert.deepEqual(drawn(shift!, cells, drafts), [["S-07", "Crew of 3"], ["S-08", "Crew of 3"], ["S-12", "Crew of 4"]]);
        // Each drawn on the machines of its kind, from its tile's `on`, or its draft's.
        const proofsItem = run!.planItems(asTimeInstant(MONDAY), asTimeInstant(NEXT_MONDAY), drafts, cells);
        assert.deepEqual(proofsItem.type === "some" ? proofsItem.value.map((item) => item.resource) : [],
            [some({ kind: "press", key: "P1" }), some({ kind: "press", key: "P1" }), some({ kind: "press", key: "P1" }), some({ kind: "press", key: "P2" })]);
    });

    test("each kind's backlog is its own case's steps with no time alone: every case's read whole beside the cells, each drawn as its tile, sized by its row", async () => {
        const [run, setup, shift] = (await payloadOf([TIME, TILES, MONTH])).events;
        const cells = tilesOf(await heldSteps());
        const backlog = async (kind: Payload["events"][number]) =>
            (await h.ready(() => kind.planUnscheduled(asTimeInstant(MONDAY), asTimeInstant(NEXT_MONDAY), NO_DRAFTS, cells)))
                .map((item) => [item.key, item.title, item.minutes]);
        // Leaflets of 16,000 sheets: two hours, which no tile holds.
        assert.deepEqual(await backlog(run!), [["S-10", "Leaflets", 120n]]);
        assert.deepEqual(await backlog(setup!), []);
        assert.deepEqual(await backlog(shift!), [["S-11", "Crew of 2", 0n]]);
        // Read through the interval index under the unset start, never a window of steps.
        const reads = stepReads();
        assert.ok(reads.length > 0);
        assert.ok(reads.every((request) => (request.query.get("index") ?? undefined) === TIME && request.kind !== "runs"), "the backlog alone, through the interval index");
    });

    test("refused where the copy leaves the steps' `kind` out, naming the field and the copy's fields", async () => {
        await assert.rejects(payloadOf([TIME, LABELS, MONTH]),
            new RegExp(String.raw`^.*Schedule\.events\.kinds: "Print run": \`field\` names "kind", and the copy the series index "${LABELS}" holds of each event ` +
                String.raw`\(on, start, end, state, label\) has no such field — give it "kind" in the index's \`value\`, as the row holds it$`));
    });

    test("refused, before the copy is held to the case, where the source lists another series index beside the copies'", async () => {
        await assert.rejects(payloadOf([TIME, LABELS, ROWS, MONTH]),
            new RegExp(String.raw`^.*Plan: events\.run's source lists the series index "${LABELS}", whose entries are copies of its events, beside ` +
                String.raw`"${ROWS}" — a kind drawn from copies reads every cell through their index: list "${LABELS}" alone$`));
    });
});
