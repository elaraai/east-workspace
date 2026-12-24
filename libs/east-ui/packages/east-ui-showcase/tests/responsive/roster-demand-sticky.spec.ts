/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */
/**
 * The Roster's work requirement sticks under the People grid's header while its band's people scroll (#1568, A6),
 * against the real in-page e3. Deep in a band's people, by week and by month, the band, its eyebrow and its lanes stand
 * under the header, each under the one above it, and the next band pushes them out together (A6.1); past half of main
 * an open lane's skill rows scroll with the people while the band, the eyebrow and the lanes stay, the stuck block no
 * taller than half of main (A6.2). A lane toggled while the head sticks shows or hides its own skill rows alone
 * (#1684): what stuck sticks still, what went by stays by, and no lane above it moves. Folded by its heading
 * (east-workspace#2113) the block is the band and one row, whose days stand on the grid's columns, by week and by month,
 * and stick as the lanes did. A drag over the stuck block
 * lands on none of the rows it covers, and what the
 * keyboard reaches under it — a Shift+Tab onto a covered row, a keyboard drag's step to one — is brought out from
 * under it.
 */
import { expect, type Locator, type Page } from "playwright/test";
import { test } from "./kept-page";
import { settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";

const FILE = "e3/roster/roster";
const NAME = "rosterWorkRequirement";

async function open(page: Page, theme: "light" | "dark") {
    await page.goto(`/?theme=${theme}#${FILE}/${NAME}`);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const entry = page.locator("[data-index]", { has: page.locator(`a[href="#${FILE}/${NAME}"]`) });
    await entry.scrollIntoViewIfNeeded();
    await expect(entry.locator("[data-roster-frame]").first()).toBeVisible({ timeout: 30_000 });
    await settled(page);
    await entry.locator("[data-roster-frame]").first().locator("xpath=..").evaluate((el) => { (el as HTMLElement).style.width = "1440px"; });
    await settled(page);
    const frame = entry.locator("[data-roster-frame]").first();
    // The whole frame in the window, so what a point hits there is what the viewer would.
    await frame.evaluate((el) => { el.scrollIntoView({ block: "start" }); });
    await settled(page);
    return { frame, rows: frame.locator("[data-roster-main] [data-virtual-rows]").first() };
}

/** A People row as it shows: what it draws, its kind, its place in the rows' own coordinates, whether it sticks, and its box on screen. */
interface Shown {
    readonly name: string;
    readonly kind: string;
    readonly place: number;
    readonly stuck: boolean;
    readonly top: number;
    readonly bottom: number;
}
/** Main's view as it stands: its top, its header's foot, its height and scroll, and its rows in their order. */
interface View {
    readonly top: number;
    readonly header: number;
    readonly height: number;
    readonly scrollTop: number;
    readonly rows: readonly Shown[];
}
/**
 * Main's view as it stands. A row is named as the DOM tests name it: `band:<group>`, a work requirement row by its key
 * (`demand:…`, `lane:…`, `skill:…`, `assign:…`), or `row:<key>` for a person's row or a group's requests'.
 */
const viewOf = (rows: Locator): Promise<View> => rows.evaluate((scroller): View => {
    const nameOf = (box: Element): string => {
        const row = box.querySelector("[data-roster-group], [data-roster-demand], [data-roster-lane], [data-roster-lane-skill], [data-roster-assign-head], [data-roster-person-row]");
        if (row === null) return "other:";
        const band = row.getAttribute("data-roster-group"), person = row.getAttribute("data-roster-person-row");
        return band !== null ? `band:${band}` : person !== null ? `row:${person}`
            : row.getAttribute("data-roster-demand") ?? row.getAttribute("data-roster-lane") ?? row.getAttribute("data-roster-lane-skill") ?? row.getAttribute("data-roster-assign-head") ?? "other:";
    };
    const header = scroller.querySelector("[data-roster-people-head], [data-roster-month-head]");
    if (header === null) throw new Error("main's rows have no header");
    const view = scroller.getBoundingClientRect();
    return {
        top: view.top, header: header.getBoundingClientRect().bottom, height: scroller.clientHeight, scrollTop: scroller.scrollTop,
        rows: [...scroller.querySelectorAll<HTMLElement>('[data-slot="virtualRow"]')].map((box) => {
            const name = nameOf(box), shown = (box.firstElementChild ?? box).getBoundingClientRect();
            return {
                name, kind: name.slice(0, name.indexOf(":")), place: Number.parseFloat(box.style.top),
                stuck: box.hasAttribute("data-virtual-stuck"), top: shown.top, bottom: shown.bottom,
            };
        }),
    };
});
/** Rests main's view at `top`, at its left: a step before may have scrolled it across, the focus brought into view. */
async function rest(page: Page, rows: Locator, top: number) {
    await rows.evaluate((el, at) => { el.scrollTop = at; el.scrollLeft = 0; }, top);
    await settled(page);
}
/** Scrolls main on until the row `name` names is mounted: its place. */
async function placeOf(page: Page, rows: Locator, name: string): Promise<number> {
    for (let step = 0; step < 60; step++) {
        const view = await viewOf(rows);
        const found = view.rows.find(row => row.name === name);
        if (found !== undefined) return found.place;
        await rest(page, rows, view.scrollTop + Math.round(view.height * 0.6));
    }
    throw new Error(`${name} never mounted`);
}
/** The first band's group, from the view at the list's top. */
const firstGroup = (view: View) => view.rows.find(row => row.kind === "band")!.name.slice("band:".length);
/** The rows heading band `group` as they stand — from its band to the assignment's eyebrow after it — each with its height. */
function headOf(view: View, group: string): { readonly name: string; readonly kind: string; readonly size: number }[] {
    const from = view.rows.findIndex(row => row.name === `band:${group}`);
    const to = view.rows.findIndex((row, i) => i > from && row.kind === "assign");
    expect([from, to], group).not.toContain(-1);
    return view.rows.slice(from, to).map((row, i) => ({ name: row.name, kind: row.kind, size: view.rows[from + i + 1]!.place - row.place }));
}
const heightOf = (rows: readonly { readonly size: number }[]) => rows.reduce((sum, row) => sum + row.size, 0);
/**
 * Holds a stuck head to A6.1: the rows `head` names stick and stand under the header, each on the foot of the one above
 * it, at its height. Returns the stuck block's foot.
 */
function stacks(view: View, head: readonly { readonly name: string; readonly size: number }[]): number {
    let at = view.header;
    for (const { name, size } of head) {
        const row = view.rows.find(shown => shown.name === name);
        expect(row?.stuck, `${name} sticks`).toBe(true);
        expect(Math.abs(row!.top - at), `${name} stands on the foot of what is above it`).toBeLessThanOrEqual(0.5);
        expect(Math.abs(row!.bottom - row!.top - size), `${name}'s height`).toBeLessThanOrEqual(0.5);
        at = row!.bottom;
    }
    return at;
}
/** Whether the element is covered where it shows: the point at its middle, in the window, hits something outside it. */
const covered = (el: Locator) => el.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) throw new Error(`the middle of ${node.tagName} is out of the window, at ${x}, ${y}`);
    const hit = document.elementFromPoint(x, y);
    return hit === null || !node.contains(hit);
});

