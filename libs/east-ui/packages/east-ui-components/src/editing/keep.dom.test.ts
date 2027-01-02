/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 * @vitest-environment jsdom
 *
 * Drafts kept through a reload (keep.ts): written to the tab's storage as each
 * change is made, and restored as the page loads again — carried over to what
 * the source holds then — over real sessions of a keyed source of jobs. A
 * reload here is the page's kept state forgotten (`resetKept`), its storage
 * left as it is, and a new session made under the same key.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ArrayType, IntegerType, SortedMap, StringType, StructType, compareFor, equalFor, none, some, variant, type EastType, type ValueTypeOf } from "@elaraai/east";
import { Editing } from "@elaraai/east-ui/internal";
import { clearKept, keptName, resetKept } from "../platform/kept.js";
import { liftDraft } from "./draft.js";
import { draftsKeepingOf, keepDrafts, keptDraftsKey } from "./keep.js";
import { madeFromKeys, randomKeys } from "./keys.js";
import { EditSession, requestHandedInBefore, requestsWithoutAnswer, type EditSessionBinding, type EntryVersion } from "./session.js";

const Job = StructType({ name: StringType, qty: IntegerType });
const JobDraft = Editing.Types.Draft(Job);
type JobValue = ValueTypeOf<typeof Job>;
const Wire = StructType({ id: StringType });
type WireValue = ValueTypeOf<typeof Wire>;
type JobDraftValue = ValueTypeOf<typeof JobDraft>;
const sameDraft = equalFor(JobDraft);
/** A job, as the session holds its draft. */
const draftOf = (job: JobValue) => liftDraft(JobDraft, job) as JobDraftValue;
const KEY = keptDraftsKey("", "jobs", "jobs.view");
const keyOrder = some(variant("keyOrder", null));

const cut: JobValue = { name: "Panel cutting", qty: 2n };
const band: JobValue = { name: "Edge banding", qty: 4n };
/** The jobs as the source holds them: a keyed snapshot. */
const jobs = (j1: JobValue = cut, j2: JobValue = band) => variant("snapshot", new SortedMap([["J1", j1], ["J2", j2]], compareFor(StringType)));
const version = (id: string, job: JobValue): EntryVersion<WireValue> => ({ draft: liftDraft(JobDraft, job), wire: { id }, place: keyOrder });

/** A session over the jobs, its drafts kept under the key: a new job's key made from the job it is copied from. */
function session(entryType: EastType = Job, draftType: EastType = JobDraft, apply: NonNullable<EditSessionBinding<WireValue>["apply"]> = () => variant("applied", { revision: none })): EditSession<WireValue> {
    const binding: EditSessionBinding<WireValue> = {
        sourceId: "jobs", entryType, draftType, keyType: StringType, keys: madeFromKeys(randomKeys()),
        underKey: (id, version) => ({ ...version, wire: { id } }),
        apply, patch: undefined, refresh: undefined,
    };
    const next = new EditSession<WireValue>(binding);
    keepDrafts(next, KEY, Wire);
    return next;
}

/** J1's quantity drafted to 5, over the jobs as they began. */
function drafted(): EditSession<WireValue> {
    const s = session();
    s.observeBase(jobs());
    s.record([{ id: "J1", before: version("J1", cut), after: version("J1", { ...cut, qty: 5n }) }], "typed", "Set quantity");
    return s;
}

const stored = () => window.sessionStorage.getItem(keptName(KEY, { where: "tab" }));
/** A reload: what the page keeps forgotten, the tab's storage as it is. */
const reload = () => resetKept();
/** Lets a source's answer reach the session. */
const answered = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

beforeEach(() => {
    resetKept();
    window.localStorage.clear();
    window.sessionStorage.clear();
});
afterEach(() => {
    vi.restoreAllMocks();
});

