/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under AGPL-3.0. See LICENSE file for details.
 */

/**
 * The fill handle (east-workspace#1915), in a real layout: one part under the
 * Record and the Sheet — e3-ui-components' `sheet/selection-layer.ts` and
 * `SelectionLayer.tsx`, in east-ui-components' `gridSelection` recipe — held
 * to the approved mock's places and to the theme's tokens as the page draws
 * them.
 *
 * - A pressed cell keeps its ring and takes the square on its corner: 8 × 8,
 *   5px in and 3px out, the ink edged 1px in the paper, the crosshair over it
 *   and nothing over it; the row under the cell draws the part of the square
 *   that reaches onto it, exactly where the square's foot stands. The Sheet's
 *   square stands on its edge's corner, which lies on the row's rule.
 * - Dragged, a dashed line in the ink runs round exactly the cells it will
 *   fill — in the Sheet on the gridlines round them, as its edge does — each
 *   side one line the extent's whole length; each cell it will fill shows its
 *   coming value over its own in the muted ink, in the typeface the source's
 *   value is set in, and a locked one shows none. Nothing is written until it
 *   is let go.
 * - Dragged up, the square stands on the extent's top right corner, whole and
 *   taking the pointer: the part over the corner is drawn by the row over the
 *   extent, on its own rule, and the rest by the extent's first row, each
 *   exactly where the square stands.
 * - Let go, the cells are filled, a locked one keeping its value, and the
 *   status says what was filled and what was left; the selection grows over
 *   them, one ring round the whole of it — the focus ring inside its cells in
 *   the Record, one ink line on the gridlines round them in the Sheet, whose
 *   top side lies on the rule over the first row and is drawn by what stands
 *   over that row, the header over the body's first — the square on its new
 *   corner.
 * - A range is one ring round the whole of it, its anchor's own ring giving
 *   way, and dragged, its rows repeat in order.
 * - What scrolls under what sticks passes under it, as the page paints it.
 *   The Sheet's outline over its first column holds its start side on the
 *   gutter's rule, over the gutter while nothing has scrolled under the
 *   frame's start and under it once something has (`elementFromPoint`, the
 *   outline taking the pointer); its top side on the header's rule stacks
 *   with the corner the same way, and is drawn only while nothing has
 *   scrolled under the header. In the Record, each cell that sticks at a
 *   side — the select column's and a held column's — stacks over the ring,
 *   and stands over the rules over and under its row and draws them itself
 *   while columns are scrolled under that side, so a ring scrolled under it
 *   passes under it, rule and all: shot as painted and again with the ring
 *   hidden, the held columns are one image, and the columns beside them two.
 *   The pixels decide there: the rows stand at fractional places, where a hit
 *   test on a rule lands on the row under it, covered or not. The rules run
 *   on across a held column's edge, and at rest the start side draws none.
 * - No square in a phone's frame, under a touch pointer, or on a Record that
 *   takes no edit.
 *
 * Geometry and behaviour measured against the theme's tokens: the light theme
 * alone (`LAYOUT_THEMES`). Examples open at the viewport the approved mock's
 * stills were taken at, 1600 × 1000, where every column of the examples shows.
 *
 * Run: `make test-responsive` (libs/east-ui), or
 * `pnpm exec playwright test fill-handle`.
 */

import { expect, type Locator, type Page } from "playwright/test";
import { sizeBuilder, visitBuilder } from "./builder-page";
import { test } from "./kept-page";
import { RECORD_ROOT, cellOf, recordTheme } from "./record-page";
import { settled } from "./settle";
import { LAYOUT_THEMES } from "./themes";

/** The fill handle's own example: a print works' jobs, J-203's press and stock locked while it is on press. */
const FILL = "e3/record/record-fill/recordFill";
/** A Sheet over a record's rows: six press runs, every cell editable. */
const SHEET = "e3/sheet/sheet-toolbar-items/sheetToolbarItems";
/** A Record that takes no edit: the skills matrix, read only. */
const READ_ONLY = "e3/record/record/recordSkillsReadOnly";
/** A Record wider than its frame: a print works' press plan, Status held at the left beside the press's name, the day's plan at the right. */
const HOLD = "e3/record/record-hold/recordHold";
/** A phone's frame: what the Record draws its phone's layout in. */
const PHONE = 360;
/** A desktop's frame narrower than the Sheet's columns: they scroll under its gutter. */
const NARROW = 600;
/** A frame that holds every column the press plan's page asks, whole in the showcase's column (`record-held.spec.ts`' `WIDE`). */
const WIDE = 976;

/** A cell: a Record's by its row's key and its column's, a Sheet's by its row and column — its gridcell's id ends `-r-c`. */
type At = { readonly row: string; readonly key: string } | { readonly r: number; readonly c: number };

/** Where one box stands against another, px to the hundredth: each side's offset. */
interface Offsets {
    readonly l: number;
    readonly t: number;
    readonly r: number;
    readonly b: number;
}

/** A box exactly over another. */
const FLUSH: Offsets = { l: 0, t: 0, r: 0, b: 0 };
/** The Sheet's look: on the gridlines round the cells — the line left of the first, the rule above the first row and the last row's own. */
const ON_GRIDLINES: Offsets = { l: -1, t: -1, r: 0, b: 1 };

/** What a measure is taken against: the cell whose corner the square stands on, the range, the cells a drag fills and the source. */
interface Plan {
    readonly corner?: At;
    readonly range?: readonly [At, At];
    readonly targets?: readonly At[];
    readonly source?: At;
}

/** The square as the page draws it, against the cell whose corner it stands on. */
interface Square {
    readonly width: number;
    readonly height: number;
    /** Its left against the cell's right. */
    readonly left: number;
    /** Its top against the cell's bottom. */
    readonly top: number;
    readonly fill: string;
    readonly edge: string;
    readonly cursor: string;
    /** Whether the page hits the square itself at its middle: nothing is drawn over it. */
    readonly onTop: boolean;
    /** The part of it the row under draws, against the square from that row's top down. */
    readonly spill: Offsets | null;
}

/** A coming value as the page draws it, over the cell it will fill. */
interface Preview {
    /** Its row's key and its column's. */
    readonly at: string;
    readonly vsCell: Offsets | null;
    /** Its own ink, which every mark of it takes. */
    readonly ink: string;
    readonly text: string;
    /** Its words' ink, family and size: `null` for a value drawn without words. */
    readonly words: { readonly ink: string; readonly family: string; readonly size: string } | null;
}

