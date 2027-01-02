/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a popover says of a write that it made — New page, Duplicate, Delete, Publish — and that nobody refused: it waits
 * for an answer, it is not in, or whether it is in can't be known. The words stand in each host's message table. What a
 * write was refused for is its host's program's to say.
 *
 * The query's table is read in Node too, by its calls (`query/calls.ts`), so nothing that renders is loaded here. What a
 * banner says in the same words (east-ui-components' `NO_ANSWER` and `NOT_SAVED`) stands here again, and the test holds
 * the two the same.
 *
 * @packageDocumentation
 */

import { some, type ValueTypeOf, type option } from "@elaraai/east";
import type { NotSaved, NotSavedWhy } from "@elaraai/east-ui-components/internal";
import type { RecordOutcomeType } from "@elaraai/e3-ui/internal";

/** Why a write is not in that nobody refused, in English; nothing where that isn't known. */
const WHY: { readonly [W in NotSavedWhy]: string } = {
    no_connection: "No connection.",
    no_reason: "",
    others_first: "Others saved first at every try.",
    page_left: "The page was left before this was sent.",
    server_failed: "The server could not save this.",
    signed_out: "You are signed out.",
};

/** A surface's words for a write of its own, as its message table holds them. */
export interface WriteWords {
    /** It has had no answer for long, and the page goes on asking: wait. */
    readonly writeNoAnswer: () => string;
    /** It is not in, and nobody refused what it changes: why. */
    readonly writeNotSaved: (p: { readonly why: NotSaved }) => string;
    /** Whether something was made, or saved, can't be known. */
    readonly writeUnknown: () => string;
    /** Whether something was deleted can't be known. */
    readonly deleteUnknown: () => string;
    /** What closes a popover whose write is out: not Cancel, since it takes nothing back. */
    readonly writeClose: () => string;
    /** Something was made once its popover was left: a library's notice (`Night shift was made.`). */
    readonly writeMade: (p: { readonly name: string }) => string;
}

/** The English: what each surface's table starts from. */
export const writeWords: WriteWords = {
    writeNoAnswer: () => "No answer yet. Keep this page open.",
    writeNotSaved: ({ why }) => `${why.type === "other" ? `${why.value.trim().replace(/\.$/, "")}.` : WHY[why.type]} Nothing was changed.`.trim(),
    writeUnknown: () => "Not known whether this was saved. Look in the library, and press again only if it isn't there.",
    deleteUnknown: () => "Not known whether this was deleted. Look in the library, and press again only if it is still there.",
    writeClose: () => "Close",
    writeMade: ({ name }) => `${name} was made.`,
};

type Outcome = ValueTypeOf<typeof RecordOutcomeType>;

/**
 * What a popover says of its write's outcome.
 *
 * @param outcome - What became of the write
 * @param m - Its host's words
 * @param refused - What refused it, as its host's program says it; `none` where it is in
 * @param unknown - What it says where whether it is in can't be known: of something made, unless given
 * @returns The words; `none` where it is in
 */
export function writeRefusal(outcome: Outcome, m: WriteWords, refused: (outcome: Outcome) => option<string>, unknown = m.writeUnknown()): option<string> {
    switch (outcome.type) {
        case "not_saved": return some(m.writeNotSaved({ why: outcome.value }));
        case "unknown": return some(unknown);
        default: return refused(outcome);
    }
}
