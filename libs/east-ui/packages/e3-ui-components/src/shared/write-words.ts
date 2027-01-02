/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a popover says of a write that it made — New page, Duplicate, Delete, Publish — and that nobody refused: it waits
 * for an answer, it is not in, or whether it is in can't be known. The words stand in each host's message table. What a
 * write was refused for is its host's program's to say.
 *
 * @packageDocumentation
 */

import { some, type ValueTypeOf, type option } from "@elaraai/east";
import { NO_ANSWER, NOT_SAVED, type NotSavedWhy } from "@elaraai/east-ui-components/internal";
import type { RecordOutcomeType } from "@elaraai/e3-ui/internal";

/** A surface's words for a write of its own, as its message table holds them. */
export interface WriteWords {
    /** It has had no answer for long, and the page goes on asking: wait. */
    readonly writeNoAnswer: () => string;
    /** It is not in, and nobody refused it: why. */
    readonly writeNotSaved: (p: { readonly why: NotSavedWhy }) => string;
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
    writeNoAnswer: () => NO_ANSWER,
    writeNotSaved: ({ why }) => `${NOT_SAVED[why]} Nothing was changed.`.trim(),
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
        case "not_saved": return some(m.writeNotSaved({ why: outcome.value.type }));
        case "unknown": return some(unknown);
        default: return refused(outcome);
    }
}
