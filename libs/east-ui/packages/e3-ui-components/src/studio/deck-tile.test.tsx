/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * @vitest-environment jsdom
 *
 * A deck's tile, and its Statuses in the Configure tab (#1879), on e3 itself
 * over the Studio example's plant floor readings (`studioLineReadings`): a
 * card a line, in east-ui's Deck look — its team under its name, its status
 * as its latest reading has it, in its colour, pulsing where it pulses, its
 * metric and its fill — grouped by team, each group's head its count; a
 * card's click selects its line, as a list's row does, and a visual that
 * follows it narrows to it; ⌘-click adds. In the Configure tab, a row a value
 * of the status field — the values it colours first, in their rank, then the
 * others its rows hold, the most first — and each colour picked, each pulse
 * flipped and each move of the rank the placement's content written whole.
 */

import { describe, expect, test } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { decodeBeast2For, none, some, toEastTypeValue, variant, type ValueTypeOf } from "@elaraai/east";
import { SnapGrid, toValueFormat } from "@elaraai/east-ui/internal";
import { Studio, StudioCellType, StudioContentType, StudioSourceType, studioEditors } from "@elaraai/e3-ui/internal";
import * as studio from "@elaraai/e3-ui/examples/studio/studio";
import { act } from "../e3-web-mount.test-utils.js";
import { VisualAnswersProvider } from "../query/visual/answers.js";
import { StudioConfigure } from "./configure.js";
import { studioEast } from "./studio-east.js";
import { cell, onE3, page, tileHarness } from "./tile.test-utils.js";

tileHarness();

const v = Studio.visual;
type Request = ValueTypeOf<typeof SnapGrid.Types.Request>;
const decodeContent = decodeBeast2For(StudioContentType);

/** The plant floor's readings, as a page lists them: its state a closed set, read as text; ranged by when each was read. */
const LINES: ValueTypeOf<typeof StudioSourceType> = {
    key: "lines", name: "Lines", icon: "industry", description: none,
    binding: { name: "lines", source: variant("value", studio.studioLineReadings.path), type: toEastTypeValue(studio.studioLineReadings.type) },
    fields: [
        { id: "line", label: "Line", kind: variant("text", null), format: none },
        { id: "team", label: "Team", kind: variant("text", null), format: none },
        { id: "state", label: "State", kind: variant("text", null), format: none },
        { id: "temperature", label: "Temperature", kind: variant("number", null), format: none },
        { id: "load", label: "Load", kind: variant("number", null), format: some(toValueFormat("percent")) },
    ],
    range: some("read_at"),
};

/** The lines as a deck: its team under its name, its state its status — fault red, running green and pulsing, standby blue — its temperature, its load its fill, grouped by team. */
const lines = (options: Parameters<typeof v.of>[2] = {}) => v.of("lines", v.deck({
    item: v.group("line"), caption: "team", values: [v.mean("temperature", { label: "Temp" })], status: "state",
    statuses: [{ value: "fault", color: "danger" }, { value: "running", color: "success", pulse: true }, { value: "standby", color: "info" }],
    fill: v.mean("load", { goal: 1 }), group: "team",
}), options);
/** How many readings there are: 18 in all, three a line. */
const readings = (options: Parameters<typeof v.of>[2] = {}) => v.of("lines", v.kpi({ value: v.count() }), options);

/** A deck's cards, by group: each head's words and count, and each card's title, caption, tag and whether it pulses. */
const drawn = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>("[data-deck-group]")].map((group) => ({
    head: [...group.querySelectorAll("button[aria-expanded] > span")].map((part) => part.textContent).filter((said) => said !== ""),
    cards: [...group.querySelectorAll<HTMLElement>("[data-studio-deck-card]")].map((card) => [
        card.querySelector("[data-deck-card-title]")?.textContent,
        card.querySelector("[data-deck-card-sublabel]")?.textContent,
        card.querySelector("[data-part=sdot]")?.parentElement?.textContent ?? null,
        card.querySelector("[data-pulse]") !== null,
    ]),
}));
/** A card, by its line. */
const cardOf = (container: HTMLElement, line: string) => [...container.querySelectorAll<HTMLElement>("[data-studio-deck-card]")]
    .find((card) => card.querySelector("[data-deck-card-title]")?.textContent === line)!;
/** The cards selected, by their lines. */
const selected = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>("[data-studio-deck-card][data-selected]")]
    .map((card) => card.querySelector("[data-deck-card-title]")?.textContent);
/** The page's KPI's number. */
const count = (container: HTMLElement) => container.querySelector("[data-studio-kpi-value]")?.textContent;
/** A click on a card, as a pointer makes it. */
const click = async (card: HTMLElement, init: { metaKey?: boolean } = {}) => { await act(async () => { fireEvent.click(card, init); }); };

