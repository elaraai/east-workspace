/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The SnapGrid's editing canvas under test (#990, #1962) — ONE page of tiles and groups, built by
 * the east-ui factory and COMPILED over a `State.bind` source the test holds,
 * written through the inline `onUpdate` adapter: the host renders again with
 * its latest value, as a `Reactive` would ({@link EditingSnapGrid.confirm}).
 * With `chrome`, the canvas is the builder's frame (#995): a bound view, the
 * design widths, the host's toolbar items and panes, and each tile's icon and
 * meta. A pane's requests reach it through the bound selection
 * ({@link EditingSnapGrid.hostAsks}, #996), and with `drafted` its author
 * hears the rows it draws. With `applies`, a screen asks it for an Apply
 * through the bound `apply` ({@link EditingSnapGrid.hostAsksApply}, #998).
 * With `joined` or `head`, a host's own sessions join the canvas's history and
 * its band stands over the grid (#1673), with `banners` the host says what it
 * says in the frame's banners slot, and with `tileActions` it adds its own to
 * the selected tile's frame: the canvas is mounted as a host renderer mounts
 * it ({@link SnapGridEditor}), its value the same.
 *
 * The editing wire is PROBED, never replaced: every patch event is decoded and
 * kept, every apply request's bytes kept, and the real callback answers. Each
 * file of the canvas's tests calls {@link canvasTestSetup} once, at its top.
 */

import { createRef, type ReactNode } from "react";
import { afterEach, beforeEach, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor, type RenderResult } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import {
    ArrayType, BooleanType, East, IntegerType, NullType, OptionType, StringType, StructType,
    decodeBeast2For, encodeBeast2For, none, some, variant, type ValueTypeOf,
} from "@elaraai/east";
import { DragEventType, Editing, SnapGrid, State, Text, UIComponentType } from "@elaraai/east-ui/internal";
import { system } from "../../theme/index.js";
import { getStore, initializeStore } from "../../platform/state-runtime.js";
import { UIStore } from "../../platform/state-store.js";
import { getRegisteredPlatformImplementations } from "../../platform/registry.js";
import { DragLayerProvider, useDragSourceItem } from "../../dnd/drag-layer";
import { pointAt } from "../../testing/drag-layer.js";
import { SnapGridEditor, type SnapGridEditorHandle, type SnapGridEditorProps } from "./editor.js";
import type { SnapGridTileAction } from "./editor-tile.js";
import { EastChakraSnapGrid, type SnapGridValue } from "./index.js";
import type { SnapGridJoined } from "./use-snap-grid-editing.js";

// ── The page's data ─────────────────────────────────────────────────────────

/** A node of the page — a tile, or a group where `dir` is set: the group it sits in, its sizes, how far a height drag shrinks it, and its name. */
export const Tile = StructType({
    id: StringType,
    parent: OptionType(StringType),
    width: SnapGrid.Types.Size,
    height: SnapGrid.Types.Size,
    minHeight: OptionType(IntegerType),
    name: StringType,
    dir: OptionType(SnapGrid.Types.Direction),
});
/** One node, decoded. */
export type TileValue = ValueTypeOf<typeof Tile>;
/** The page's source. */
export const Tiles = ArrayType(Tile);

/** A share of its room. */
export const shareOf = (p: number): TileValue["width"] => variant("share", p);
/** A fixed size, in px. */
export const fixedOf = (px: number): TileValue["width"] => variant("fixed", BigInt(px));
/** A tile, at the page's root unless it names its group. */
export function tileOf(id: string, name: string, width: TileValue["width"], height: TileValue["height"], parent?: string, minHeight?: number): TileValue {
    return { id, parent: parent === undefined ? none : some(parent), width, height, minHeight: minHeight === undefined ? none : some(BigInt(minHeight)), name, dir: none };
}

/**
 * The page: the KPI rail; the charts row — the trend, 60%, beside the breakdown, 40%; and the board. Laid out at the
 * fixture's 1020px — a page 1000 wide, every box with its gap — the rail's box is 0,0 1000 × 120, the trend's 0,120
 * 600 × 220, the breakdown's 600,120 400 × 220, the board's 0,340 1000 × 180.
 */
export const SEED: readonly TileValue[] = [
    tileOf("kpi", "KPI rail", shareOf(100), fixedOf(100)),
    { id: "charts", parent: none, width: shareOf(100), height: fixedOf(200), minHeight: none, name: "Charts", dir: some(variant("across", null)) },
    tileOf("trend", "Revenue trend", shareOf(60), shareOf(100), "charts", 120),
    tileOf("region", "Breakdown bars", shareOf(40), shareOf(100), "charts"),
    tileOf("board", "Assignment board", shareOf(100), fixedOf(160)),
];
/** The page's tiles in reading order. */
export const SEED_TILES = ["kpi", "trend", "region", "board"];
/** The page's nodes as the source holds them, each `id@parent`. */
export const SEED_TREE = ["kpi@", "charts@", "trend@charts", "region@charts", "board@"];

/** The library its cards come from. */
export const PALETTE = "palette";
/** The canvas's drop-target id. */
export const SURFACE = "page-canvas";
/** Where the tiles are bound. */
const TILES_KEY = "snap-grid-990.tiles";
/** Where the bound selection is held. */
export const UI_KEY = "snap-grid-990.selection";
/** Where the bound design width and zoom are held (#995). */
export const VIEW_KEY = "snap-grid-995.view";
/** Where the author keeps the rows the canvas draws, heard through `editing.onDrafted` (#996). */
export const DRAFTED_KEY = "snap-grid-996.drafted";
/** Where the bound Apply request and the canvas's answer are held (#998). */
export const APPLY_KEY = "snap-grid-998.apply";

/** A card that no destination takes — the veto's. */
export const BLOCKED = "blocked";

/** The veto: the blocked card lands nowhere. */
const NO_BLOCKED = East.function([DragEventType], BooleanType, ($, event) => {
    const allowed = $.let(true);
    $.match(event, { add: ($2, add) => { $2.assign(allowed, add.from.key.notEqual(BLOCKED)); } });
    return allowed;
});

/** The author's check: a tile's share of its row is 37% at least. */
const READY = East.function([Tile], Editing.Types.Readiness, ($, tile) => {
    const result = $.let(variant("ready", null), Editing.Types.Readiness);
    const narrow = $.let(tile.width.match({ share: (_$2, p) => p.less(37.0), fixed: () => false, content: () => false, fill: () => false }));
    $.if(narrow, ($2) => {
        $2.assign(result, variant("invalid", [{ field: "width", message: "A tile is 37% wide at least" }]));
    });
    return result;
});

/** How a test's canvas is built. */
export interface CanvasOptions {
    /** The tiles (default {@link SEED}). */
    seed?: readonly TileValue[];
    /** Whether the selection is the host's bound state (default `true`). */
    bound?: boolean;
    /** The veto over the {@link BLOCKED} card. */
    veto?: boolean;
    /** The author's readiness check ({@link READY}). */
    ready?: boolean;
    /** Whether a dropped card makes a tile — `edit.create`, its height 120px (default `true`). */
    creates?: boolean;
    /** Whether the canvas makes and turns groups — `edit.group`, a row across named `Row`, a column down `Column` (default `true`). */
    groups?: boolean;
    /** The design width (default `1020px`; `1440px` with `chrome`). */
    width?: string;
    /**
     * The builder's frame (#995), default `false`: the view bound at
     * {@link VIEW_KEY}, a 1440px design width with Desktop, Tablet and Mobile, the
     * host's toolbar items ("Draft" at the start, "Publish" at the end), its
     * panes ("Palette" and "Inspector"), and each tile's icon and meta.
     */
    chrome?: boolean;
    /** Whether the author hears the rows the canvas draws — `editing.onDrafted`, kept at {@link DRAFTED_KEY} (default `false`, #996). */
    drafted?: boolean;
    /** Whether a screen asks the canvas for an Apply — the bound `apply`, at {@link APPLY_KEY} (default `false`, #998). */
    applies?: boolean;
    /** A host's own sessions under the canvas's history (#1673); none by default. */
    joined?: SnapGridJoined | undefined;
    /** What the host draws over the grid (#1673); nothing by default. */
    head?: ReactNode | undefined;
    /** What the host says in the frame's banners slot (#1673); nothing by default. */
    banners?: ReactNode | undefined;
    /** What the host does to the selected tile on its frame (#1673); nothing by default. */
    tileActions?: ((key: string) => readonly SnapGridTileAction[]) | undefined;
    /** Whether to mount {@link SnapGridEditor} directly with an imperative handle (`place`). */
    imperative?: boolean;
    /** Custom tile content renderer passed to {@link SnapGridEditor}. */
    renderContent?: SnapGridEditorProps["renderContent"];
}

type Hosted = "joined" | "head" | "banners" | "tileActions" | "width" | "renderContent";
type Resolved = Required<Omit<CanvasOptions, Hosted>> & Pick<CanvasOptions, Hosted>;

/** The canvas's program — the factory's, compiled. */
function compileCanvas(o: Resolved): () => ValueTypeOf<typeof UIComponentType> {
    const seed = o.seed.map((t) => ({ ...t }));
    const program = East.function([], UIComponentType, ($) => {
        const tiles = $.const(State.bind([Tiles], TILES_KEY, seed));
        const ui = $.const(State.bind([SnapGrid.Types.UiState], UI_KEY, SnapGrid.uiState()));
        const view = $.const(State.bind([SnapGrid.Types.ViewState], VIEW_KEY, SnapGrid.viewState()));
        const drafted = $.const(State.bind([OptionType(Tiles)], DRAFTED_KEY, none));
        const heard = $.const(East.function([Tiles], NullType, ($2, rows) => { $2(drafted.write(some(rows))); }));
        const applying = $.const(State.bind([SnapGrid.Types.ApplyState], APPLY_KEY, East.value(variant("idle", null), SnapGrid.Types.ApplyState)));
        return SnapGrid.Root(tiles, {
            cell: (t) => t.dir.match({
                some: (_$2, direction) => SnapGrid.group({ key: t.id, parent: t.parent, direction, width: t.width, height: t.height, label: some(t.name) }),
                none: () => SnapGrid.cell({
                    key: t.id, parent: t.parent, width: t.width, height: t.height, minHeight: t.minHeight, label: some(t.name),
                    ...(o.chrome ? { icon: some("gauge-high"), meta: some(East.str`${t.id} · sales_daily`) } : {}),
                    content: Text.Root(t.name),
                }),
            }),
            guides: true,
            id: SURFACE,
            sources: [PALETTE],
            width: o.width ?? (o.chrome ? "1440px" : "1020px"),
            ...(o.bound ? { ui } : {}),
            ...(o.applies ? { apply: applying } : {}),
            ...(o.chrome ? {
                view,
                widths: [
                    { label: "Desktop", icon: "desktop", width: "1440px" },
                    { label: "Tablet", icon: "tablet-screen-button", width: "1024px" },
                    { label: "Mobile", icon: "mobile-screen", width: "390px" },
                ],
                toolbar: { start: [Text.Root("Draft")], end: [Text.Root("Publish")] },
                panes: { start: Text.Root("Palette"), end: Text.Root("Inspector") },
            } : {}),
            ...(o.veto ? { canDrop: NO_BLOCKED } : {}),
            edit: {
                key: "id", parent: "parent", width: "width", height: "height",
                ...(o.creates ? {
                    create: (_$, card, at) => ({ id: at.key, parent: at.parent, width: at.width, height: variant("fixed", 120n), minHeight: none, name: card.key, dir: none }),
                } : {}),
                ...(o.groups ? {
                    group: ($2, at) => {
                        const name = $2.let(at.direction.hasTag("across").ifElse(() => "Row", () => "Column"));
                        const dir = $2.let(some(at.direction), OptionType(SnapGrid.Types.Direction));
                        return { id: at.key, parent: at.parent, width: at.width, height: at.height, minHeight: none, name, dir };
                    },
                } : {}),
            },
            editing: { onUpdate: tiles.write, ...(o.ready ? { ready: READY } : {}), ...(o.drafted ? { onDrafted: heard } : {}) },
        });
    });
    return East.compile(program, getRegisteredPlatformImplementations()) as () => ValueTypeOf<typeof UIComponentType>;
}

/** One gesture's patch event, decoded. */
const PatchEventType = SnapGrid.Types.PatchEvent(Tile);
export type SnapGridPatch = ValueTypeOf<typeof PatchEventType>;
const decodePatch = decodeBeast2For(PatchEventType);
const encodeTiles = encodeBeast2For(Tiles);
const decodeTiles = decodeBeast2For(Tiles);
const encodeUi = encodeBeast2For(SnapGrid.Types.UiState);
const decodeUi = decodeBeast2For(SnapGrid.Types.UiState);
const decodeView = decodeBeast2For(SnapGrid.Types.ViewState);
const decodeDrafted = decodeBeast2For(OptionType(Tiles));
const encodeApply = encodeBeast2For(SnapGrid.Types.ApplyState);
const decodeApply = decodeBeast2For(SnapGrid.Types.ApplyState);

/** An Apply a screen asks of the canvas, and the canvas's answer (#998). */
export type SnapGridApply = ValueTypeOf<typeof SnapGrid.Types.ApplyState>;

/** A change a pane asks of the canvas (#996), as the host writes it. */
export type SnapGridRequest = ValueTypeOf<typeof SnapGrid.Types.Request>;

/** What a canvas's editing wire is probed with. */
interface Probe {
    patches: SnapGridPatch[];
    applies: Uint8Array[];
    drafts: TileValue[][];
}

/** The value with its editing wire probed — every patch kept, every apply request kept, the real callback answering. */
function probed(value: SnapGridValue, probe: Probe): SnapGridValue {
    if (value.editing.type !== "some") return value;
    const wire = value.editing.value;
    const apply = wire.onApply.type === "some" ? wire.onApply.value : undefined;
    const observe = wire.onPatch.type === "some" ? wire.onPatch.value : undefined;
    const hear = wire.onDrafted.type === "some" ? wire.onDrafted.value : undefined;
    return {
        ...value,
        editing: some({
            ...wire,
            onPatch: some((bytes: Uint8Array) => {
                probe.patches.push(decodePatch(bytes));
                observe?.(bytes);
                return null;
            }),
            onDrafted: hear === undefined ? none : some((bytes: Uint8Array) => {
                probe.drafts.push(decodeTiles(bytes));
                return hear(bytes);
            }),
            onApply: apply === undefined ? none : some(variant("async", async (bytes: Uint8Array) => {
                probe.applies.push(bytes.slice());
                return apply.type === "sync" ? apply.value(bytes) : await apply.value(bytes);
            })),
        }),
    } as unknown as SnapGridValue;
}

/** A card in the palette — a drag source, by pointer or keyboard. */
function Card({ card }: { card: string }) {
    const drag = useDragSourceItem({ library: PALETTE, key: card, label: card }, <div />);
    return <div data-testid={`card-${card}`} {...drag} />;
}

/** A mounted canvas, and what the test reads and drives it through. */
export interface EditingSnapGrid extends RenderResult {
    /** Every gesture's patch event, in order. */
    patches: SnapGridPatch[];
    /** Every apply request's bytes, in order. */
    applies: Uint8Array[];
    /** Every time the author heard the rows the canvas draws, those rows (#996). */
    drafts: TileValue[][];
    /** The rows the author keeps from `onDrafted` — `null` before it heard any (#996). */
    heard: () => TileValue[] | null;
    /** What the source holds now. */
    stored: () => TileValue[];
    /** How many writes the source took. */
    writes: () => number;
    /** The host renders again with the source's latest value. */
    confirm: () => Promise<void>;
    /** The host selects a tile — a write to the bound selection — and renders. */
    hostSelects: (key: string | null) => Promise<void>;
    /** The tile the bound selection holds. */
    boundSelection: () => string | null;
    /** A pane asks the canvas for a change — a request written to the bound selection, which keeps its tile (#996) — and renders. */
    hostAsks: (request: SnapGridRequest) => Promise<void>;
    /** The request the bound selection holds — `null` once the canvas took it. */
    boundRequest: () => SnapGridRequest | null;
    /** The design width and zoom the bound view holds (#995) — `null` each while it holds none. */
    boundView: () => { width: string | null; zoom: number | null };
    /** A screen asks the canvas for an Apply under an id — `asked`, written to the bound `apply` — and renders (#998). */
    hostAsksApply: (id: string) => Promise<void>;
    /** What the bound `apply` holds — the ask, or the canvas's answer (#998). */
    boundApply: () => SnapGridApply;
    /** Place a palette card on the canvas via the imperative handle (requires `imperative: true`). */
    placeCard: (card: { library: string; key: string; label: string }) => Promise<string | undefined>;
}

/** Let everything in flight land — microtasks, and timers queued behind them. */
export async function settle(): Promise<void> {
    await act(async () => {
        for (let i = 0; i < 4; i++) await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    });
}

/**
 * Build, compile and mount a canvas, and wait for its tiles to draw.
 *
 * @param options - How the canvas is built ({@link CanvasOptions})
 * @returns The mounted canvas
 */
export async function mountSnapGrid(options: CanvasOptions = {}): Promise<EditingSnapGrid> {
    const o: Resolved = {
        seed: SEED, bound: true, veto: false, ready: false, creates: true, groups: true, chrome: false, drafted: false, applies: false, imperative: false, ...options,
    };
    const editorRef = createRef<SnapGridEditorHandle>();
    const probe: Probe = { patches: [], applies: [], drafts: [] };
    const program = compileCanvas(o);
    const view = (): SnapGridValue => {
        const ui = program();
        if (ui.type !== "SnapGrid") throw new Error(`Expected a SnapGrid, got ${ui.type}`);
        return probed(ui.value as SnapGridValue, probe);
    };
    const tree = (value: SnapGridValue): ReactNode => (
        <ChakraProvider value={system}>
            <DragLayerProvider>
                <Card card="orders" />
                <Card card={BLOCKED} />
                {!o.imperative && o.joined === undefined && o.head === undefined && o.banners === undefined && o.tileActions === undefined && o.renderContent === undefined
                    ? <EastChakraSnapGrid value={value} storageKey="snap-grid-990" />
                    : <SnapGridEditor value={value} storageKey="snap-grid-990" joined={o.joined} head={o.head} banners={o.banners} tileActions={o.tileActions} renderContent={o.renderContent} editorRef={editorRef} />}
            </DragLayerProvider>
        </ChakraProvider>
    );
    const utils = render(<>{tree(view())}</>);
    const rerenderLatest = () => act(() => { utils.rerender(<>{tree(view())}</>); });
    const baseline = getStore().getKeyVersion(TILES_KEY);
    const first = o.seed.find((t) => t.dir.type === "none");
    await waitFor(() => {
        if (first !== undefined && utils.container.querySelector(`[data-snap-grid-tile="${first.id}"]`) === null) throw new Error("the tiles have not drawn yet");
    });
    await settle();
    return {
        ...utils,
        patches: probe.patches,
        applies: probe.applies,
        drafts: probe.drafts,
        heard: () => {
            const bytes = getStore().read(DRAFTED_KEY);
            const kept = bytes === undefined ? undefined : decodeDrafted(bytes);
            return kept === undefined || kept.type === "none" ? null : kept.value;
        },
        stored: () => {
            const bytes = getStore().read(TILES_KEY);
            return bytes === undefined ? o.seed.map((t) => ({ ...t })) : decodeTiles(bytes);
        },
        writes: () => getStore().getKeyVersion(TILES_KEY) - baseline,
        confirm: async () => {
            rerenderLatest();
            await settle();
        },
        hostSelects: async (key) => {
            act(() => { getStore().write(UI_KEY, encodeUi({ selected: key === null ? none : some(key), request: none })); });
            await settle();
        },
        hostAsks: async (request) => {
            const bytes = getStore().read(UI_KEY);
            const selected = bytes === undefined ? none : decodeUi(bytes).selected;
            act(() => { getStore().write(UI_KEY, encodeUi({ selected, request: some(request) })); });
            await settle();
        },
        boundRequest: () => {
            const bytes = getStore().read(UI_KEY);
            if (bytes === undefined) return null;
            const state = decodeUi(bytes);
            return state.request.type === "some" ? state.request.value : null;
        },
        boundSelection: () => {
            const bytes = getStore().read(UI_KEY);
            if (bytes === undefined) return null;
            const state = decodeUi(bytes);
            return state.selected.type === "some" ? state.selected.value : null;
        },
        boundView: () => {
            const bytes = getStore().read(VIEW_KEY);
            if (bytes === undefined) return { width: null, zoom: null };
            const state = decodeView(bytes);
            return {
                width: state.width.type === "some" ? state.width.value : null,
                zoom: state.zoom.type === "some" ? state.zoom.value : null,
            };
        },
        hostAsksApply: async (id) => {
            act(() => { getStore().write(APPLY_KEY, encodeApply(variant("asked", id))); });
            await settle();
        },
        boundApply: () => {
            const bytes = getStore().read(APPLY_KEY);
            return bytes === undefined ? variant("idle", null) : decodeApply(bytes);
        },
        placeCard: async (card) => {
            let placed: string | undefined;
            act(() => { placed = editorRef.current?.place(card); });
            await settle();
            return placed;
        },
    };
}

/** Write the tiles the host holds, as another writer would. */
export function hostWrites(tiles: readonly TileValue[]): void {
    act(() => { getStore().write(TILES_KEY, encodeTiles([...tiles])); });
}

// ── Each file's setup ───────────────────────────────────────────────────────

/** jsdom has no ResizeObserver: one that observes nothing. */
class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }

/**
 * What every file of the canvas's tests sets up, called once at its top: the
 * ResizeObserver jsdom lacks, a fresh UI store for each test, and after each
 * test nothing it left — its render, its mocks, its storage.
 */
export function canvasTestSetup(): void {
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;
    beforeEach(() => { initializeStore(new UIStore()); });
    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
        localStorage.clear();
    });
}

