/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Allocation is general (#2089): a warehouse is one of its examples, and its bays, its shelves and its deliveries are
 * the app's data and the app's `labels`. Outside its comments, no source file of the Allocation in either package says one
 * of those words: not in a name, a type, a message or a default.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, test } from "node:test";
import { PACKAGES, code, files } from "./moved.js";

/** The Allocation's own sources, the interface's and the renderer's, and the recipes it is drawn with. */
const SOURCES = [
    ...["e3-ui/src/allocation", "e3-ui-components/src/allocation"].flatMap((folder) => files(join(PACKAGES, folder), (name) => /\.tsx?$/u.test(name) && !/\.(test|spec)\.|test-utils/u.test(name))),
    ...files(join(PACKAGES, "east-ui-components/src/theme/slot-recipes"), (name) => /^allocation\w+\.ts$/u.test(name)),
];

/** What the worked example holds, in any part of a name too: `bayOf`, `onShelf`. */
const EXAMPLE = /deliver(?:y|ies)|warehouse|shel(?:f|ves)|pallet|\bbays?\b|\bbays?(?=[A-Z])|(?<=[a-z])Bays?(?![a-z])/gi;

describe("the Allocation is general", () => {
    test("the check itself reads code and not comments, and finds a word inside a name", () => {
        const found = code("/** A shelf. */\nexport const a = () => <b title=\"Bay 1\">{onShelf}</b>; // a pallet\n").match(EXAMPLE);
        assert.deepEqual(found, ["Bay", "Shelf"]);
    });

    test("no source says what an example board holds", () => {
        assert.ok(SOURCES.length > 60, `read ${SOURCES.length} sources`);
        const said = SOURCES.flatMap((file) => [...code(readFileSync(file, "utf8")).matchAll(EXAMPLE)].map((at) => `${relative(PACKAGES, file)}: ${at[0]}`));
        assert.deepEqual(said, []);
    });
});
