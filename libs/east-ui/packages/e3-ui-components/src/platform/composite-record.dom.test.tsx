/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * End-to-end composite-record UI verification against the real `e3-web` engine
 * (`e3Harness`, no stand-ins):
 * - `RecordRuntime`: handle cache stability (`Object.is` + deep freeze),
 *   `externalSourceForId`, and redeploy source-drift detection;
 * - `RecordDrafts`: mid-draft background `erp` fed-load sync reconciles
 *   without staling an unrelated pending `own` draft;
 * - Composite `<Sheet>` & `<Plan>` fail-closed locks: external `erp` rows,
 *   author `locked: (r, k) => Option<String>`, and throwing user `locked`
 *   callbacks all lock fail-closed while unlocked `own` rows edit & save.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, within } from "@testing-library/react";
import {
    ArrayType, DateTimeType, DictType, East, IntegerType, OptionType, StringType, StructType, VariantType,
    equalFor, none, printFor, some, variant, type ValueTypeOf,
} from "@elaraai/east";
import { Reactive, UIComponentType } from "@elaraai/east-ui/internal";
import { Editing } from "@elaraai/east-ui/internal";
import { EditSession, getRegisteredPlatformImplementations, liftDraft, type EntryVersion } from "@elaraai/east-ui-components";
import { Data, Flowchart, Plan, Record, Schedule, Sheet } from "@elaraai/e3-ui/internal";
import e3 from "@elaraai/e3";
import { act, e3Harness, settle } from "../e3-web-mount.test-utils.js";
import { boundFrame } from "../sheet/frame.test-utils.js";
import { defaultRecordRuntime } from "./record-runtime.js";
import { RecordDrafts, type RecordDraftsBinding } from "../shared/records/drafts.js";
import "../sheet/frame/index.js";
import "../plan/index.js";
import "../flowchart/index.js";

const OrderRow = StructType({
    code: StringType,
    title: StringType,
    qty: IntegerType,
    approved: StringType,
});
type OrderRowValue = ValueTypeOf<typeof OrderRow>;

const ErpItem = StructType({
    id: StringType,
    title: StringType,
    qty: IntegerType,
});

const erpFeed = e3.input("comp_erp_feed", ArrayType(ErpItem), variant("value", [
    { id: "ERP-1", title: "Steel Coil", qty: 10n },
]));

const erpLoadTask = e3.task(
    "comp_erp_load_task",
    [erpFeed],
    East.function([ArrayType(ErpItem)], DictType(StringType, OrderRow), ($, items) => {
        const out = $.let(new Map(), DictType(StringType, OrderRow));
        $.for(items, ($, item) => {
            $(out.insert(item.id, { code: item.id, title: item.title, qty: item.qty, approved: "erp" }));
        });
        return out;
    }),
);

