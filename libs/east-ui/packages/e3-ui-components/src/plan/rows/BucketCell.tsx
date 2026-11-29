/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A bucket cell (#1267, #1735): a day of a lane, its tiles each at its slot —
 * the day whole, halves or quarters by how many it holds, from five three and
 * a `+n` in the last quarter (`bucket-slots.ts`) — and its marker. A lane's
 * caption is its gutter line's, never the cell's (#1680's review). The `+n`
 * chip is a button whose anchored menu lists the tiles it holds by name; a pick
 * selects the tile, as its click does (#1197), and opens its popover where the
 * root declares one (#816).
 *
 * On days with more than one slot, the cell keeps a tile in a slot — the
 * selected one, the one whose popover is open, or the one just picked — so the
 * tile is there to act on beside `+n`, its ring drawn and its popover anchored
 * to it; on a day of one slot (or with no room), the `+n` chip stays drawn so
 * picking one event never hides the rest (#1814), wearing the selection ring
 * (`data-selected`) while any folded event in the cell is selected, with the
 * picked tile's popover anchored to the chip. A focused tile that folds hands
 * the focus to the chip.
 *
 * Where the tiles stand is arithmetic on the day's pitch, never a measure of
 * what they hold: the row places the cell and measures the pitch
 * (`BucketsRow`), and each slot is set inline in whole pixels. A day with no
 * room for one tile draws its lone tile as a mark across itself (#1710), or
 * several as their chip alone across it (#1276), which lists every tile; a pick
 * does what the tile's click does — its popover, the tile having no box, hangs
 * from the chip. The chip's slot holds its count, a glyph of the tiles' face a
 * figure: slots that would not give way to fewer, and a day with no room for
 * the count of its every tile draws the chip across itself too, so a cell that
 * holds tiles never reads as an empty one. Unmeasured (jsdom), a slot is placed
 * by its share of the cell. A context strip's tiles are marks that never fold:
 * each its share of the day.
 *
 * The renderer sets data attributes and geometry alone: `data-folded` on a
 * folded tile, `data-tile-more` on the chip, `data-tile-more-count` on its
 * count, `data-alone` on a chip standing alone in its cell (#1814), and
 * `data-no-room` on a chip a cell with no room for a tile draws across itself,
 * or on the tiles' box whose lone tile draws as a mark across the cell. Its
 * styles are the Plan recipe's, each part a plain element of its slot's class,
 * made once a theme (`useSlotClass`, #1780).
 *
 * @packageDocumentation
 */

import {
    useCallback, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent, type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { Menu as ChakraMenu } from "@chakra-ui/react";
import { FrameMenuLayer, useSlotClass } from "@elaraai/east-ui-components/internal";
import { usePlanGeometry } from "../context.js";
import { PlanControllerContext } from "../controller/react.js";
import { PLAN_CELL_INSET } from "../geometry.js";
import { rowKeyOf } from "../row-key.js";
import type { PlanWords } from "../words.js";
import { BUCKET_SLOT_GAP, bucketSlots } from "./bucket-slots.js";

type Styles = Record<string, Record<string, unknown>>;

/** One tile of a cell: its key, its accessible name, and the tile itself, folded or at its place in the cell. */
export interface BucketCellTile {
    /** Its event's key — the tile's `data-event`. */
    readonly key: string;
    /** Its accessible name — what the chip's menu lists it by (#819). */
    readonly name: string;
    /** The tile: folded into the chip, or at its place in the cell — none for a mark across the cell, the recipe's. */
    readonly draw: (folded: boolean, place: CSSProperties | undefined) => ReactNode;
}

/** Props of {@link BucketCell}. */
export interface BucketCellProps {
    /** The Plan recipe's styles. */
    readonly styles: Styles;
    /** The row the cell is in, by its key — where an open popover's tile is looked for. */
    readonly rowKey: string;
    /** The cell's key — its `data-plan-cell`. */
    readonly cellKey: string;
    /** Where the cell sits: the day's room in its lane, and where a tile stands down it — inline, as a gesture moves them. */
    readonly place: Readonly<CSSProperties>;
    /** Its marker's status — the ring — when it has one. */
    readonly over: string | undefined;
    /** Its tiles, in order. */
    readonly tiles: readonly BucketCellTile[];
    /** Its marker's corner icon, drawn last. */
    readonly marker: ReactNode;
    /** Whether its tiles stand in slots and fold: it holds a tile, and is not a context strip's, whose marks never fold. */
    readonly folds: boolean;
    /** The day's pitch on the plot, in px; `undefined` while its row is unmeasured. */
    readonly pitch: number | undefined;
    /** The bucket's left edge, as a fraction of the window — the chip's place in the row's walk. */
    readonly frac: number;
    /** The bucket, in words — the chip's name says where it is. */
    readonly bucket: string;
    /** The cell's lane, in words, when it has one. */
    readonly lane: string | undefined;
    /** The canvas's words. */
    readonly words: PlanWords;
    /** A click on the cell itself: its row selected. */
    readonly onClick: () => void;
}

const noSubscribe = () => () => undefined;

/** A pitch past any day's, for an unmeasured cell: its slots by its tiles' count alone, never its floor. */
const UNMEASURED = 1e9;

/**
 * A slot's place in its cell: in whole pixels from the day's start, or — unmeasured — by its share of the cell, which
 * is the day less its rule.
 *
 * @param k - The slots the day is cut into
 * @param slot - The slot
 * @param px - Its left and width in px, where the day is measured
 * @returns The place
 */
function slotPlace(k: number, slot: number, px: { readonly left: number; readonly width: number } | undefined): CSSProperties {
    // Its width, which a narrow slot's padding gives way to (`--plan-slot-w`, the recipe's).
    return px !== undefined
        ? { left: `${px.left}px`, width: `${px.width}px`, "--plan-slot-w": `${px.width}px` } as CSSProperties
        : { left: `calc(${PLAN_CELL_INSET}px + ${slot} * (100% + 1px) / ${k})`, width: `calc((100% + 1px) / ${k} - ${BUCKET_SLOT_GAP}px)` };
}

/**
 * A bucket cell — see the module docs.
 *
 * @param props - The cell's place, its tiles and marker, whether they fold, the day's pitch, and its words
 * @returns The cell
 */
export function BucketCell(props: BucketCellProps) {
    const { styles, rowKey, cellKey, place, over, tiles, marker, folds, pitch, frac, bucket, lane, words, onClick } = props;
    const geometry = usePlanGeometry();
    const slot = useSlotClass();
    const boxRef = useRef<HTMLDivElement | null>(null);
    const chipRef = useRef<HTMLButtonElement | null>(null);

    // ── The tile the cell keeps (see the module docs) ──
    // Only this cell's own facts: a selection or a popover elsewhere renders nothing here.
    const controller = useContext(PlanControllerContext);
    const selectedMask = useSyncExternalStore(controller?.subscribe ?? noSubscribe, () => {
        if (controller === null) return "";
        const elements = controller.getSnapshot().store.ui.elements;
        if (elements.length === 0) return "";
        let mask = "";
        for (let i = 0; i < tiles.length; i++) {
            if (elements.includes(tiles[i]!.key)) mask += mask === "" ? String(i) : `,${i}`;
        }
        return mask;
    });
    const popoverKey = useSyncExternalStore(controller?.subscribe ?? noSubscribe, () => {
        if (controller === null) return undefined;
        const open = controller.getSnapshot().overlay.popover?.ref;
        return open !== undefined && open.type === "event" && rowKeyOf(open.value.row) === rowKey
            ? tiles.find((tile) => tile.key === open.value.event)?.key
            : undefined;
    });
    const [picked, setPicked] = useState<string | undefined>(undefined);
    const selectedIndices = selectedMask === "" ? [] : selectedMask.split(",").map(Number);
    const keptKey = selectedIndices.length > 0 ? tiles[selectedIndices[0]!]?.key : (popoverKey ?? picked);
    const keptIndex = keptKey === undefined ? -1 : tiles.findIndex((tile) => tile.key === keptKey);

    // ── Where each tile stands ──
    const shown = new Map<number, CSSProperties>();
    let more: { readonly count: number; readonly place: CSSProperties | undefined } | undefined;
    let mark = false;
    if (!folds) {
        // A context strip's marks: every tile its share of the day.
        tiles.forEach((_, i) => shown.set(i, slotPlace(tiles.length, i, undefined)));
    } else {
        // The room a chip's count takes: its words, a glyph of the tiles' face each.
        const counted = (n: number) => [...words.m.tileMore({ n, count: words.number(n) })].length * geometry.tileGlyphWidth;
        const slots = bucketSlots(
            pitch ?? UNMEASURED, tiles.length, keptIndex >= 0 ? keptIndex : undefined, geometry.tileMinWidth, geometry.tileLeastWidth, counted,
        );
        const measured = pitch !== undefined;
        if (slots.kind === "mark") mark = true;
        else if (slots.kind === "count") more = { count: slots.count, place: undefined };
        else {
            for (const tile of slots.tiles) shown.set(tile.index, slotPlace(slots.k, tile.slot, measured ? tile : undefined));
            if (slots.more !== undefined) {
                more = {
                    count: slots.more.count,
                    // Its slot, and its count's room in it, which its padding gives way to (`--plan-count-w`, the recipe's).
                    place: { ...slotPlace(slots.k, slots.more.slot, measured ? slots.more : undefined), "--plan-count-w": `${counted(slots.more.count)}px` } as CSSProperties,
                };
            }
        }
    }
    const noRoom = more !== undefined && more.place === undefined;
    const alone = more !== undefined && shown.size === 0;
    const chipSelected = more !== undefined && selectedIndices.some((i) => !shown.has(i));
    const folded = more === undefined ? [] : tiles.filter((_, i) => !shown.has(i));

    // A focused tile that folds hands the focus to the chip, which holds it now.
    useLayoutEffect(() => {
        const box = boxRef.current;
        const at = typeof document === "undefined" ? null : document.activeElement;
        if (box === null || !(at instanceof HTMLElement) || at.parentElement !== box || !at.hasAttribute("data-folded")) return;
        chipRef.current?.focus({ preventScroll: true });
    });

    // ── A pick: click the tile as a viewer would; promote it to a slot where the day has room beside +n ──
    // The menu hands focus back to its chip in a microtask after the pick; the
    // focus and click come a frame later so a promoted tile (k >= 2) anchors
    // its popover and keeps focus, while a tile that stays folded (k === 1 or
    // no-room, #1814) keeps focus on the `+n` chip and anchors its popover
    // there. The selection or open popover keeps it from then on — each in the
    // store by the time the click returns — and the cell answers before that
    // frame paints.
    const pick = useCallback((key: string) => {
        setPicked(key);
        requestAnimationFrame(() => {
            const tile = [...(boxRef.current?.querySelectorAll<HTMLElement>(":scope > [data-event]") ?? [])]
                .find((el) => el.getAttribute("data-event") === key);
            if (tile !== undefined && !tile.hasAttribute("data-folded")) tile.focus({ preventScroll: true });
            else chipRef.current?.focus({ preventScroll: true });
            tile?.click();
            flushSync(() => setPicked(undefined));
        });
    }, []);
    // A click on the chip opens its menu; the cell's own click — its row selected — is not its.
    const stop = useCallback((e: MouseEvent) => e.stopPropagation(), []);

    return (
        <div className={slot(styles.cell)}
            data-plan-cell={cellKey}
            data-over={over}
            style={place}
            onClick={onClick}
        >
            <div ref={boxRef} className={slot(styles.cellTiles)} data-plan-cell-tiles="" data-no-room={mark ? "" : undefined}>
                {tiles.map((tile, i) => (mark && i === 0 ? tile.draw(false, undefined) : tile.draw(!shown.has(i), shown.get(i))))}
                {more !== undefined && (
                    <ChakraMenu.Root positioning={{ placement: "bottom-start" }} onSelect={(detail) => pick(detail.value)}>
                        <ChakraMenu.Trigger asChild>
                            <button ref={chipRef} type="button" className={slot(styles.tileMore)} data-tile-more=""
                                data-alone={alone ? "" : undefined}
                                data-no-room={noRoom ? "" : undefined}
                                data-selected={chipSelected ? "" : undefined}
                                style={more.place}
                                // In the row's walk where the tiles it folds would be (#819).
                                data-plan-frac={frac.toFixed(4)} tabIndex={-1}
                                aria-label={words.m.tileMoreLabel({ n: folded.length, count: words.number(folded.length), bucket, lane, every: folded.length === tiles.length })}
                                onClick={stop}>
                                <span data-tile-more-count=""><span data-plan-label="">{words.m.tileMore({ n: folded.length, count: words.number(folded.length) })}</span></span>
                            </button>
                        </ChakraMenu.Trigger>
                        <FrameMenuLayer label={bucket} data-tile-more-menu="">
                            {folded.map((tile) => <ChakraMenu.Item key={tile.key} value={tile.key}>{tile.name}</ChakraMenu.Item>)}
                        </FrameMenuLayer>
                    </ChakraMenu.Root>
                )}
            </div>
            {marker}
        </div>
    );
}
