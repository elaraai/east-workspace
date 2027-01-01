/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * No DOM is under test: e3-ui's modules load east-ui-components' entry, which
 * needs one as it loads (#1179).
 *
 * A derived plan's change as a draft of its record's patch door: each entry's
 * operation, and none for an entry it leaves as it was.
 */

import { expect, test } from "vitest";
import { DictType, PatchType, StringType, decodeBeast2For } from "@elaraai/east";
import { Ruled, ruled } from "../functions.test-utils.js";
import { recordPatchDrafts, type EntryChange } from "./patch-draft.js";

const drafts = recordPatchDrafts("rules", StringType, Ruled);
const decode = decodeBeast2For(PatchType(DictType(StringType, Ruled)));
/** The operations a draft of some changes holds, each by its key; `undefined` for no draft. */
const operations = (changes: readonly EntryChange[]) => {
    const draft = drafts(changes);
    if (draft === undefined) return undefined;
    const patch = decode(draft.args[0]!);
    if (patch.type !== "patch") throw new Error(`expected the entries' patch, got ${patch.type}`);
    return [...patch.value].map(([key, op]) => [key, op.type]);
};

test("an entry added, one left out and one changed are each its operation, in key order; one left as it was is none", () => {
    expect(operations([
        { key: "d", before: undefined, after: ruled(1n) }, { key: "c", before: ruled(1n), after: undefined },
        { key: "b", before: ruled(1n), after: { ...ruled(1n), name: "Press 2" } }, { key: "a", before: ruled(1n), after: ruled(1n) },
    ])).toEqual([["b", "update"], ["c", "delete"], ["d", "insert"]]);
});

test("another function alone is a change of its entry, and the same one made again changes nothing (#2165)", () => {
    expect(operations([{ key: "a", before: ruled(1n), after: ruled(2n) }])).toEqual([["a", "update"]]);
    expect(operations([{ key: "a", before: ruled(1n), after: ruled(1n) }])).toBeUndefined();
});