const orders = e3.recordComposite("comp_orders", OrderRow, {
    sources: (source) => ({
        erp: source.loadDiff(StringType, erpLoadTask, East.function([DictType(StringType, OrderRow)], DictType(StringType, OrderRow), (_$, d) => d)),
        own: source.mutations(StringType),
    }),
    initial: {
        own: new Map<string, OrderRowValue>([
            ["PLAN-1", { code: "PLAN-1", title: "Local Draft", qty: 5n, approved: "no" }],
            ["PLAN-2", { code: "PLAN-2", title: "Finance Approved", qty: 8n, approved: "yes" }],
        ]),
    },
    indexes: (index) => ({
        by_approved: index.on(["approved"]),
    }),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

const TaskRow = StructType({
    title: StringType,
    press: StringType,
    start: OptionType(DateTimeType),
    end: OptionType(DateTimeType),
    status: StringType,
});
type TaskRowValue = ValueTypeOf<typeof TaskRow>;

const PressRow = StructType({ name: StringType });

const presses = e3.record("comp_presses", DictType(StringType, PressRow), {
    initial: new Map([["p1", { name: "Press 1" }]]),
});

const erpTaskFeed = e3.input("comp_plan_erp_feed", ArrayType(StructType({
    id: StringType, title: StringType, press: StringType,
})), variant("value", [
    { id: "ERP-J1", title: "ERP Run", press: "p1" },
]));

const erpPlanTask = e3.task(
    "comp_plan_erp_task",
    [erpTaskFeed],
    East.function([erpTaskFeed.type], DictType(StringType, TaskRow), ($, items) => {
        const out = $.let(new Map(), DictType(StringType, TaskRow));
        const s = $.const(new Date(Date.UTC(2026, 9, 5, 8)), DateTimeType);
        const e = $.const(new Date(Date.UTC(2026, 9, 5, 10)), DateTimeType);
        $.for(items, ($, item) => {
            $(out.insert(item.id, { title: item.title, press: item.press, start: some(s), end: some(e), status: "open" }));
        });
        return out;
    }),
);

const planJobs = e3.recordComposite("comp_plan_jobs", TaskRow, {
    sources: (source) => ({
        erp: source.loadDiff(StringType, erpPlanTask, East.function([DictType(StringType, TaskRow)], DictType(StringType, TaskRow), (_$, d) => d)),
        own: source.mutations(StringType),
    }),
    initial: {
        own: new Map<string, TaskRowValue>([
            ["OWN-J1", {
                title: "Editable Plan Run",
                press: "p1",
                start: some(new Date(Date.UTC(2026, 9, 5, 11))),
                end: some(new Date(Date.UTC(2026, 9, 5, 13))),
                status: "open",
            }],
        ]),
    },
    indexes: (index) => ({
        by_time: index.interval({ from: "start", to: "end" }),
        totals_by_press_day: index.summary({ key: "press", from: "start", to: "end", tile: "day" }),
    }),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

const seqOrders = e3.recordComposite("comp_seq_orders", OrderRow, {
    sources: (source) => ({
        erp: source.loadDiff(StringType, erpLoadTask, East.function([DictType(StringType, OrderRow)], DictType(StringType, OrderRow), (_$, d) => d)),
        own: source.mutations(IntegerType),
        wms: source.loadDiff(StringType, erpLoadTask, East.function([DictType(StringType, OrderRow)], DictType(StringType, OrderRow), (_$, d) => d)),
    }),
    initial: {
        own: new Map<bigint, OrderRowValue>([
            [5n, { code: "5", title: "Own Five", qty: 5n, approved: "no" }],
        ]),
    },
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

const FlowStateRow = StructType({ label: StringType });
type FlowStateValue = ValueTypeOf<typeof FlowStateRow>;
const FlowEdgeRow = StructType({ from: VariantType({ erp: StringType, own: StringType }), to: VariantType({ erp: StringType, own: StringType }) });
type FlowEdgeValue = ValueTypeOf<typeof FlowEdgeRow>;

const flowErpStatesTask = e3.task(
    "comp_flow_erp_states",
    [erpFeed],
    East.function([ArrayType(ErpItem)], DictType(StringType, FlowStateRow), (_$, _items) => {
        const out = _$.let(new Map(), DictType(StringType, FlowStateRow));
        _$(out.insert("ERP_S", { label: "ERP Step" }));
        return out;
    }),
);

const flowStates = e3.recordComposite("comp_flow_states", FlowStateRow, {
    sources: (source) => ({
        erp: source.loadDiff(StringType, flowErpStatesTask, East.function([DictType(StringType, FlowStateRow)], DictType(StringType, FlowStateRow), (_$, d) => d)),
        own: source.mutations(StringType),
    }),
    initial: {
        own: new Map<string, FlowStateValue>([
            ["OWN_S", { label: "Own Step" }],
        ]),
    },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const flowErpEdgesTask = e3.task(
    "comp_flow_erp_edges",
    [erpFeed],
    East.function([ArrayType(ErpItem)], DictType(StringType, FlowEdgeRow), ($, _items) => {
        const out = $.let(new Map(), DictType(StringType, FlowEdgeRow));
        const from = $.const(variant("own", "OWN_S"), VariantType({ erp: StringType, own: StringType }));
        const to = $.const(variant("erp", "ERP_S"), VariantType({ erp: StringType, own: StringType }));
        $(out.insert("ERP_E", { from, to }));
        return out;
    }),
);

const flowEdges = e3.recordComposite("comp_flow_edges", FlowEdgeRow, {
    sources: (source) => ({
        erp: source.loadDiff(StringType, flowErpEdgesTask, East.function([DictType(StringType, FlowEdgeRow)], DictType(StringType, FlowEdgeRow), (_$, d) => d)),
        own: source.mutations(StringType),
    }),
    initial: { own: new Map<string, FlowEdgeValue>() },
    mutations: (mutation) => ({ patch: mutation.patch() }),
});

const h = e3Harness({
    "composite/orders": { erpFeed, erpLoadTask, orders, presses, erpTaskFeed, erpPlanTask, planJobs, seqOrders, flowErpStatesTask, flowStates, flowErpEdgesTask, flowEdges },
}, { measure: false });

const compositeSheetExample = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const rec = $.let(Record.bind(orders));
        return Sheet({
            record: rec,
            name: "comp-orders-sheet",
            columns: {
                code: Sheet.column.text(OrderRow, { header: "Code", width: "120px" }),
                title: Sheet.column.text(OrderRow, { header: "Title", width: "200px" }),
                qty: Sheet.column.integer(OrderRow, { header: "Qty", width: "90px" }),
                approved: Sheet.column.text(OrderRow, { header: "Approved", width: "90px" }),
            },
            keyField: "code",
            locked: (row) => row.approved.equal("yes").ifElse(
                () => East.value(some("Approved by finance"), OptionType(StringType)),
                () => East.value(none, OptionType(StringType)),
            ),
            inspector: true,
        });
    }))),
};

const compositePlanExample = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const jobsRec = $.let(Record.bind(planJobs));
        const pressData = $.let(Data.bind(presses));
        const axis = $.const(Plan.axis({
            window: { min: new Date(Date.UTC(2026, 9, 5, 0)), max: new Date(Date.UTC(2026, 9, 6, 0)) },
            resolution: "hour",
            resolutions: ["hour", "day"],
        }));
        return Plan({
            id: "comp-plan",
            axis,
            data: pressData,
            inspector: true,
            series: [
                Plan.series.resources(PressRow, {
                    key: "presses",
                    title: "Presses",
                    label: (p) => p.name,
                }),
            ],
            events: {
                jobs: Schedule.events(jobsRec, {
                    name: "Job",
                    icon: "wrench",
                    title: "title",
                    start: "start",
                    end: "end",
                    resource: { field: "press", of: "presses" },
                }),
            },
        });
    }))),
};

