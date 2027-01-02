/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 *
 * @vitest-environment jsdom
 *
 * A saved query's actions (`query-actions.tsx`) where one builder comes from one query to another: what was asked of the
 * first is never asked of the second (east-workspace#2176).
 */

import { afterEach, expect, test } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { StructType, none } from "@elaraai/east";
import * as ex from "@elaraai/e3-ui/examples/query/query";
import { useQueryActions } from "./query-actions.js";
import type { QueriesWrite, SavedQuery } from "./session.js";
import { useQueryWords } from "./words.js";

afterEach(cleanup);

test.each(["query-delete", "query-duplicate"])("%s: the question closes as the builder comes to another query, and stays closed as it comes back", (asked) => {
    const [first, second] = [...ex.queries.default!.values()] as SavedQuery[];
    const queries: QueriesWrite = { history: () => none, commit: { patch: () => Promise.reject(new Error("nothing is written")) } };
    const root = { type: StructType([]), entries: [] }, drafts = { count: 0, discard: () => undefined }, knownTags: string[] = [];
    const { result, rerender } = renderHook(({ saved }) => useQueryActions({
        saved, queries, root, words: useQueryWords(), knownTags, drafts, editKey: "edit", recentKey: "recent", onDuplicated: () => undefined, onDeleted: () => undefined,
    }), { initialProps: { saved: first! } });
    act(() => { result.current!.onSelect(asked); });
    expect(result.current!.open).toBe(true);
    rerender({ saved: second! });
    expect(result.current!.open).toBe(false);
    rerender({ saved: first! });
    expect(result.current!.open).toBe(false);
});