/** What the page draws of the selection. */
interface Drawn {
    /**
     * Each part of a square, by where it stands: a square on a bottom corner (`down`), the part of it the row under draws
     * (`spill`), and on a top corner the part in its row (`up`) and the part over its row's top, which the item over the
     * row draws (`over`).
     */
    readonly handles: readonly string[];
    /** The square on a bottom corner, against the cell it stands on. */
    readonly square: Square | null;
    /**
     * The range's outline: its rows' own pieces; the union of every piece of it, its lid's included, against the range's
     * cells; the ring its pieces draw and the line its top side draws; and its lid — the top side the item over its first
     * row draws on its own rule, where the look draws on the gridlines: whether the header draws it, and where it stands
     * against the rule over the range.
     */
    readonly box: {
        readonly pieces: number;
        readonly vsRange: Offsets | null;
        readonly ring: string;
        readonly edge: string;
        readonly lid: { readonly head: boolean; readonly vsRule: Offsets | null } | null;
    } | null;
    /** The ring's cell's own ring, where the grid marks the cell (`data-active`). */
    readonly own: string | null;
    /** The drag's extent: its union against the cells it fills, its top and bottom lines, its sides and where each side's line stands. */
    readonly extent: {
        readonly vsTargets: Offsets | null;
        readonly top: string;
        readonly bottom: string;
        readonly sides: readonly { readonly start: string; readonly end: string }[];
        /** Each row's part of the sides: its line's top and its length, against the union's. */
        readonly lines: readonly { readonly t: number; readonly h: number }[];
    } | null;
    readonly previews: readonly Preview[];
    /** The source's words' family and size. */
    readonly source: { readonly family: string; readonly size: string } | null;
}

/**
 * What a frame draws of its grid's selection, measured against the cells it stands for.
 *
 * @param frame - The builder's frame
 * @param plan - The cells the measure is taken against
 * @returns What is drawn
 */
function drawn(frame: Locator, plan: Plan): Promise<Drawn> {
    return frame.evaluate((root, plan) => {
        interface Box { l: number; t: number; r: number; b: number }
        const rect = (el: Element): Box => { const b = el.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
        const unionOf = (rs: Box[]): Box | null => rs.length === 0 ? null
            : rs.reduce((u, x) => ({ l: Math.min(u.l, x.l), t: Math.min(u.t, x.t), r: Math.max(u.r, x.r), b: Math.max(u.b, x.b) }));
        const round = (n: number) => Math.round(n * 100) / 100;
        const diff = (a: Box | null, b: Box | null) => a === null || b === null ? null
            : { l: round(a.l - b.l), t: round(a.t - b.t), r: round(a.r - b.r), b: round(a.b - b.b) };
        const line = (cs: CSSStyleDeclaration, side: "Top" | "Bottom" | "Left" | "Right") =>
            `${cs.getPropertyValue(`border-${side.toLowerCase()}-width`)} ${cs.getPropertyValue(`border-${side.toLowerCase()}-style`)} ${cs.getPropertyValue(`border-${side.toLowerCase()}-color`)}`;
        const gridcells = [...root.querySelectorAll('[role="gridcell"][id]')];
        const find = (at: { row: string; key: string } | { r: number; c: number }): Element | null => "row" in at
            ? root.querySelector(`[data-record] [data-slot="row"][data-row-id="${at.row}"] [data-slot="cell"][data-key="${at.key}"]`)
            : gridcells.find((el) => { const m = /-(\d+)-(\d+)$/.exec(el.id); return m !== null && Number(m[1]) === at.r && Number(m[2]) === at.c; }) ?? null;
        const boxOf = (cells: readonly ({ row: string; key: string } | { r: number; c: number })[]) => {
            const found = cells.map(find);
            return found.some((el) => el === null) ? null : unionOf(found.map((el) => rect(el!)));
        };
        // The element holding a node's first words.
        const holder = (el: Element): Element | null => {
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) if ((node.textContent ?? "").trim() !== "") return node.parentElement;
            return null;
        };
        const words = (el: Element | null) => {
            const h = el === null ? null : holder(el);
            if (h === null) return null;
            const cs = getComputedStyle(h);
            return { ink: cs.color, family: cs.fontFamily.split(",")[0]!, size: cs.fontSize };
        };

        const handles = [...root.querySelectorAll('[data-slot="fillHandle"]')];
        // The square on a bottom corner, whole in its row's item, and the part of it the row under draws: a square on a top
        // corner is two parts, each its own item's (`squareParts`).
        const square = handles.find((h) => !h.hasAttribute("data-spill") && !h.hasAttribute("data-up") && !h.hasAttribute("data-over"));
        const spill = handles.find((h) => h.hasAttribute("data-spill"));
        const corner = plan.corner === undefined ? null : find(plan.corner);
        let measured: Square | null = null;
        if (square !== undefined && corner !== null) {
            const hr = rect(square);
            const cr = rect(corner);
            const cs = getComputedStyle(square);
            const under = spill?.closest('[role="row"]') ?? null;
            const middle = document.elementFromPoint((hr.l + hr.r) / 2, (hr.t + hr.b) / 2);
            measured = {
                width: round(hr.r - hr.l), height: round(hr.b - hr.t),
                left: round(hr.l - cr.r), top: round(hr.t - cr.b),
                fill: cs.backgroundColor, edge: line(cs, "Top"), cursor: cs.cursor,
                onTop: middle === square,
                spill: spill === undefined || under === null ? null : diff(rect(spill), { ...hr, t: rect(under).t }),
            };
        }

        const boxes = [...root.querySelectorAll('[data-slot="selectionBox"]')];
        const own = boxes.filter((b) => !b.hasAttribute("data-lid"));
        const lid = boxes.find((b) => b.hasAttribute("data-lid"));
        const top = boxes.find((b) => b.hasAttribute("data-top"));
        const range = plan.range === undefined ? null : boxOf(plan.range);
        const box = boxes.length === 0 ? null : {
            pieces: own.length,
            // Every piece, the lid's with them: the Sheet's top side lies on the rule over the range.
            vsRange: diff(unionOf(boxes.map(rect)), range),
            ring: own.length === 0 ? "" : getComputedStyle(own[0]!, "::before").boxShadow,
            edge: top === undefined ? "" : line(getComputedStyle(top, "::before"), "Top"),
            lid: lid === undefined ? null : {
                head: lid.closest('[data-slot="gridSelection"]')?.hasAttribute("data-head") === true,
                vsRule: diff(rect(lid), range === null ? null : { l: range.l - 1, t: range.t - 1, r: range.r, b: range.t }),
            },
        };
        const active = root.querySelector("[data-active]");

        const pieces = [...root.querySelectorAll('[data-slot="fillExtent"]')];
        let extent: Drawn["extent"] = null;
        if (pieces.length > 0) {
            const union = unionOf(pieces.map(rect))!;
            const first = pieces.find((p) => p.hasAttribute("data-top"));
            const last = pieces.find((p) => p.hasAttribute("data-bottom"));
            const sides = pieces.map((p) => p.querySelector('[data-slot="fillExtentSides"]')).filter((el): el is Element => el !== null);
            extent = {
                vsTargets: diff(union, plan.targets === undefined ? null : boxOf(plan.targets)),
                top: first === undefined ? "" : line(getComputedStyle(first, "::before"), "Top"),
                bottom: last === undefined ? "" : line(getComputedStyle(last, "::before"), "Bottom"),
                sides: sides.map((el) => { const cs = getComputedStyle(el, "::before"); return { start: line(cs, "Left"), end: line(cs, "Right") }; }),
                lines: sides.map((el) => {
                    const cs = getComputedStyle(el, "::before");
                    return { t: round(rect(el.parentElement!).t + Number.parseFloat(cs.top) - union.t), h: round(Number.parseFloat(cs.height) - (union.b - union.t)) };
                }),
            };
        }

        const previews = [...root.querySelectorAll('[data-slot="fillPreview"]')].map((p) => {
            const row = p.closest('[role="row"]');
            const keyed = p.querySelector("[data-key]");
            const rowId = row?.getAttribute("data-row-id") ?? null;
            const key = keyed?.getAttribute("data-key") ?? null;
            // A Record's cell is found by its row's key and its column's; a Sheet's preview stands over the gridcell of its
            // row at its column's place.
            let target: Element | null = rowId !== null && key !== null ? find({ row: rowId, key }) : null;
            if (target === null && row !== null) {
                const pr = rect(p);
                target = [...row.querySelectorAll('[role="gridcell"]')].find((cell) => { const c = rect(cell); return c.l <= pr.l + 2 && c.r >= pr.r - 2; }) ?? null;
            }
            return {
                at: `${rowId ?? row?.getAttribute("aria-rowindex") ?? "?"}/${key ?? target?.id.replace(/^.*-(\d+-\d+)$/, "$1") ?? "?"}`,
                vsCell: diff(rect(p), target === null ? null : rect(target)),
                ink: getComputedStyle(p).color,
                text: (p.textContent ?? "").trim(),
                words: words(p),
            };
        });
        const source = plan.source === undefined ? null : words(find(plan.source));
        return {
            handles: handles.map((h) => h.hasAttribute("data-spill") ? "spill" : h.hasAttribute("data-over") ? "over" : h.hasAttribute("data-up") ? "up" : "down"),
            square: measured,
            box,
            own: active === null ? null : getComputedStyle(active, "::after").boxShadow,
            extent,
            previews,
            source: source === null ? null : { family: source.family, size: source.size },
        };
    }, plan);
}