const throwingLockSheetExample = {
    fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
        const rec = $.let(Record.bind(orders));
        return Sheet({
            record: rec,
            name: "comp-orders-throw-lock",
            columns: {
                code: Sheet.column.text(OrderRow, { header: "Code", width: "120px" }),
                title: Sheet.column.text(OrderRow, { header: "Title", width: "200px" }),
            },
            edits: { insertRows: false },
            keyField: "code",
            locked: (row) => {
                // Force a runtime East error (division by zero) inside the author's lock callback.
                const boom = row.qty.divide(0n);
                return boom.equal(0n).ifElse(
                    () => East.value(none, OptionType(StringType)),
                    () => East.value(none, OptionType(StringType)),
                );
            },
        });
    }))),
};

const bindOrdersFn = East.function([], undefined, () => Record.bind(orders));

const planJobsPagedBinding = East.function([], undefined, () => Data.bindPaged(planJobs, { indexes: ["by_time", "totals_by_press_day"] }));

describe("Composite records end-to-end on e3-web", () => {
    test("RecordRuntime caches deeply frozen composite sources, refreshes on redeploy, and identifies external source keys", async () => {
        await h.mount(compositeSheetExample);
        await settle();

        // Handle cache returns stable Object.is identity with deeply frozen binding, sources, mutate, commit, and draft.
        const makeHandle = East.compile(bindOrdersFn, getRegisteredPlatformImplementations());
        const h1 = makeHandle() as {
            binding: { name: string; sources: readonly { name: string; external: boolean }[] };
            mutate: unknown; commit: unknown; draft: unknown;
        };
        const h2 = makeHandle() as typeof h1;
        expect(Object.is(h1, h2)).toBe(true);
        expect(Object.isFrozen(h1)).toBe(true);
        expect(Object.isFrozen(h1.binding)).toBe(true);
        expect(Object.isFrozen(h1.binding.sources)).toBe(true);
        expect(Object.isFrozen(h1.mutate)).toBe(true);
        expect(Object.isFrozen(h1.commit)).toBe(true);
        expect(Object.isFrozen(h1.draft)).toBe(true);
        expect(h1.binding.sources).toEqual([
            { name: "erp", external: true },
            { name: "own", external: false },
        ]);

        // Redeploy version transition eagerly refreshes deployed describe signatures.
        defaultRecordRuntime.observeDeployment("pkg-v1");
        defaultRecordRuntime.observeDeployment("pkg-v2");
        await settle();

        expect(defaultRecordRuntime.deployedExternalSourcesOf("comp_orders")).toEqual(["erp"]);
        // Canonical record name normalization works for `.records.<name>@<index>` and `<name>#<key>` forms.
        expect(defaultRecordRuntime.deployedExternalSourcesOf(".records.comp_orders@by_approved")).toEqual(["erp"]);
        expect(defaultRecordRuntime.externalSourceForId(".records.comp_orders#slot", orders.type.key, '.erp "ERP-1"', ["erp"])).toBe("erp");
        expect(defaultRecordRuntime.externalSourceForId("comp_orders", orders.type.key, '.erp "ERP-1"', ["erp"])).toBe("erp");
        expect(defaultRecordRuntime.externalSourceForId("comp_orders", orders.type.key, '.own "PLAN-1"', ["erp"])).toBeUndefined();
        expect(defaultRecordRuntime.sourceDriftOf("comp_orders")).toBeNull();

        // Drift subscription is isolated from general record channel traffic (history/read polls must not trigger extra builder renders).
        let driftNotifications = 0;
        const unsubDrift = defaultRecordRuntime.subscribeRecord("comp_orders", () => { driftNotifications += 1; });
        const versionBefore = defaultRecordRuntime.getRecordVersion("comp_orders");
        try {
            (h1 as unknown as { history: () => unknown }).history();
            await settle();
            expect(driftNotifications).toBe(0);
            expect(defaultRecordRuntime.getRecordVersion("comp_orders")).toBe(versionBefore);
        } finally {
            unsubDrift();
        }
    });

    test("RecordDrafts reconciles silently when a background ERP fed load commits while an own draft is pending", async () => {
        await h.install({ fn: planJobsPagedBinding });
        const binding = East.compile(planJobsPagedBinding, getRegisteredPlatformImplementations())() as unknown as RecordDraftsBinding;
        binding.revision();
        await settle();

        const rev0 = binding.revision();
        expect(rev0.type).toBe("some");
        if (rev0.type !== "some") return;

        const CompositeKey = planJobs.type.key;
        const printKey = printFor(CompositeKey);
        const draftType = Editing.Types.Draft(TaskRow);
        const session = new EditSession<undefined>({
            sourceId: planJobs.name,
            entryType: TaskRow,
            draftType,
            keyType: CompositeKey,
            apply: () => variant("applied", { revision: none }),
            patch: undefined,
            refresh: undefined,
        });
        session.observeBase(variant("revision", rev0.value));

        const version = (value: TaskRowValue | undefined): EntryVersion<undefined> =>
            ({ draft: value === undefined ? undefined : liftDraft(draftType, value), wire: undefined, place: some(variant("keyOrder", null)) });

        const ownKey = printKey(variant("own", "OWN-J1"));
        const beforeRow: TaskRowValue = {
            title: "Editable Plan Run",
            press: "p1",
            start: some(new Date(Date.UTC(2026, 9, 5, 11))),
            end: some(new Date(Date.UTC(2026, 9, 5, 13))),
            status: "open",
        };
        const afterRow: TaskRowValue = {
            title: "Editable Plan Run Shifted",
            press: "p1",
            start: some(new Date(Date.UTC(2026, 9, 5, 14))),
            end: some(new Date(Date.UTC(2026, 9, 5, 16))),
            status: "open",
        };
        expect(session.record([{ id: ownKey, before: version(beforeRow), after: version(afterRow) }], "typed", "Edit own")).toBe(true);

        const drafts = new RecordDrafts(binding, session);
        expect(drafts.preview().get(ownKey)?.state).toBe("previewed");

        // Trigger a real background ERP fed load (new ERP-J2 + updated ERP-J1) while the `own` draft stays open.
        await h.write(erpTaskFeed, [
            { id: "ERP-J1", title: "ERP Run v2", press: "p1" },
            { id: "ERP-J2", title: "ERP Run 2", press: "p1" },
        ]);
        await h.run();
        await settle();

        const rev1 = binding.revision();
        expect(rev1.type === "some" && !equalFor(StringType)(rev1.value, rev0.value)).toBe(true);
        // First call kicks off rowsAll fetch at rev1; after settle, `RecordDrafts` silently reconciles
        // the unchanged `own` row and returns `state: "previewed"` (NOT `"stale"`).
        drafts.preview();
        await settle();
        expect(drafts.preview().get(ownKey)?.state).toBe("previewed");
        const liveRows = await h.read(planJobs);
        expect(liveRows.get(variant("erp", "ERP-J2"))?.title).toBe("ERP Run 2");
        expect(liveRows.get(variant("own", "OWN-J1"))?.title).toBe("Editable Plan Run");
    });

    test("Composite Sheet locks external ERP rows and finance-approved rows while allowing unlocked own edits and composite auto-keyed inserts", async () => {
        const restore = boundFrame(400);
        try {
            const { container } = await h.mount(compositeSheetExample);
            await settle();

            // All 3 rows (1 ERP fed + 2 own seeded) render in the Sheet.
            expect(container.textContent).toContain("Steel Coil");
            expect(container.textContent).toContain("Local Draft");
            expect(container.textContent).toContain("Finance Approved");

            // External ERP row and finance-approved own row carry data-locked, while PLAN-1 does not.
            const lockedRows = container.querySelectorAll("tr[data-locked], [role='row'][data-locked]");
            expect(lockedRows.length).toBe(2);
            // Clicking the ERP row shows the composite external-source lock indicator in the inspector and disables Delete.
            const erpCell = [...container.querySelectorAll("td, [role='gridcell']")].find((el) => el.textContent?.includes("Steel Coil"));
            expect(erpCell).toBeDefined();
            await act(async () => { fireEvent.mouseDown(erpCell!, { button: 0 }); });
            await settle();
            expect(container.querySelector("[data-inspector-lock]")?.getAttribute("aria-label")).toBe('Managed by external source "erp"');
            expect(container.querySelector<HTMLButtonElement>('[data-inspector-action="delete"]')?.disabled).toBe(true);
            // Clicking the finance-approved own row shows the author's lock reason in the inspector.
            const finCell = [...container.querySelectorAll("td, [role='gridcell']")].find((el) => el.textContent?.includes("Finance Approved"));
            expect(finCell).toBeDefined();
            await act(async () => { fireEvent.mouseDown(finCell!, { button: 0 }); });
            await settle();
            expect(container.querySelector("[data-inspector-lock]")?.getAttribute("aria-label")).toBe("Approved by finance");
            expect(container.querySelector<HTMLButtonElement>('[data-inspector-action="delete"]')?.disabled).toBe(true);
            // Clicking the unlocked own row shows no lock and enables Delete.
            const ownCell = [...container.querySelectorAll("td, [role='gridcell']")].find((el) => el.textContent?.includes("Local Draft"));
            expect(ownCell).toBeDefined();
            await act(async () => { fireEvent.mouseDown(ownCell!, { button: 0 }); });
            await settle();
            expect(container.querySelector("[data-inspector-lock]")).toBeNull();
            expect(container.querySelector<HTMLButtonElement>('[data-inspector-action="delete"]')?.disabled).toBe(false);

            // Edit the unlocked `own` row's title via the inspector form AND duplicate the external ERP row into `.own`, then Save.
            const titleInput = [...container.querySelectorAll<HTMLInputElement>('[data-inspector-fields="form"] input')]
                .find((el) => equalFor(StringType)(el.value, "Local Draft"));
            expect(titleInput).toBeDefined();
            await act(async () => {
                fireEvent.change(titleInput!, { target: { value: "Edited Local Draft" } });
                fireEvent.blur(titleInput!);
            });
            await settle();

            // Duplicate the unlocked row to verify composite auto-keyed insert into `.own`.
            const dupBtn = container.querySelector<HTMLButtonElement>('[data-inspector-action="duplicate"]');
            expect(dupBtn).not.toBeNull();
            expect(dupBtn!.disabled).toBe(false);
            await act(async () => { fireEvent.click(dupBtn!); });
            await settle();

            const saveBtn = within(container).getByRole("button", { name: "Save" });
            await act(async () => { fireEvent.click(saveBtn); });
            await settle();

            const saved = await h.read(orders);
            expect(saved.get(variant("own", "PLAN-1"))?.title).toBe("Edited Local Draft");
            expect(saved.get(variant("erp", "ERP-1"))?.title).toBe("Steel Coil");
            // Newly duplicated row was minted inside `.own` (now 3 `.own` rows + 1 `.erp` row = 4).
            expect(saved.size).toBe(4);
        } finally {
            restore();
        }
    });

    test("Paged Composite Sheet with non-last Integer solution source seeks `.own` last key and mints `.own 6` past `.own 5`", async () => {
        const pagedIntSheetExample = {
            fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
                const rec = $.let(Record.bind(seqOrders));
                const paged = $.let(Data.bindPaged(seqOrders));
                return Sheet({
                    record: rec,
                    window: paged,
                    name: "comp-seq-orders-sheet",
                    columns: {
                        code: Sheet.column.text(OrderRow, { header: "Code", width: "100px" }),
                        title: Sheet.column.text(OrderRow, { header: "Title", width: "180px" }),
                        qty: Sheet.column.integer(OrderRow, { header: "Qty", width: "80px" }),
                        approved: Sheet.column.text(OrderRow, { header: "Approved", width: "80px" }),
                    },
                    inspector: true,
                });
            }))),
        };
        const restore = boundFrame(400);
        try {
            const { container } = await h.mount(pagedIntSheetExample);
            await settle();

            expect(container.textContent).toContain("Own Five");
            const ownCell = [...container.querySelectorAll("td, [role='gridcell']")].find((el) => el.textContent?.includes("Own Five"));
            expect(ownCell).toBeDefined();
            await act(async () => { fireEvent.mouseDown(ownCell!, { button: 0 }); });
            await settle();

            // Duplicate `.own 5` — `scheduleLastKeyInCase` must seek `.own` (ignoring `.wms` after it) and mint `.own 6`.
            // Paged `lastKey` warms `seek` and its 1-row tail `page` lazily on first demand, then mints `.own 6`.
            const dupBtn = container.querySelector<HTMLButtonElement>('[data-inspector-action="duplicate"]');
            expect(dupBtn).not.toBeNull();
            for (let attempt = 0; attempt < 3; attempt++) {
                await act(async () => { fireEvent.click(dupBtn!); });
                await settle();
                const saveBtnNow = within(container).queryByRole("button", { name: "Save" }) as HTMLButtonElement | null;
                if (saveBtnNow !== null && !saveBtnNow.disabled) break;
            }

            const saveBtn = within(container).getByRole("button", { name: "Save" });
            expect((saveBtn as HTMLButtonElement).disabled).toBe(false);
            await act(async () => { fireEvent.click(saveBtn); });
            await settle();

            const saved = await h.read(seqOrders);
            expect(saved.get(variant("own", 6n))?.title).toBe("Own Five");
        } finally {
            restore();
        }
    });

    test("Composite Flowchart locks external states and refuses deleting an unlocked state with a locked incident edge", async () => {
        const compositeFlowchartExample = {
            fn: East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
                const statesRec = $.let(Record.bind(flowStates));
                const edgesRec = $.let(Record.bind(flowEdges));
                return Flowchart({
                    name: "comp-flow",
                    states: Flowchart.states(statesRec, { label: "label" }),
                    transitions: Flowchart.transitions(edgesRec, { from: "from", to: "to" }),
                });
            }))),
        };
        const { container } = await h.mount(compositeFlowchartExample);
        await settle();

        expect(container.textContent).toContain("ERP Step");
        expect(container.textContent).toContain("Own Step");
        // External ERP state carries data-locked while own state does not.
        const lockedNode = container.querySelector<HTMLElement>('[data-flowchart-node][data-locked]');
        expect(lockedNode).not.toBeNull();
        expect(lockedNode!.textContent).toContain("ERP Step");

        // Selecting the unlocked Own Step and clicking Delete in the inspector refuses because its incident ERP edge is locked.
        const ownNode = [...container.querySelectorAll<HTMLElement>("[data-flowchart-node]")].find((el) => el.textContent?.includes("Own Step"));
        expect(ownNode).toBeDefined();
        await act(async () => { fireEvent.click(ownNode!); });
        await settle();
        const delBtn = container.querySelector<HTMLButtonElement>('[data-inspector-action="delete"]');
        expect(delBtn).not.toBeNull();
        await act(async () => { fireEvent.click(delBtn!); });
        await settle();

        // Refusal message appears in footer and Own Step remains intact.
        expect(container.textContent).toContain("locked");
        expect(container.textContent).toContain("Own Step");
    });

    test("Composite Sheet fails closed when the author's locked callback throws", async () => {
        const restore = boundFrame(400);
        try {
            const { container } = await h.mount(throwingLockSheetExample);
            await settle();

            expect(container.textContent).toContain("Steel Coil");
            expect(container.textContent).toContain("Local Draft");
            expect(container.textContent).toContain("Finance Approved");
            // Every row locks fail-closed when the user lock predicate throws.
            expect(container.querySelectorAll("tr[data-locked], [role='row'][data-locked]").length).toBe(3);
        } finally {
            restore();
        }
    });

    test("Composite Plan renders external ERP jobs locked and allows selecting them to inspect the composite lock banner", async () => {
        const { container } = await h.mount(compositePlanExample);
        await settle();

        expect(container.textContent).toContain("ERP Run");
        expect(container.textContent).toContain("Editable Plan Run");

        const erpBar = container.querySelector<HTMLElement>("[data-locked]");
        expect(erpBar).not.toBeNull();
        await act(async () => { fireEvent.click(erpBar!); });
        await settle();
        const inspector = container.querySelector("[data-plan-inspector]");
        expect(inspector?.getAttribute("data-plan-inspector")).toBe("event");
        expect(container.querySelector("[data-inspector-locked]")?.textContent).toContain('Managed by external source "erp"');
        const editsFieldset = container.querySelector<HTMLFieldSetElement>("fieldset[data-inspector-edits]");
        expect(editsFieldset?.disabled).toBe(true);
    });
});
