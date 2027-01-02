/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The pages record in e3 (#992): a solution declares `e3.record("pages",
 * Studio.Types.Pages, …)` with its patch mutation, and every operator
 * action is one patch commit through it — a save (R1), a publish and a revert
 * (R3), a new page and a saved template (R8). A save drafted on a stale page
 * is a conflict, and nothing is overwritten (R2). A redeploy
 * that adds a component keeps the record as it is: no migration runs (R7).
 * The canvas's own Apply, `Studio.save`, commits and conflicts the same way
 * (B12, #995). The page library's new page and the builder's Save as template
 * are each one commit, and a name another write took first is refused in the
 * words their popovers show (D5, D7, #997). The publish preview's Publish is
 * one commit, and one another publish overtook is refused in the preview's
 * words (E6, #998). The builder's Apply of a page's starting filters,
 * `Studio.saveFilters`, is one commit on them, and a Save of the placements
 * beside it, drafted over the same read, lands too (#1673). Every write
 * leaves an entry its fields — what it is, its project, its title, its tags —
 * as its key and its layout say (#1759). A surface that reads the record a
 * window at a time saves through `Studio.saveAt` and `Studio.saveFiltersAt`,
 * each checked against the entry it read by key and never the record's own
 * read (#1892), and a page's delete is one commit that a newer save refuses
 * (#1895).
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";

import {
    AsyncFunctionType, East, FunctionType, OptionType, PatchType, SortedMap, StringType, StructType, compareFor, diffFor,
    encodeBeast2For, equalFor, none, parseJq, some, variant, type JqNode, type ValueTypeOf,
} from "@elaraai/east";
import e3 from "@elaraai/e3";
import type { RecordPlan } from "@elaraai/e3-types";
import {
    LocalStorage, packageImport, recordHistory, recordMutate, summarizeDelta, workspaceCreate, workspaceDeploy, workspaceGetDataset,
} from "@elaraai/e3-core";
import { InProcessUnitRunner, createTempDir, createTestRepo, removeTempDir, removeTestRepo } from "@elaraai/e3-core/test";
import { Editing, Reactive, Text, UIComponentType } from "@elaraai/east-ui/internal";

import { Record, RecordOutcomeType, ui } from "@elaraai/e3-ui";
import { Studio, StudioKeyType, StudioPagesType, nameWriteRefusal, publishRefusal } from "@elaraai/e3-ui/internal";

import { assertEntry, pageEntry, tagged, templateEntry } from "./entries.js";

type Key = ValueTypeOf<typeof Studio.Types.Key>;
type Entry = ValueTypeOf<typeof Studio.Types.Entry>;
type Pages = ValueTypeOf<typeof Studio.Types.Pages>;
type Page = ValueTypeOf<typeof Studio.Types.Page>;

const keys = compareFor(StudioKeyType);
const sameEntry = equalFor(Studio.Types.Entry);
const sameLayout = equalFor(Studio.Types.Page);
const diffPages = diffFor(StudioPagesType);
const encodePatch = encodeBeast2For(PatchType(StudioPagesType));
const pagesPath = [variant("field", "records"), variant("field", "pages")];
/** The pages record as the builder's Save as template holds it, and the page library: its read — which the page library never makes — and its patch awaited. */
const WriterType = StructType({
    read: FunctionType([], StudioPagesType),
    commit: StructType({ patch: AsyncFunctionType([StringType, PatchType(StudioPagesType)], RecordOutcomeType) }),
});

const publish = East.compile(Studio.publish, []);
const revert = East.compile(Studio.revert, []);
const newPage = East.compile(Studio.newPage, []);
const saveTemplate = East.compile(Studio.saveTemplate, []);

const OVERVIEW_KEY: Key = { project: "ops", page: "overview" };

/** A component the surface lists, and one a later deploy adds. */
const kpiRailFn = East.function([], UIComponentType, (_$) => Text.Root("KPIs"));
const revenueTrendFn = East.function([], UIComponentType, (_$) => Text.Root("Revenue"));
const kpiRail = Studio.component("kpi_rail", { name: "KPI rail", category: "Display", icon: "gauge-high" }, kpiRailFn);
const revenueTrend = Studio.component("revenue_trend", { name: "Revenue trend", category: "Charts", icon: "chart-area", span: 8n }, revenueTrendFn);

/** The Overview's layout: a KPI rail over a trend. */
const OVERVIEW: Page = {
    title: "Overview",
    cells: [
        { key: "c-kpi", parent: none, width: variant("share", 100.0), height: variant("content", null), title: none, content: variant("component", "kpi_rail") },
        { key: "c-trend", parent: none, width: variant("share", 66.67), height: variant("content", null), title: none, content: variant("component", "revenue_trend") },
    ],
    filters: [],
};

/** The pages record, holding the Overview — never published — and its one write. */
const pages = e3.record("pages", StudioPagesType, {
    initial: Studio.value([{ key: OVERVIEW_KEY, tags: ["weekly"], draft: OVERVIEW }]),
    mutations: (mutation) => ({
        patch: mutation.patch(),
    }),
});

describe("the pages record in e3 (#992)", () => {
    let repo: string;
    let tempDir: string;
    let storage: LocalStorage;
    /** Runs a write's program and its patch in this process: what a write leaves is the same on every runner. */
    let runner: InProcessUnitRunner;

    beforeEach(async () => {
        repo = createTestRepo();
        tempDir = createTempDir();
        storage = new LocalStorage(dirname(repo));
        runner = new InProcessUnitRunner({ repo });
        const surface = ui("studio", [], East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const components = $.let([kpiRail]);
            const record = $.let(Record.bind(pages));
            return Studio.Builder({ pages: record, components, project: "ops" });
        }))));
        const zip = join(tempDir, "studio-1.0.0.zip");
        await e3.export(e3.package("studio", "1.0.0", pages, surface), zip);
        await packageImport(storage, repo, zip);
        await workspaceCreate(storage, repo, "main");
        await workspaceDeploy(storage, repo, "main", "studio", "1.0.0");
    });

    afterEach(() => {
        removeTestRepo(repo);
        removeTempDir(tempDir);
    });

    /** The record as it stands. */
    const current = async (): Promise<Pages> => await workspaceGetDataset(storage, repo, "main", pagesPath) as Pages;
    /** One patch through the record's patch door, by an actor. */
    const commit = (patch: unknown, actor: string) =>
        recordMutate(storage, runner, repo, "main", "pages", "patch", [encodePatch(patch as never)], { actor });

    it("R1: a save is one commit on the page, with its actor, its time and its delta", async () => {
        const before = (await current()).get(OVERVIEW_KEY)!;
        if (before.kind.type !== "page") assert.fail("expected a page");
        // The canvas's Apply: the page alone, before and after its draft's cells changed.
        const after: Entry = { ...before, draft: { ...before.draft, cells: [{ ...before.draft.cells[0]!, width: variant("share", 66.67) }, before.draft.cells[1]!] } };
        const saved = await commit(diffPages(new SortedMap([[OVERVIEW_KEY, before]], keys), new SortedMap([[OVERVIEW_KEY, after]], keys)), "ana");
        assert.equal(saved.kind, "committed");

        const history = await recordHistory(storage, repo, "main", "pages");
        assert.equal(history.length, 2, "the deploy's commit, and the save's one");
        const head = history[0]!.commit;
        assert.equal(head.mutation, "patch");
        assert.equal(head.actor, "ana");
        assert.ok(Math.abs(head.at.getTime() - Date.now()) < 60_000, "committed just now");
        if (head.delta.type !== "some") assert.fail("the save's commit carries its delta");
        assert.deepEqual(await summarizeDelta(storage, repo, head.delta.value), [{ target: "primary", insert: 0, update: 1, delete: 0, add: 0 }]);
        assert.ok(sameEntry((await current()).get(OVERVIEW_KEY)!, after));
    });

    it("R2: a save drafted before another landed is a conflict, and the other stands", async () => {
        const before = (await current()).get(OVERVIEW_KEY)!;
        if (before.kind.type !== "page") assert.fail("expected a page");
        const first: Entry = { ...before, draft: { ...before.draft, cells: [before.draft.cells[0]!, { ...before.draft.cells[1]!, width: variant("share", 50.0) }] } };
        const second: Entry = { ...before, draft: { ...before.draft, cells: [before.draft.cells[0]!, { ...before.draft.cells[1]!, width: variant("share", 83.33) }] } };
        assert.equal((await commit(diffPages(new SortedMap([[OVERVIEW_KEY, before]], keys), new SortedMap([[OVERVIEW_KEY, first]], keys)), "ana")).kind, "committed");
        const stale = await commit(diffPages(new SortedMap([[OVERVIEW_KEY, before]], keys), new SortedMap([[OVERVIEW_KEY, second]], keys)), "ben");
        if (stale.kind !== "conflict") assert.fail(`expected a conflict, got ${stale.kind}`);

        assert.ok(sameEntry((await current()).get(OVERVIEW_KEY)!, first), "the first save stands");
        assert.deepEqual((await recordHistory(storage, repo, "main", "pages")).map((entry) => entry.commit.actor)[0], "ana", "the refused save made no commit");
    });

    it("R3: a publish and a revert are one commit each, exact, and the version counts up from 1", async () => {
        assert.equal((await commit(publish(await current(), OVERVIEW_KEY), "ana")).kind, "committed");
        const published = (await current()).get(OVERVIEW_KEY)!;
        if (published.kind.type !== "page" || published.live.type !== "some") assert.fail("expected a published page");
        assert.equal(published.live.value.version, 1n);
        assert.ok(sameLayout(published.live.value.page, published.draft));
        // A publish writes the published version alone: the page's fields are as its seed gave them.
        assertEntry(published, pageEntry(OVERVIEW_KEY, OVERVIEW, some({ version: 1n, page: OVERVIEW }), tagged("weekly")), "the published page");

        // A save, then a revert back to version 1's layout.
        const edited: Entry = { ...published, draft: { ...published.draft, cells: published.draft.cells.slice(1) } };
        assert.equal((await commit(diffPages(new SortedMap([[OVERVIEW_KEY, published]], keys), new SortedMap([[OVERVIEW_KEY, edited]], keys)), "ana")).kind, "committed");
        assert.equal((await commit(revert(await current(), OVERVIEW_KEY), "ben")).kind, "committed");
        assert.ok(sameEntry((await current()).get(OVERVIEW_KEY)!, published), "the draft is version 1's layout again");

        assert.equal((await commit(publish(await current(), OVERVIEW_KEY), "ben")).kind, "committed");
        const again = (await current()).get(OVERVIEW_KEY)!;
        if (again.kind.type !== "page" || again.live.type !== "some") assert.fail("expected a published page");
        assert.equal(again.live.value.version, 2n);

        const history = await recordHistory(storage, repo, "main", "pages");
        assert.deepEqual(history.map((entry) => entry.commit.actor), ["ben", "ben", "ana", "ana", history.at(-1)!.commit.actor], "one commit each");
    });

    it("B12 (#995): the canvas's Apply — Studio.save — is one patch commit on the page, and one drafted before another landed is a conflict that leaves the first standing", async () => {
        const entryPatch = diffFor(OptionType(Studio.Types.Cell));
        const save = East.compileAsync(Studio.save, []) as unknown as
            (handle: unknown, key: Key, batch: unknown) => Promise<ValueTypeOf<typeof Editing.Types.ApplyResult>>;
        const read = await current();
        const overview = read.get(OVERVIEW_KEY)!;
        if (overview.kind.type !== "page") assert.fail("expected a page");
        const cells = overview.draft.cells;
        // The bound record over the repository, as the builder holds it: its
        // read is what the canvas read, and its patch door commits through e3,
        // as the ui task's would.
        const handle = {
            read: () => read,
            history: () => none,
            commit: {
                patch: async (_requestId: string, patch: unknown) => {
                    const outcome = await commit(patch, "ana");
                    switch (outcome.kind) {
                        case "committed": return variant("committed", { commitHash: outcome.commitHash, stateHash: outcome.stateHash });
                        case "conflict": return variant("conflict", { attempts: BigInt(outcome.attempts), detail: outcome.detail === undefined ? none : some(outcome.detail) });
                        case "invalid": return variant("invalid", { message: outcome.message });
                        case "failed": return variant("failed", { exitCode: BigInt(outcome.exitCode), stderr: outcome.stderr });
                        case "timed_out": return variant("timed_out", { ms: BigInt(outcome.ms), stderr: outcome.stderr });
                    }
                },
            },
        };

        // The trend resized to 6 over the cells the canvas read: one commit.
        const applied = await save(handle, OVERVIEW_KEY, {
            requestId: "resize-6", base: variant("snapshot", [...cells]), label: "Resize Revenue trend",
            changes: [{ id: "c-trend", patch: entryPatch(some(cells[1]!), some({ ...cells[1]!, width: variant("share", 50.0) })), place: none }],
        });
        assert.equal(applied.type, "applied");
        const history = await recordHistory(storage, repo, "main", "pages");
        assert.deepEqual(history.map((entry) => [entry.commit.mutation, entry.commit.actor]).slice(0, 1), [["patch", "ana"]]);
        const saved = (await current()).get(OVERVIEW_KEY)!;
        assert.deepEqual(saved.draft.cells.map((c) => [c.key, c.width]), [["c-kpi", variant("share", 100.0)], ["c-trend", variant("share", 50.0)]]);
        // The Save's patch reaches the placements alone: the page's fields are as they were.
        assert.ok(sameEntry(saved, { ...overview, draft: saved.draft }), "what it is, its project, its title, its tags and its published version as they were");

        // A canvas still holding the cells it read before that save resizes
        // the trend to 10: its Apply reaches e3, which refuses it, and the
        // first save stands.
        const stale = await save(handle, OVERVIEW_KEY, {
            requestId: "resize-10", base: variant("snapshot", [...cells]), label: "Resize Revenue trend",
            changes: [{ id: "c-trend", patch: entryPatch(some(cells[1]!), some({ ...cells[1]!, width: variant("share", 83.33) })), place: none }],
        });
        assert.equal(stale.type, "conflict");
        assert.deepEqual((stale.value as { message: string }[]).map((issue) => issue.message), ["The entry changed since this edit began"]);
        const after = (await current()).get(OVERVIEW_KEY)!;
        assert.deepEqual(after.draft.cells.map((c) => c.width), [variant("share", 100.0), variant("share", 50.0)]);
        assert.equal((await recordHistory(storage, repo, "main", "pages")).length, history.length, "the refused save made no commit");
    });

    it("#1673: the builder's Apply of the starting filters — Studio.saveFilters — is one patch commit on them; a Save of the placements drafted over the same read lands beside it; an edit of a filter another write changed since the edit began is a conflict that leaves the first standing", async () => {
        const save = East.compileAsync(Studio.save, []) as unknown as
            (handle: unknown, key: Key, batch: unknown) => Promise<ValueTypeOf<typeof Editing.Types.ApplyResult>>;
        const saveFilters = East.compileAsync(Studio.saveFilters, []) as unknown as
            (handle: unknown, key: Key, batch: unknown) => Promise<ValueTypeOf<typeof Editing.Types.ApplyResult>>;
        const cellPatch = diffFor(OptionType(Studio.Types.Cell));
        const filterPatch = diffFor(OptionType(Studio.Types.PageFilter));
        const jq = (text: string): JqNode => {
            const parsed = parseJq(text);
            if (parsed.program.type === "none") assert.fail(`does not parse: ${text}`);
            return parsed.program.value;
        };
        const nsw = { key: "f-nsw", source: "orders", where: jq(`.region == "NSW"`) };
        // What the builder last read, and its handle over the repository, as B12's.
        let read = await current();
        const overview = read.get(OVERVIEW_KEY)!;
        if (overview.kind.type !== "page") assert.fail("expected a page");
        const handle = {
            read: () => read,
            history: () => none,
            commit: {
                patch: async (_requestId: string, patch: unknown) => {
                    const outcome = await commit(patch, "ana");
                    switch (outcome.kind) {
                        case "committed": return variant("committed", { commitHash: outcome.commitHash, stateHash: outcome.stateHash });
                        case "conflict": return variant("conflict", { attempts: BigInt(outcome.attempts), detail: outcome.detail === undefined ? none : some(outcome.detail) });
                        case "invalid": return variant("invalid", { message: outcome.message });
                        case "failed": return variant("failed", { exitCode: BigInt(outcome.exitCode), stderr: outcome.stderr });
                        case "timed_out": return variant("timed_out", { ms: BigInt(outcome.ms), stderr: outcome.stderr });
                    }
                },
            },
        };
        const cells = overview.draft.cells;
        // One Save, as a history over both sessions sends it: each session's own request, both over the one read —
        // the placements' patch lands on the record the filters' changed.
        const filtered = await saveFilters(handle, OVERVIEW_KEY, {
            requestId: "start-nsw", base: variant("snapshot", []), label: "Add starting filter",
            changes: [{ id: "f-nsw", patch: filterPatch(none, some(nsw)), place: some(variant("ordered", variant("start", null))) }],
        });
        const resized = await save(handle, OVERVIEW_KEY, {
            requestId: "resize-6", base: variant("snapshot", [...cells]), label: "Resize Revenue trend",
            changes: [{ id: "c-trend", patch: cellPatch(some(cells[1]!), some({ ...cells[1]!, width: variant("share", 50.0) })), place: none }],
        });
        assert.deepEqual([filtered.type, resized.type], ["applied", "applied"]);
        const saved = (await current()).get(OVERVIEW_KEY)!;
        assert.deepEqual(saved.draft.filters, [nsw]);
        assert.deepEqual(saved.draft.cells.map((c) => [c.key, c.width]), [["c-kpi", variant("share", 100.0)], ["c-trend", variant("share", 50.0)]]);
        // Neither patch reaches a field the other writes, so both land over the one read (#1759).
        assert.ok(sameEntry(saved, { ...overview, draft: saved.draft }), "what it is, its project, its title, its tags and its published version as they were");
        const history = await recordHistory(storage, repo, "main", "pages");
        assert.deepEqual(history.slice(0, 2).map((entry) => entry.commit.mutation), ["patch", "patch"], "one commit each");

        // Two builders read that Save. One makes the filter South Australia's and saves. The other, still holding
        // New South Wales's, takes it off: its Apply reaches e3, which refuses it — the filter it takes off is no
        // longer the one there — and the first stands.
        read = await current();
        const toSA = { ...nsw, where: jq(`.region == "SA"`) };
        const first = await saveFilters(handle, OVERVIEW_KEY, {
            requestId: "nsw-sa", base: variant("snapshot", [nsw]), label: "Change starting filter",
            changes: [{ id: "f-nsw", patch: filterPatch(some(nsw), some(toSA)), place: none }],
        });
        assert.equal(first.type, "applied");
        const stale = await saveFilters(handle, OVERVIEW_KEY, {
            requestId: "nsw-off", base: variant("snapshot", [nsw]), label: "Remove starting filter",
            changes: [{ id: "f-nsw", patch: filterPatch(some(nsw), none), place: none }],
        });
        if (stale.type !== "conflict") assert.fail(`expected a conflict, got ${stale.type}`);
        assert.deepEqual(stale.value.map((issue) => issue.message), ["The entry changed since this edit began"]);
        // Once it has read the first's Save, its edit of the filter it began from is refused before it writes.
        read = await current();
        const refused = await saveFilters(handle, OVERVIEW_KEY, {
            requestId: "nsw-vic", base: variant("snapshot", [nsw]), label: "Change starting filter",
            changes: [{ id: "f-nsw", patch: filterPatch(some(nsw), some({ ...nsw, where: jq(`.region == "VIC"`) })), place: none }],
        });
        if (refused.type !== "conflict") assert.fail(`expected a conflict, got ${refused.type}`);
        assert.deepEqual(refused.value.map((issue) => issue.message), ["The entry changed since this edit began"]);
        const after = (await current()).get(OVERVIEW_KEY)!;
        assert.deepEqual(after.draft.filters, [toSA]);
        assert.equal((await recordHistory(storage, repo, "main", "pages")).length, history.length + 1, "the refused save made no commit");
    });

    /** The record's patch door over the repository, by an actor, answering as a bound record's does. */
    const door = (actor: string) => async (_requestId: string, patch: ValueTypeOf<ReturnType<typeof PatchType<typeof StudioPagesType>>>): Promise<ValueTypeOf<typeof RecordOutcomeType>> => {
        const outcome = await commit(patch, actor);
        switch (outcome.kind) {
            case "committed": return variant("committed", { commitHash: outcome.commitHash, stateHash: outcome.stateHash });
            case "conflict": return variant("conflict", { attempts: BigInt(outcome.attempts), detail: outcome.detail === undefined ? none : some(outcome.detail) });
            case "invalid": return variant("invalid", { message: outcome.message });
            case "failed": return variant("failed", { exitCode: BigInt(outcome.exitCode), stderr: outcome.stderr });
            case "timed_out": return variant("timed_out", { ms: BigInt(outcome.ms), stderr: outcome.stderr });
            // Only a page's numbered Save is answered any other way, and this door numbers none.
            default: return assert.fail(outcome.kind);
        }
    };

    it("#1892: the canvas's Apply where the record is read a window at a time — Studio.saveAt, and Studio.saveFiltersAt — is one patch commit on the page through the record's write alone, checked against the entry its surface read by key: nothing reads the record whole", async () => {
        const saveAt = East.compileAsync(Studio.saveAt, []);
        const saveFiltersAt = East.compileAsync(Studio.saveFiltersAt, []);
        const cellPatch = diffFor(OptionType(Studio.Types.Cell));
        const filterPatch = diffFor(OptionType(Studio.Types.PageFilter));
        // The record's write, as a surface that pages it holds it: its history and its patch door, and no read of the
        // record — one whole fails on e3 beside a paged read ("record state not loaded").
        const handle = { history: () => none, commit: { patch: door("ana") } };
        // The one entry the surface read by key, through its rows' source.
        let entry: ValueTypeOf<OptionType<typeof Studio.Types.Entry>> = some((await current()).get(OVERVIEW_KEY)!);
        const read = () => entry;
        const overview = (await current()).get(OVERVIEW_KEY)!;
        const cells = overview.draft.cells;

        // The trend resized to 6 over the cells the canvas read: one commit, the page's fields as they were.
        const applied = await saveAt(handle, OVERVIEW_KEY, read, {
            requestId: "resize-6", base: variant("snapshot", [...cells]), label: "Resize Revenue trend",
            changes: [{ id: "c-trend", patch: cellPatch(some(cells[1]!), some({ ...cells[1]!, width: variant("share", 50.0) })), place: none }],
        });
        assert.equal(applied.type, "applied");
        const history = await recordHistory(storage, repo, "main", "pages");
        assert.deepEqual(history.map((commit) => [commit.commit.mutation, commit.commit.actor]).slice(0, 1), [["patch", "ana"]]);
        const saved = (await current()).get(OVERVIEW_KEY)!;
        assert.deepEqual(saved.draft.cells.map((c) => [c.key, c.width]), [["c-kpi", variant("share", 100.0)], ["c-trend", variant("share", 50.0)]]);
        assert.ok(sameEntry(saved, { ...overview, draft: saved.draft }), "what it is, its project, its title, its tags and its published version as they were");

        // A surface still holding the entry it read before that save resizes the trend to 10: its Apply reaches e3,
        // which refuses it, and the first save stands.
        const stale = await saveAt(handle, OVERVIEW_KEY, read, {
            requestId: "resize-10", base: variant("snapshot", [...cells]), label: "Resize Revenue trend",
            changes: [{ id: "c-trend", patch: cellPatch(some(cells[1]!), some({ ...cells[1]!, width: variant("share", 83.33) })), place: none }],
        });
        if (stale.type !== "conflict") assert.fail(`expected a conflict, got ${stale.type}`);
        assert.deepEqual(stale.value.map((issue) => issue.message), ["The entry changed since this edit began"]);
        // Once it has read the entry again, an edit of the cells it began from is refused before it writes.
        entry = some(saved);
        const refused = await saveAt(handle, OVERVIEW_KEY, read, {
            requestId: "resize-4", base: variant("snapshot", [...cells]), label: "Resize Revenue trend",
            changes: [{ id: "c-trend", patch: cellPatch(some(cells[1]!), some({ ...cells[1]!, width: variant("share", 33.33) })), place: none }],
        });
        if (refused.type !== "conflict") assert.fail(`expected a conflict, got ${refused.type}`);
        assert.deepEqual(refused.value.map((issue) => issue.message), ["The entry changed since this edit began"]);
        assert.deepEqual((await current()).get(OVERVIEW_KEY)!.draft.cells.map((c) => c.width), [variant("share", 100.0), variant("share", 50.0)]);
        assert.equal((await recordHistory(storage, repo, "main", "pages")).length, history.length, "the refused saves made no commit");

        // Its starting filters save the same way, beside the placements.
        const nswParsed = parseJq(`.region == "NSW"`).program;
        if (nswParsed.type === "none") assert.fail("the condition does not parse");
        const nsw = { key: "f-nsw", source: "orders", where: nswParsed.value };
        const filtered = await saveFiltersAt(handle, OVERVIEW_KEY, read, {
            requestId: "start-nsw", base: variant("snapshot", []), label: "Add starting filter",
            changes: [{ id: "f-nsw", patch: filterPatch(none, some(nsw)), place: some(variant("ordered", variant("start", null))) }],
        });
        assert.equal(filtered.type, "applied");
        assert.deepEqual((await current()).get(OVERVIEW_KEY)!.draft.filters, [nsw]);

        // An entry the surface no longer holds — deleted elsewhere — is said so, and nothing is written.
        entry = none;
        const gone = await saveAt(handle, OVERVIEW_KEY, read, {
            requestId: "resize-8", base: variant("snapshot", [...saved.draft.cells]), label: "Resize Revenue trend",
            changes: [{ id: "c-trend", patch: cellPatch(some(saved.draft.cells[1]!), some({ ...saved.draft.cells[1]!, width: variant("share", 66.67) })), place: none }],
        });
        if (gone.type !== "conflict") assert.fail(`expected a conflict, got ${gone.type}`);
        assert.deepEqual(gone.value.map((issue) => issue.message), ["The entry was removed since this edit began"]);
    });

    it("#1895: a page's delete is one commit — the entry removed as it was read by key — and one drafted before a newer save landed is a conflict that deletes nothing", async () => {
        const deleteEntry = East.compile(Studio.deleteEntry, []);
        const publishEntry = East.compile(Studio.publishEntry, []);
        const read = (await current()).get(OVERVIEW_KEY)!;
        // Another author publishes the page first: the delete drafted over the entry as it was read is refused.
        assert.equal((await commit(publishEntry(OVERVIEW_KEY, read), "ben")).kind, "committed");
        const stale = await commit(deleteEntry(OVERVIEW_KEY, read), "ana");
        if (stale.kind !== "conflict") assert.fail(`expected a conflict, got ${stale.kind}`);
        const published = (await current()).get(OVERVIEW_KEY)!;
        assertEntry(published, pageEntry(OVERVIEW_KEY, OVERVIEW, some({ version: 1n, page: OVERVIEW }), tagged("weekly")), "the publish stands, and nothing was deleted");

        // Read again, the delete lands: the page, its draft and its published version are gone in one commit.
        assert.equal((await commit(deleteEntry(OVERVIEW_KEY, published), "ana")).kind, "committed");
        assert.equal((await current()).size, 0);
        const history = await recordHistory(storage, repo, "main", "pages");
        assert.deepEqual(history.slice(0, 2).map((entry) => [entry.commit.mutation, entry.commit.actor]), [["patch", "ana"], ["patch", "ben"]], "one commit each");
    });

    it("R8: a saved template and a new page from it are one commit each", async () => {
        const templateKey: Key = { project: "ops", page: "tpl-overview" };
        const detailKey: Key = { project: "ops", page: "detail" };
        assert.equal((await commit(saveTemplate(await current(), OVERVIEW_KEY, templateKey, "Overview layout"), "ana")).kind, "committed");
        assert.equal((await commit(newPage(detailKey, "Detail", some((await current()).get(templateKey)!.draft), tagged()), "ana")).kind, "committed");

        const now = await current();
        // Each holds its key's project and its layout's title, and neither the tags of the page it came from: the entry whole.
        assertEntry(now.get(templateKey), templateEntry(templateKey, { title: "Overview layout", cells: OVERVIEW.cells, filters: [] }), "the template");
        assertEntry(now.get(detailKey), pageEntry(detailKey, { title: "Detail", cells: OVERVIEW.cells, filters: [] }), "the page from it");
        assert.equal((await recordHistory(storage, repo, "main", "pages")).length, 3, "the deploy's commit and one each");
    });

    it("D5, D7 (#997): Save as template and a new page from it are one commit each, as the builder and the page library write them; a name another write took first is refused in their popovers' words", async () => {
        // The builder's Save as template, over what the screen read, and the page
        // library's Create, over the template's layout its card read: one patch
        // commit, and what refused it.
        const saveAs = East.compileAsync(East.asyncFunction([WriterType, StringType], OptionType(StringType), ($, record, name) => {
            const outcome = $.let(record.commit.patch("", Studio.saveTemplate(record.read(), OVERVIEW_KEY, { project: "ops", page: name }, name)));
            return nameWriteRefusal(outcome, name);
        }), []) as unknown as (handle: unknown, name: string) => Promise<ValueTypeOf<OptionType<typeof StringType>>>;
        const create = East.compileAsync(East.asyncFunction([WriterType, StringType, OptionType(Studio.Types.Page)], OptionType(StringType), ($, record, name, template) => {
            const outcome = $.let(record.commit.patch("", Studio.newPage({ project: "ops", page: name }, name, template, new Set())));
            return nameWriteRefusal(outcome, name);
        }), []) as unknown as (handle: unknown, name: string, template: ValueTypeOf<OptionType<typeof Studio.Types.Page>>) => Promise<ValueTypeOf<OptionType<typeof StringType>>>;
        // The record over the repository, its read what the screen last read.
        let read = await current();
        const handle = {
            read: () => read,
            commit: {
                patch: async (_requestId: string, patch: unknown) => {
                    const outcome = await commit(patch, "ana");
                    switch (outcome.kind) {
                        case "committed": return variant("committed", { commitHash: outcome.commitHash, stateHash: outcome.stateHash });
                        case "conflict": return variant("conflict", { attempts: BigInt(outcome.attempts), detail: outcome.detail === undefined ? none : some(outcome.detail) });
                        case "invalid": return variant("invalid", { message: outcome.message });
                        case "failed": return variant("failed", { exitCode: BigInt(outcome.exitCode), stderr: outcome.stderr });
                        case "timed_out": return variant("timed_out", { ms: BigInt(outcome.ms), stderr: outcome.stderr });
                    }
                },
            },
        };

        assert.deepEqual(await saveAs(handle, "Overview template"), none, "D7: saved");
        const stale = read;
        read = await current();
        assert.deepEqual(await create(handle, "Q3 review", some(read.get({ project: "ops", page: "Overview template" })!.draft)), none, "D5: made");
        const now = await current();
        const reviewKey: Key = { project: "ops", page: "Q3 review" };
        const review = now.get(reviewKey)!;
        // The template is the page as last saved, and the page from it a page never published: each entry whole.
        assertEntry(now.get({ project: "ops", page: "Overview template" }),
            templateEntry({ project: "ops", page: "Overview template" }, { title: "Overview template", cells: OVERVIEW.cells, filters: [] }), "the template");
        assertEntry(review, pageEntry(reviewKey, { title: "Q3 review", cells: OVERVIEW.cells, filters: [] }), "the page from it");
        const history = await recordHistory(storage, repo, "main", "pages");
        assert.deepEqual(history.map((entry) => entry.commit.mutation).slice(0, 2), ["patch", "patch"], "one commit each");

        // Screens still holding what they read before those writes landed.
        read = stale;
        assert.deepEqual(await saveAs(handle, "Overview template"), some("Another write took the name Overview template first — choose another"));
        assert.deepEqual(await create(handle, "Q3 review", none), some("Another write took the name Q3 review first — choose another"));
        assert.equal((await recordHistory(storage, repo, "main", "pages")).length, history.length, "the refused writes made no commit");
        assert.ok(sameEntry((await current()).get({ project: "ops", page: "Q3 review" })!, review), "the first write stands");
    });

    it("E6 (#998): the preview's Publish is one commit — the draft live as the next version — and one another publish overtook is refused in the preview's words", async () => {
        // The preview's Publish, over the record as it stands when it commits.
        const publishNow = East.compileAsync(East.asyncFunction([WriterType], OptionType(StringType), ($, record) => {
            const now = $.let(record.read());
            const outcome = $.let(record.commit.patch("", Studio.publish(now, OVERVIEW_KEY)));
            return publishRefusal(outcome);
        }), []) as unknown as (handle: unknown) => Promise<ValueTypeOf<OptionType<typeof StringType>>>;
        // The record over the repository, its read what the preview read.
        const read = await current();
        const handle = {
            read: () => read,
            commit: {
                patch: async (_requestId: string, patch: unknown) => {
                    const outcome = await commit(patch, "ana");
                    switch (outcome.kind) {
                        case "committed": return variant("committed", { commitHash: outcome.commitHash, stateHash: outcome.stateHash });
                        case "conflict": return variant("conflict", { attempts: BigInt(outcome.attempts), detail: outcome.detail === undefined ? none : some(outcome.detail) });
                        case "invalid": return variant("invalid", { message: outcome.message });
                        case "failed": return variant("failed", { exitCode: BigInt(outcome.exitCode), stderr: outcome.stderr });
                        case "timed_out": return variant("timed_out", { ms: BigInt(outcome.ms), stderr: outcome.stderr });
                    }
                },
            },
        };

        assert.deepEqual(await publishNow(handle), none, "published");
        const overview = (await current()).get(OVERVIEW_KEY)!;
        if (overview.kind.type !== "page" || overview.live.type !== "some") assert.fail("expected a published page");
        assert.equal(overview.live.value.version, 1n);
        assert.ok(sameLayout(overview.live.value.page, overview.draft), "the draft is the live version");
        const history = await recordHistory(storage, repo, "main", "pages");
        assert.deepEqual([history[0]!.commit.mutation, history[0]!.commit.actor], ["patch", "ana"], "one commit");

        // A preview still holding the record as it read it before that publish landed.
        assert.deepEqual(await publishNow(handle), some("Another write changed this page first — review it and publish again"));
        assert.equal((await recordHistory(storage, repo, "main", "pages")).length, history.length, "the refused publish made no commit");
        assert.ok(sameEntry((await current()).get(OVERVIEW_KEY)!, overview), "the first publish stands");
    });

    it("R7: a redeploy that adds a component keeps the record as it is — no migration runs", async () => {
        assert.equal((await commit(publish(await current(), OVERVIEW_KEY), "ana")).kind, "committed");
        const before = await recordHistory(storage, repo, "main", "pages");

        const surface = ui("studio", [], East.function([], UIComponentType, (_$) => Reactive.Root(East.function([], UIComponentType, ($) => {
            const components = $.let([kpiRail, revenueTrend]);
            const record = $.let(Record.bind(pages));
            return Studio.Builder({ pages: record, components, project: "ops" });
        }))));
        const zip = join(tempDir, "studio-1.0.1.zip");
        await e3.export(e3.package("studio", "1.0.1", pages, surface), zip);
        await packageImport(storage, repo, zip);
        const plans: RecordPlan[] = [];
        await workspaceDeploy(storage, repo, "main", "studio", "1.0.1", { onRecordPlan: (plan) => plans.push(plan) });

        // The record keeps its type, so the deploy keeps it: it notes the new
        // package in a commit of its own, and the state is the one it held.
        assert.deepEqual(plans.map((plan) => plan.action), [variant("keep", { deploy: true })]);
        const after = await recordHistory(storage, repo, "main", "pages");
        assert.deepEqual([after[0]!.commit.mutation, after[0]!.commit.actor], ["$deploy", "system:deploy"]);
        assert.equal(after[0]!.commit.state, before[0]!.commit.state, "the record holds the state it held");
        assert.deepEqual(after.slice(1).map((entry) => entry.hash), before.map((entry) => entry.hash), "on the chain it had");
    });
});