/** A part of a square as the page draws it, against the corner it stands on: its cell's top right. */
interface SquarePart {
    /** Which part: over the cell's top (`over`), in its row (`up`), a square on a bottom corner (`down`), or the part the row under draws (`spill`). */
    readonly part: string;
    readonly vsCorner: Offsets;
    /** The row whose item draws it, by its key. */
    readonly row: string | null;
    /** Whether a lid carries it: a piece on its item's rule. */
    readonly lid: boolean;
    /** Its edge's widths: top, right, bottom and left. */
    readonly sides: string;
    readonly fill: string;
    readonly cursor: string;
    /** Whether the page hits it at its middle: nothing is drawn over it. */
    readonly onTop: boolean;
}

/**
 * Every part of a square its frame draws, in the page's order, measured against the cell on whose top right corner a
 * square dragged up stands.
 *
 * @param corner - The cell
 * @returns Each part
 */
function squareParts(corner: Locator): Promise<SquarePart[]> {
    return corner.evaluate((cell) => {
        const round = (n: number) => Math.round(n * 100) / 100;
        const c = cell.getBoundingClientRect();
        const frame = cell.closest("[data-builder-frame]")!;
        return [...frame.querySelectorAll('[data-slot="fillHandle"]')].map((h) => {
            const b = h.getBoundingClientRect();
            const cs = getComputedStyle(h);
            return {
                part: h.hasAttribute("data-spill") ? "spill" : h.hasAttribute("data-over") ? "over" : h.hasAttribute("data-up") ? "up" : "down",
                vsCorner: { l: round(b.left - c.right), t: round(b.top - c.top), r: round(b.right - c.right), b: round(b.bottom - c.top) },
                row: h.closest('[role="row"]')?.getAttribute("data-row-id") ?? null,
                lid: h.parentElement?.hasAttribute("data-lid") === true,
                sides: `${cs.borderTopWidth} ${cs.borderRightWidth} ${cs.borderBottomWidth} ${cs.borderLeftWidth}`,
                fill: cs.backgroundColor,
                cursor: cs.cursor,
                onTop: document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2) === h,
            };
        });
    });
}

/**
 * Opens an example at the viewport the approved mock's stills were taken at, and returns its frame: a desktop's.
 *
 * @param page - The page
 * @param route - The example's route
 * @param theme - The theme
 * @returns The example's builder frame
 */
async function openFrame(page: Page, route: string, theme: "light" | "dark"): Promise<Locator> {
    await page.setViewportSize({ width: 1600, height: 1000 });
    const entry = await visitBuilder(page, route, RECORD_ROOT, theme);
    const frame = entry.locator(RECORD_ROOT).first();
    await expect(frame.locator('[data-slot="cell"], [role="gridcell"]').first()).toBeVisible({ timeout: 30_000 });
    await expect(frame, "a desktop's frame").not.toHaveAttribute("data-phone", "");
    await settled(page);
    return frame;
}

/**
 * Opens the press plan in a frame that holds every column its page asks — Status at the left beside the press's name,
 * the day's plan at the right — its grid keeping no room for a scrollbar, and the frame whole in view.
 *
 * @param page - The page
 * @returns The plan's builder frame
 */