describe("a deck's tile (#1879)", () => {
    test("draws a card a line, grouped by team under a head of its count: its name, its team under it, its status as its latest reading has it — running pulsing — in its colour, its metric and its fill", async () => {
        const { container } = await page([cell("c-lines", lines())], [LINES]);
        await waitFor(() => expect(container.querySelectorAll("[data-studio-deck-card]")).toHaveLength(6));
        // Line B ran, then faulted; Line E faulted, then ran; Line F stood by, then started: each as its latest reading has it.
        expect(drawn(container)).toEqual([
            { head: ["Alpha", "2"], cards: [["Line A", "Alpha", "running", true], ["Line C", "Alpha", "running", true]] },
            { head: ["Beta", "2"], cards: [["Line B", "Beta", "fault", false], ["Line D", "Beta", "standby", false]] },
            { head: ["Gamma", "2"], cards: [["Line E", "Gamma", "running", true], ["Line F", "Gamma", "running", true]] },
        ]);
        // Each card painted by its status's theme colour; its metric and its fill against its goal.
        const lineB = cardOf(container, "Line B");
        expect([lineB.style.getPropertyValue("--dc"), cardOf(container, "Line D").style.getPropertyValue("--dc")])
            .toEqual(["var(--chakra-colors-status-neg)", "var(--chakra-colors-status-info)"]);
        expect([...lineB.querySelectorAll("span")].map((part) => part.textContent)).toEqual(expect.arrayContaining(["Temp", "62.63", "82%"]));
        // Its rows run edge to edge in its tile, and its eyebrow says what it is grouped by.
        expect(container.querySelector("[data-studio-visual-tile] > [data-flush]")).not.toBeNull();
        expect(container.querySelector("[data-studio-visual-name]")?.textContent).toBe("Lines");
        expect(container.querySelector("[data-studio-visual-meta]")?.textContent).toBe("by team");
    });

    test("a card is a button; a click selects its line — pressed and ringed — and the visual that follows narrows to it; ⌘-click adds another; a group head folds its cards", async () => {
        const following = { follow: { leader: "c-lines", from: "line", to: "line", empty: variant("all", null) } };
        const { container } = await page([cell("c-lines", lines()), cell("c-readings", readings(following))], [LINES]);
        await waitFor(() => expect(container.querySelectorAll("[data-studio-deck-card]")).toHaveLength(6));
        await waitFor(() => expect(count(container)).toBe("18"));
        expect([cardOf(container, "Line B").getAttribute("role"), cardOf(container, "Line B").getAttribute("aria-pressed")]).toEqual(["button", "false"]);
        await click(cardOf(container, "Line B"));
        expect([selected(container), cardOf(container, "Line B").getAttribute("aria-pressed")]).toEqual([["Line B"], "true"]);
        await waitFor(() => expect(count(container)).toBe("3"));
        await click(cardOf(container, "Line D"), { metaKey: true });
        await waitFor(() => expect(count(container)).toBe("6"));
        expect(selected(container)).toEqual(["Line B", "Line D"]);
        // Alpha's head folds its cards, and unfolds them.
        const head = container.querySelector<HTMLElement>("[data-deck-group] button[aria-expanded]")!;
        await act(async () => { fireEvent.click(head); });
        expect([head.getAttribute("aria-expanded"), drawn(container)[0]!.cards]).toEqual(["false", []]);
        await act(async () => { fireEvent.click(head); });
        expect(drawn(container)[0]!.cards).toHaveLength(2);
    });

    test("ranked, a card shows the first of its statuses its line's readings hold: Line E's fault outranks its running", async () => {
        const ranked = v.of("lines", v.deck({
            item: v.group("line"), values: [], status: "state", read: "ranked",
            statuses: [{ value: "fault", color: "danger" }, { value: "running", color: "success", pulse: true }],
        }));
        const { container } = await page([cell("c-lines", ranked)], [LINES]);
        await waitFor(() => expect(container.querySelectorAll("[data-studio-deck-card]")).toHaveLength(6));
        // Ungrouped: no head. Line D stood by alone, which the deck colours not: a neutral tag of its own words.
        expect(drawn(container)).toEqual([{ head: [], cards: [
            ["Line A", undefined, "running", true], ["Line B", undefined, "fault", false], ["Line C", undefined, "running", true],
            ["Line D", undefined, "standby", false], ["Line E", undefined, "fault", false], ["Line F", undefined, "running", true],
        ] }]);
        expect(cardOf(container, "Line D").style.getPropertyValue("--dc")).toBe("var(--chakra-colors-fg-subtle)");
    });
});

/** The deck placed and saved, its statuses as given. */
function deckCell(statuses: NonNullable<Parameters<typeof v.deck>[0]["statuses"]>): ValueTypeOf<typeof StudioCellType> {
    const content = v.of("lines", v.deck({ item: v.group("line"), values: [], status: "state", statuses }));
    return { key: "c1", parent: none, width: variant("share", 50.0), height: variant("content", null), title: none, content };
}