describe("drafts kept through a reload", () => {
    test("each change is kept as it is made, and a reload over a source that has not moved restores the drafts as they were, the projection with them", () => {
        const before = drafted();
        expect(stored()).not.toBeNull();
        expect(draftsKeepingOf(before).state).toBe("kept");
        reload();
        const after = session();
        // Nothing until the source's base is observed; then the drafts, as they were.
        expect(after.pending).toBe(0);
        after.observeBase(jobs());
        expect([after.pending, after.unsettled, after.canApply, after.canUndo]).toEqual([1, 0, true, false]);
        expect(sameDraft(after.entries.get("J1")!.draft as JobDraftValue, draftOf({ ...cut, qty: 5n }))).toBe(true);
        expect(after.entries.get("J1")!.wire).toEqual({ id: "J1" });
    });

    test("the moves the drafts hold are kept beside them: after a reload a moved entry is the entry its source holds under the id it had still, and with the move undone nothing of it is kept", () => {
        const movedKey = () => window.sessionStorage.getItem(keptName(`${KEY}:moved`, { where: "tab" }));
        const before = session();
        before.observeBase(jobs());
        // J1 moved under another id, as a builder moves a row under the key its fields build.
        before.record([
            { id: "J1", before: version("J1", cut), after: { draft: undefined, wire: undefined, place: none } },
            { id: "Panel", before: { draft: undefined, wire: undefined, place: none }, after: version("Panel", cut), from: "J1" },
        ], "typed", "Edit job");
        expect([[...before.moved], movedKey() !== null]).toEqual([[["Panel", "J1"]], true]);
        reload();
        const after = session();
        after.observeBase(jobs());
        expect([after.pending, [...after.moved]]).toEqual([2, [["Panel", "J1"]]]);
        // Taken back, the move is none of the drafts': nothing of it is kept.
        before.undo();
        expect([[...before.moved], movedKey()]).toEqual([[], null]);
    });

    test("a reload over a source that moved carries the drafts over: a change apart combines, and the part both changed waits to be chosen", () => {
        drafted();
        reload();
        const apart = session();
        apart.observeBase(jobs({ ...cut, name: "Panel cutting, maple" }));
        expect([apart.pending, apart.unsettled]).toEqual([1, 0]);
        expect(sameDraft(apart.entries.get("J1")!.draft as JobDraftValue, draftOf({ name: "Panel cutting, maple", qty: 5n }))).toBe(true);
        reload();
        const clash = session();
        clash.observeBase(jobs({ ...cut, qty: 3n }));
        expect([clash.pending, clash.unsettled, clash.canApply]).toEqual([1, 1, false]);
    });

    test("the keys the session made are kept with its drafts: after a reload, a copied job whose key another write took goes on under the next, both kept — and the keys go from the tab with the drafts", () => {
        const before = session();
        before.observeBase(jobs());
        // J1 copied: its copy's key made from J1's.
        const copy = before.mint("J1")!;
        expect(copy).toBe("J1-2");
        before.record([{ id: copy, before: { draft: undefined, wire: undefined, place: none }, after: version(copy, { ...cut, qty: 9n }) }], "insert", "Duplicate J1");
        const kept = () => window.sessionStorage.getItem(keptName(`${KEY}:made`, { where: "tab" }));
        expect(kept()).not.toBeNull();
        reload();
        const after = session();
        // Another write saved its own J1-2 meanwhile: the record holds it as the page loads again.
        after.observeBase(variant("snapshot", new SortedMap([["J1", cut], ["J1-2", band], ["J2", band]], compareFor(StringType))));
        expect([[...after.entries.keys()], [...after.renumbered], after.unsettled, after.pending]).toEqual([["J1-3"], [["J1-2", "J1-3"]], 0, 1]);
        expect(after.entries.get("J1-3")!.wire).toEqual({ id: "J1-3" });
        expect([...after.ownKeys]).toEqual([["J1-3", "J1"]]);
        // Discarded: no draft, and no key of the session's own kept.
        after.discard();
        expect([stored(), kept()]).toEqual([null, null]);
    });

    test("a key a Save holds with no answer yet is kept as the session's own no more: reloaded then, the record having taken the Save, the copy is saved once — no draft left, and none made under another key", async () => {
        // A Save whose answer never comes.
        const before = session(Job, JobDraft, () => new Promise(() => undefined));
        before.observeBase(jobs());
        const copy = before.mint("J1")!;
        before.record([{ id: copy, before: { draft: undefined, wire: undefined, place: none }, after: version(copy, { ...cut, qty: 9n }) }], "insert", "Duplicate J1");
        const kept = () => window.sessionStorage.getItem(keptName(`${KEY}:made`, { where: "tab" }));
        expect([[...before.ownKeys], kept() === null]).toEqual([[[copy, "J1"]], false]);
        void before.apply();
        await answered();
        // Sent, and not answered yet: the record may hold the copy as the request left it. The draft is kept, and its key
        // goes with the request, no more as the session's own: the page that loads asks the record of the request. Only
        // where it can't tell, or refuses it then, does nothing tell such a copy from another write's.
        expect([before.status, [...before.ownKeys], kept(), stored() === null]).toEqual(["applying", [], null, false]);
        reload();
        const after = session();
        // The record took the Save: it holds the copy as the request left it. Made another key, the copy would be saved twice.
        const holds = variant("snapshot", new SortedMap([["J1", cut], ["J1-2", { ...cut, qty: 9n }], ["J2", band]], compareFor(StringType)));
        after.observeBase(holds);
        await answered();
        after.reconcile(holds, () => undefined);
        expect([[...after.drafts.entries.keys()], [...after.renumbered], after.unsettled, after.pending, after.status]).toEqual([[], [], 0, 0, "idle"]);
    });

    /** What the tab keeps of a request whose outcome is not known. */
    const asked = () => window.sessionStorage.getItem(keptName(`${KEY}:request`, { where: "tab" }));
    /** J1's quantity set to 5 and saved, the Save left with no answer, then the change put back by Undo. */
    async function undoneAfterNoAnswer(base: Parameters<EditSession<WireValue>["observeBase"]>[0], sent?: Uint8Array[]): Promise<EditSession<WireValue>> {
        const s = session(Job, JobDraft, (bytes) => { sent?.push(bytes); throw new Error("offline"); });
        s.observeBase(base);
        s.record([{ id: "J1", before: version("J1", cut), after: version("J1", { ...cut, qty: 5n }) }], "typed", "Set quantity");
        void s.apply();
        await answered();
        s.undo();
        return s;
    }

    test("a Save left with no answer is kept beside the drafts — with none, where every change was put back since: reloaded with the source having taken it, the Undo is a change still to save", async () => {
        const before = await undoneAfterNoAnswer(jobs());
        // J1 reads as it began: no draft to keep. The request, whose outcome is not known, is kept all the same.
        expect([before.status, before.pending, stored(), asked() === null]).toEqual(["unknown", 0, null, false]);
        reload();
        const after = session();
        // The source took the Save: J1 is at 5 there. What its person put back is a change from that, the next Save's.
        after.observeBase(jobs({ ...cut, qty: 5n }));
        await answered();
        after.reconcile(jobs({ ...cut, qty: 5n }), () => undefined);
        expect([after.pending, after.unsettled, sameDraft(after.entries.get("J1")!.draft as JobDraftValue, draftOf(cut))]).toEqual([1, 0, true]);
        // Judged, the request is no longer kept; the draft it left is.
        expect([asked(), stored() === null]).toEqual([null, false]);
    });

    test("reloaded with the source never having taken that Save, nothing is left to save, and nothing is asked of its person", async () => {
        await undoneAfterNoAnswer(jobs());
        reload();
        const after = session(Job, JobDraft, () => variant("not_saved", variant("page_left", null)));
        after.observeBase(jobs());
        await answered();
        expect([after.pending, after.unsettled, after.status, asked(), stored()]).toEqual([0, 0, "idle", null, null]);
    });

    test.each(["the source took it", "the source can't tell"])("reloaded with another write over the same part, the Undo is asked of, never given up for the other write: %s", async (word) => {
        await undoneAfterNoAnswer(jobs());
        reload();
        const after = session(Job, JobDraft, () => (word === "the source took it" ? variant("applied", { revision: none }) : variant("unknown", null)));
        // Neither what the request sent nor what the edit began as.
        after.observeBase(jobs({ ...cut, qty: 8n }));
        await answered();
        after.reconcile(jobs({ ...cut, qty: 8n }), () => undefined);
        expect([after.pending, after.unsettled, sameDraft(after.entries.get("J1")!.draft as JobDraftValue, draftOf(cut))]).toEqual([1, 1, true]);
    });

    describe.each(["whole", "by pages"])("loaded again before its Save was answered, its source read %s", (way) => {
        const Crew = StructType({ name: StringType, people: ArrayType(StringType) });
        const CrewDraft = Editing.Types.Draft(Crew);
        type CrewValue = ValueTypeOf<typeof Crew>;
        const north: CrewValue = { name: "North", people: ["Ana", "Ben"] };
        const south: CrewValue = { name: "South", people: ["Dee"] };
        const crewVersion = (id: string, crew: CrewValue | undefined): EntryVersion<WireValue> => (crew === undefined ? { draft: undefined, wire: undefined, place: none }
            : { draft: liftDraft(CrewDraft, crew), wire: { id }, place: keyOrder });
        /** What the source holds, as a page reads it: whole, or at a revision, its entries by their keys. */
        const reads = (held: readonly [string, CrewValue][], revision: string) => (way === "whole"
            ? variant("snapshot", new SortedMap([...held], compareFor(StringType))) : variant("revision", revision));
        /** A row added, or a person added to a row's list: the entry as it was, and as the page's Save leaves it. */
        const added = {
            "a new row": { id: "S", before: undefined, after: south },
            "a new line of a row's list": { id: "N", before: north, after: { ...north, people: ["Ana", "Ben", "Cy"] } },
        };
        const cases = (["Save", "Autosave"] as const).flatMap((how) => (["a new row", "a new line of a row's list"] as const).map((what) => [how, what] as const));

        /** The page that saved it and went before the answer came, then the page after it, its source answering as it does. */
        async function again(how: "Save" | "Autosave", what: keyof typeof added, answer: ReturnType<NonNullable<EditSessionBinding<WireValue>["apply"]>>) {
            const sent: Uint8Array[] = [];
            const { id, before, after } = added[what];
            const first = session(Crew, CrewDraft, (bytes) => { sent.push(bytes); return new Promise(() => undefined); });
            first.observeBase(reads([["N", north]], "r1"));
            first.record([{ id, before: crewVersion(id, before), after: crewVersion(id, after) }], "typed", "Add");
            void (how === "Save" ? first.apply() : first.autosave());
            await answered();
            reload();
            const next = session(Crew, CrewDraft, (bytes) => {
                sent.push(bytes);
                return sent.length === 2 ? answer : variant("applied", { revision: some("r4") });
            });
            // Another has taken out what was added, if it was in: the source reads as it did before the page's Save.
            next.observeBase(reads([["N", north]], "r3"));
            await answered();
            const read = (key: string) => (key === "N" ? some(north) : none);
            next.reconcile(reads([["N", north]], "r3"), read);
            next.observeBase(reads([["N", north]], "r3"));
            next.merge(reads([["N", north]], "r3"), read);
            await answered();
            return { next, sent };
        }

        test.each(cases)("%s of %s that was in, and that somebody has taken out since: the source is asked of it, and nothing puts it back", async (how, what) => {
            const { next, sent } = await again(how, what, variant("applied", { revision: some("r3") }));
            // The same bytes under the same request id: a question, and no Save of its own.
            expect([sent.length, [...sent[1]!]]).toEqual([2, [...sent[0]!]]);
            expect([next.status, next.pending, next.canApply, next.canAutosave, asked(), stored()]).toEqual(["idle", 0, false, false, null, null]);
            expect([await next.autosave(), sent.length]).toEqual([false, 2]);
        });

        test.each(cases)("%s of %s that was not in: its person is told, no Autosave sends it, and their next Save does", async (how, what) => {
            const { next, sent } = await again(how, what, variant("not_saved", variant("page_left", null)));
            expect([next.status, next.pending, next.unsettled, next.canAutosave, await next.autosave(), sent.length]).toEqual(["notSaved", 1, 0, false, false, 2]);
            void next.apply();
            await answered();
            expect(sent.length).toBe(3);
        });

        test.each(cases)("%s of %s that the source can't tell of: its person is told, and no Autosave sends it", async (how, what) => {
            const { next, sent } = await again(how, what, variant("unknown", null));
            expect([next.status, next.pending, next.unsettled, next.canAutosave, await next.autosave(), sent.length]).toEqual(["unknown", 1, 0, false, false, 2]);
        });
    });

    test("discarded while the source can't tell of the page's Save: the rows are those that the source holds, and none from before the page was loaded again", async () => {
        const before = session(Job, JobDraft, () => new Promise(() => undefined));
        before.observeBase(jobs());
        before.record([{ id: "J1", before: version("J1", cut), after: version("J1", { ...cut, qty: 5n }) }], "typed", "Set quantity");
        void before.apply();
        await answered();
        reload();
        const after = session(Job, JobDraft, () => variant("unknown", null));
        // Another has taken J1 out meanwhile.
        const left = variant("snapshot", new SortedMap([["J2", band]], compareFor(StringType)));
        after.observeBase(left);
        await answered();
        expect([after.status, after.pending]).toEqual(["unknown", 1]);
        after.discard();
        // Held as it was before, J1 could be taken out a second time, and that Save would be a conflict that nobody can choose.
        expect([after.status, after.pending, [...after.entries.keys()], [...after.originals.keys()], asked(), stored()]).toEqual(["idle", 0, [], [], null, null]);
    });

    test("over a source at a revision, the page that loads sends the same request again, and what was put back since is a change from what it left", async () => {
        const sent: Uint8Array[] = [];
        await undoneAfterNoAnswer(variant("revision", "r1"), sent);
        reload();
        const again: Uint8Array[] = [];
        const after = session(Job, JobDraft, (bytes) => { again.push(bytes); return variant("applied", { revision: some("r2") }); });
        after.observeBase(variant("revision", "r2"));
        for (let i = 0; i < 12; i++) await Promise.resolve();
        // The same bytes, so the same request id: a source that took the first sending answers it as it did.
        expect([sent.length, again.map((bytes) => [...bytes])]).toEqual([1, [[...sent[0]!]]]);
        expect([after.status, asked()]).toEqual(["reconciling", null]);
        after.reconcile(variant("revision", "r2"), (id) => (id === "J1" ? some({ ...cut, qty: 5n }) : undefined));
        expect([after.status, after.pending, sameDraft(after.entries.get("J1")!.draft as JobDraftValue, draftOf(cut))]).toEqual(["idle", 1, true]);
    });

    test("a request that a page before this one sent is one without an answer, until its source has answered it here", async () => {
        const before = session();
        before.observeBase(jobs());
        before.record([{ id: "J1", before: version("J1", cut), after: version("J1", { ...cut, qty: 5n }) }], "typed", "Set quantity");
        void before.apply();
        const request = before.keptRequest!, id = requestsWithoutAnswer().at(-1)!;
        await answered();
        expect(requestsWithoutAnswer()).not.toContain(id);
        window.sessionStorage.clear();
        reload();
        let answer: (end: Awaited<ReturnType<NonNullable<EditSessionBinding<WireValue>["apply"]>>>) => void = () => undefined;
        const after = session(Job, JobDraft, () => new Promise((ok) => { answer = ok; }));
        after.restoreRequest(request);
        after.observeBase(jobs());
        expect([requestsWithoutAnswer().includes(id), requestHandedInBefore(id)]).toEqual([true, true]);
        answer(variant("not_saved", variant("page_left", null)));
        await answered();
        expect([requestsWithoutAnswer().includes(id), requestHandedInBefore(id)]).toEqual([false, true]);
    });

    test("what a later Save landed is kept as it left it, whatever an earlier one of the same entries was refused for: reloaded before it is read back, none of it is a draft again, and what was changed since is", async () => {
        for (const since of [false, true]) {
            resetKept();
            window.sessionStorage.clear();
            // Three changes in one Save: it has no answer, and sent again it is refused for J2. J2 put back, the next Save is taken.
            const answers: NonNullable<EditSessionBinding<WireValue>["apply"]>[] = [
                () => { throw new Error("offline"); },
                () => variant("rejected", [{ entry: "J2", row: none, field: none, message: "J2 is booked" }]),
                () => variant("applied", { revision: some("r2") }),
            ];
            const before = session(Job, JobDraft, (bytes) => answers.shift()!(bytes));
            before.observeBase(variant("revision", "r1"));
            const copy = before.mint("J1")!;
            before.record([
                { id: "J1", before: version("J1", cut), after: version("J1", { ...cut, qty: 5n }) },
                { id: "J2", before: version("J2", band), after: version("J2", { ...band, qty: 6n }) },
                { id: copy, before: { draft: undefined, wire: undefined, place: none }, after: version(copy, { ...cut, qty: 9n }) },
            ], "typed", "Set quantities");
            for (let i = 0; i < 2; i++) { void before.apply(); await answered(); }
            before.record([{ id: "J2", before: version("J2", { ...band, qty: 6n }), after: version("J2", band) }], "typed", "Set quantity");
            void before.apply();
            await answered();
            if (since) before.record([{ id: "J1", before: version("J1", { ...cut, qty: 5n }), after: version("J1", { ...cut, qty: 7n }) }], "typed", "Set quantity");
            // J2, which the next Save held nothing of, is still the first one's to judge.
            expect([before.status, before.keptRequest?.targets.map(({ id }) => id)]).toEqual(["reconciling", ["J2"]]);
            reload();
            const after = session();
            const held = new Map([["J1", { ...cut, qty: 5n }], ["J2", band], [copy, { ...cut, qty: 9n }]]);
            after.observeBase(variant("revision", "r2"));
            after.merge(variant("revision", "r2"), (id) => { const job = held.get(id); return job === undefined ? none : some(job); });
            expect([after.pending, after.unsettled, asked()]).toEqual([since ? 1 : 0, 0, null]);
            expect([...after.entries].map(([id, entry]) => [id, sameDraft(entry.draft as JobDraftValue, draftOf({ ...cut, qty: 7n }))])).toEqual(since ? [["J1", true]] : []);
        }
    });

    test("a kept request this version does not read is forgotten, and the drafts are restored as they are", async () => {
        const before = await undoneAfterNoAnswer(jobs());
        before.record([{ id: "J2", before: version("J2", band), after: version("J2", { ...band, qty: 6n }) }], "typed", "Set quantity");
        window.sessionStorage.setItem(keptName(`${KEY}:request`, { where: "tab" }), "not a request");
        reload();
        const after = session();
        after.observeBase(jobs());
        expect([after.pending, [...after.entries.keys()], asked(), draftsKeepingOf(after).state]).toEqual([1, ["J2"], null, "kept"]);
    });

    test("a Save that landed before the reload leaves no draft, and nothing kept", () => {
        drafted();
        reload();
        const after = session();
        after.observeBase(jobs({ ...cut, qty: 5n }));
        expect(after.pending).toBe(0);
        expect(stored()).toBeNull();
    });

    test("drafts kept under another schema are not restored: the session says they were lost, and the tab keeps them no more", () => {
        drafted();
        reload();
        const Wider = StructType({ name: StringType, qty: IntegerType, note: StringType });
        const after = session(Wider, Editing.Types.Draft(Wider));
        expect(draftsKeepingOf(after)).toEqual({ state: "lost", reason: "schema" });
        expect(stored()).toBeNull();
        after.observeBase(variant("snapshot", new SortedMap([["J1", { ...cut, note: "" }]], compareFor(StringType))));
        expect(after.pending).toBe(0);
    });

    test("bytes this version does not read are not restored, and are said lost", () => {
        window.sessionStorage.setItem(keptName(KEY, { where: "tab" }), "AAECAwQF");
        const after = session();
        expect(draftsKeepingOf(after)).toEqual({ state: "lost", reason: "unreadable" });
        expect(stored()).toBeNull();
        // A change made after says the drafts are kept again.
        after.observeBase(jobs());
        after.record([{ id: "J2", before: version("J2", band), after: version("J2", { ...band, qty: 6n }) }], "typed", "Set quantity");
        expect(draftsKeepingOf(after).state).toBe("kept");
    });

    test("storage refusing a write says a reload would lose the drafts, and why; a write that lands says they are kept", () => {
        const s = session();
        s.observeBase(jobs());
        const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
        s.record([{ id: "J1", before: version("J1", cut), after: version("J1", { ...cut, qty: 5n }) }], "typed", "Set quantity");
        expect(draftsKeepingOf(s)).toEqual({ state: "unkept", reason: "full" });
        full.mockRestore();
        s.record([{ id: "J2", before: version("J2", band), after: version("J2", { ...band, qty: 6n }) }], "typed", "Set quantity");
        expect(draftsKeepingOf(s).state).toBe("kept");
        reload();
        const after = session();
        after.observeBase(jobs());
        expect(after.pending).toBe(2);
    });

    test("Discard leaves nothing kept, and a reload restores nothing", () => {
        const s = drafted();
        s.discard();
        expect(stored()).toBeNull();
        reload();
        const after = session();
        after.observeBase(jobs());
        expect(after.pending).toBe(0);
    });

    test("an entry edited back to what it began as is no draft to keep", () => {
        const s = drafted();
        s.record([{ id: "J1", before: version("J1", { ...cut, qty: 5n }), after: version("J1", cut) }], "typed", "Set quantity");
        expect(s.pending).toBe(0);
        expect(stored()).toBeNull();
    });

    test("an optimiser's result that waited for a person's Save waits still after a reload: no automatic Save sends the restored drafts until a person's Save takes them", () => {
        const s = drafted();
        s.record([{ id: "J2", before: version("J2", band), after: version("J2", { ...band, qty: 9n }) }], "optimise", "Elara run #1");
        expect([s.autosaveHeld, s.canAutosave]).toEqual([true, true]);
        reload();
        const after = session();
        after.observeBase(jobs());
        // Restored with no history to tell the result from the rest: every draft waits.
        expect([after.pending, after.canUndo, after.autosaveHeld, after.canAutosave, after.canApply]).toEqual([2, false, true, false, true]);
        void after.apply();
        expect(after.autosaveHeld).toBe(false);
    });

    test("restored drafts with no optimiser's result among them are an automatic Save's to send, as they were", () => {
        drafted();
        reload();
        const after = session();
        after.observeBase(jobs());
        expect([after.pending, after.autosaveHeld, after.canAutosave]).toEqual([1, false, true]);
    });

    test("a result its Undo took back before the reload is no result to wait for after it: what the Undo left waits as a step back does", () => {
        const s = drafted();
        s.record([{ id: "J2", before: version("J2", band), after: version("J2", { ...band, qty: 9n }) }], "optimise", "Elara run #1");
        s.undo();
        reload();
        const after = session();
        after.observeBase(jobs());
        expect([after.pending, after.autosaveHeld, after.autosaveStepped, after.canAutosave]).toEqual([1, false, true, false]);
    });

    test("a step back that waited for a person's Save waits still after a reload: no automatic Save sends what Undo left until a person's Save takes it, or the next change is made", () => {
        const s = drafted();
        s.record([{ id: "J2", before: version("J2", band), after: version("J2", { ...band, qty: 9n }) }], "typed", "Set quantity");
        s.undo();
        expect([s.pending, s.autosaveStepped, s.canAutosave]).toEqual([1, true, false]);
        reload();
        const after = session();
        after.observeBase(jobs());
        // Restored with no history to step back with: the draft waits as it did.
        expect([after.pending, after.canUndo, after.autosaveStepped, after.canAutosave, after.canApply]).toEqual([1, false, true, false, true]);
        // The next change is the person's newest: nothing waits.
        after.record([{ id: "J2", before: version("J2", band), after: version("J2", { ...band, qty: 7n }) }], "typed", "Set quantity");
        expect([after.autosaveStepped, after.canAutosave]).toEqual([false, true]);
        // And through another reload, nothing waits either.
        reload();
        const again = session();
        again.observeBase(jobs());
        expect([again.pending, again.autosaveStepped, again.canAutosave]).toEqual([2, false, true]);
    });

    test("a Save that was refused is an automatic Save's to send again after a reload, and after a second one, as no step back of anyone's: once each, and so each page says why it is not in", async () => {
        const why = [{ entry: "J1", row: none, field: none, message: "At most 4" }];
        let sent = 0;
        const refusing = () => session(Job, JobDraft, () => { sent++; return variant("rejected", why); });
        const s = refusing();
        s.observeBase(jobs());
        s.record([{ id: "J1", before: version("J1", cut), after: version("J1", { ...cut, qty: 5n }) }], "typed", "Set quantity");
        void s.autosave();
        await answered();
        for (const loads of [1, 2]) {
            reload();
            const after = refusing();
            after.observeBase(jobs());
            expect([after.pending, after.status, after.autosaveStepped, after.canAutosave, after.canApply], `loaded ${loads}`).toEqual([1, "idle", false, true, true]);
            void after.autosave();
            await answered();
            // Refused once more, it stands, and nothing of it is sent by itself, also as somebody writes another job
            after.observeBase(jobs(cut, { ...band, qty: 7n }));
            expect([after.status, after.issues, after.canAutosave, await after.autosave(), sent], `loaded ${loads}`).toEqual(["rejected", why, false, false, 1 + loads]);
        }
    });

    test("why a Save is not in, where nobody refused what it changes, is said on by the page that loads, as long as its drafts are there; an automatic Save tries it once there, whatever the reason", async () => {
        const reason = () => window.sessionStorage.getItem(keptName(`${KEY}:why`, { where: "tab" }));
        const ends = [variant("other", "You do not have access to this"), variant("no_connection", null)] as const;
        for (const why of ends) {
            const away = () => session(Job, JobDraft, () => variant("not_saved", why));
            const s = away();
            s.observeBase(jobs());
            s.record([{ id: "J1", before: version("J1", cut), after: version("J1", { ...cut, qty: 5n }) }], "typed", "Set quantity");
            void s.apply();
            await answered();
            let after = s;
            for (const loads of [1, 2]) {
                reload();
                after = away();
                after.autosaves(true);
                // Said also as another writes another job
                for (const base of [jobs(), jobs(cut, { ...band, qty: 7n })]) after.observeBase(base);
                expect([after.status, after.why, after.pending, after.canApply, after.canAutosave, after.goesByItself], `${why.type}, loaded ${loads}`).toEqual(["notSaved", why, 1, true, true, true]);
            }
            void after.autosave();
            await answered();
            expect([after.status, after.goesByItself, reason() === null], why.type).toEqual(["notSaved", why.type === "no_connection", false]);
            // Gone with the drafts
            after.discard();
            expect([after.status, reason()], why.type).toEqual(["idle", null]);
            reload();
            const next = away();
            next.observeBase(jobs());
            expect([next.status, next.pending], why.type).toEqual(["idle", 0]);
        }
        // Gone with the next Save, and with a change; and bytes that this version does not read leave the drafts as they were
        const s = session(Job, JobDraft, () => variant("not_saved", ends[0]));
        s.observeBase(jobs());
        s.record([{ id: "J1", before: version("J1", cut), after: version("J1", { ...cut, qty: 5n }) }], "typed", "Set quantity");
        void s.apply();
        expect(reason()).toBeNull();
        await answered();
        expect(reason()).not.toBeNull();
        s.record([{ id: "J1", before: version("J1", { ...cut, qty: 5n }), after: version("J1", { ...cut, qty: 6n }) }], "typed", "Set quantity");
        expect(reason()).toBeNull();
        window.sessionStorage.setItem(keptName(`${KEY}:why`, { where: "tab" }), "AAECAwQF");
        reload();
        const after = session();
        after.observeBase(jobs());
        expect([after.status, after.pending, draftsKeepingOf(after).state]).toEqual(["idle", 1, "kept"]);
    });

    test("a step back a person's Save took is no step to wait for after a reload", () => {
        const s = drafted();
        s.record([{ id: "J2", before: version("J2", band), after: version("J2", { ...band, qty: 9n }) }], "typed", "Set quantity");
        s.undo();
        // A person's Save of what stands there, its answer still to come as the page reloads: the draft is theirs.
        void s.apply();
        expect(s.autosaveStepped).toBe(false);
        reload();
        const after = session();
        after.observeBase(jobs());
        expect([after.pending, after.autosaveStepped]).toEqual([1, false]);
    });

    test("a sign-out clears what is kept: a reload restores nothing", () => {
        drafted();
        clearKept();
        reload();
        const after = session();
        after.observeBase(jobs());
        expect(after.pending).toBe(0);
    });
});
