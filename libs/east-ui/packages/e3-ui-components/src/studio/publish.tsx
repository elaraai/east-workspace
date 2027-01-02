/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Studio's in-place preview and publish popover (#998):
 *
 * - **`StudioPublishPopover`**: the toolbar's `Publish…` popover, built on the
 *   design system's shared {@link SliceEditPopover} (`sliceEdit` slot recipe,
 *   `size="lg"`, never a modal — and on a phone, a full-frame view via
 *   `BuilderFrame`'s phone overlay slot, just like Query's `QuerySavePopover` and
 *   Studio's `StudioSaveTemplate`). Its head names the page (`Publish · <page>`),
 *   its body holds where the page stands and its version transition (`v3 → v4`),
 *   the change list, and any write refusal; its foot holds `Save as draft`
 *   (when drafts wait unsaved), `Cancel`, and `Publish vN`. Publishing applies
 *   unsaved drafts on
 *   the canvas first, waits for the canvas's answer under the request id, then
 *   commits the publish and closes on success.
 * - **`StudioPreview`**: the in-place preview inside the same light
 *   {@link BuilderFrame} the library and editor use (no dark takeover bar, no
 *   bottom publish rail). Its toolbar carries the frame's lead (`Back to
 *   library`, status, `View · Edit` when in place), `Desktop · Tablet · Mobile`
 *   using the shared `seg` recipe (folding to icons), `Exit preview`, `Publish…`
 *   (opening {@link StudioPublishPopover}), and `More`. Desktop lays the page
 *   out at the panel's own width, unscaled, as the published page and the
 *   editor's canvas do. Tablet and Mobile lay it out at the device's width
 *   (1024 / 390 px), centred, and scale it down to fit a narrower frame. On a
 *   phone it renders the interactive page on Mobile and named tile wireframes
 *   on Tablet / Desktop.
 *
 * Every word is the Studio's message table's; numbers print in the locale.
 * Every mark is Font Awesome's (#1263). All styling comes from the shared
 * `builderFrame`, `seg`, `sliceEdit`, `button`, `studioPublish`, and
 * `studioPhone` recipes.
 *
 * @packageDocumentation
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Box, Button as ChakraButton, chakra } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
    faArrowLeft, faDesktop, faEllipsis, faMinus, faMobileScreen, faPlus, faPlusMinus, faTabletScreenButton,
} from "@fortawesome/free-solid-svg-icons";
import { StringType, equalFor, none, some, type ValueTypeOf, type option } from "@elaraai/east";
import { StudioPublishPayloadType } from "@elaraai/e3-ui/internal";
import {
    BuilderFrame, ChipMenu, SliceEditPopover, useContainerWidth, useFormatters,
    type Formatters, type SliceEditPopoverAnchor, type ToolbarItem,
} from "@elaraai/east-ui-components";
import {
    LAYOUT_DEFAULTS, layoutPage, pageTree, useSlotStyles,
    type LayoutNode, type PageLayout, type SnapGridDirectionValue, type SnapGridSizeValue,
} from "@elaraai/east-ui-components/internal";

import type { LibraryActions } from "../shared/library-frame.js";
import { NoAnswerYet } from "../shared/no-answer.js";
import { useStudioMessages, type StudioMessages } from "./messages.js";

const stringEqual = equalFor(StringType);

/** The publish payload, as the builder builds it. */
export type StudioPublishValue = ValueTypeOf<typeof StudioPublishPayloadType>;
/** One row of the change list. */
type ChangeRow = StudioPublishValue["summary"]["changes"][number];

/** A row of the change list's own key: its placement's, or the page's starting filters' (#1673). */
function changeKey(row: ChangeRow, i: number): string {
    return `${row.change.type === "filters" ? "filters" : row.change.value.cell}-${row.change.type}-${i}`;
}

/** What a row of the change list names: its placement — or, for the page's starting filters, the preview names them (#1673). */
function changeName(row: ChangeRow, m: StudioMessages): string {
    return row.change.type === "filters" ? m.startingFilters() : row.name;
}

/**
 * The devices Preview offers, each with its width in px: the width Tablet and Mobile lay the page out at, and the
 * width a phone's wireframe draws Desktop at — in a wide frame Desktop is the panel's own width.
 */
const DEVICES = [
    { device: "desktop", icon: faDesktop, width: 1440 },
    { device: "tablet", icon: faTabletScreenButton, width: 1024 },
    { device: "mobile", icon: faMobileScreen, width: 390 },
] as const;

/** A device Preview offers. */
type Device = (typeof DEVICES)[number]["device"];

/** Device strip folds to icons before status/lead items. */
const RANK_PREVIEW_DEVICES = 20;

/**
 * Where a publish popover's writes stand: at rest; an Apply asked of the
 * canvas, under its id, and whether a publish follows it; a publish
 * committing; or a write refused, and why.
 */
type Phase =
    | { kind: "idle" }
    | { kind: "applying"; id: string; publish: boolean }
    | { kind: "publishing" }
    | { kind: "refused"; reason: string };

/**
 * One tile or group of the page, as a phone's preview draws its wireframe (#1962).
 *
 * @property key - Its key
 * @property parent - The key of the group it sits in; `none`, the page
 * @property width - Its width
 * @property height - Its height
 * @property direction - The way it lays out its placements, a group; `none`, a tile
 * @property least - A tile's least width and height, in px; `undefined` for a group
 * @property name - What it is called
 */
export interface StudioPublishTile {
    readonly key: string;
    readonly parent: option<string>;
    readonly width: SnapGridSizeValue;
    readonly height: SnapGridSizeValue;
    readonly direction: option<SnapGridDirectionValue>;
    readonly least: { readonly w: bigint; readonly h: bigint } | undefined;
    readonly name: string;
}

/** What a phone's preview needs beyond the wide one's. */
export interface StudioPublishPhone {
    /** The page's tiles and groups in order, each by name. */
    readonly tiles: readonly StudioPublishTile[];
    /** The builder's width, px. */
    readonly width: number;
}

/** A wireframe's room: as high as 0.625 of its width, as the snap grid's wireframe lays a page out. */
const WIRE_ROOM_HIGH = 0.625;

/**
 * A size as a wireframe's tile says it: `33%`, `320 px`, content or fill.
 *
 * @param size - The size
 * @param m - The words
 * @param words - The locale's formatters
 * @returns The words
 */
function sizeWords(size: SnapGridSizeValue, m: StudioMessages, words: Formatters): string {
    switch (size.type) {
        case "share": return m.percent({ percent: words.number(Math.round(size.value)) });
        case "fixed": return m.px({ px: words.number(size.value) });
        case "content": return m.sizeContent();
        case "fill": return m.sizeFill();
    }
}

/**
 * The layout at a device's proportions, each tile by name (ST31), as the snap grid lays it out at the device's width
 * with no content measured (#1962): a group laying out down stacks its placements, one laying out across sets them side
 * by side, each as wide as its share of its group's box; a tile is as tall as its name and its width say. Under 480 px,
 * or narrower than the page's least width, the tiles in reading order, the full width. A name that would not fit whole
 * is left out, its width kept.
 */
function PhoneWire({ tiles, width, device }: { tiles: StudioPublishPhone["tiles"]; width: number; device: number }) {
    const styles = useSlotStyles("studioPhone");
    const m = useStudioMessages();
    const words = useFormatters();
    const ref = useRef<HTMLDivElement | null>(null);
    const byKey = useMemo(() => new Map(tiles.map((tile) => [tile.key, tile] as const)), [tiles]);
    const laid = useMemo((): PageLayout | undefined => {
        const tree = pageTree(tiles.map((tile) => ({
            key: tile.key, parent: tile.parent, width: tile.width, height: tile.height, direction: tile.direction,
            minWidth: tile.least === undefined ? none : some(tile.least.w), minHeight: tile.least === undefined ? none : some(tile.least.h),
        })));
        return tree === null ? undefined : layoutPage(tree, { w: device, h: Math.round(device * WIRE_ROOM_HIGH) }, LAYOUT_DEFAULTS);
    }, [tiles, device]);
    useLayoutEffect(() => {
        for (const name of ref.current?.querySelectorAll<HTMLElement>("[data-wire-name]") ?? []) {
            name.removeAttribute("data-unfit");
            if (name.scrollWidth > name.clientWidth) name.setAttribute("data-unfit", "");
        }
    }, [laid, width]);
    const tileOf = (key: string, percent: number | undefined) => {
        const tile = byKey.get(key);
        if (tile === undefined) return null;
        return (
            <Box key={key} css={styles.wireTile} style={percent === undefined ? undefined : { width: `${percent}%` }} data-wire-tile={key}>
                <Box as="span" css={styles.wireName} data-wire-name="">{tile.name}</Box>
                <Box as="span" css={styles.wireSpan}>{sizeWords(tile.width, m, words)}</Box>
            </Box>
        );
    };
    const nodeOf = (node: LayoutNode, percent: number | undefined, boxes: PageLayout["boxes"]): ReactNode => {
        if (!("children" in node)) return tileOf(node.key, percent);
        const box = boxes.get(node.key);
        return (
            <Box key={node.key} css={styles.wireRow} style={percent === undefined ? undefined : { width: `${percent}%` }} data-direction={node.dir} data-wire-group={node.key}>
                {node.children.map((child) => {
                    const at = boxes.get(child.key);
                    return nodeOf(child, box === undefined || at === undefined || box.w <= 0 ? undefined : (at.w / box.w) * 100, boxes);
                })}
            </Box>
        );
    };
    // One column: every tile in reading order, the full width.
    const column = (root: LayoutNode): ReactNode[] => {
        const out: ReactNode[] = [];
        const walk = (node: LayoutNode) => {
            if ("children" in node) node.children.forEach(walk);
            else out.push(tileOf(node.key, undefined));
        };
        walk(root);
        return out;
    };
    return (
        <Box ref={ref} css={styles.wire} data-publish-wire="" data-wire-column={laid?.column === true ? "" : undefined}>
            {laid === undefined ? null : laid.column ? column(laid.root) : nodeOf(laid.root, undefined, laid.boxes)}
        </Box>
    );
}

/** Props of {@link StudioPublishPopover}. */
export type StudioPublishPopoverProps = {
    /** Where the page stands, what changed, the words the popover shows, and the actions. */
    readonly value: StudioPublishValue;
    /** Whether the popover is open. */
    readonly open: boolean;
    /** Opens or closes it. */
    readonly onOpenChange: (open: boolean) => void;
} & SliceEditPopoverAnchor;

/**
 * Renders the Publish… popover over the design system's shared
 * {@link SliceEditPopover} — see the module docs.
 *
 * @param props - The publish state/actions, open control, and trigger or anchor
 * @returns The trigger or anchor, and the popover while open
 */
export const StudioPublishPopover = memo(function StudioPublishPopover(props: StudioPublishPopoverProps) {
    const { value, open, onOpenChange } = props;
    const hangs: SliceEditPopoverAnchor = props.trigger !== undefined ? { trigger: props.trigger } : { anchor: props.anchor };
    const styles = useSlotStyles("studioPublish");
    const edit = useSlotStyles("sliceEdit");
    const m = useStudioMessages();
    const words = useFormatters();
    const [phase, setPhase] = useState<Phase>({ kind: "idle" });
    const [wasOpen, setWasOpen] = useState(open);
    if (open !== wasOpen) {
        setWasOpen(open);
        if (open) setPhase({ kind: "idle" });
    }
    const latest = useRef(value);
    const onOpenChangeRef = useRef(onOpenChange);
    useLayoutEffect(() => {
        latest.current = value;
        onOpenChangeRef.current = onOpenChange;
    }, [value, onOpenChange]);
    const busyRef = useRef(false);
    const genRef = useRef(0);
    useEffect(() => {
        genRef.current += 1;
        busyRef.current = false;
        return () => {
            genRef.current += 1;
            busyRef.current = false;
        };
    }, [open]);

    const summary = value.summary;
    const standing = summary.standing.type;
    const live = summary.live.type === "some" ? summary.live.value : undefined;
    const liveVersion = live === undefined ? "" : m.version({ version: words.number(live) });
    const nextVersion = m.version({ version: words.number(live === undefined ? 1n : live + 1n) });
    const busy = phase.kind === "applying" || phase.kind === "publishing";

    const publish = useCallback(async (fromApply = false) => {
        if (!fromApply && busyRef.current) return;
        busyRef.current = true;
        const gen = genRef.current;
        setPhase({ kind: "publishing" });
        let reason: string | undefined;
        try {
            // Defer invoking the East async callback off the click/effect stack.
            await Promise.resolve();
            if (genRef.current !== gen) return;
            const refused = await latest.current.onPublish();
            reason = refused.type === "some" ? refused.value : undefined;
        } catch (err) {
            reason = err instanceof Error ? err.message : String(err);
        }
        if (genRef.current !== gen) return;
        busyRef.current = false;
        if (reason === undefined) {
            setPhase({ kind: "idle" });
            onOpenChangeRef.current(false);
        } else {
            setPhase({ kind: "refused", reason });
        }
    }, []);

    const ask = (then: "save" | "publish") => {
        if (busyRef.current) return;
        busyRef.current = true;
        const gen = genRef.current;
        const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
        setPhase({ kind: "applying", id, publish: then === "publish" });
        const onApply = value.onApply;
        queueMicrotask(() => {
            if (genRef.current !== gen) return;
            try {
                onApply(id);
            } catch (err) {
                if (genRef.current !== gen) return;
                busyRef.current = false;
                setPhase({ kind: "refused", reason: err instanceof Error ? err.message : String(err) });
            }
        });
    };

    const answer = value.apply;
    useEffect(() => {
        if (phase.kind !== "applying") return;
        if (answer.type === "applied" && stringEqual(answer.value, phase.id)) {
            if (phase.publish) {
                void publish(true);
            } else {
                busyRef.current = false;
                setPhase({ kind: "idle" });
            }
        } else if (answer.type === "refused" && stringEqual(answer.value.id, phase.id)) {
            busyRef.current = false;
            setPhase({ kind: "refused", reason: answer.value.reason });
        }
    }, [answer, phase, publish]);

    const changes = summary.changes;
    const count = changes.length;
    const head = standing === "ready" ? m.readyToPublish() : standing === "current" ? m.upToDate() : m.templateNotPublished();
    const listHead = live === undefined ? m.changesFirst({ n: count, count: words.number(count) })
        : count === 0 ? m.noChangesSince({ version: liveVersion })
            : m.changesSince({ n: count, count: words.number(count), version: liveVersion });
    const listed = standing !== "template" && count > 0;

    return (
        <SliceEditPopover
            {...hangs}
            open={open}
            onOpenChange={(next) => { if (next || (!busy && !busyRef.current)) onOpenChange(next); }}
            size="lg"
            label={<>{m.publish()} · <Box as="span" css={edit.clauseField}>{value.title}</Box></>}
            footLeft={summary.unsaved ? (
                <chakra.button type="button" css={edit.footLink} data-publish-save="" disabled={busy} onClick={() => ask("save")}>
                    {m.saveAsDraft()}
                </chakra.button>
            ) : undefined}
            footActions={
                <>
                    <ChakraButton type="button" variant="outline" size="xs" disabled={busy} onClick={() => onOpenChange(false)}>
                        {m.cancel()}
                    </ChakraButton>
                    <ChakraButton type="button" variant="solid" colorPalette="brand" size="xs" data-publish-publish=""
                        disabled={standing !== "ready" || busy}
                        loading={(phase.kind === "applying" && phase.publish) || phase.kind === "publishing"}
                        onClick={() => { if (summary.unsaved) ask("publish"); else void publish(); }}>
                        {m.publishTo({ version: standing === "template" ? undefined : nextVersion })}
                    </ChakraButton>
                </>
            }
        >
            <Box css={styles.popover} data-studio-publish-popover="">
                <Box css={styles.state}>
                    <Box as="span" css={styles.stateTitle} data-publish-head="">{head}</Box>
                    <Box as="span" css={styles.stateSub} data-publish-versions="">
                        {value.title} ·{" "}
                        {standing === "template" ? m.templateKind()
                            : standing === "current" ? `${liveVersion} ${m.liveVersion()}`
                                : live === undefined ? <Box as="span" css={styles.stateVersion}>{nextVersion}</Box>
                                    : <>{liveVersion} → <Box as="span" css={styles.stateVersion}>{nextVersion}</Box></>}
                    </Box>
                </Box>
                {standing !== "template" && <Box as="span" css={styles.count} data-publish-count="">{listHead}</Box>}
                {listed && (
                    <Box as="ul" css={styles.list} aria-label={listHead} data-publish-changes="">
                        {changes.map((row, i) => {
                            const kind = row.change.type;
                            return (
                                <Box as="li" key={changeKey(row, i)} css={styles.change} data-publish-change={kind}>
                                    <Box as="span" css={styles.sign} data-sign={kind} aria-hidden>
                                        <FontAwesomeIcon icon={kind === "added" ? faPlus : kind === "removed" ? faMinus : faPlusMinus} />
                                    </Box>
                                    <Box css={styles.changeText}>
                                        <Box as="span" css={styles.changeLine}>
                                            {m.changeVerb({ change: kind })}{" "}
                                            <Box as="strong" css={styles.changeName}>{changeName(row, m)}</Box>
                                        </Box>
                                        <Box as="span" css={styles.changeDetail}>{row.change.value.detail}</Box>
                                    </Box>
                                </Box>
                            );
                        })}
                    </Box>
                )}
                <NoAnswerYet waiting={busy} text={m.writeNoAnswer()} />
                {phase.kind === "refused" && (
                    <Box as="span" role="alert" css={styles.refusal} data-publish-refused="">{phase.reason}</Box>
                )}
            </Box>
        </SliceEditPopover>
    );
});

/** Props of {@link StudioPreview}. */
export interface StudioPreviewProps {
    /** The page's project, title, publish state/actions (for Publish… in the toolbar), and onExit. */
    readonly value: StudioPublishValue;
    /** The page as it will publish. */
    readonly page: ReactNode;
    /** Structural storage key for the preview's BuilderFrame. */
    readonly storageKey: string;
    /** Lead toolbar items (e.g. Back to library, page status, View · Edit). */
    readonly lead?: ReadonlyArray<ToolbarItem | false | null | undefined>;
    /** Page actions (More) when inside a library frame. */
    readonly actions?: LibraryActions | undefined;
    /** In a phone's frame: its tiles for the wireframes, and its width. */
    readonly phone?: StudioPublishPhone | undefined;
}

/**
 * Renders the in-place preview inside the shared light {@link BuilderFrame} —
 * see the module docs.
 *
 * @param props - The page, publish payload, frame lead/actions, and phone info
 * @returns The preview frame
 */
export const StudioPreview = memo(function StudioPreview({ value, page, storageKey, lead = [], actions, phone }: StudioPreviewProps) {
    const styles = useSlotStyles("studioPublish");
    const seg = useSlotStyles("seg");
    const ps = useSlotStyles("studioPhone");
    const m = useStudioMessages();
    const words = useFormatters();
    const [device, setDevice] = useState<Device>("desktop");
    const [phoneDevice, setPhoneDevice] = useState<Device>("mobile");
    const [publishOpen, setPublishOpen] = useState(false);

    const exit = value.onExit.type === "some" ? value.onExit.value : undefined;
    const summary = value.summary;
    const standing = summary.standing.type;
    const live = summary.live.type === "some" ? summary.live.value : undefined;
    const liveVersion = live === undefined ? "" : m.version({ version: words.number(live) });
    const nextVersion = m.version({ version: words.number(live === undefined ? 1n : live + 1n) });

    const width = DEVICES.find((d) => d.device === device)!.width;
    const roomRef = useRef<HTMLDivElement | null>(null);
    const room = useContainerWidth(roomRef);
    // Desktop is the panel's own width, unscaled, as the published View and the
    // editor's canvas lay the page out; Tablet and Mobile lay it out at their
    // fixed widths (1024 / 390 px), centred, scaled down in a narrower panel.
    const full = device === "desktop";
    const scale = !full && room > 0 && room < width ? room / width : 1;

    const onExit = useCallback(() => {
        if (exit !== undefined) queueMicrotask(() => exit());
    }, [exit]);

    if (phone !== undefined) {
        const versions = standing === "template" ? `${value.title} · ${m.templateKind()}`
            : standing === "current" ? `${value.title} · ${liveVersion} ${m.liveVersion()}`
                : live === undefined ? `${value.title} · ${nextVersion}` : `${value.title} · ${liveVersion} → ${nextVersion}`;
        const pixels = DEVICES.find((d) => d.device === phoneDevice)!.width;
        const phoneToolbar: ToolbarItem[] = [{
            key: "studio.preview.phone",
            forms: [null],
            phone: {
                grow: true,
                form: (
                    <Box css={ps.previewHead}>
                        <chakra.button type="button" css={ps.previewBack} aria-label={m.phoneBack()} disabled={exit === undefined} data-publish-exit="" onClick={onExit}>
                            <FontAwesomeIcon icon={faArrowLeft} />
                        </chakra.button>
                        <Box as="span" css={ps.previewTitle}>{m.preview()}</Box>
                        <Box as="span" css={ps.previewSub} data-publish-versions="">{versions}</Box>
                        <StudioPublishPopover value={value} open={publishOpen} onOpenChange={setPublishOpen} trigger={
                            <chakra.button type="button" css={ps.target} data-studio-open-publish="">
                                <Box as="span" css={ps.box}>{m.publish()}</Box>
                            </chakra.button>
                        } />
                    </Box>
                ),
            },
        }];
        return (
            <Box css={ps.preview} data-studio-preview-panel="" data-publish-phone="">
                <BuilderFrame storageKey={`${storageKey}.preview.frame`} label={m.previewFrame()} toolbar={phoneToolbar}>
                    <Box css={ps.previewBody} data-tab="page">
                        <Box css={ps.devices} role="group" aria-label={m.devices()} data-publish-devices="">
                            {(["mobile", "tablet", "desktop"] as const).map((d) => (
                                <chakra.button key={d} type="button" css={ps.device} data-state={phoneDevice === d ? "on" : "off"} aria-pressed={phoneDevice === d}
                                    data-publish-device={d} onClick={() => setPhoneDevice(d)}>{m.device({ device: d })}</chakra.button>
                            ))}
                        </Box>
                        <Box css={ps.pageHead}>
                            <Box as="span" css={ps.pageEyebrow}>{value.project}</Box>
                            <Box as="h2" css={ps.pageTitle}>{value.title}</Box>
                        </Box>
                        <Box css={ps.pageBody} data-publish-frame={phoneDevice}>
                            {phoneDevice === "mobile" ? page : <>
                                <Box css={ps.wireCaption}>{m.phoneWireCaption({ device: m.device({ device: phoneDevice }), px: words.number(pixels) })}</Box>
                                <PhoneWire tiles={phone.tiles} width={phone.width} device={pixels} />
                            </>}
                        </Box>
                    </Box>
                </BuilderFrame>
            </Box>
        );
    }

    const devicesSeg = (iconsOnly: boolean) => (
        <Box css={seg.root} role="group" aria-label={m.devices()} data-publish-devices="">
            {DEVICES.map(({ device: d, icon }) => {
                const pressed = device === d;
                const label = m.device({ device: d });
                return (
                    <chakra.button key={d} type="button" css={seg.item} data-state={pressed ? "on" : "off"} aria-pressed={pressed}
                        data-publish-device={d} {...(iconsOnly ? { "aria-label": label, title: label } : {})} onClick={() => setDevice(d)}>
                        <FontAwesomeIcon icon={icon} aria-hidden {...(iconsOnly ? {} : { "data-seg-icon": "" })} />
                        {!iconsOnly && <span>{label}</span>}
                    </chakra.button>
                );
            })}
        </Box>
    );

    const toolbar: ReadonlyArray<ToolbarItem | false | null | undefined> = [
        ...lead,
        {
            key: "preview-devices", side: "end", rank: RANK_PREVIEW_DEVICES, version: device,
            forms: [devicesSeg(false), devicesSeg(true)],
        },
        {
            key: "preview-exit", side: "end",
            forms: [
                <ChakraButton type="button" variant="outline" size="sm" disabled={exit === undefined} data-publish-exit="" onClick={onExit}>
                    {m.exitPreview()}
                </ChakraButton>,
            ],
        },
        {
            key: "preview-publish", side: "end", held: publishOpen,
            forms: [
                <StudioPublishPopover value={value} open={publishOpen} onOpenChange={setPublishOpen} trigger={
                    <ChakraButton type="button" variant="outline" size="sm" data-studio-open-publish="">
                        {m.publishItem()}
                    </ChakraButton>
                } />,
            ],
        },
        actions !== undefined && {
            key: "preview-more", side: "end" as const, held: actions.open,
            forms: [actions.hang(<ChipMenu label={m.more()} icon={faEllipsis} data="data-studio-more" onSelect={actions.onSelect}>{actions.items}</ChipMenu>)],
        },
    ];

    return (
        <BuilderFrame storageKey={`${storageKey}.preview.frame`} label={m.previewFrame()} toolbar={toolbar}>
            <Box css={styles.main} data-studio-preview-panel="" data-publish-main="">
                <Box ref={roomRef} css={styles.room} data-publish-room="">
                    <Box css={styles.frame} style={full ? { width: "100%" } : { width: `${width}px`, ...(scale === 1 ? {} : { zoom: scale }) }} data-publish-frame={device}>
                        <Box css={styles.head}>
                            <Box as="span" css={styles.eyebrow}>{value.project}</Box>
                            <Box as="h2" css={styles.title}>{value.title}</Box>
                        </Box>
                        {page}
                    </Box>
                </Box>
            </Box>
        </BuilderFrame>
    );
});