// ── Reading the canvas ──────────────────────────────────────────────────────

/** What each gesture was, in order. */
export const origins = (canvas: EditingSnapGrid): string[] => canvas.patches.map((p) => p.origin.type);
/** Each gesture's label, in order. */
export const labels = (canvas: EditingSnapGrid): string[] => canvas.patches.map((p) => p.label);
/** The page's nodes in the source's order, each `id@parent` — the parent empty at the page's root. */
export const storedTree = (canvas: EditingSnapGrid): string[] =>
    canvas.stored().map((t) => `${t.id}@${t.parent.type === "some" ? t.parent.value : ""}`);

/** A node as the source holds it. */
export const storedNode = (canvas: EditingSnapGrid, id: string): TileValue => {
    const found = canvas.stored().find((t) => t.id === id);
    if (found === undefined) throw new Error(`the source holds no ${id}`);
    return found;
};

/** A tile's placement box. */
export const tileEl = (c: HTMLElement, key: string): HTMLElement =>
    c.querySelector<HTMLElement>(`[data-snap-grid-tile="${key}"]`)!;

/** A group's box on the canvas. */
export const groupEl = (c: HTMLElement, key: string): HTMLElement | undefined =>
    [...c.querySelectorAll<HTMLElement>("[data-snap-grid-group]")].find((el) => el.getAttribute("data-snap-grid-group") === key);

