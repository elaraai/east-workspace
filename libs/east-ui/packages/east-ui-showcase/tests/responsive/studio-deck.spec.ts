/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * A Studio deck (#1879), measured in a real browser over the showcase's page
 * of a plant floor's lines (`studioDeck`), answered by e3 in the page:
 *
 *  - D1 the tile keeps its placement's 360px, and the deck's body scrolls
 *    inside it; its rows run edge to edge.
 *  - D2 its cards are a wrapping grid of several columns on a desktop and one
 *    on a phone, every card inside the tile.
 *  - D3 a card's status tag is drawn in its status's theme colour — fault the
 *    danger's, running the positive's, standby the info's — in both themes,
 *    and only a pulsing tag's dot moves.
 *  - D4 a card is a button: pressed, it is selected — `aria-pressed`, ringed
 *    in its status's colour where an unselected card is not — and the chart
 *    that follows it asks no more for a pick.
 *  - D5 a card stands at least 44px tall, a tap target on a phone; a title is
 *    cut with an ellipsis, and carries its whole words.
 *
 * Every measurement is taken from the laid-out page's computed styles and
 * geometry, never its pixels.
 *
 * Run: `make test-responsive` (libs/east-ui), or
 * `pnpm exec playwright test studio-deck --project desktop --project mobile`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { test } from "./kept-page";
import { settled } from "./settle";
import { DESKTOP_PAGE, pageWidth } from "./studio-visuals-page";

/** The showcase's page of the plant floor's lines. */
const HASH = "e3/studio/studio/studioDeck";

/**
 * Opens the page of lines in a theme, its six cards drawn, at rest.
 *
 * @param page - The browser's page
 * @param mode - The theme
 * @returns The deck's tile
 */
async function openDeck(page: Page, mode: "light" | "dark" = "light"): Promise<Locator> {
    await page.goto(`/?theme=${mode}#${HASH}`);
    await page.waitForSelector("header", { timeout: 20_000 });
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${HASH}"]`) });
    await entry.scrollIntoViewIfNeeded();
    // The page at the width a desktop's specs read a Studio page at, the lines' two thirds of it as wide as they read
    // its tile of 8 of the 12 columns (#1962).
    const grid = entry.locator("[data-snap-grid]").first();
    await expect(grid).toBeVisible({ timeout: 20_000 });
    await pageWidth(page, grid, DESKTOP_PAGE);
    const tile = entry.locator('[data-studio-visual-tile][data-studio-placement="d-lines"]');
    await expect.poll(() => tile.locator("[data-studio-deck-card]").count(), { timeout: 60_000 }).toBe(6);
    await settled(page);
    return tile;
}

test.describe("A Studio deck (#1879)", () => {
    test("D1, D2: the tile keeps its placement's height, the deck's body scrolling inside it; its cards a grid of several columns on a desktop, one on a phone", async ({ page, viewport }) => {
        const tile = await openDeck(page);
        const read = await tile.evaluate((root) => {
            const cell = root.closest<HTMLElement>("[data-snap-grid-cell]")!;
            const body = root.querySelector<HTMLElement>("[data-deck-cards]")!;
            const grid = root.querySelector<HTMLElement>("[data-deck-group] > div:last-child")!;
            const frame = root.getBoundingClientRect();
            const cards = [...root.querySelectorAll<HTMLElement>("[data-studio-deck-card]")].map((card) => card.getBoundingClientRect());
            return {
                cell: Math.round(cell.getBoundingClientRect().height),
                flush: root.querySelector("[data-studio-visual-body]")!.hasAttribute("data-flush"),
                overflow: getComputedStyle(body).overflowY,
                scrolls: body.scrollHeight > body.clientHeight + 1,
                columns: getComputedStyle(grid).gridTemplateColumns.split(" ").length,
                inside: cards.every((card) => card.left >= frame.left - 0.5 && card.right <= frame.right + 0.5),
            };
        });
        expect([read.cell, read.flush, read.overflow, read.scrolls, read.inside], "the tile stands 360, its deck scrolling inside it, edge to edge").toEqual([360, true, "auto", true, true]);
        if ((viewport?.width ?? 0) >= 1000) expect(read.columns, "a desktop's grid holds several cards a row").toBeGreaterThan(1);
        else expect(read.columns, "a phone's grid one").toBe(1);
        // The body scrolls: its last card is brought into view inside the tile.
        await tile.evaluate((root) => { const body = root.querySelector<HTMLElement>("[data-deck-cards]")!; body.scrollTop = body.scrollHeight; });
        const last = await tile.evaluate((root) => {
            const cards = [...root.querySelectorAll<HTMLElement>("[data-studio-deck-card]")];
            const body = root.querySelector<HTMLElement>("[data-deck-cards]")!.getBoundingClientRect();
            const card = cards[cards.length - 1]!.getBoundingClientRect();
            return card.bottom <= body.bottom + 0.5 && card.top >= body.top - 0.5;
        });
        expect(last, "the last card scrolls into the tile's view").toBe(true);
    });

    for (const mode of ["light", "dark"] as const) {
        test(`D3: each tag is drawn in its status's theme colour, and only a pulsing tag's dot moves — ${mode} @desktop`, async ({ page }) => {
            const tile = await openDeck(page, mode);
            const read = await tile.evaluate((root) => {
                // A token's computed colour, as a probe painted with it reads.
                const token = (name: string) => {
                    const probe = document.createElement("span");
                    probe.style.color = `var(--chakra-colors-${name})`;
                    root.appendChild(probe);
                    const color = getComputedStyle(probe).color;
                    probe.remove();
                    return color;
                };
                const tagOf = (line: string) => {
                    const card = [...root.querySelectorAll<HTMLElement>("[data-studio-deck-card]")].find((el) => el.querySelector("[data-deck-card-title]")?.textContent === line)!;
                    const dot = card.querySelector<HTMLElement>("[data-part=sdot]")!;
                    return { background: getComputedStyle(dot.parentElement!).backgroundColor, animation: getComputedStyle(dot).animationName };
                };
                return {
                    fault: [tagOf("Line B").background, token("status-neg")],
                    running: [tagOf("Line A").background, token("status-pos")],
                    standby: [tagOf("Line D").background, token("status-info")],
                    moves: [tagOf("Line A").animation, tagOf("Line B").animation, tagOf("Line D").animation],
                };
            });
            expect(read.fault[0], "fault's tag is the danger's colour").toBe(read.fault[1]);
            expect(read.running[0], "running's tag is the positive's colour").toBe(read.running[1]);
            expect(read.standby[0], "standby's tag is the info's colour").toBe(read.standby[1]);
            expect(read.moves[0], "running's dot pulses").not.toBe("none");
            expect(read.moves.slice(1), "fault's and standby's dots stand still").toEqual(["none", "none"]);
        });
    }

    test("D4: a card is a button — pressed, it is selected, ringed in its status's colour, and the chart that follows it draws its line @desktop", async ({ page }) => {
        const tile = await openDeck(page);
        const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${HASH}"]`) });
        const follower = entry.locator('[data-studio-visual-tile][data-studio-placement="d-temperature"]');
        await expect(follower.locator("[data-studio-visual=prompt]"), "the chart asks for a pick").toBeVisible();
        const card = tile.locator("[data-studio-deck-card]").filter({ has: page.locator("[data-deck-card-title]", { hasText: "Line B" }) });
        const ring = () => card.evaluate((el) => ({ pressed: el.getAttribute("aria-pressed"), shadow: getComputedStyle(el).boxShadow, role: el.getAttribute("role") }));
        const before = await ring();
        expect([before.role, before.pressed, before.shadow], "a button, not pressed, with no ring").toEqual(["button", "false", "none"]);
        await card.click();
        await settled(page);
        const after = await ring();
        expect(after.pressed, "pressed once selected").toBe("true");
        expect(after.shadow, "ringed once selected").not.toBe("none");
        await expect(follower.locator("[data-studio-chart]"), "the chart that follows it draws the picked line").toBeVisible({ timeout: 30_000 });
    });

    test("D5: a card stands at least 44px tall; a title is cut with an ellipsis, and carries its whole words", async ({ page }) => {
        const tile = await openDeck(page);
        const read = await tile.evaluate((root) => {
            const card = root.querySelector<HTMLElement>("[data-studio-deck-card]")!;
            const title = card.querySelector<HTMLElement>("[data-deck-card-title]")!;
            const height = card.getBoundingClientRect().height;
            // A narrow card: its title's words past its room.
            card.style.width = "120px";
            title.textContent = "Line A, the long line by the north dock";
            const style = getComputedStyle(title);
            return {
                height,
                cut: title.scrollWidth > title.clientWidth,
                ellipsis: style.textOverflow,
                whole: title.getAttribute("title"),
            };
        });
        expect(read.height, "a tap target's height").toBeGreaterThanOrEqual(44);
        expect([read.cut, read.ellipsis], "a long title is cut with an ellipsis").toEqual([true, "ellipsis"]);
        expect(read.whole, "and carries its words on hover").toBe("Line A");
    });
});
