/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A small record for the editing core's proof harness (test use): rows by a
 * String key, a revision a commit, each revision's rows kept, and a patch door
 * that checks a Save's batch as an e3 record's does (`Record.onApply`, keyed).
 *
 * - Each change of the batch is restated as its row's insert, update or
 *   delete of a Dict patch — an update the row's own patch, a field at a time
 *   — and the whole is applied by East's patch apply: every row's change, or
 *   none. A part a change began from that the record no longer holds refuses
 *   the batch, as a conflict.
 * - A Save has its page's name and a number, as e3's have
 *   ({@link ModelPage}), and the record remembers of each page its last
 *   number and which are not in (`e3-core`'s `record-pages.ts`). Sent again,
 *   whatever was written since, nothing is applied twice: it is answered
 *   `applied` at the revision the record is at now — the one to read it at —
 *   or, where the record settled it without taking it, `not_saved`. A record
 *   remembers so many other pages beside (`remembers`). One that has
 *   forgotten a page, and was written since that page last heard of it,
 *   answers `unknown`: it can't tell whether the Save is in, and never takes
 *   it.
 * - Another session's write is a commit of its own, at a revision of its own,
 *   and another page's.
 * - Every commit says who made it and each field it changed, from what to
 *   what: what the harness's checks read (`world.test-utils.ts`).
 *
 * @packageDocumentation
 */
import {
    ConflictError, DictType, IntegerType, SortedMap, StringType, StructType, applyFor, compareFor, diffFor, equalFor, none, some, variant,
    type ValueTypeOf, type option,
} from "@elaraai/east";
import { Editing } from "@elaraai/east-ui/internal";

/** A row of the record: two numbers a session edits apart. */
export const Row = StructType({ a: IntegerType, b: IntegerType });
/** A row's value. */
export type RowValue = ValueTypeOf<typeof Row>;
/** A row's field. */
export type Field = keyof RowValue;
/** Every field of a row. */
export const FIELDS: readonly Field[] = ["a", "b"];
/** The record: rows by a String key. */
export const Rows = DictType(StringType, Row);
/** A Save's batch over the record. */
export const Batch = Editing.Types.ChangeSet(Row, StringType);
/** A batch's value. */
export type BatchValue = ValueTypeOf<typeof Batch>;
/** What the record answers a batch with. */
export type Answer = ValueTypeOf<typeof Editing.Types.ApplyResult>;
/** The record's rows, in key order. */
export type RowsValue = SortedMap<string, RowValue>;

const compareKeys = compareFor(StringType);
const applyRows = applyFor(Rows);
const diffRow = diffFor(Row);
/** Whether two of a row's numbers are equal. */
export const numberEqual = equalFor(IntegerType);
/** Whether two texts — keys, fields' names, revisions — are equal. */
export const textEqual = equalFor(StringType);
/** A field's value: a number, or `undefined` while its row is absent. */
export type Value = bigint | undefined;

/** Whether two of a field's values are equal: each a number, or `undefined` for a row absent. */
export function sameValue(a: Value, b: Value): boolean {
    return a === undefined || b === undefined ? a === b : numberEqual(a, b);
}
/** Whether two collections of rows are equal. */
export const rowsEqual = equalFor(Rows) as (a: RowsValue, b: RowsValue) => boolean;

/** Rows from their entries. */
export function rowsOf(entries: Iterable<readonly [string, RowValue]>): RowsValue {
    return new SortedMap<string, RowValue>([...entries].map(([key, row]) => [key, row] as [string, RowValue]), compareKeys);
}

/** What changed a field of a row last: a session, by its name, or `remote` — a write no session of the harness made. */
export type Writer = string;

/** One commit of the record: who made it, and each field it changed, from what to what — `undefined` for a row absent. */
export interface ModelCommit {
    /** The revision it made. */
    readonly revision: string;
    /** Who made it. */
    readonly by: Writer;
    /** The request that made it, where a session's batch did: its id. */
    readonly requestId: string | undefined;
    /** Each field of each row it changed. */
    readonly changed: readonly ModelChange[];
}

/** One field of one row a commit changed: from what to what, `undefined` for a row absent. */
export interface ModelChange {
    /** The row's key. */
    readonly key: string;
    /** The field. */
    readonly field: Field;
    /** What the record held there. */
    readonly before: Value;
    /** What it holds there now. */
    readonly after: Value;
}

/** How many pages a record remembers, where its maker says nothing: as many as e3 does. */
export const REMEMBERS = 64;

/** A Save's place: the page that made it, its number there, and how much the record had settled as that page last heard, when it was sent first. */
export interface Place {
    readonly page: string;
    readonly n: number;
    readonly since: number;
}

/** What a record remembers of a page: from which of its Saves on it can tell, the last it settled, when that was, and those of them that are not in. */
interface PageHeld {
    readonly first: number;
    readonly last: number;
    readonly count: number;
    readonly missing: readonly number[];
}

/**
 * The record of the proof harness — see the module docs.
 */
export class ModelRecord {
    private rows: RowsValue;
    private serial = 1;
    private readonly held = new Map<string, RowsValue>();
    private readonly pages = new Map<string, PageHeld>();
    /** How much it has settled: a Save it took, or did not take, and another session's write. */
    count = 0;
    /** When the newest of the pages that it has forgotten last had one settled. */
    private dropped = 0;
    /** Every commit, oldest first. */
    readonly commits: ModelCommit[] = [];
    /** How many batches it applied: one a request id, however often the request was sent. */
    applied = 0;

    /**
     * @param rows - The rows it begins with, at revision `r1`
     * @param remembers - How many pages it remembers, those that wrote last: as many as e3 does by default
     *   ({@link REMEMBERS}); 1 for one that forgets a page as soon as another writes
     */
    constructor(rows: Iterable<readonly [string, RowValue]>, private readonly remembers = REMEMBERS) {
        this.rows = rowsOf(rows);
        this.held.set(this.revision, this.rows);
    }

    /**
     * What it can tell of a Save.
     *
     * @param place - The Save's
     * @returns Whether it is in, was settled without being taken (`missing`), was never settled (`new`), or can't be told
     */
    judge(place: Place): "in" | "missing" | "unknown" | "new" {
        const page = this.pages.get(place.page);
        if (page !== undefined && place.n <= page.last) return place.n < page.first ? "unknown" : page.missing.includes(place.n) ? "missing" : "in";
        return page === undefined && place.since < this.dropped ? "unknown" : "new";
    }

    /** A page's next Save settled: in, or never to be. */
    private settle(place: Place, isIn: boolean): void {
        const page = this.pages.get(place.page);
        if (page !== undefined && place.n !== page.last + 1) throw new Error(`Save ${place.n} of ${place.page} settled after ${page.last}`);
        this.pages.set(place.page, {
            first: page?.first ?? place.n, last: place.n, count: ++this.count, missing: [...(page?.missing ?? []), ...(isIn ? [] : [place.n])],
        });
        if (this.pages.size <= this.remembers) return;
        const [name, oldest] = [...this.pages].reduce((a, b) => (b[1].count < a[1].count ? b : a));
        this.pages.delete(name);
        this.dropped = oldest.count;
    }

    /** The revision it is at. */
    get revision(): string { return `r${this.serial}`; }
    /** Its rows now. */
    get now(): RowsValue { return this.rows; }

    /**
     * A row as the record holds it now.
     *
     * @param key - The row's key
     * @returns The row, or `none`
     */
    row(key: string): option<RowValue> {
        const row = this.rows.get(key);
        return row === undefined ? none : some(row);
    }

    /**
     * The rows a revision held.
     *
     * @param revision - The revision
     * @returns Its rows
     * @throws {Error} For a revision the record never was at
     */
    at(revision: string): RowsValue {
        const rows = this.held.get(revision);
        if (rows === undefined) throw new Error(`The record never was at ${revision}`);
        return rows;
    }

    /**
     * A Save's batch through the patch door: applied whole, or refused whole.
     *
     * @param batch - The batch
     * @param by - Who sends it
     * @param place - Its page's name and number
     * @returns The record's answer: the revision the batch made, or its conflict — or, for one it settled before or can't
     *   tell of, that ({@link ModelRecord.settledBefore}), nothing applied
     */
    commit(batch: BatchValue, by: Writer, place: Place): Answer {
        const before = this.settledBefore(place);
        if (before !== undefined) return before;
        // Each change, restated by key: the batch's own values and entry patches, carrying what each row was as its edit began.
        const ops = new SortedMap<string, unknown>([], compareKeys);
        for (const change of batch.changes) {
            const patch = change.patch;
            if (patch.type === "replace") {
                const { before, after } = patch.value;
                if (after.type === "some") ops.set(change.id, before.type === "some" ? variant("update", diffRow(before.value, after.value)) : variant("insert", after.value));
                else if (before.type === "some") ops.set(change.id, variant("delete", before.value));
            } else if (patch.type === "patch" && patch.value.type === "some") {
                ops.set(change.id, variant("update", patch.value.value));
            }
        }
        let answer: Answer;
        try {
            this.move(rowsOf(applyRows(this.rows, variant("patch", ops))), by, batch.requestId);
            this.applied++;
            this.settle(place, true);
            answer = variant("applied", { revision: some(this.revision) });
        } catch (error) {
            if (!(error instanceof ConflictError)) throw error;
            this.settle(place, false);
            // As a record read a window at a time answers: its own issue, and each row the batch changed.
            answer = variant("conflict", [
                { entry: "", row: none, field: none, message: "The record changed since this edit began" },
                ...batch.changes.map((change) => ({ entry: change.id, row: none, field: none, message: "Changed since this edit began" })),
            ]);
        }
        return answer;
    }

    /** What it answers of a Save that it settled before, or can't tell of; `undefined` for a new one. */
    private settledBefore(place: Place): Answer | undefined {
        switch (this.judge(place)) {
            case "in": return variant("applied", { revision: some(this.revision) });
            case "missing": return variant("not_saved", variant("no_connection", null));
            case "unknown": return variant("unknown", null);
            case "new": return undefined;
        }
    }

    /**
     * A rule of the record refuses a Save's batch, in its own words.
     *
     * @param batch - The batch
     * @param place - Its page's name and number
     * @returns The record's answer: its refusal, naming each row — or what became of the Save, where it was settled before
     */
    refuse(batch: BatchValue, place: Place): Answer {
        const before = this.settledBefore(place);
        if (before !== undefined) return before;
        this.settle(place, false);
        return variant("rejected", batch.changes.map((change) => ({ entry: change.id, row: none, field: none, message: "Not that value" })));
    }

    /**
     * A page asks what became of a Save, and will not send it again: one that the record never heard of is not in, and
     * never will be.
     *
     * @param place - The Save's
     * @returns The record's answer
     */
    close(place: Place): Answer {
        if (this.judge(place) === "new") this.settle(place, false);
        return this.settledBefore(place)!;
    }

    /**
     * Another session's write: a commit of its own.
     *
     * @param write - What it does to the rows, given a copy of them
     * @returns Whether it changed anything
     */
    write(write: (rows: RowsValue) => void): boolean {
        const next = rowsOf(this.rows);
        write(next);
        if (rowsEqual(next, this.rows)) return false;
        this.move(next, "remote");
        this.settle({ page: `remote ${this.count}`, n: 1, since: this.count }, true);
        return true;
    }

    /**
     * Who changed a field of a row last.
     *
     * @param key - The row's key
     * @param field - The field
     * @returns The writer; `undefined` for a field no commit changed
     */
    writerOf(key: string, field: Field): Writer | undefined {
        for (let i = this.commits.length - 1; i >= 0; i--) {
            const commit = this.commits[i]!;
            if (commit.changed.some((change) => textEqual(change.key, key) && textEqual(change.field, field))) return commit.by;
        }
        return undefined;
    }

    /**
     * The request that changed a field of a row last.
     *
     * @param key - The row's key
     * @param field - The field
     * @returns Its id; `undefined` for a field no session's batch changed last
     */
    requestOf(key: string, field: Field): string | undefined {
        for (let i = this.commits.length - 1; i >= 0; i--) {
            const commit = this.commits[i]!;
            if (commit.changed.some((change) => textEqual(change.key, key) && textEqual(change.field, field))) return commit.requestId;
        }
        return undefined;
    }

    /**
     * When a writer last changed a field of a row.
     *
     * @param key - The row's key
     * @param field - The field
     * @param by - The writer
     * @returns How many commits the record had made by then, counting that one; 0 where the writer never changed it
     */
    lastWriteOf(key: string, field: Field, by: Writer): number {
        return this.commits.findLastIndex((commit) => textEqual(commit.by, by) && commit.changed.some((change) => textEqual(change.key, key) && textEqual(change.field, field))) + 1;
    }

    /**
     * The revision that last changed a field of a row — or, given no field, any of its fields — at a revision or before
     * it: which write the value there is.
     *
     * @param key - The row's key
     * @param field - The field; `undefined` for the row as a whole
     * @param at - The revision
     * @returns The revision of that write; `r1` where no commit had changed it by then
     */
    stampOf(key: string, field: Field | undefined, at: string): string {
        let stamp = "r1";
        if (textEqual(at, stamp)) return stamp;
        for (const commit of this.commits) {
            if (commit.changed.some((change) => textEqual(change.key, key) && (field === undefined || textEqual(change.field, field)))) stamp = commit.revision;
            if (textEqual(commit.revision, at)) break;
        }
        return stamp;
    }

    /**
     * How many commits the record had made at a revision.
     *
     * @param revision - The revision
     * @returns The count: 0 at the revision it began at
     * @throws {Error} For a revision the record never was at
     */
    commitsAt(revision: string): number {
        if (textEqual(revision, "r1")) return 0;
        const at = this.commits.findIndex((commit) => textEqual(commit.revision, revision));
        if (at < 0) throw new Error(`The record never was at ${revision}`);
        return at + 1;
    }

    /**
     * Which of the record's writes put a field of a row at a value: the latest that did.
     *
     * @param key - The row's key
     * @param field - The field
     * @param value - The value
     * @param by - How many commits the record had made where the value was read: no later write is the one read there.
     *   Every commit by default
     * @param own - Whose later writes may be the one all the same, and up to how many commits: a session shows what its
     *   own Saves wrote before its source has read them — never what another's wrote past where its source has read
     * @returns How many commits the record had made by then, counting that one — 0 for the rows it began with; `undefined`
     *   for a value the record never held there
     */
    writtenAt(key: string, field: Field, value: Value, by = this.commits.length, own?: { readonly by: string; readonly until: number }): number | undefined {
        for (let i = Math.min(Math.max(by, own?.until ?? 0), this.commits.length) - 1; i >= 0; i--) {
            const commit = this.commits[i]!;
            if (i + 1 > by && !(own !== undefined && textEqual(commit.by, own.by))) continue;
            if (commit.changed.some((change) => textEqual(change.key, key) && textEqual(change.field, field) && sameValue(change.after, value))) return i + 1;
        }
        return sameValue(this.at("r1").get(key)?.[field], value) ? 0 : undefined;
    }

    /**
     * Which of the record's writes a value shown of a field may be: the earliest and the latest that put the field at
     * it. A value the record held more than once — a row removed, added and removed again shows no row twice — is
     * one of several writes, and nothing a value alone holds tells which.
     *
     * @param key - The row's key
     * @param field - The field
     * @param value - The value
     * @param by - How many commits the record had made where the value was read: no later write is the one read there
     * @param own - Whose later writes may be the one all the same ({@link ModelRecord.writtenAt})
     * @returns The earliest and the latest, each as how many commits the record had made by then — 0 for the rows it
     *   began with; `undefined` for a value the record never held there
     */
    writtenBetween(key: string, field: Field, value: Value, by: number, own?: { readonly by: string; readonly until: number }): { readonly first: number; readonly last: number } | undefined {
        const last = this.writtenAt(key, field, value, by, own);
        if (last === undefined) return undefined;
        if (sameValue(this.at("r1").get(key)?.[field], value)) return { first: 0, last };
        let first = last;
        for (let i = last - 2; i >= 0; i--) {
            const commit = this.commits[i]!;
            if (i + 1 > by && !(own !== undefined && textEqual(commit.by, own.by))) continue;
            if (commit.changed.some((change) => textEqual(change.key, key) && textEqual(change.field, field) && sameValue(change.after, value))) first = i + 1;
        }
        return { first, last };
    }

    /**
     * The fields of a batch's rows that the record holds otherwise than the batch's changes began from: why it would
     * refuse the batch.
     *
     * @param batch - The batch
     * @returns Each such field, by its row's key
     */
    mismatched(batch: BatchValue): { readonly key: string; readonly field: Field }[] {
        const out: { key: string; field: Field }[] = [];
        for (const change of batch.changes) {
            const now = this.rows.get(change.id);
            const patch = change.patch;
            /** Each field a whole row began from that the record holds otherwise. */
            const whole = (before: RowValue | undefined) => {
                for (const field of FIELDS) if (!sameValue(before?.[field], now?.[field])) out.push({ key: change.id, field });
            };
            if (patch.type === "replace") whole(patch.value.before.type === "some" ? patch.value.before.value : undefined);
            else if (patch.type === "patch" && patch.value.type === "some") {
                const row = patch.value.value;
                if (row.type === "replace") whole(row.value.before);
                else if (row.type === "patch") {
                    for (const field of FIELDS) {
                        const part = row.value[field];
                        if (part.type === "replace" && !sameValue(part.value.before, now?.[field])) out.push({ key: change.id, field });
                    }
                }
            }
        }
        return out;
    }

    /** The record moved to new rows: a revision, and what changed in it. */
    private move(next: RowsValue, by: Writer, requestId?: string): void {
        const changed: ModelChange[] = [];
        for (const key of new Set([...this.rows.keys(), ...next.keys()])) {
            const [was, is] = [this.rows.get(key), next.get(key)];
            for (const field of FIELDS) {
                const [before, after] = [was?.[field], is?.[field]];
                if (!sameValue(before, after)) changed.push({ key, field, before, after });
            }
        }
        this.rows = next;
        this.serial++;
        this.held.set(this.revision, next);
        this.commits.push({ revision: this.revision, by, requestId, changed });
    }

}

/** A page's name, drawn at random: 32 hex digits. */
const drawn = (): string => crypto.randomUUID().replaceAll("-", "");

/**
 * A session's page, as e3's client keeps one (`record-line.ts`): its name, the number of each Save it has sent, and how
 * much the record had settled as the page last heard. What it sends again goes under the number it has. Loaded again it
 * is another page, which asks what became of what the page before it sent, and sends none of it again.
 */
export class ModelPage {
    /** Its name: drawn anew each time it is loaded, as a page draws its own, so a walk's print tells pages by the order it meets them in. */
    private name = drawn();
    private next = 1;
    private heard: number;
    private readonly places = new Map<string, Place>();
    /** The requests that a page before this one was handed. */
    private readonly before = new Set<string>();

    /**
     * @param session - Who is at it: the record's commits say so
     * @param record - The record
     */
    constructor(private readonly session: Writer, private readonly record: ModelRecord) { this.heard = record.count; }

    /** It has heard where the record is: of a poll, or an answer. */
    hears(): void { this.heard = this.record.count; }

    /**
     * It is loaded again.
     *
     * @param kept - The request that its session kept, by its id: whether the page before sent it or not, it is no new one
     */
    loaded(kept: string | undefined): void {
        this.name = drawn(); this.next = 1; this.hears();
        if (kept !== undefined) this.before.add(kept);
    }

    /**
     * Its session hands it a request: a new Save has the page's next number from here on.
     *
     * @param requestId - The request's id
     */
    takes(requestId: string): void {
        if (this.before.has(requestId) || this.places.has(requestId)) return;
        this.places.set(requestId, { page: this.name, n: this.next++, since: this.heard });
    }

    /** A Save that was never sent, its number with it, is handed back. */
    takesBack(requestId: string): void {
        if (this.places.delete(requestId)) this.next--;
    }

    /**
     * What the record can tell of a Save of the page's, or of the page's before it.
     *
     * @param requestId - Its request's id
     * @returns {@link ModelRecord.judge}'s word; `undefined` for one that was never sent
     */
    judge(requestId: string): ReturnType<ModelRecord["judge"]> | undefined {
        const place = this.places.get(requestId);
        return place === undefined ? undefined : this.record.judge(place);
    }

    /**
     * A Save reaches the record.
     *
     * @param batch - Its batch
     * @param refuse - Whether a rule of the record refuses it
     * @returns What the page's host tells the session: what the record answers — of one that the page before sent, what
     *   became of it; and of one that it was handed and never sent, that nobody can tell
     */
    sends(batch: BatchValue, refuse = false): Answer {
        const place = this.places.get(batch.requestId);
        if (place === undefined) return variant("unknown", null);
        if (!textEqual(place.page, this.name)) return this.record.close(place);
        return refuse ? this.record.refuse(batch, place) : this.record.commit(batch, this.session, place);
    }

    /**
     * A Save's time is over, others having been first at every try: the page asks, which settles it.
     *
     * @param requestId - Its request's id
     */
    closes(requestId: string): void {
        const place = this.places.get(requestId);
        if (place !== undefined) this.record.close(place);
    }

    /**
     * What the page before this one sent reaches the record only now.
     *
     * @param batch - Its batch
     */
    arrives(batch: BatchValue): void {
        const place = this.places.get(batch.requestId);
        if (place !== undefined) this.record.commit(batch, this.session, place);
    }
}
