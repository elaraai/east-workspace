/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The check every builder runs of its lock, over a composite record (test
 * use, east-workspace#2063): the rows of a source loads write are marked
 * locked before a gesture and take none, each refusal saying why in the lock's
 * words, and a row of one's own takes every one. A row loads write says which
 * source it came from, by its tag (east-workspace#2079), and one of one's own
 * has none; and a drag of it, and each gesture the builder names (`atRow`), is
 * refused at the row itself: its red edge, and the reason beside it. What locks a row, and what
 * its reason says, is the lock's to prove (`lock.test.ts`). That a mark is
 * there says nothing of what is drawn for it: a DOM test cannot see that.
 *
 * A builder names one row loads write and one of its own, and gives each
 * gesture it takes on a row: an edit, a drag, a Delete, a bulk Delete, a
 * paste, a create. The check makes each on the row loads write — nothing is
 * drafted of it, and the gesture's answer holds the reason — then on the
 * builder's own, where it is drafted, and discards it.
 *
 * The jobs on their press here ({@link lockJobs}) are the composite record the
 * builders of dated events draw: one job of each source, on the same press.
 *
 * @packageDocumentation
 */

import { expect } from "vitest";
import { fireEvent, within } from "@testing-library/react";
import { DateTimeType, DictType, East, OptionType, StringType, StructType, some, variant, type ValueTypeOf } from "@elaraai/east";
import { editingMessages } from "@elaraai/east-ui-components";
import { clearRefusedEdit } from "@elaraai/east-ui-components/internal";
import { externalLockMessage } from "@elaraai/e3-ui/internal";
import e3 from "@elaraai/e3";
import { act, settle, slot } from "../e3-web-mount.test-utils.js";

/** The source loads write in every builder's composite record here, beside its own. */
export const LOADED = "erp";

/** The lock's reason on a row of {@link LOADED}. */
export const LOADED_REASON = externalLockMessage(LOADED);

/** What a Delete of a row of one's own and one of {@link LOADED} says, after what it says of the one it took. */
export const LEFT_ONE = `1 locked: left as they are — ${LOADED_REASON}`;

/** Whose row a gesture is made on: the source loads write, or one of the builder's own. */
export type Whose = "loaded" | "own";

// ── The jobs on their press ───────────────────────────────────────────────

/** A job on a press: its note is the field no role holds, which a Plan's form edits. */
export const LockJob = StructType({ title: StringType, press: StringType, start: OptionType(DateTimeType), end: OptionType(DateTimeType), note: StringType });
type LockJobValue = ValueTypeOf<typeof LockJob>;
const LockJobs = DictType(StringType, LockJob);

/** An hour of Monday 5 October 2026, the jobs' day. */
export const lockHour = (hour: number): Date => new Date(Date.UTC(2026, 9, 5, hour));
const jobOf = (title: string, from: number, to: number): LockJobValue => ({ title, press: "p1", start: some(lockHour(from)), end: some(lockHour(to)), note: "" });

/** Each job's key, by whose it is, as its element names it. */
export const LOCK_JOB_KEY: { readonly [W in Whose]: string } = { loaded: `.${LOADED} "E1"`, own: '.own "O1"' };
/** Each job's title, by whose it is. */
export const LOCK_JOB_TITLE: { readonly [W in Whose]: string } = { loaded: "Loaded run", own: "Own run" };

/** The feed the jobs are loaded from. */
export const lockFeed = e3.input("lock_feed", LockJobs, variant("value", new Map([["E1", jobOf(LOCK_JOB_TITLE.loaded, 8, 10)]])));
/** The jobs: one loads write, 08:00 to 10:00, and one of one's own, 11:00 to 13:00. */
export const lockJobs = e3.recordComposite("lock_jobs", LockJob, {
    sources: (source) => ({
        erp: source.loadDiff(StringType, lockFeed, East.function([LockJobs], LockJobs, (_$, rows) => rows)),
        own: source.mutations(StringType),
    }),
    initial: { own: new Map([["O1", jobOf(LOCK_JOB_TITLE.own, 11, 13)]]) },
    indexes: (index) => ({ by_time: index.interval({ from: "start", to: "end" }) }),
    mutations: (mutation) => ({ patch: mutation.patch() }),
});
/** The press they run on. */
export const LockPress = StructType({ name: StringType });
export const lockPresses = e3.record("lock_presses", DictType(StringType, LockPress), { initial: new Map([["p1", { name: "Press 1" }]]) });

/** A template a new job is made from. */
const LockTemplate = StructType({ name: StringType, group: StringType, values: StructType({ title: StringType, note: StringType }) });
/** The one template there is. */
export const lockTemplates = e3.record("lock_templates", DictType(StringType, LockTemplate), {
    initial: new Map([["proof", { name: "Proof", group: "Jobs", values: { title: "Proof", note: "" } }]]), indexes: (index) => ({ templates_by_group: index.on(["group"]) }),
});

// ── The check ─────────────────────────────────────────────────────────────

/** What a builder gives the check. */
export interface LockedRows {
    /** The builder's container. */
    readonly container: HTMLElement;
    /** What the builder draws of a row that says it is locked at rest: the element that carries `data-locked`. */
    readonly mark: (whose: Whose) => Element | null | undefined;
    /** The attribute that says so, where the builder's `data-locked` says another thing — a Schematic's, a locked layer. */
    readonly attribute?: string | undefined;
    /**
     * Each gesture the builder takes on a row, by what it is: makes it, and gives what the builder says of it — a
     * drag's caption as it rests, an inspector's notice, a footer's line. One made on a locked row the builder draws
     * no way to make — a field read only, a button off — gives what says so in its place.
     */
    readonly gestures: Readonly<Record<string, (whose: Whose) => Promise<string>>>;
    /** What a press picks up to drag a row by; none, for a builder that drags no row. */
    readonly drags?: ((whose: Whose) => Element | null | undefined) | undefined;
    /** The gestures, by name, whose refusal the row they are made on says itself, beside what the builder says of it. */
    readonly atRow?: readonly string[] | undefined;
    /** Whether the builder shows changes not yet saved, where the shared history item's Discard does not say so. */
    readonly unsaved?: (() => boolean) | undefined;
}

/** The shared history item's Discard. */
const discard = (container: HTMLElement): HTMLButtonElement =>
    within(slot(container, "toolbar")).getByRole<HTMLButtonElement>("button", { name: editingMessages.discard() });

/** What the row an edit was refused on says beside it: its reason, `undefined` where none stands. */
export function refusedAt(row: Element | null | undefined): string | undefined {
    return row?.matches("[data-edit-refused], :has([data-edit-refused]), [data-edit-refused] *") === true
        ? document.querySelector("[data-edit-refusal]")?.textContent ?? undefined : undefined;
}

/** Presses an element and carries it as far as a drag takes, and lets go. */
export async function pressAndCarry(el: Element): Promise<void> {
    await act(async () => {
        fireEvent.pointerDown(el, { button: 0, pointerId: 7, pointerType: "mouse", clientX: 10, clientY: 10 });
        fireEvent.pointerMove(document, { pointerId: 7, clientX: 30, clientY: 10 });
        fireEvent.pointerUp(document, { pointerId: 7, clientX: 30, clientY: 10 });
    });
}

/** What a drag's caption says as it rests, `refused:` before it where it says why not; empty with none. */
export function dragCaption(): string {
    const node = document.querySelector("[data-drag-caption]");
    return node === null ? "" : `${node.hasAttribute("data-refused") ? "refused: " : ""}${node.textContent ?? ""}`;
}

/**
 * Holds a builder's lock to what a person meets (see the module docs).
 *
 * @param check - The builder's rows and its gestures
 */
export async function heldLocked(check: LockedRows): Promise<void> {
    const unsaved = check.unsaved ?? ((): boolean => !discard(check.container).disabled);
    const attribute = check.attribute ?? "data-locked";
    expect(check.mark("loaded")?.hasAttribute(attribute), "a row loads write is marked locked").toBe(true);
    expect(check.mark("own")?.hasAttribute(attribute), "a row of one's own does not").toBe(false);
    const tag = (whose: Whose) => check.mark(whose)?.querySelector('[data-slot="sourceTag"]');
    expect([tag("loaded")?.textContent, tag("loaded")?.getAttribute("title")], "a row loads write says which source it came from").toEqual([LOADED, LOADED_REASON]);
    expect(tag("own"), "a row of one's own has no tag").toBeNull();
    if (check.drags !== undefined) {
        await pressAndCarry(check.drags("loaded")!);
        expect(refusedAt(check.mark("loaded")), "drag: the row says why where it was dragged").toBe(LOADED_REASON);
        expect(unsaved(), "drag: nothing is drafted of a row loads write").toBe(false);
        clearRefusedEdit();
    }
    for (const [name, make] of Object.entries(check.gestures)) {
        const said = await make("loaded");
        await settle();
        expect(unsaved(), `${name}: nothing is drafted of a row loads write`).toBe(false);
        expect(said, `${name}: says why`).toContain(LOADED_REASON);
        if (check.atRow?.includes(name) === true) expect(refusedAt(check.mark("loaded")), `${name}: the row says why where it was tried`).toBe(LOADED_REASON);
        clearRefusedEdit();
        await make("own");
        await settle();
        expect(unsaved(), `${name}: a row of one's own takes it`).toBe(true);
        await act(async () => { fireEvent.click(discard(check.container)); });
        await settle();
        expect(unsaved(), `${name}: discarded`).toBe(false);
    }
}
