/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/** What a popover says of its write (`write-words.ts`): every end that a write can have, and every reason it is not in. */

import { describe, expect, it } from "vitest";
import { equalFor, OptionType, StringType, none, some, variant, type ValueTypeOf } from "@elaraai/east";
import { NotSavedType } from "@elaraai/e3-types";
import { NO_ANSWER, NOT_SAVED, sentenceWith } from "@elaraai/east-ui-components/internal";
import { RecordOutcomeType } from "@elaraai/e3-ui/internal";
import { writeRefusal, writeWords as m } from "./write-words.js";

type Outcome = ValueTypeOf<typeof RecordOutcomeType>;
const same = equalFor(OptionType(StringType));
/** What the host's program says of what refused a write. */
const refused = (outcome: Outcome) => (outcome.type === "committed" ? none : some(`refused: ${outcome.type}`));
const says = (outcome: Outcome, unknown?: string) => writeRefusal(outcome, m, refused, unknown);

describe("what a popover says of its write", () => {
    it("is to wait, while it has no answer", () => {
        expect(m.writeNoAnswer()).toBe("No answer yet. Keep this page open.");
    });

    it("is never called off then: what leaves its popover closes it, and what was made meanwhile is said", () => {
        expect([m.writeClose(), m.writeMade({ name: "Night shift" })]).toEqual(["Close", "Night shift was made."]);
    });

    it("is nothing where it is in, and the host's program's words where something refused it", () => {
        expect(same(says(variant("committed", { commitHash: "c", stateHash: "s" })), none)).toBe(true);
        for (const outcome of [variant("conflict", { attempts: 1n, detail: none }), variant("invalid", { message: "no" }), variant("failed", { exitCode: 1n, stderr: "no" }), variant("timed_out", { ms: 1n })]) {
            expect(same(says(outcome as Outcome), some(`refused: ${outcome.type}`)), outcome.type).toBe(true);
        }
    });

    it("is why it is not in, for each reason, and that nothing was changed", () => {
        const said = Object.keys(NotSavedType.cases).map((why) => says(variant("not_saved", variant(why as "others_first", null))));
        expect(said.map((one) => one.value)).toEqual([
            "No connection. Nothing was changed.", "Nothing was changed.", "Others saved first at every try. Nothing was changed.", "The page was left before this was sent. Nothing was changed.",
            "The server could not save this. Nothing was changed.", "You are signed out. Nothing was changed.",
        ]);
    });

    it("is what a banner says of a Save, word for word: that there is no answer yet, and why it is not in", () => {
        expect(m.writeNoAnswer()).toBe(NO_ANSWER);
        for (const [why, said] of Object.entries(NOT_SAVED)) expect(m.writeNotSaved({ why: variant(why as "others_first", null) }), why).toBe(`${said} Nothing was changed.`.trim());
        // What its source says of it in words of its own, closed as a sentence
        for (const words of ["You do not have access to this", "You do not have access to this."]) expect(m.writeNotSaved({ why: variant("other", words) })).toBe(`${sentenceWith(words)} Nothing was changed.`);
    });

    it("is to look first, where it can't be known: in the library, unless its host has words of its own", () => {
        const unknown: Outcome = variant("unknown", null);
        expect([says(unknown).value, says(unknown, m.deleteUnknown()).value]).toEqual([
            "Not known whether this was saved. Look in the library, and press again only if it isn't there.",
            "Not known whether this was deleted. Look in the library, and press again only if it is still there.",
        ]);
    });
});
