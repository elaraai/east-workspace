/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A row's share of its grid's selection and of the fill handle's drag, drawn (east-workspace#1915, B2): the pieces
 * `selectionParts` gives the row (`selection-layer.ts`), in the theme's `gridSelection` recipe, in the look its grid
 * asks — the Sheet's `sheet`, the Record's `table`. One part under both grids: each lays it over a row as the row's last
 * child, and it lays its pieces out as a grid of the row's own columns, so each stands over its cells exactly.
 *
 * It paints nothing of itself and takes no pointer but the handle's: a press on the handle begins the drag, and every
 * other press is the row's cells'. A target cell's coming value is what its host draws of it — the cell as its column
 * draws it, given the value the drag would write — painted on the row's paper over the cell's own value, muted.
 *
 * Every piece's class is made as the layer first draws (`useSlotClass`), the drag's among them, so the drag's first
 * extent adds no rule to the page as the drag begins (#1594). An extent's sides are each one dashed line the extent's
 * whole length, of which each row's piece shows its own part, placed by where the row stands in the extent (`extent`,
 * which its grid works out from the heights its frame gives its rows): so the dashes run on down the rows and stand on
 * the extent's corners, as a browser dashes one box.
 *
 * The part of the handle that reaches past its row onto what stands under it is drawn by the layer there
 * (`handleSpill`), and what lies on the rule over a box's first row — the box's top side where the look draws on the
 * gridlines, and the top of a square on a top corner — by the layer of the item over that row (`selectionLids`), the
 * header's over the body's first row. Each hears where they fall from its grid's {@link SelectionSpills} rather than
 * from its item: so as the selection moves, the rows it leaves and the items it reaches beside it are never drawn again
 * for it (#858), only their layers. A row's layer hears there too which rows stand directly above and under its own, by
 * its row: so a run of rows not drawn yet landing beside a row, which puts a row directly under it, is heard by the
 * row's layer alone, and never draws the row again (#1398, CL9). An item that is no row is told the rows beside it by
 * its grid, and is drawn again as they move. Each item of a grid that draws a selection holds a layer — a row and a
 * band for its share, the spill and the lid, a sub row, a proposal and a run of rows not drawn yet for the spill and
 * the lid alone, and the header for its lid — kept the same while its own share holds, which draws nothing while it
 * has nothing to draw. The header's draws its lid only while nothing has scrolled under the header: then the body's
 * first row stands under it, and after, the row the lid stands over passes under the header with the rest.
 *
 * A piece over the first column that scrolls, holding its box's start side, says so (`data-first`), and a lid that it is
 * one (`data-lid`): each look places them (the `gridSelection` recipe).
 *
 * @packageDocumentation
 */

import { memo, useMemo, useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useSlotClass, useSlotStyles } from "@elaraai/east-ui-components/internal";
import {
    handleSpillKey, selectionLidKey, trackOf, type ExtentPlace, type HandleSpill, type RowSelectionParts, type SelectionLid, type SelectionPiece,
    type SelectionPlane,
} from "./selection-layer.js";

/** The look a grid draws its selection in: the design system's sheet, or the Record's table. */
export type SelectionLook = "sheet" | "table";

/**
 * Whether a look draws its outline on the gridlines: the sheet's — the line left of a box's first column, the rule over
 * its first row and its last column's and last row's own rules — where the table's draws inside the cells. A box's top
 * side then lies on the rule over its first row, which the item over that row draws (`selectionLids`).
 *
 * @param look - The look
 * @returns Whether it draws on the gridlines
 */
export function drawsOnRules(look: SelectionLook): boolean {
    return look === "sheet";
}

/**
 * Where the handle's spill and the lids fall in a grid (see the module docs): one a grid, which its items' layers hear,
 * each drawing the spill where the row directly above it is the one the handle stands on, and a lid where the row
 * directly under it is the one the lid stands over. It holds where each row stands in the body too, which tells a row's
 * layer which rows stand directly above and under it. Its grid moves them once a selection is drawn, and the rows' places
 * as the body moves; a layer is told only where they moved, and keeps what it draws the same object while that holds.
 */
export class SelectionSpills {
    private spill: HandleSpill | undefined = undefined;
    private key = "";
    private lids: ReadonlyMap<number, readonly SelectionPiece[]> = new Map();
    private lidKeys: ReadonlyMap<number, string> = new Map();
    private places: readonly number[] = [];
    private readonly listeners = new Set<() => void>();

    /**
     * Hears each move of the spill.
     *
     * @param listener - What hears it
     * @returns What stops it hearing
     */
    readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    };

    /**
     * What a layer draws of the spill: the piece, where the row directly above its item is the handle's.
     *
     * @param row - The layer's own row, in row space, where its item is a row: the row directly above it is the row before
     * it where nothing stands between them in the body; `undefined` for another item
     * @param above - For another item, the row directly above it in the body, in row space; `undefined` where none is
     * @returns The piece — the same object while the spill holds — or `undefined`
     */
    under(row: number | undefined, above: number | undefined): SelectionPiece | undefined {
        const handleRow = row === undefined ? above : this.joined(row - 1) ? row - 1 : undefined;
        return handleRow !== undefined && this.spill !== undefined && this.spill.r === handleRow ? this.spill.piece : undefined;
    }

    /**
     * What a layer draws on its item's rule: the lid, where the row directly under its item is the one it stands over.
     *
     * @param row - The layer's own row, in row space, where its item is a row: the row directly under it is the row after
     * it where nothing stands between them in the body; `undefined` for another item
     * @param below - For another item, the row directly under it in the body, in row space; `undefined` where none is
     * @returns Its pieces — the same object while the lid holds — or `undefined`
     */
    over(row: number | undefined, below: number | undefined): readonly SelectionPiece[] | undefined {
        const lidRow = row === undefined ? below : this.joined(row) ? row + 1 : undefined;
        return lidRow === undefined ? undefined : this.lids.get(lidRow);
    }

    /**
     * Whether the row after a row stands directly under it in the body: nothing between them — no line's sub rows, no
     * proposal, no run of rows not drawn yet.
     *
     * @param r - The row, in row space
     */
    private joined(r: number): boolean {
        const at = this.places[r];
        return at !== undefined && this.places[r + 1] === at + 1;
    }

    /**
     * Moves the spill, the lids and the rows' places, telling the layers only where they moved.
     *
     * @param spill - Where the spill falls now; `undefined` where nothing spills
     * @param lids - The lids now, a row each at most
     * @param places - Each row's place in the body, by the row: the grid's `rowSpace.bodyIndexOf`
     */
    set(spill: HandleSpill | undefined, lids: readonly SelectionLid[], places: readonly number[]): void {
        const key = handleSpillKey(spill);
        const lidKeys = new Map(lids.map((lid) => [lid.r, selectionLidKey(lid)]));
        const sameLids = lidKeys.size === this.lidKeys.size && [...lidKeys].every(([r, lidKey]) => this.lidKeys.get(r) === lidKey);
        if (key === this.key && sameLids && places === this.places) return;
        this.places = places;
        if (key !== this.key) {
            this.spill = spill;
            this.key = key;
        }
        if (!sameLids) {
            // A lid that holds keeps its pieces' object, so the layer drawing it is not drawn again.
            const was = this.lids;
            this.lids = new Map(lids.map((lid) => [lid.r, this.lidKeys.get(lid.r) === lidKeys.get(lid.r) ? was.get(lid.r)! : lid.pieces]));
            this.lidKeys = lidKeys;
        }
        for (const listener of [...this.listeners]) listener();
    }
}