/** The page's box: the one cell a drag rests on. */
export const pageEl = (c: HTMLElement): HTMLElement => c.querySelector<HTMLElement>("[data-snap-grid-rows]")!;

/** The tiles as drawn, in reading order. */
export const tilesDrawn = (c: HTMLElement): string[] =>
    [...c.querySelectorAll<HTMLElement>("[data-snap-grid-tile]")].map((t) => t.getAttribute("data-snap-grid-tile")!);

/** A node's box as drawn, in the page's own px: its place and its size, the gap included. */
export function boxOf(c: HTMLElement, key: string): { x: number; y: number; w: number; h: number } {
    const el = c.querySelector<HTMLElement>(`[data-snap-grid-tile="${key}"]`) ?? groupEl(c, key);
    if (el === undefined) throw new Error(`no box drawn for ${key}`);
    const px = (name: string) => Number.parseFloat(el.style.getPropertyValue(name));
    return { x: px("--snap-grid-x"), y: px("--snap-grid-y"), w: px("--snap-grid-w"), h: px("--snap-grid-h") };
}

/** The selected tile's key, as the canvas draws it. */
export const selectedTile = (c: HTMLElement): string | null =>
    c.querySelector("[data-snap-grid-tile][data-selected]")?.getAttribute("data-snap-grid-tile") ?? null;

