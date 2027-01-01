/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A row that holds a function, edited: a change of its function alone is a
 * change — saved, a conflict with another write's, and named as the field that
 * changed — and the same function made again is none. East's `equalFor` calls
 * every two functions equal; the editing core asks `unchangedFor`.
 */

import { describe, expect, test } from "vitest";
import { OptionType, StringType, applyFor, decodeBeast2For, none, some, variant, type option } from "@elaraai/east";
import { Editing, EditingDraftTypeFor } from "@elaraai/east-ui/internal";
import { formatters } from "../format/index.js";
import { conflictViewOf } from "./conflict-view.js";
import { liftDraft } from "./draft.js";
import { Ruled, ruled } from "./functions.test-utils.js";
import { EntryMerger, conflictSteps } from "./merge.js";
import { editingMessages, type EditingWords } from "./messages.js";
import { EditSession, type EntryVersion } from "./session.js";

const Draft = EditingDraftTypeFor(Ruled);
const draft = (n: bigint): option<unknown> => some(liftDraft(Draft, ruled(n)));

/** What a session's drafts are against: a revision, or the rows whole. */
type Base = Parameters<EditSession<undefined>["observeBase"]>[0];

describe("a change of a row's function alone", () => {
    const version = (n: bigint): EntryVersion<undefined> => ({ draft: liftDraft(Draft, ruled(n)), wire: undefined, place: some(variant("keyOrder", null)) });
    /** A session over the rows by name, at a base, and each batch it has sent. */
    const open = (base: Base = variant("revision", "r1")) => {
        const sent: Uint8Array[] = [];
        const session = new EditSession<undefined>({
            sourceId: "rows", entryType: Ruled, draftType: Draft, keyType: StringType,
            apply: (bytes) => { sent.push(bytes); return variant("applied", { revision: some("r2") }); }, patch: undefined, refresh: undefined,
        });
        session.observeBase(base);
        return { session, sent };
    };

    test("by another write is carried under a draft of the row's name", () => {
        const rows = (n: bigint): Base => variant("snapshot", new Map([["Press 1", ruled(n)]]));
        const renamed = (n: bigint) => liftDraft(Draft, { ...ruled(n), name: "Press 2" });
        const { session } = open(rows(1n));
        session.record([{ id: "Press 1", before: version(1n), after: { ...version(1n), draft: renamed(1n) } }], "typed", "Another name");
        session.observeBase(rows(2n));
        expect(new EntryMerger(Draft).equal(some(session.entries.get("Press 1")?.draft), some(renamed(2n)))).toBe(true);
    });

    test("is one change to save, and the batch it sends gives the row the new function", async () => {
        const { session, sent } = open();
        expect(session.record([{ id: "Press 1", before: version(1n), after: version(2n) }], "typed", "Another rule")).toBe(true);
        expect([session.pending, session.canApply]).toEqual([1, true]);
        await session.apply();
        const { changes } = decodeBeast2For(Editing.Types.ChangeSet(Ruled, StringType))(sent[0]!);
        expect(changes.map((change) => change.id)).toEqual(["Press 1"]);
        const saved = applyFor(OptionType(Ruled))(some(ruled(1n)), changes[0]!.patch);
        expect(saved.type === "some" ? saved.value.rule(10n) : undefined).toBe(12n);
    });

    test("is none where it gives the same function, made again", () => {
        const { session } = open();
        session.record([{ id: "Press 1", before: version(1n), after: version(1n) }], "typed", "The same rule");
        expect([session.pending, session.canApply]).toEqual([0, false]);
    });
});

describe("a row's function changed by another write too", () => {
    const merger = new EntryMerger(Draft);

    test("to a third one is one conflict to choose, the draft's standing there and not equal to the other's", () => {
        const merged = merger.merge(draft(1n), draft(2n), draft(3n));
        expect(merged.points.map((point) => [point.kind, conflictSteps(Draft, point.at)])).toEqual([["changed", [{ kind: "field", name: "rule" }]]]);
        expect([2n, 3n].map((n) => merger.equal(merged.draft, draft(n)))).toEqual([true, false]);
    });

    test("to the same one is no conflict: the draft carried over is the other's", () => {
        const merged = merger.merge(draft(1n), draft(2n), draft(2n));
        expect([merged.points, merger.equal(merged.draft, draft(2n))]).toEqual([[], true]);
    });
});

describe("a whole row's conflict in words", () => {
    const WORDS: EditingWords = { ...formatters("en-US"), m: editingMessages };
    const viewOf = (was: option<unknown>, mine: option<unknown>, theirs: option<unknown>) =>
        conflictViewOf(Draft, { id: "Press 1", key: "Press 1", keyType: StringType, at: [], was, draft: mine, source: theirs }, WORDS);

    test("names the function as the field that changed, and not the name beside it", () => {
        // Changed here and removed there, the other way about, and added by both.
        const [mine, theirs, both] = [viewOf(draft(1n), draft(2n), none), viewOf(draft(1n), none, draft(2n)), viewOf(none, draft(1n), draft(2n))];
        for (const side of [mine.yours, mine.was, theirs.theirs, theirs.was, both.yours, both.theirs]) expect(side).toMatch(/^Rule: /);
    });
});