async function openHold(page: Page): Promise<Locator> {
    const frame = await openFrame(page, HOLD, "light");
    await sizeBuilder(page, frame.locator("xpath=ancestor::*[@data-index][1]"), RECORD_ROOT, WIDE);
    await frame.evaluate(async (root) => {
        root.querySelector<HTMLElement>("[data-frame-slot='main'] [data-virtual-rows]")!.style.setProperty("scrollbar-gutter", "auto");
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    await settled(page);
    await frame.scrollIntoViewIfNeeded();
    return frame;
}

/**
 * Scrolls a frame's grid to a place, as a browser scrolls it, and waits for the page at rest.
 *
 * @param page - The page
 * @param frame - The builder's frame
 * @param left - How far it is scrolled sideways, px
 * @param top - How far down, px
 */
async function scrollGrid(page: Page, frame: Locator, left: number, top: number): Promise<void> {
    await frame.evaluate(async (root, to) => {
        const grid = root.querySelector("[data-frame-slot='main'] [data-virtual-rows]")!;
        grid.scrollLeft = to.left;
        grid.scrollTop = to.top;
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    }, { left, top });
    await settled(page);
}

/** A Sheet's cell by its row and its column, among those drawn. */
function sheetCell(frame: Locator, r: number, c: number): Locator {
    return frame.locator(`[role="gridcell"][id$="-${r}-${c}"]`);
}

/**
 * Presses the square and takes the pointer over each cell in turn, held there: the drag in hand.
 *
 * @param page - The page
 * @param frame - The builder's frame
 * @param through - The cells the pointer passes over, in order
 */
async function dragSquare(page: Page, frame: Locator, through: readonly Locator[]): Promise<void> {
    const square = await frame.locator('[data-slot="fillHandle"]:not([data-spill])').boundingBox();
    if (square === null) throw new Error("no square is drawn");
    await page.mouse.move(square.x + square.width / 2, square.y + square.height / 2, { steps: 2 });
    await page.mouse.down();
    for (const cell of through) {
        const box = await cell.boundingBox();
        if (box === null) throw new Error("a cell the drag passes over is not drawn");
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
    }
    await settled(page);
}

/**
 * Where a Sheet's outline stands against what sticks at the grid's start, as the page paints it: what the frame says has
 * scrolled under it; how far the grid is scrolled; the body's piece over the first column against its row's gutter; what
 * the page hits half a pixel inside that piece's left, at its row's middle — the piece, or the gutter; the header's lid's
 * stacking order and the corner's, and whether the two stack in one context; and whether the header's layer is drawn.
 *
 * @param frame - The Sheet's frame
 * @returns What the page paints there
 */
function gutterOrder(frame: Locator) {
    return frame.evaluate((root) => {
        const grid = root.querySelector("[data-frame-slot='main'] [data-virtual-rows]")!;
        // The element whose stacking context an element is painted in: the nearest above it that makes one.
        const context = (el: Element): Element | null => {
            for (let at = el.parentElement; at !== null; at = at.parentElement) {
                const c = getComputedStyle(at);
                if (c.position === "fixed" || c.position === "sticky"
                    || ((c.position === "absolute" || c.position === "relative") && c.zIndex !== "auto")
                    || Number(c.opacity) < 1 || c.transform !== "none" || c.filter !== "none" || c.isolation === "isolate"
                    || c.mixBlendMode !== "normal" || c.willChange !== "auto" || /paint|layout|strict|content/.test(c.contain)
                    || c.containerType !== "normal") return at;
            }
            return null;
        };
        const piece = root.querySelector('[data-slot="gridSelection"]:not([data-head]) > [data-slot="selectionBox"][data-first]');
        const row = piece?.closest('[role="row"]') ?? null;
        const gutter = row?.querySelector('[data-slot="gutter"]') ?? null;
        const head = root.querySelector('[data-slot="gridSelection"][data-head]');
        const lid = head?.querySelector('[data-slot="selectionBox"][data-lid]') ?? null;
        const corner = root.querySelector('[data-slot="headerGutter"]');
        let hit = "no piece";
        if (piece !== null && row !== null) {
            const p = piece.getBoundingClientRect();
            const r = row.getBoundingClientRect();
            const at = document.elementFromPoint(p.left + 0.5, (r.top + r.bottom) / 2);
            hit = at === null ? "nothing"
                : at.closest('[data-slot="selectionBox"]') === piece ? "piece"
                : gutter !== null && at.closest('[data-slot="gutter"]') === gutter ? "gutter"
                : at.closest("[data-slot]")?.getAttribute("data-slot") ?? at.tagName;
        }
        return {
            under: (grid.getAttribute("data-scrolled-under") ?? "").split(/\s+/).filter((side) => side !== ""),
            left: grid.scrollLeft,
            top: grid.scrollTop,
            pieceVsGutter: piece === null || gutter === null ? null
                : Math.round((piece.getBoundingClientRect().left - gutter.getBoundingClientRect().right) * 100) / 100,
            hit,
            lid: lid === null ? null : getComputedStyle(lid).zIndex,
            corner: corner === null ? null : getComputedStyle(corner).zIndex,
            oneContext: lid !== null && corner !== null && context(lid) === context(corner),
            head: head === null ? null : getComputedStyle(head).display,
        };
    });
}

/**
 * The image a held column's edge draws the rules over and under its row from, where they run on across it, as the page
 * computes the recipe's: the rule's colour over the corners, the edge's between them.
 *
 * @param page - The page
 * @returns Its computed source
 */
function edgeImage(page: Page): Promise<string> {
    return page.evaluate(() => {
        const probe = document.createElement("span");
        probe.style.borderImageSource = "linear-gradient(var(--chakra-colors-border-subtle) 1px, var(--chakra-colors-border-strong) 1px, "
            + "var(--chakra-colors-border-strong) calc(100% - 1px), var(--chakra-colors-border-subtle) calc(100% - 1px))";
        document.body.appendChild(probe);
        const value = getComputedStyle(probe).borderImageSource;
        probe.remove();
        return value;
    });
}

/** A stretch of the page in whole pixels: what a shot takes. */
interface Clip {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

/**
 * What the press plan's cells that stick draw, with a range of P-02 to P-04 in its first column that scrolls: what the
 * frame says has scrolled under it; how far the range's ring lies under Status; the stacking order of each cell that
 * sticks — the select column's, the press's name, Status and the day's plan — against the ring's piece on P-03, and
 * whether each stacks in one context with it; each such cell of the range's rows — its margins, the rules over and
 * under it, and its top and bottom against its row's; the images Status's edge and the day plan's draw their borders
 * from, on P-03; and the stretches the range's rows run through, in whole pixels: under the columns held at the start,
 * and between the two held sides.
 *
 * @param frame - The press plan's frame
 * @returns What the page draws
 */
function coverAt(frame: Locator) {
    return frame.evaluate((root) => {
        const round = (n: number) => Math.round(n * 100) / 100;
        const grid = root.querySelector("[data-frame-slot='main'] [data-virtual-rows]")!;
        const row = (id: string) => root.querySelector(`[data-record] [data-slot="row"][data-row-id="${id}"]`)!;
        // A row's cell that sticks: the select column's (`pick`), or a held column's by its key.
        const stuck = (id: string, column: string) => row(id).querySelector(column === "pick" ? "[data-pick]" : `[data-slot="cell"][data-key="${column}"]`)!;
        // The element whose stacking context an element is painted in: the nearest above it that makes one.
        const context = (el: Element): Element | null => {
            for (let at = el.parentElement; at !== null; at = at.parentElement) {
                const c = getComputedStyle(at);
                if (c.position === "fixed" || c.position === "sticky"
                    || ((c.position === "absolute" || c.position === "relative") && c.zIndex !== "auto")
                    || Number(c.opacity) < 1 || c.transform !== "none" || c.filter !== "none" || c.isolation === "isolate"
                    || c.mixBlendMode !== "normal" || c.willChange !== "auto" || /paint|layout|strict|content/.test(c.contain)
                    || c.containerType !== "normal") return at;
            }
            return null;
        };
        const columns = ["pick", "name", "status", "plan"];
        const piece = row("P-03").querySelector('[data-slot="selectionBox"]')!;
        const ring = row("P-02").querySelector('[data-slot="selectionBox"]')!.getBoundingClientRect();
        const rule = (cs: CSSStyleDeclaration, side: "top" | "bottom") =>
            `${cs.getPropertyValue(`border-${side}-width`)} ${cs.getPropertyValue(`border-${side}-style`)} ${cs.getPropertyValue(`border-${side}-color`)}`;
        // The range's rows and a little over and under them, between two places across: whole pixels inside them.
        const top = row("P-02").getBoundingClientRect().top - 2;
        const bottom = row("P-04").getBoundingClientRect().bottom + 2;
        const stretch = (from: number, to: number) => ({
            x: Math.ceil(from), y: Math.floor(top), width: Math.floor(to) - Math.ceil(from), height: Math.ceil(bottom) - Math.floor(top),
        });
        return {
            under: (grid.getAttribute("data-scrolled-under") ?? "").split(/\s+/).filter((side) => side !== ""),
            ringUnder: round(stuck("P-02", "status").getBoundingClientRect().right - ring.left),
            order: {
                ring: getComputedStyle(piece).zIndex,
                cells: columns.map((column) => {
                    const cell = stuck("P-03", column);
                    return { at: column, z: getComputedStyle(cell).zIndex, oneContext: context(cell) === context(piece) };
                }),
            },
            cells: ["P-02", "P-03", "P-04"].flatMap((id) => columns.map((column) => {
                const cell = stuck(id, column);
                const cs = getComputedStyle(cell);
                const box = cell.getBoundingClientRect();
                const own = row(id).getBoundingClientRect();
                return {
                    at: `${id}/${column}`, margins: `${cs.marginTop} ${cs.marginBottom}`, rules: `${rule(cs, "top")} | ${rule(cs, "bottom")}`,
                    top: round(box.top - own.top), bottom: round(box.bottom - own.bottom),
                };
            })),
            edges: ["status", "plan"].map((column) => {
                const cs = getComputedStyle(stuck("P-03", column));
                return { at: column, image: cs.borderImageSource, slice: cs.borderImageSlice };
            }),
            stretches: {
                held: stretch(stuck("P-02", "pick").getBoundingClientRect().left, stuck("P-02", "status").getBoundingClientRect().right),
                beside: stretch(stuck("P-02", "status").getBoundingClientRect().right, stuck("P-02", "plan").getBoundingClientRect().left),
            },
        };
    });
}

/**
 * Whether anything of the selection's outline shows in each stretch of the page, as the page paints it: each shot as
 * painted, and again with the outline hidden — one image where nothing of it shows. Where the rows stand at fractional
 * places a hit test on a rule lands on the row under it whether a cell covers the rule or not; the pixels decide.
 *
 * @param page - The page
 * @param clips - The stretches
 * @returns For each, whether the two shots differ
 */
async function outlineShows(page: Page, clips: readonly Clip[]): Promise<boolean[]> {
    const painted: Buffer[] = [];
    for (const clip of clips) painted.push(await page.screenshot({ clip }));
    const hidden = await page.addStyleTag({ content: '[data-slot="selectionBox"]{visibility:hidden!important}' });
    await settled(page);
    const shows: boolean[] = [];
    for (const [i, clip] of clips.entries()) shows.push(!painted[i]!.equals(await page.screenshot({ clip })));
    await hidden.evaluate((el) => { el.parentNode?.removeChild(el); });
    await settled(page);
    return shows;
}

/** A Record's cells in one column, by their rows' keys. */
const column = (key: string, rows: readonly string[]): At[] => rows.map((row) => ({ row, key }));

test.describe("the fill handle (east-workspace#1915)", () => {
    for (const theme of LAYOUT_THEMES) {
        test(`a pressed cell keeps its ring and takes the square on its corner: 8 × 8, 5px in and 3px out, the ink edged in the paper, the crosshair, nothing over it; the row under draws the rest of it exactly (${theme}) @desktop`, async ({ page }) => {
            const frame = await openFrame(page, FILL, theme);
            const t = await recordTheme(page);
            await cellOf(frame, "J-201", "press").click();
            await settled(page);
            const d = await drawn(frame, { corner: { row: "J-201", key: "press" } });
            expect(d.handles, "the square, and the part of it the row under draws").toEqual(["down", "spill"]);
            expect(d.square).toEqual({
                width: 8, height: 8, left: -5, top: -5,
                fill: t.c.fg, edge: `1px solid ${t.c["bg-surface"]}`, cursor: "crosshair",
                onTop: true, spill: FLUSH,
            });
            expect(d.own, "the cell keeps its own ring").toBe(t.focusInset);
            expect(d.box, "one cell draws no outline of the layer's").toBeNull();
        });

        test(`dragged down, a dashed ink line runs round exactly the cells it will fill, each showing its coming value over its own in the muted ink and the source's type, none over a locked cell, nothing written; let go, the cells are filled but the locked one, the status says so, and one ring runs round the whole (${theme}) @desktop`, async ({ page }) => {
            const frame = await openFrame(page, FILL, theme);
            const t = await recordTheme(page);
            const jobs = ["J-202", "J-203", "J-204", "J-205", "J-206"];
            await cellOf(frame, "J-201", "press").click();
            await settled(page);
            await dragSquare(page, frame, jobs.map((job) => cellOf(frame, job, "press")));

            const dragging = await drawn(frame, { corner: { row: "J-206", key: "press" }, targets: column("press", jobs), source: { row: "J-201", key: "press" } });
            const dashed = `1px dashed ${t.c.fg}`;
            expect(dragging.extent).toEqual({
                vsTargets: FLUSH, top: dashed, bottom: dashed,
                sides: jobs.map(() => ({ start: dashed, end: dashed })),
                lines: jobs.map(() => ({ t: 0, h: 0 })),
            });
            expect(dragging.square, "the square on the extent's corner").toMatchObject({ left: -5, top: -5, onTop: true, spill: FLUSH });
            // J-203 is on press: its press is locked, and no coming value is drawn over it.
            expect(dragging.source).not.toBeNull();
            expect(dragging.previews).toEqual(["J-202", "J-204", "J-205", "J-206"].map((job) => ({
                at: `${job}/press`, vsCell: FLUSH, ink: t.c["fg-muted"], text: "Press 1",
                words: { ink: t.c["fg-muted"], ...dragging.source! },
            })));
            await expect(cellOf(frame, "J-204", "press"), "nothing is written while the square is held").toContainText("Press 2");

            await page.mouse.up();
            await settled(page);
            const released = await drawn(frame, { corner: { row: "J-206", key: "press" }, range: [{ row: "J-201", key: "press" }, { row: "J-206", key: "press" }] });
            expect(released.box, "one ring round the six cells, inside them").toEqual({ pieces: 6, vsRange: FLUSH, ring: t.focusInset, edge: expect.anything(), lid: null });
            expect(released.own, "the anchor's own ring gives way to the range's").toBe("none");
            expect(released.square, "the square on the range's new corner").toMatchObject({ left: -5, top: -5, onTop: true });
            expect(released.extent).toBeNull();
            expect(released.previews).toEqual([]);
            for (const job of ["J-202", "J-204", "J-205", "J-206"]) await expect(cellOf(frame, job, "press")).toContainText("Press 1");
            await expect(cellOf(frame, "J-203", "press"), "the locked cell keeps its value").toContainText("Press 2");
            await expect(frame.locator('[data-frame-slot="toolbar"]')).toContainText("Filled down 5×1 from Annual report · 1 skipped — locked: On press");
        });

        test(`a range is one ring round the whole of it, its anchor's own ring giving way; dragged, the square repeats its rows in order, a box and a chip each coming in the muted ink; let go, the ring runs round all of it (${theme}) @desktop`, async ({ page }) => {
            const frame = await openFrame(page, FILL, theme);
            const t = await recordTheme(page);
            // A checkbox's and a toggle's cells flip at a press: the range is taken by the keyboard, from the cell beside them.
            await cellOf(frame, "J-201", "colours").click();
            await page.keyboard.press("ArrowRight");
            await page.keyboard.press("Shift+ArrowRight");
            await page.keyboard.press("Shift+ArrowDown");
            await settled(page);
            const range: readonly [At, At] = [{ row: "J-201", key: "varnish" }, { row: "J-202", key: "proof" }];
            const selected = await drawn(frame, { corner: { row: "J-202", key: "proof" }, range });
            expect(selected.box).toEqual({ pieces: 2, vsRange: FLUSH, ring: t.focusInset, edge: expect.anything(), lid: null });
            expect(selected.own, "the anchor's own ring gives way to the range's").toBe("none");
            expect(selected.square).toMatchObject({ width: 8, height: 8, left: -5, top: -5, onTop: true, spill: FLUSH });

            const more = ["J-203", "J-204", "J-205", "J-206"];
            await dragSquare(page, frame, more.map((job) => cellOf(frame, job, "proof")));
            const targets = more.flatMap((job): At[] => [{ row: job, key: "varnish" }, { row: job, key: "proof" }]);
            const dragging = await drawn(frame, { corner: { row: "J-206", key: "proof" }, range, targets });
            expect(dragging.extent).toMatchObject({ vsTargets: FLUSH, lines: more.map(() => ({ t: 0, h: 0 })) });
            // J-201's proof is signed and J-202's waiting: the rows repeat in order.
            expect(dragging.previews.map((p) => [p.at, p.vsCell, p.ink, p.text])).toEqual(more.flatMap((job, i) => [
                [`${job}/varnish`, FLUSH, t.c["fg-muted"], ""],
                [`${job}/proof`, FLUSH, t.c["fg-muted"], i % 2 === 0 ? "Signed" : "Waiting"],
            ]));
            expect(dragging.previews.filter((p) => p.words !== null).map((p) => p.words!.ink)).toEqual(more.map(() => t.c["fg-muted"]));

            await page.mouse.up();
            await settled(page);
            const released = await drawn(frame, { corner: { row: "J-206", key: "proof" }, range: [{ row: "J-201", key: "varnish" }, { row: "J-206", key: "proof" }] });
            expect(released.box).toEqual({ pieces: 6, vsRange: FLUSH, ring: t.focusInset, edge: expect.anything(), lid: null });
            expect(released.square).toMatchObject({ left: -5, top: -5, onTop: true });
            await expect(frame.locator('[data-frame-slot="toolbar"]')).toContainText("Filled down 4×2 from Annual report–Spring catalogue");
        });

        test(`the Sheet's square stands on its edge's corner, on the row's rule; dragged, the dashed line stands on the gridlines round the cells it fills, each coming value inside its cell's gridline; let go, one ink line on the gridlines rings the range, its top side the header's, on its rule (${theme}) @desktop`, async ({ page }) => {
            const frame = await openFrame(page, SHEET, theme);
            const t = await recordTheme(page);
            for (const r of [0, 1, 2, 3, 4]) await expect(sheetCell(frame, r, 1)).toHaveCount(1);
            await sheetCell(frame, 0, 1).click();
            await settled(page);
            const pressed = await drawn(frame, { corner: { r: 0, c: 1 } });
            expect(pressed.handles).toEqual(["down", "spill"]);
            expect(pressed.square).toEqual({
                width: 8, height: 8, left: -5, top: -4,
                fill: t.c.fg, edge: `1px solid ${t.c["bg-surface"]}`, cursor: "crosshair",
                onTop: true, spill: FLUSH,
            });

            const rows = [1, 2, 3, 4];
            await dragSquare(page, frame, rows.map((r) => sheetCell(frame, r, 1)));
            const dragging = await drawn(frame, { corner: { r: 4, c: 1 }, targets: rows.map((r) => ({ r, c: 1 })), source: { r: 0, c: 1 } });
            const dashed = `1px dashed ${t.c.fg}`;
            expect(dragging.extent).toEqual({
                vsTargets: ON_GRIDLINES, top: dashed, bottom: dashed,
                sides: rows.map(() => ({ start: dashed, end: dashed })),
                lines: rows.map(() => ({ t: 0, h: 0 })),
            });
            expect(dragging.square, "the square on the extent's corner").toMatchObject({ left: -5, top: -4, onTop: true });
            expect(dragging.source).not.toBeNull();
            // Each over its cell but the cell's own gridline at its right, which the cell draws.
            expect(dragging.previews.map((p) => [p.vsCell, p.ink, p.text, p.words])).toEqual(rows.map(() =>
                [{ l: 0, t: 0, r: -1, b: 0 }, t.c["fg-muted"], "Press 1", { ink: t.c["fg-muted"], ...dragging.source! }]));
            await expect(sheetCell(frame, 3, 1), "nothing is written while the square is held").toContainText("Press 4");

            await page.mouse.up();
            await settled(page);
            const released = await drawn(frame, { corner: { r: 4, c: 1 }, range: [{ r: 0, c: 1 }, { r: 4, c: 1 }] });
            expect(released.box, "five rows' pieces, and the top side the header draws on its rule").toEqual({
                pieces: 5, vsRange: ON_GRIDLINES, ring: "none", edge: `1px solid ${t.c.fg}`, lid: { head: true, vsRule: FLUSH },
            });
            expect(released.square).toMatchObject({ left: -5, top: -4, onTop: true });
            for (const r of rows) await expect(sheetCell(frame, r, 1)).toContainText("Press 1");
            await expect(frame.locator('[data-frame-slot="footer"]')).toContainText("Filled down 4×1 from row 1");
        });

        test(`dragged up, the square stands whole on the extent's top right corner, 5px in and 3px out: the part over the corner drawn by the row over the extent, on its rule, the rest by the extent's first row, each taking the pointer; let go, the cells above are filled but the locked one, and the status says so (${theme}) @desktop`, async ({ page }) => {
            const frame = await openFrame(page, FILL, theme);
            const t = await recordTheme(page);
            await cellOf(frame, "J-206", "press").click();
            await settled(page);
            await dragSquare(page, frame, ["J-205", "J-204", "J-203", "J-202"].map((job) => cellOf(frame, job, "press")));
            const square = { fill: t.c.fg, cursor: "crosshair", onTop: true };
            expect(await squareParts(cellOf(frame, "J-202", "press")), "the square in two parts, each its own row's").toEqual([
                { part: "over", vsCorner: { l: -5, t: -3, r: 3, b: 0 }, row: "J-201", lid: true, sides: "1px 1px 0px 1px", ...square },
                { part: "up", vsCorner: { l: -5, t: 0, r: 3, b: 5 }, row: "J-202", lid: false, sides: "0px 1px 1px 1px", ...square },
            ]);
            await expect(cellOf(frame, "J-204", "press"), "nothing is written while the square is held").toContainText("Press 2");

            await page.mouse.up();
            await settled(page);
            for (const job of ["J-202", "J-204", "J-205"]) await expect(cellOf(frame, job, "press")).toContainText("Press 3");
            await expect(cellOf(frame, "J-203", "press"), "the locked cell keeps its value").toContainText("Press 2");
            await expect(frame.locator('[data-frame-slot="toolbar"]')).toContainText("Filled up 4×1 from Gift vouchers · 1 skipped — locked: On press");
        });

        test(`the Sheet's square dragged up stands whole on the extent's top right corner, on the rule over it: the part over that rule drawn by the row over the extent, the rest by the extent's first row, each taking the pointer; let go, the rows above are filled (${theme}) @desktop`, async ({ page }) => {
            const frame = await openFrame(page, SHEET, theme);
            const t = await recordTheme(page);
            for (const r of [0, 1, 2, 3, 4]) await expect(sheetCell(frame, r, 1)).toHaveCount(1);
            await sheetCell(frame, 4, 1).click();
            await settled(page);
            await dragSquare(page, frame, [3, 2, 1].map((r) => sheetCell(frame, r, 1)));
            const square = { fill: t.c.fg, cursor: "crosshair", onTop: true };
            expect(await squareParts(sheetCell(frame, 1, 1)), "the square in two parts, each its own row's").toEqual([
                { part: "over", vsCorner: { l: -5, t: -4, r: 3, b: 0 }, row: "R-01", lid: true, sides: "1px 1px 0px 1px", ...square },
                { part: "up", vsCorner: { l: -5, t: 0, r: 3, b: 4 }, row: "R-02", lid: false, sides: "0px 1px 1px 1px", ...square },
            ]);
            await expect(sheetCell(frame, 2, 1), "nothing is written while the square is held").toContainText("Press 3");

            await page.mouse.up();
            await settled(page);
            for (const r of [1, 2, 3]) await expect(sheetCell(frame, r, 1)).toContainText("Press 5");
            await expect(frame.locator('[data-frame-slot="footer"]')).toContainText("Filled up 3×1 from row 5");
        });
    }

    test("the Sheet's outline passes under what sticks at its start: over its first column, on the gutter's rule and over the gutter while nothing has scrolled under the start, under the gutter once something has; its top side on the header's rule stacks with the corner the same way, and goes once rows scroll under the header @desktop", async ({ page }) => {
        const frame = await openFrame(page, SHEET, "light");
        await sizeBuilder(page, frame.locator("xpath=ancestor::*[@data-index][1]"), RECORD_ROOT, NARROW);
        await expect(frame, "a desktop's frame").not.toHaveAttribute("data-phone", "");
        await frame.scrollIntoViewIfNeeded();
        await sheetCell(frame, 0, 0).click();
        await sheetCell(frame, 1, 0).click({ modifiers: ["Shift"] });
        await page.mouse.move(4, 4);
        await settled(page);
        // The outline's pieces take the pointer: what the page hits is what it paints on top.
        await page.addStyleTag({ content: '[data-slot="selectionBox"]{pointer-events:auto!important}' });
        await settled(page);

        const rest = await gutterOrder(frame);
        expect(rest.under, "the columns run on past the frame's end").toContain("end");
        expect(rest.under, "nothing has scrolled under its start").not.toContain("start");
        expect(rest, "the piece on the gutter's rule, over the gutter; the lid over the corner, the two in one stacking context").toMatchObject({
            left: 0, top: 0, pieceVsGutter: -1, hit: "piece", lid: "6", corner: "5", oneContext: true, head: "grid",
        });

        await scrollGrid(page, frame, 16, 0);
        const sideways = await gutterOrder(frame);
        expect(sideways.under, "a column under the start").toContain("start");
        expect(sideways.left, "the grid scrolled sideways").toBeGreaterThan(0);
        expect(sideways, "the piece under the gutter, the lid under the corner").toMatchObject({
            top: 0, pieceVsGutter: -1 - sideways.left, hit: "gutter", lid: "4", corner: "5", oneContext: true, head: "grid",
        });

        await scrollGrid(page, frame, 16, 40);
        const down = await gutterOrder(frame);
        expect(down.under, "rows under the header").toContain("top");
        expect(down.top, "the grid scrolled down").toBeGreaterThan(0);
        expect(down.head, "the header draws no lid").toBe("none");
    });

    test("the Record's cells that stick cover what scrolls under them, a range's ring and the rules it lies on: while columns are scrolled under a side, each cell held there and the select column's stack over the ring and stand over the rules over and under their row, drawing them, so nothing of the ring shows under them; the rules run on across a held column's edge; at rest the start side draws none @desktop", async ({ page }) => {
        const frame = await openHold(page);
        const t = await recordTheme(page);
        const image = await edgeImage(page);
        const columns = ["pick", "name", "status", "plan"];
        await cellOf(frame, "P-02", "hall").click();
        await cellOf(frame, "P-04", "hall").click({ modifiers: ["Shift"] });
        await page.mouse.move(4, 4);
        await settled(page);

        // Hall, the first column that scrolls, 12px under Status, the last column held at the left.
        await scrollGrid(page, frame, 12, 0);
        const scrolled = await coverAt(frame);
        expect(scrolled.under, "columns under both sides").toEqual(expect.arrayContaining(["start", "end"]));
        expect(scrolled.ringUnder, "the ring's side 12px under Status").toBe(12);
        expect(scrolled.order, "each cell that sticks stacks over the ring, in one context with it").toEqual({
            ring: "3", cells: columns.map((at) => ({ at, z: "5", oneContext: true })),
        });
        const [held, beside] = await outlineShows(page, [scrolled.stretches.held, scrolled.stretches.beside]);
        expect({ held, beside }, "the ring shows beside the held columns, and nothing of it under them, the rules between its rows included").toEqual({ held: false, beside: true });
        const subtle = `1px solid ${t.c["border-subtle"]}`;
        expect(scrolled.cells, "each cell that sticks over the rules over and under its row, drawing them").toEqual(["P-02", "P-03", "P-04"].flatMap((id) =>
            columns.map((key) => ({ at: `${id}/${key}`, margins: "-1px -1px", rules: `${subtle} | ${subtle}`, top: -1, bottom: 0 }))));
        expect(scrolled.edges, "the rules run on across each held edge").toEqual([{ at: "status", image, slice: "1" }, { at: "plan", image, slice: "1" }]);

        await scrollGrid(page, frame, 0, 0);
        const rest = await coverAt(frame);
        expect(rest.under, "nothing scrolled under the start").not.toContain("start");
        expect(rest.cells.map((cell) => [cell.at, cell.margins, cell.top, cell.bottom]), "at rest the start side draws no rule; the end side, a column under it, does").toEqual(
            ["P-02", "P-03", "P-04"].flatMap((id) => [
                [`${id}/pick`, "0px 0px", 0, -1], [`${id}/name`, "0px 0px", 0, -1], [`${id}/status`, "0px 0px", 0, -1], [`${id}/plan`, "-1px -1px", -1, 0],
            ]));
        expect(rest.edges.map((edge) => [edge.at, edge.image])).toEqual([["status", "none"], ["plan", image]]);
    });

    test("no square in a phone's frame: a press rings the cell, no editor opens, and nothing of the layer is drawn @desktop", async ({ page }) => {
        const frame = await openFrame(page, FILL, "light");
        await sizeBuilder(page, frame.locator("xpath=ancestor::*[@data-index][1]"), RECORD_ROOT, PHONE);
        await expect(frame, "a phone's frame").toHaveAttribute("data-phone", "");
        const cell = cellOf(frame, "J-202", "press");
        await cell.click();
        await settled(page);
        await expect(cell, "the press rings the cell").toHaveAttribute("data-active");
        await expect(frame.locator("input:focus, textarea:focus"), "no editor is open").toHaveCount(0);
        await expect(frame.locator('[data-slot="fillHandle"]')).toHaveCount(0);
        await expect(frame.locator('[data-slot="gridSelection"]')).toHaveCount(0);
    });

    test("no square under a touch pointer, in a desktop's frame: it is drawn, and shown nowhere @mobile", async ({ page }) => {
        const frame = await openFrame(page, FILL, "light");
        expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), "a touch pointer").toBe(true);
        const cell = cellOf(frame, "J-202", "press");
        await cell.click();
        await settled(page);
        await expect(cell, "the press rings the cell").toHaveAttribute("data-active");
        const squares = frame.locator('[data-slot="fillHandle"]');
        await expect(squares, "the square and the part the row under draws").toHaveCount(2);
        for (const square of await squares.all()) {
            expect(await square.evaluate((el) => getComputedStyle(el).display)).toBe("none");
            expect(await square.boundingBox()).toBeNull();
        }
    });

    test("no square on a Record that takes no edit: a press rings the cell, and a range is ringed with no square on its corner @desktop", async ({ page }) => {
        const frame = await openFrame(page, READ_ONLY, "light");
        const cell = cellOf(frame, "P-0401", "role");
        await cell.click();
        await settled(page);
        await expect(cell, "the press rings the cell").toHaveAttribute("data-active");
        await expect(frame.locator('[data-slot="fillHandle"]')).toHaveCount(0);
        await cellOf(frame, "P-0408", "intake").click({ modifiers: ["Shift"] });
        await settled(page);
        await expect(frame.locator('[data-slot="selectionBox"]'), "the range is ringed, a row at a time").toHaveCount(2);
        await expect(frame.locator('[data-slot="fillHandle"]')).toHaveCount(0);
    });
});