/** The draft mark a tile wears: `pending`, `incomplete`, `invalid`, or none. */
export function markOf(c: HTMLElement, key: string): "pending" | "incomplete" | "invalid" | undefined {
    const t = tileEl(c, key);
    return t.hasAttribute("data-invalid") ? "invalid" : t.hasAttribute("data-incomplete") ? "incomplete"
        : t.hasAttribute("data-pending") ? "pending" : undefined;
}

/** Every tile's mark that has one, by key. */
export function marks(c: HTMLElement): Record<string, string> {
    const out: Record<string, string> = {};
    for (const t of c.querySelectorAll<HTMLElement>("[data-snap-grid-tile]")) {
        const key = t.getAttribute("data-snap-grid-tile")!;
        const mark = markOf(c, key);
        if (mark !== undefined) out[key] = mark;
    }
    return out;
}

/** The end zone over an empty page's room — a drop on it is the page's first tile; a page that holds a tile draws none (L11). */
export const endZone = (c: HTMLElement): HTMLElement => c.querySelector<HTMLElement>("[data-snap-grid-end]")!;

/**
 * Where a drag rests to land at the page's foot (L11): 10 px over the bottom edge of the {@link SEED}'s page, 1000 ×
 * 520, inside the band along its edge — the drop a page that holds a tile takes there, as an empty page's end zone does.
 */
