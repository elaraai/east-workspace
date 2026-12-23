/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The renderer reuse map stays true (`docs/conventions/EAST_UI_DESIGN_GATE.md`
 * › Keeping the map true). The map sends whoever is about to draw something
 * to the part that already draws it, so a row that names a part the code no
 * longer has, a folder that has moved, or a card the design system dropped
 * sends them nowhere. Each row is read off the page and held to the code:
 *
 * - every path under Where is there, a folder where the row writes one;
 * - every part under Start from is declared under the Where of a row that
 *   names it, and every other name it gives (a prop, a recipe's key) is
 *   written there;
 * - every card under Card is one of the design system's.
 *
 * Chakra's own parts, which the map names where the theme styles them, are
 * no code of ours to find.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, "..", "..", "..", "..", "..", "..");
const PAGE = "docs/conventions/EAST_UI_DESIGN_GATE.md";
const page = readFileSync(path.join(repo, PAGE), "utf8");

/** Where the map's short paths start: `euc/`, `e3c/`, and east-ui's own `src/`. */
const ROOTS: readonly [prefix: string, at: string][] = [
    ["euc/", "libs/east-ui/packages/east-ui-components/src/"],
    ["e3c/", "libs/east-ui/packages/e3-ui-components/src/"],
    ["src/", "libs/east-ui/packages/east-ui/src/"],
];
const CARDS = "libs/east-ui/app_design_system/guidelines/cards";
const GUIDELINES = "libs/east-ui/app_design_system/guidelines/guidelines";

/** Chakra's own, named where the theme styles them: no part of this code. */
const CHAKRAS_OWN = new Set(["Button", "Menu", "Tooltip", "useRecipe"]);

/** A row of the map: what it is for, the names it starts from, the paths it gives and its cards. */
interface Row {
    readonly calls: string;
    readonly names: readonly string[];
    readonly where: readonly string[];
    readonly cards: readonly string[];
}

/** What is written between backticks in a cell, in order. */
const ticked = (cell: string): string[] => Array.from(cell.matchAll(/`([^`]+)`/g), (m) => m[1]!);

/**
 * The name a backticked piece of Start from gives, or `undefined` where it gives none: `<FieldForm>` is `FieldForm`,
 * `Fields.specs(Type, hints)` is `Fields`, `useRecipe({ key: "button" })` is `useRecipe`, and a rule's id is no name.
 */
function nameOf(piece: string): string | undefined {
    const head = piece.replace(/^</, "").split(/[\s(.>]/)[0]!;
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(head) && !piece.includes("/") ? head : undefined;
}

/** The map's rows, read off the page's table. */
function rows(): Row[] {
    const lines = page.split("\n");
    const head = lines.findIndex((line) => line.startsWith("| The design calls for |"));
    assert.ok(head >= 0, "the map's table is on the page");
    const out: Row[] = [];
    for (const line of lines.slice(head + 2)) {
        if (!line.startsWith("|")) break;
        const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
        assert.equal(cells.length, 4, `a row has four cells: ${line}`);
        out.push({
            calls: cells[0]!,
            names: ticked(cells[1]!).map(nameOf).filter((name): name is string => name !== undefined),
            where: ticked(cells[2]!),
            cards: ticked(cells[3]!),
        });
    }
    return out;
}

/** A short path of the map as a path in the repository, or `undefined` where it starts at none of the map's roots. */
function resolved(short: string): string | undefined {
    const root = ROOTS.find(([prefix]) => short.startsWith(prefix));
    return root === undefined ? undefined : path.join(repo, root[1], short.slice(root[0].length));
}

/** The source files under a path: the file itself, or every `.ts` and `.tsx` in the folder that is no test. */
function sources(at: string): string[] {
    if (!existsSync(at)) return [];
    if (statSync(at).isFile()) return [at];
    return readdirSync(at, { withFileTypes: true }).flatMap((entry) => {
        const child = path.join(at, entry.name);
        if (entry.isDirectory()) return sources(child);
        return /\.tsx?$/.test(entry.name) && !/\.test(-utils)?\.tsx?$/.test(entry.name) ? [child] : [];
    });
}

const texts = new Map<string, string>();
/** A source file's text, read once. */
const textOf = (file: string): string => {
    let text = texts.get(file);
    if (text === undefined) {
        text = readFileSync(file, "utf8");
        texts.set(file, text);
    }
    return text;
};

/** Whether a row's paths hold a file matching a pattern. */
const under = (row: Row, pattern: RegExp): boolean =>
    row.where.some((short) => sources(resolved(short) ?? "").some((file) => pattern.test(textOf(file))));

/** A part: a component, a type, a constant or a hook, by how it is written. */
const isPart = (name: string): boolean => /^[A-Z]/.test(name) || /^use[A-Z]/.test(name);

/** Whether a row's paths declare a part by its name: a function, a constant, a class, a type, or an export of it. */
const declares = (row: Row, name: string): boolean =>
    under(row, new RegExp(`\\b(?:function\\*?|const|let|class|type|interface|enum|namespace)\\s+${name}\\b|export\\s*(?:type\\s*)?\\{[^}]*\\b${name}\\b[^}]*\\}`));

const map = rows();

test("the map has its rows, each with what it starts from, where and its card", () => {
    assert.ok(map.length >= 20, `the map has ${map.length} rows`);
    for (const row of map) {
        assert.ok(row.where.length > 0, `"${row.calls}" says where`);
        assert.ok(row.names.length > 0, `"${row.calls}" names what to start from`);
    }
});

test("every path the map gives is there, a folder where the row writes one", () => {
    for (const row of map) {
        for (const short of row.where) {
            const at = resolved(short);
            assert.ok(at !== undefined, `"${row.calls}": ${short} starts at euc/, e3c/ or east-ui's src/`);
            assert.ok(existsSync(at), `"${row.calls}": ${short} is not in the code`);
            assert.equal(statSync(at).isDirectory(), short.endsWith("/"), `"${row.calls}": ${short} is ${short.endsWith("/") ? "written as a folder and is a file" : "written as a file and is a folder"}`);
        }
    }
});

test("every part the map names is declared where a row that names it says", () => {
    for (const row of map) {
        for (const name of row.names) {
            if (CHAKRAS_OWN.has(name)) continue;
            if (isPart(name)) {
                // Declared under this row's paths, or under those of the row a part named in passing has of its own.
                const homes = map.filter((other) => other.names.includes(name));
                assert.ok(homes.some((home) => declares(home, name)), `"${row.calls}": ${name} is declared under none of ${homes.flatMap((home) => home.where).join(", ")}`);
            } else {
                assert.ok(under(row, new RegExp(`\\b${name}\\b`)), `"${row.calls}": ${name} is written under none of ${row.where.join(", ")}`);
            }
        }
    }
});

test("every card the map points at is one of the design system's", () => {
    for (const row of map) {
        for (const card of row.cards) {
            const at = card.endsWith(".md") ? path.join(repo, GUIDELINES, card) : path.join(repo, CARDS, `${card}.html`);
            assert.ok(existsSync(at), `"${row.calls}": the design system has no ${card}`);
        }
    }
});

test("Chakra's own parts are named as Chakra's on the page", () => {
    // A name skipped here is one the page still gives: a name it drops is dropped from the list.
    const given = new Set(map.flatMap((row) => row.names));
    for (const name of CHAKRAS_OWN) assert.ok(given.has(name), `${name} is no longer on the map: drop it from CHAKRAS_OWN`);
});