/** A row's share of the selection, as its grid hands it to the layer. */
export interface SelectionLayerProps {
    /** The look its grid draws it in. */
    look: SelectionLook;
    /** What the row draws of its own; `undefined` where it draws nothing. */
    parts: RowSelectionParts | undefined;
    /** The row's column template: the layer's own. */
    gridTemplate: string;
    /** Whether a lead track stands before the columns. */
    lead: boolean;
    /** Each previewed cell's coming value, as its host draws it, in the order of `parts.previews`: `undefined` draws none. */
    previews: readonly (ReactNode | undefined)[];
    /** Where the row stands in the drag's extent, which places its part of the extent's sides; `undefined` outside it. */
    extent: ExtentPlace | undefined;
    /** A press on the handle: it begins the drag. `undefined` for a handle that takes none. */
    onHandleDown: ((event: ReactPointerEvent<HTMLElement>) => void) | undefined;
    /** Where the handle's spill and the lids fall in the row's grid. */
    spills: SelectionSpills;
    /**
     * The layer's own row, in row space, where its item is a row: which rows stand directly above and under it the layer
     * hears from `spills`, as what the body holds beside it moves, and `above` and `below` are not read. `undefined` for
     * an item that is no row.
     */
    row: number | undefined;
    /**
     * For an item that is no row — a run of rows not drawn yet, a sub row, a proposal, the header — the row directly above
     * it in the body, in row space, whose handle's spill it draws; `undefined` where none is.
     */
    above: number | undefined;
    /** For an item that is no row, the row directly under it in the body, in row space, whose lid it draws; `undefined` where none is. */
    below: number | undefined;
    /** Whether the layer is the header's, which draws its lid only while nothing has scrolled under the header. */
    head?: boolean | undefined;
}

/** What the layer draws: a row's share of the selection, and the handle's spill and the lid where they fall on the row. */
type DrawnLayerProps = Omit<SelectionLayerProps, "parts" | "spills" | "row" | "above" | "below"> & {
    parts: RowSelectionParts | undefined;
    spill: SelectionPiece | undefined;
    lid: readonly SelectionPiece[] | undefined;
};

/**
 * Where a piece stands in the row's grid, and where it sticks: over its columns' tracks, and from its plane's side.
 *
 * @param a - Its first column
 * @param b - Its last column
 * @param lead - Whether a lead track stands before the columns
 * @param plane - The columns it stands over
 * @param stick - Where it sticks from its plane's side, px
 * @returns Its style
 */