export const PAGE_FOOT = { x: 500, y: 510 };

/** What the canvas's live region last said. */
export const announced = (c: HTMLElement): string =>
    c.querySelector("[data-snap-grid-announce]")?.textContent?.trim() ?? "";

// ── Driving the canvas ──────────────────────────────────────────────────────

/** Click a tile. */
export async function clickTile(c: HTMLElement, key: string): Promise<void> {
    await act(async () => { fireEvent.click(tileEl(c, key)); });
    await settle();
}

/** Press a key on a tile — or, with no tile, on the canvas. */
export async function key(c: HTMLElement, init: { key: string; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }, on?: string): Promise<void> {
    const target = on !== undefined ? tileEl(c, on) : c.querySelector<HTMLElement>("[data-snap-grid-canvas]")!;
    await act(async () => { fireEvent.keyDown(target, init); });
    await settle();
}

/** A history item button, by its name. */
export const historyButton = (canvas: RenderResult, name: string): HTMLButtonElement =>
    canvas.getByRole("button", { name }) as HTMLButtonElement;

/** Press a history item button, as a pointer does. */
export async function history(canvas: RenderResult, name: string): Promise<void> {
    const button = historyButton(canvas, name);
    await act(async () => {
        fireEvent.mouseDown(button, { button: 0 });
        fireEvent.click(button);
    });
    await settle();
}