for (const theme of LAYOUT_THEMES) {
    test(`deep in a band's people, by week and by month, its band, eyebrow and lanes stand under the header, each under the one above it, and the next band pushes them out together (A6.1) (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 1920, height: 1080 });
        const { frame, rows } = await open(page, theme);
        for (const period of ["Week", "Month"] as const) {
            await test.step(period, async () => {
                if (period === "Month") {
                    await frame.locator('[data-frame-slot="toolbar"]').getByRole("radio", { name: "Month", exact: true }).click();
                    await settled(page);
                    await expect(frame.locator('[data-roster-grid="people-month"]')).toBeVisible();
                }
                await rest(page, rows, 0);
                const start = await viewOf(rows);
                // The band stands under the header: the mock's 36px by week and 56px by month, over the header's rule.
                expect(Math.round(start.header - start.top), "the header").toBe(period === "Week" ? 37 : 57);
                const first = firstGroup(start);
                const head = headOf(start, first);
                expect(head.map(row => row.kind)).toEqual(["band", "demand", ...head.slice(2).map(() => "lane")]);
                const height = heightOf(head);
                // Deep in the band's people, its head stands under the header, and its people scroll under the head.
                await rest(page, rows, await placeOf(page, rows, `row:requests:${first}`) - 300);
                const deep = await viewOf(rows);
                const foot = stacks(deep, head);
                const under = deep.rows.filter(row => !row.stuck && row.bottom > deep.header + 0.5 && row.top < foot - 0.5).map(row => row.name);
                expect(under.every(name => name.startsWith("row:")), `only people under the head: ${under.join(", ")}`).toBe(true);
                // The next band, brought within the head's height of the header: the head ends on it, pushed up whole.
                const next = deep.rows.find(row => row.kind === "band" && row.name !== `band:${first}`);
                expect(next, "the next band").toBeDefined();
                const into = Math.round(height / 2);
                await rest(page, rows, next!.place - into);
                const pushed = await viewOf(rows);
                const band = pushed.rows.find(row => row.name === next!.name)!;
                expect(Math.abs(band.top - (pushed.header + into)), "the next band, where it scrolled to").toBeLessThanOrEqual(0.5);
                expect(Math.abs(pushed.rows.find(row => row.name === head.at(-1)!.name)!.bottom - band.top), "the head ends on the next band").toBeLessThanOrEqual(0.5);
                expect(Math.abs(pushed.rows.find(row => row.name === `band:${first}`)!.top - (band.top - height)), "the head pushed out whole").toBeLessThanOrEqual(0.5);
                // Deep in the next band's people, its head stands there instead.
                const second = next!.name.slice("band:".length);
                const theirs = headOf(pushed, second);
                await rest(page, rows, await placeOf(page, rows, `row:requests:${second}`) - 300);
                const after = await viewOf(rows);
                stacks(after, theirs);
                expect(after.rows.find(row => row.name === `band:${first}`)?.stuck ?? false, "the first band gone").toBe(false);
            });
        }
    });

    test(`lanes opened past half of main: their skill rows scroll with the people, and the band, eyebrow and lanes stay, the stuck block no taller than half of main (A6.2) (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 1920, height: 1080 });
        const { rows } = await open(page, theme);
        await rest(page, rows, 0);
        const start = await viewOf(rows);
        const first = firstGroup(start), half = start.height / 2;
        // The first band's lanes opened in turn until its head is taller than half of main.
        for (const lane of headOf(start, first).filter(row => row.kind === "lane").map(row => row.name)) {
            if (heightOf(headOf(await viewOf(rows), first)) > half) break;
            await rows.locator(`[data-roster-lane='${lane}'] [data-roster-lane-head]`).click();
            await settled(page);
        }
        const head = headOf(await viewOf(rows), first);
        expect(heightOf(head), "the head, past half of main").toBeGreaterThan(half);
        const skills = head.filter(row => row.kind === "skill");
        expect(skills.length).toBeGreaterThan(0);
        // What sticks: the rows that do not give way — every one of them here — while they fit in half of main.
        const firm = head.filter(row => row.kind !== "skill");
        expect(heightOf(firm)).toBeLessThanOrEqual(half);
        await rest(page, rows, await placeOf(page, rows, `row:requests:${first}`) - 300);
        const deep = await viewOf(rows);
        const foot = stacks(deep, firm);
        expect(foot - deep.header, "the stuck block").toBeLessThanOrEqual(half);
        // The skill rows went by with the people: none sticks, and none shows.
        for (const skill of skills) {
            const shown = deep.rows.find(row => row.name === skill.name);
            expect(shown?.stuck ?? false, `${skill.name} scrolls`).toBe(false);
            if (shown !== undefined) expect(shown.bottom, `${skill.name} went by`).toBeLessThanOrEqual(deep.top + 0.5);
        }
    });

    test(`a lane toggled while its band's head sticks shows or hides its own skill rows alone: the others keep what they showed, and no lane above it moves (#1684) (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 1920, height: 1080 });
        const { rows } = await open(page, theme);
        await rest(page, rows, 0);
        const first = firstGroup(await viewOf(rows));
        const lanes = headOf(await viewOf(rows), first).filter(row => row.kind === "lane").map(row => row.name);
        expect(lanes.length, "the band's lanes").toBeGreaterThanOrEqual(3);
        const [early, late, night] = lanes as [string, string, string];
        const lane = (name: string) => rows.locator(`[data-roster-lane='${name}'] [data-roster-lane-head]`);
        const toggle = async (name: string, open: boolean) => {
            await lane(name).click();
            await settled(page);
            await expect(lane(name), `${name} ${open ? "open" : "closed"}`).toHaveAttribute("aria-expanded", String(open));
        };
        // Every lane opened at the list's top, once: the head whole, each skill row under its lane with its height.
        for (const name of lanes) if (await lane(name).getAttribute("aria-expanded") !== "true") await toggle(name, true);
        let owner = "";
        const whole = headOf(await viewOf(rows), first).map((row) => { if (row.kind === "lane") owner = row.name; return { ...row, lane: row.kind === "skill" ? owner : "" }; });
        for (const name of lanes) await toggle(name, false);
        const half = (await viewOf(rows)).height / 2;
        const head = (open: readonly string[]) => whole.filter(row => row.kind !== "skill" || open.includes(row.lane));
        expect(heightOf(head([late])), "the head with one lane open, in half of main").toBeLessThanOrEqual(half);
        expect(heightOf(head([early, late])), "the head with two lanes open, past half of main").toBeGreaterThan(half);
        // Deep in the band's people, its whole head's height from its last row: no head these steps hold is pushed out by
        // the next band, and every skill row that goes by is above the view.
        const deep = async () => {
            const at = await placeOf(page, rows, `row:requests:${first}`) - heightOf(whole);
            const view = await viewOf(rows);
            expect(at - (heightOf(whole) + view.header - view.top), "the view past the head's every row").toBeGreaterThan(0);
            await rest(page, rows, at);
        };
        /** The head as it stands: the rows `stuck` names stick, stacked under the header; the skill rows of the lanes `by` names went by. */
        const holds = async (stuck: readonly string[], by: readonly string[]) => {
            const view = await viewOf(rows);
            stacks(view, head(stuck));
            for (const skill of whole.filter(row => by.includes(row.lane))) {
                const shown = view.rows.find(row => row.name === skill.name);
                expect(shown?.stuck ?? false, `${skill.name} scrolls`).toBe(false);
                if (shown !== undefined) expect(shown.bottom, `${skill.name} went by`).toBeLessThanOrEqual(view.top + 0.5);
            }
        };

        await test.step("every lane closed as the view comes in: a lane opened sticks its skill rows under it, the lanes above it where they were", async () => {
            await deep();
            await holds([], []);
            await toggle(late, true);
            await holds([late], []);
            // Its skill rows and the late lane's past half of main together: the late lane's stay, and the early lane's stick
            // under it.
            await toggle(early, true);
            await holds([early, late], []);
            await toggle(early, false);
            await holds([late], []);
        });

        await test.step("the skill rows that went by as the view came in stay by: a lane opened sticks its own, and one closed shows no other's", async () => {
            await rest(page, rows, 0);
            await toggle(late, false);
            await toggle(early, true);
            await toggle(night, true);
            expect(heightOf(head([early, night])), "the head as the view comes in, past half of main").toBeGreaterThan(half);
            await deep();
            await holds([], [early, night]);
            await toggle(late, true);
            await holds([late], [early, night]);
            await toggle(early, false);
            await holds([late], [night]);
            // In half of main again, the night lane's skill rows stay by: closing the late lane opens nothing.
            await toggle(late, false);
            expect(heightOf(head([night])), "the head now, in half of main").toBeLessThanOrEqual(half);
            await holds([], [night]);
        });

        await test.step("back at the list's top, a lane's skill rows show under it", async () => {
            await rest(page, rows, 0);
            await toggle(night, false);
            await toggle(early, true);
            const view = await viewOf(rows);
            for (const skill of whole.filter(row => row.lane === early)) {
                const shown = view.rows.find(row => row.name === skill.name);
                expect(shown !== undefined && shown.top >= view.header - 0.5 && shown.bottom <= view.top + view.height + 0.5, `${skill.name} in view`).toBe(true);
            }
            await toggle(early, false);
        });
    });

    test(`folded by its heading, the work requirement is one row a lane's height under its band, its days on the grid's columns with no word of it cut, and it sticks as its lanes did; opened there, its lanes are back in place (east-workspace#2113) (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 1920, height: 1080 });
        const { frame, rows } = await open(page, theme);
        const heading = rows.locator("[data-roster-demand-toggle]").first(), first = firstGroup(await viewOf(rows));
        const whole = headOf(await viewOf(rows), first);
        await heading.click();
        await settled(page);
        for (const period of ["Week", "Month"] as const) {
            await test.step(period, async () => {
                if (period === "Month") {
                    await frame.locator('[data-frame-slot="toolbar"]').getByRole("radio", { name: "Month", exact: true }).click();
                    await settled(page);
                    await expect(frame.locator('[data-roster-grid="people-month"]')).toBeVisible();
                }
                await rest(page, rows, 0);
                await expect(heading).toHaveAttribute("aria-expanded", "false");
                const head = headOf(await viewOf(rows), first);
                expect(head.map(row => row.kind)).toEqual(["band", "demand"]);
                expect(head[1]!.size, "a lane's height").toBe(36);
                // Its days on the columns the people's are on, its words whole: a figure by month shows whole, clear of its cup's edge, or not at all.
                const off = await rows.evaluate((el) => {
                    const out: string[] = [], row = el.querySelector("[data-roster-demand]")!, person = el.querySelector("[data-roster-person-row]")!;
                    const own = [...row.querySelectorAll<HTMLElement>("[data-roster-demand-day], [data-roster-demand-mark]")];
                    const theirs = [...person.querySelectorAll<HTMLElement>("[data-roster-person-day], [data-roster-mark]")];
                    if (own.length === 0 || own.length !== theirs.length) out.push(`${own.length} days over ${theirs.length}`);
                    own.forEach((day, i) => {
                        const is = day.getBoundingClientRect(), of = theirs[i]!.getBoundingClientRect();
                        if (Math.abs(is.left - of.left) > 0.5 || Math.abs(is.right - of.right) > 0.5) out.push(`day ${i} is at ${is.left}–${is.right}, not ${of.left}–${of.right}`);
                        const figure = day.querySelector("[data-roster-mark-figure]")?.getBoundingClientRect();
                        if (figure !== undefined && figure.top < is.bottom && (figure.left < is.left + 1.5 || figure.right > is.right - 1.5)) out.push(`day ${i}'s figure runs to its edge`);
                    });
                    for (const word of row.querySelectorAll<HTMLElement>("*")) if (word.children.length === 0 && word.clientWidth > 0 && word.scrollWidth > word.clientWidth + 1) out.push(`"${word.textContent}" is cut`);
                    return out;
                });
                expect(off).toEqual([]);
                await rest(page, rows, await placeOf(page, rows, `row:requests:${first}`) - 300);
                stacks(await viewOf(rows), head);
            });
        }
        // Opened while it sticks: the lanes are under it as they were, and the view's head is whole again.
        await heading.click();
        await settled(page);
        await frame.locator('[data-frame-slot="toolbar"]').getByRole("radio", { name: "Week", exact: true }).click();
        await settled(page);
        await rest(page, rows, 0);
        expect(headOf(await viewOf(rows), first)).toEqual(whole);
    });

    test(`arrowed down the People grid, the row the keyboard moves to ends above main's horizontal scrollbar, inside its view (#1595) (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 1920, height: 1080 });
        const { frame, rows } = await open(page, theme);
        // Narrower than the grid, main pans across.
        await frame.locator("xpath=..").evaluate((el) => { (el as HTMLElement).style.width = "900px"; });
        await settled(page);
        expect(await rows.evaluate(el => el.scrollWidth > el.clientWidth), "the grid pans across").toBe(true);
        await rest(page, rows, 0);
        await rows.locator("[data-roster-person-head]").first().focus();
        const focused = () => page.evaluate(() => document.activeElement?.closest("[data-roster-person-row]")?.getAttribute("data-roster-person-row") ?? "");
        const first = await focused();
        for (let step = 0; step < 24; step++) {
            await page.keyboard.press("ArrowDown");
            await settled(page);
            const faults = await rows.evaluate((el) => {
                const row = document.activeElement?.closest("[data-roster-person-row]");
                if (row === null || row === undefined) return ["the focus left the people's rows"];
                const foot = row.getBoundingClientRect().bottom, view = el.getBoundingClientRect().top + el.clientTop + el.clientHeight;
                return foot > view + 0.5 ? [`${row.getAttribute("data-roster-person-row")} ends ${foot - view}px below main's view`] : [];
            });
            expect(faults, `step ${step}`).toEqual([]);
        }
        expect(await focused(), "the keyboard moved down the rows").not.toBe(first);
    });

    test(`a row the stuck block covers takes no drop, and the keyboard brings one out from under it: a Shift+Tab onto it, a keyboard drag's step to it (${theme}) @desktop`, async ({ page }) => {
        await page.setViewportSize({ width: 1920, height: 1080 });
        const { frame, rows } = await open(page, theme);
        await rest(page, rows, 0);
        const first = firstGroup(await viewOf(rows));
        const height = heightOf(headOf(await viewOf(rows), first));
        await rest(page, rows, await placeOf(page, rows, `row:requests:${first}`) - 300);
        // A person of the band with a duty, the row above theirs a person's too: their row's top put on the stuck block's
        // foot, so the row above is wholly under the block.
        const deep = await viewOf(rows);
        const people = deep.rows.filter(row => row.kind === "row" && !row.name.startsWith("row:requests") && row.place < deep.rows.find(r => r.name === `row:requests:${first}`)!.place);
        let pick: { readonly row: Shown; readonly above: Shown } | undefined;
        for (let i = people.length - 1; i > 0 && pick === undefined; i--) {
            const key = people[i]!.name.slice("row:".length);
            if (await rows.locator(`[data-roster-person-row="${key}"] [data-roster-tile]`).count() > 0 && people[i - 1]!.place + 40 > people[i]!.place - 40) pick = { row: people[i]!, above: people[i - 1]! };
        }
        expect(pick, "a person with a duty under another person").toBeDefined();
        const at = async () => {
            await rest(page, rows, pick!.row.place - height);
            const view = await viewOf(rows);
            const foot = view.header + height;
            const mine = view.rows.find(row => row.name === pick!.row.name)!, theirs = view.rows.find(row => row.name === pick!.above.name)!;
            expect(Math.abs(mine.top - foot), "their row on the block's foot").toBeLessThanOrEqual(0.5);
            expect(theirs.top >= view.header - 0.5 && theirs.bottom <= foot + 0.5, "the row above wholly under the block").toBe(true);
        };
        const mine = rows.locator(`[data-roster-person-row="${pick!.row.name.slice("row:".length)}"]`);
        const theirs = rows.locator(`[data-roster-person-row="${pick!.above.name.slice("row:".length)}"]`);
        const tile = mine.locator("[data-roster-tile]").first();
        const day = Number((await tile.locator("xpath=ancestor::*[@data-roster-person-day][1]").getAttribute("data-roster-person-day"))!.split(".").at(-1));
        const theirDay = theirs.locator("[data-roster-person-day]").nth(day);
        const otherDay = mine.locator("[data-roster-person-day]").nth(day === 0 ? 1 : 0);
        const hovered = main(frame).locator("[data-drop-active], [data-drop-invalid]");

        await test.step("a drag over the block lands on none of the rows it covers", async () => {
            await at();
            expect(await covered(theirDay), "the row above, covered").toBe(true);
            const from = (await tile.boundingBox())!, over = (await theirDay.boundingBox())!, beside = (await otherDay.boundingBox())!;
            await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
            await page.mouse.down();
            await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2, { steps: 2 });
            await expect(page.locator("[data-drag-ghost]")).toBeVisible();
            await page.mouse.move(over.x + over.width / 2, over.y + over.height / 2, { steps: 4 });
            await expect(hovered, "nothing under the block takes the drag").toHaveCount(0);
            await page.mouse.move(beside.x + beside.width / 2, beside.y + beside.height / 2, { steps: 4 });
            await expect(hovered, "a day in view takes it").toHaveCount(1);
            await page.keyboard.press("Escape");
            await page.mouse.up();
            await expect(page.locator("[data-drag-ghost]")).toHaveCount(0);
            await expect(frame.locator("[data-roster-tile][data-drafted]")).toHaveCount(0);
        });

        await test.step("a Shift+Tab onto a row under the block brings it out from under it", async () => {
            await at();
            await mine.locator("[data-roster-person-head]").focus();
            await page.keyboard.press("Shift+Tab");
            await settled(page);
            const focused = page.locator(":focus");
            await expect(theirs.locator(":focus"), "the focus in the row above").toHaveCount(1);
            expect(await covered(focused), "the focused control in view").toBe(false);
        });

        await test.step("a keyboard drag's step to a row under the block brings it out from under it", async () => {
            await at();
            await tile.focus();
            await page.keyboard.press("Space");
            await expect(page.locator("[data-drag-ghost]")).toBeVisible();
            await page.keyboard.press("ArrowUp");
            await settled(page);
            await expect(hovered, "the day above takes the drag").toHaveCount(1);
            await expect(theirs.locator("[data-drop-active], [data-drop-invalid]"), "the day above is the row above's").toHaveCount(1);
            expect(await covered(hovered), "the day above in view").toBe(false);
            await page.keyboard.press("Escape");
            await expect(page.locator("[data-drag-ghost]")).toHaveCount(0);
            await expect(frame.locator("[data-roster-tile][data-drafted]")).toHaveCount(0);
        });
    });
}

/** The Roster's main. */
const main = (frame: Locator) => frame.locator("[data-roster-main]");