/** The Configure tab over a deck, on e3 under the page's answers, and the requests it makes. */
async function configure(placed: ValueTypeOf<typeof StudioCellType>) {
    const east = studioEast();
    const requests: Request[] = [];
    const selection = east.inspectorSelection([], east.sourceNames([LINES]), [placed], some("c1"));
    const value = { selection, sources: [LINES], editors: [...studioEditors], onRequest: (request: Request) => { requests.push(request); return null; }, onSelect: () => null };
    const { container } = await onE3(
        <VisualAnswersProvider sources={[LINES]}>
            <StudioConfigure value={value} saved={placed.content} pages={[]} placements={[{ cell: placed, name: "Lines" }]} dnd={{ wells: "test.wells", fields: "test.fields" }} />
        </VisualAnswersProvider>,
    );
    return { container, requests };
}

/** The statuses a request wrote: each value, its colour and whether it pulses. */
function written(request: Request | undefined) {
    if (request === undefined || request.change.type !== "field") throw new Error("expected a field request");
    const content = decodeContent(request.change.value.value);
    if (content.type !== "visual" || content.value.view.type !== "deck") throw new Error("expected a deck");
    return content.value.view.value.statuses.map((status) => [status.value, status.color.type, status.pulse]);
}

/** A status's row, by its value. */
const rowOf = (container: HTMLElement, value: string) => container.querySelector<HTMLElement>(`[data-studio-deck-status="${value}"]`)!;

describe("a deck's Statuses, in the Configure tab (#1879)", () => {
    test("a row a value of its status field: those it colours, in their rank, then the others its rows hold, the most first, each with its count", async () => {
        const { container } = await configure(deckCell([{ value: "running", color: "success", pulse: true }]));
        await waitFor(() => expect(container.querySelectorAll("[data-studio-deck-status]")).toHaveLength(3));
        // Eleven readings running, five standing by, two at fault.
        expect([...container.querySelectorAll<HTMLElement>("[data-studio-deck-status]")].map((row) => [
            row.getAttribute("data-studio-deck-status"), row.hasAttribute("data-colored"), row.querySelector("[data-studio-deck-status-rows]")?.textContent,
            within(row).getAllByRole("button").find((dot) => dot.getAttribute("aria-pressed") === "true")?.getAttribute("aria-label"),
        ])).toEqual([["running", true, "11 rows", "Success"], ["standby", false, "5 rows", undefined], ["fault", false, "2 rows", undefined]]);
    });

    test("a colour picked, or a pulse flipped, is the placement's content written whole, one request: a value not coloured yet after the others", async () => {
        const { container, requests } = await configure(deckCell([{ value: "running", color: "success", pulse: true }]));
        await waitFor(() => expect(rowOf(container, "fault")).not.toBeNull());
        await act(async () => { fireEvent.click(within(rowOf(container, "fault")).getByRole("button", { name: "Danger" })); });
        expect(requests).toHaveLength(1);
        expect(written(requests[0])).toEqual([["running", "success", true], ["fault", "danger", false]]);
        await act(async () => { fireEvent.click(within(rowOf(container, "running")).getByRole("button", { name: "Warning" })); });
        expect(written(requests[1])).toEqual([["running", "warning", true]]);
        // Standby's pulse, coloured neutral as it is first set; every Pulse switch is named "Pulse", not "Statuses" (#1963).
        await act(async () => { fireEvent.click(within(rowOf(container, "standby")).getByRole("checkbox", { name: "Pulse" })); });
        expect(written(requests[2])).toEqual([["running", "success", true], ["standby", "neutral", true]]);
        // Clicking the active colour swatch uncolours the status (#1963).
        await act(async () => { fireEvent.click(within(rowOf(container, "running")).getByRole("button", { name: "Success" })); });
        expect(written(requests[3])).toEqual([]);
    });

    test("⌥↓ and ⌥↑ on a coloured value's row move it down and up the rank, a request each; past either end, nothing", async () => {
        const { container, requests } = await configure(deckCell([{ value: "running", color: "success", pulse: true }, { value: "fault", color: "danger" }]));
        await waitFor(() => expect(rowOf(container, "running")).not.toBeNull());
        const dot = within(rowOf(container, "running")).getByRole("button", { name: "Success" });
        await act(async () => { fireEvent.keyDown(dot, { key: "ArrowDown", altKey: true }); });
        expect(written(requests[0])).toEqual([["fault", "danger", false], ["running", "success", true]]);
        await act(async () => { fireEvent.keyDown(dot, { key: "ArrowUp", altKey: true }); });
        expect(requests).toHaveLength(1);
        // A value not coloured has no rank to move in.
        await waitFor(() => expect(rowOf(container, "standby")).not.toBeNull());
        await act(async () => { fireEvent.keyDown(within(rowOf(container, "standby")).getByRole("button", { name: "Info" }), { key: "ArrowUp", altKey: true }); });
        expect(requests).toHaveLength(1);
    });

    test("a deck with no field in its Status well says what colours its values", async () => {
        const placed = { ...deckCell([]), content: v.of("lines", v.deck({ item: v.group("line"), values: [] })) };
        const { container } = await configure(placed);
        expect(container.querySelector("[data-studio-deck-statuses]")?.textContent).toBe("Put a text field in Status to colour its values.");
    });
});