/**
 * Drag a handle of the selected tile — or group — by `dy` down (and `dx` across) and let go.
 * The handle is the canvas's own pointer handling: its moves and its release
 * reach the handle, which holds the pointer.
 *
 * @param c - The container
 * @param key - The selected tile or group
 * @param handle - `span`, `height` or `both`
 * @param to - Where the pointer lets go, in client px, from where it took the handle at (0, 0)
 */
export async function dragHandle(c: HTMLElement, key: string, handle: "span" | "height" | "both", to: { x?: number; y?: number }): Promise<void> {
    const node = c.querySelector<HTMLElement>(`[data-snap-grid-tile="${key}"]`) ?? groupEl(c, key)!;
    const el = node.querySelector<HTMLElement>(`[data-handle="${handle}"]`)!;
    await act(async () => {
        fireEvent.pointerDown(el, { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
        fireEvent.pointerMove(el, { clientX: to.x ?? 0, clientY: to.y ?? 0, pointerId: 1 });
        fireEvent.pointerUp(el, { clientX: to.x ?? 0, clientY: to.y ?? 0, pointerId: 1 });
    });
    await settle();
}

/**
 * Pick up a tile or a card and hold it over a drop cell — the drop not yet
 * made. The move travels past the drag layer's 4px threshold, so the drag
 * engages on it.
 *
 * @param source - The tile's placement box or the card
 * @param over - The drop cell it rests on
 * @param at - Where the pointer rests, in client px (default 10, 10)
 * @returns Let go
 */
export async function hold(source: HTMLElement, over: HTMLElement, at: { x: number; y: number } = { x: 10, y: 10 }): Promise<() => Promise<void>> {
    await act(async () => {
        fireEvent.pointerDown(source, { clientX: at.x - 10, clientY: at.y - 10 });
        pointAt(over);
        fireEvent.pointerMove(document, { clientX: at.x, clientY: at.y });
    });
    return async () => {
        await act(async () => { fireEvent.pointerUp(document, { clientX: at.x, clientY: at.y }); });
        await settle();
    };
}

/** Pick up a tile or a card, and drop it on a drop cell. */
export async function drop(source: HTMLElement, over: HTMLElement, at?: { x: number; y: number }): Promise<void> {
    const letGo = await hold(source, over, at);
    await letGo();
}