function placeOf(a: number, b: number, lead: boolean, plane: SelectionPlane, stick: number): CSSProperties {
    const gridColumn = `${trackOf(a, lead)} / ${trackOf(b, lead) + 1}`;
    return plane === "start" ? { gridColumn, left: `${stick}px` } : plane === "end" ? { gridColumn, right: `${stick}px` } : { gridColumn };
}

/** A flag as a data attribute: present or absent. */
function flag(on: boolean): "" | undefined {
    return on ? "" : undefined;
}

/**
 * An item's share of the selection: see the module docs. Drawn again only as its share moves — its grid keeps the parts
 * and the previews the same objects while they hold — or as the handle's spill or a lid comes onto the item or leaves
 * it; nothing while it has none of them.
 */
export const SelectionLayer = memo(function SelectionLayer({ spills, row, above, below, ...props }: SelectionLayerProps) {
    const spill = useSyncExternalStore(spills.subscribe, () => spills.under(row, above));
    const lid = useSyncExternalStore(spills.subscribe, () => spills.over(row, below));
    return props.parts === undefined && spill === undefined && lid === undefined ? null : <DrawnLayer {...props} spill={spill} lid={lid} />;
});

/** What the layer draws (see {@link SelectionLayer}): each piece of the row's share, then the lid's, then the spill. */
function DrawnLayer({ look, parts, spill, lid, gridTemplate, lead, previews, extent, onHandleDown, head }: DrawnLayerProps) {
    const styles = useSlotStyles("gridSelection", { look });
    const classOf = useSlotClass();
    const cls = useMemo(() => ({
        layer: classOf(styles.layer),
        box: classOf(look === "sheet" ? styles.edge : styles.ring),
        extent: classOf(styles.extent),
        sides: classOf(styles.sides),
        anchor: classOf(styles.anchor),
        handle: classOf(styles.handle),
        preview: classOf(styles.preview),
    }), [classOf, styles, look]);
    // Where the row's part of the extent's sides stands in the one line they are: the row's top below the extent's first
    // row's, and how far the extent's rows reach.
    const along = useMemo(() => (extent === undefined ? undefined
        : { "--grid-selection-from": `${extent.from}px`, "--grid-selection-reach": `${extent.reach}px` } as CSSProperties), [extent]);
    const piece = (p: SelectionPiece, i: number): ReactNode => {
        // An extent's sides, where its piece holds one — before the handle, which is drawn over them. A lid holds none: its
        // top side, the extent's corners with it, is the whole of what it draws.
        const sides = p.kind !== "extent" || p.lid || along === undefined || !(p.start || p.end) ? null : (
            <div className={cls.sides} style={along} data-slot="fillExtentSides" data-top={flag(p.top)} data-start={flag(p.start)} data-end={flag(p.end)} />
        );
        const handle = p.handle === undefined ? null : (
            <div className={cls.handle} data-slot="fillHandle" data-up={flag(p.handle === "up")} data-spill={flag(p.handle === "spill")}
                data-over={flag(p.handle === "over")} onPointerDown={onHandleDown} />
        );
        return (
            <div key={`${p.lid ? "lid" : ""}${p.kind}${i}`} className={p.kind === "box" ? cls.box : p.kind === "extent" ? cls.extent : cls.anchor}
                style={placeOf(p.a, p.b, lead, p.plane, p.stick)}
                data-slot={p.kind === "box" ? "selectionBox" : p.kind === "extent" ? "fillExtent" : "selectionAnchor"}
                data-plane={p.plane === "scroll" ? undefined : p.plane}
                data-top={flag(p.top)} data-bottom={flag(p.bottom)} data-start={flag(p.start)} data-end={flag(p.end)}
                data-first={flag(p.first)} data-lid={flag(p.lid)}>
                {sides}
                {handle}
            </div>
        );
    };
    // The row's own pieces, then the lid's on its rule, then the spill, each drawn over what came before.
    const pieces = parts?.pieces ?? [];
    const lidPieces = lid ?? [];
    return (
        <div className={cls.layer} style={{ gridTemplateColumns: gridTemplate }} data-slot="gridSelection" data-look={look}
            data-head={flag(head === true)} aria-hidden="true">
            {parts?.previews.map((place, i) => {
                const node = previews[i];
                return node === undefined ? null : (
                    <div key={`preview${place.c}`} className={cls.preview} style={placeOf(place.c, place.c, lead, place.plane, place.stick)}
                        data-slot="fillPreview" data-plane={place.plane === "scroll" ? undefined : place.plane}>
                        {node}
                    </div>
                );
            })}
            {pieces.map(piece)}
            {lidPieces.map((p, i) => piece(p, pieces.length + i))}
            {spill === undefined ? null : piece(spill, pieces.length + lidPieces.length)}
        </div>
    );
}
