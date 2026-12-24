/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What stands over the panels (#2094, #2095): the selection's links, in the
 * channels between open neighbours; the line a drag draws to the pointer; and
 * the bar on the card selected, or on its own bar under an open resource, with
 * what can be done to it.
 *
 * It reads where the panels rest and how far they have scrolled itself
 * (`panel-places.ts`), so a scroll draws this again and nothing else.
 *
 * @packageDocumentation
 */

import {
    createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode, type RefObject,
} from "react";
import { Box, chakra } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowsSplitUpAndLeft, faLinkSlash, faRotateLeft, faScissors, faXmark, type IconDefinition } from "@fortawesome/free-solid-svg-icons";
import { StringType, equalFor } from "@elaraai/east";
import { takeKey, useDragEventChip } from "@elaraai/east-ui-components";
import { useRefusedDrag, useSlotStyles } from "@elaraai/east-ui-components/internal";
import { LinksLayer, type LinkGripProps, type LinkRibbon } from "../shared/links/layer.js";
import { MoveGhost } from "../shared/schedule/move-ghost.js";
import { remainderOf } from "./actions.js";
import { DividePopover, SplitPopover } from "./divide.js";
import { bookingCode } from "./inspector-model.js";
import { compareFloat } from "./model.js";
import { a, one } from "./nouns.js";
import { cardRect, layoutPanelLinks, moveRect, panelLinks, pointerLine, sameLink, type LinkedPanel, type PanelLink, type PanelPlace, type PanelRect } from "./panel-links.js";
import type { PanelPlaces } from "./panel-places.js";
import { quantityText, type KindBoard, type PanelsBoard } from "./panels-board.js";
import { panelGripCoord } from "./panels-drag.js";
import { landsOn } from "./stock.js";
import { LABEL_W, ROW_H } from "./timeline-layout.js";

const sameKey = equalFor(StringType);

/** The links' layer's top in the board: each panel's own row, then its head. */
const TOP = 92;

/** Props of {@link PanelsOver}. */
export interface PanelsOverProps {
    readonly board: PanelsBoard;
    /** Every panel's rows as its links meet them, once it is placed; a folded one's none. */
    readonly panels: readonly ((place: PanelPlace) => LinkedPanel) [];
    readonly slots: readonly string[];
    readonly open: readonly string[];
    readonly places: PanelPlaces;
    readonly root: RefObject<HTMLElement | null>;
}

/** The links, and what stands over them (see the module docs). */
export function PanelsOver({ board, panels, slots, open, places, root }: PanelsOverProps) {
    const at = useSyncExternalStore(places.subscribe, places.get, places.get), { styles, drag, link: chosen, editable } = board, { grip } = drag;
    const placed = slots.map((slot, i) => { const place = at.get(slot); return place === undefined || !open.includes(slot) ? undefined : panels[i]!(place); });
    const links = useMemo(() => panelLinks(board), [board]), [lit, setLit] = useState<number>();
    const selected = links.find(link => sameLink(link, chosen))?.id, resting = grip === undefined;
    const { ribbons, trunks, clip, width } = layoutPanelLinks(links, placed, { board, selected: resting ? selected : undefined, lit, words: quantityText });
    const height = Math.max(0, ...placed.map(panel => panel === undefined ? 0 : panel.place.under + panel.place.height));
    const byId = new Map(links.map(link => [link.id, link] as const));
    // Each link in words, once a render of the board: a grip reads them as the pointer moves.
    const names = useMemo(() => new Map(links.map(link => {
        const kind = board.kindOf(link.kind)!, booking = kind.plan.bookings.get(link.booking)!, code = booking.request.type === "none" ? `the ${one(kind.value.labels.reservation)}` : bookingCode(kind.context, booking, kind.value.labels);
        const amount = link.quantity === undefined ? undefined : quantityText(link.quantity, kind.context.unit);
        return [link.id, { code, says: amount === undefined ? code : `${code}, ${amount}`, ghost: amount === undefined ? code : `${code} · ${amount}` }] as const;
    })), [links, board]), nameOf = (link: PanelLink) => names.get(link.id)!;
    const linkOf = (ribbon: LinkRibbon) => byId.get(ribbon.id)!;
    useLitEnds(root, lit === undefined ? undefined : byId.get(lit));
    const free = (link: PanelLink) => { const { commands } = board.kindOf(link.kind)!; return editable && commands.canEdit(link.booking) && commands.bookingLocked(link.booking) === undefined; };
    // While a run's links show (#1409) they pass under the cards they cross, never over their words; a drag brings them back up.
    const under = resting && links.some(link => link.run === true);
    // The link a drag moves is drawn faded where it was, its new line running to the pointer.
    const moved = grip?.type === "link" ? links.find(link => sameLink(link, grip))?.id : undefined;
    const scope: GripScope = { board, linkOf, ghost: link => nameOf(link).ghost, free };
    return <>
        {ribbons.length > 0 && <GripContext.Provider value={scope}>
            <Box css={styles.links} data-allocation-links="" data-under={under ? "" : undefined} style={{ height }}>
                <LinksLayer ribbons={ribbons} trunks={trunks} width={width} height={height} clip={clip} halo={false} lights={resting} onLit={id => setLit(id ?? undefined)}
                    selected={resting ? selected : undefined} preview={moved === undefined ? undefined : { was: moved, line: undefined }}
                    onUnlink={resting && chosen !== undefined && selected !== undefined && free(byId.get(selected)!) ? id => { const link = byId.get(id); if (link !== undefined) board.kindOf(link.kind)?.commands.unlink(link.booking, link.resource); } : undefined}
                    unlinkLabel={ribbon => `Unlink ${nameOf(linkOf(ribbon)).code} · Delete`} grip={drag.enabled ? LinkGrip : undefined}
                    hit={ribbon => {
                        const link = linkOf(ribbon), { says } = nameOf(link);
                        return { "data-allocation-link": `${link.booking}|${link.resource}`, "data-allocation-link-kind": link.kind, "aria-label": `${link.id === selected ? "Selected link" : "Link"} of ${says}`, children: <title>{`Link of ${says} · click to select`}</title>, onClick: () => board.selectLink(link) };
                    }}
                    caption={ribbon => {
                        const link = linkOf(ribbon), { says } = nameOf(link);
                        return { role: "button", "aria-label": `${link.id === selected ? "Selected link" : "Link"} of ${says}`, "data-allocation-caption": `${link.booking}|${link.resource}`,
                            title: free(link) ? (link.id === selected ? "Selected · × or Delete removes the link" : `Click to select the link, then Delete · drag onto ${a(board.kindOf(link.kind)!.value.labels.resource)} row to move it`) : `Link of ${says}`, onClick: () => board.selectLink(link) };
                    }} />
            </Box>
        </GripContext.Provider>}
        {grip !== undefined && (grip.type === "link" || grip.type === "port") && <DragLine board={board} placed={placed} booking={grip} root={root} height={height} />}
        {resting && <SelectedBars board={board} placed={placed} />}
    </>;
}

/**
 * Rings what a link under the pointer joins (A67): its booking's card, and what its resource holds. Marked where they are
 * drawn, so neither is drawn again for the pointer.
 */
function useLitEnds(root: RefObject<HTMLElement | null>, link: PanelLink | undefined): void {
    useLayoutEffect(() => {
        const box = root.current;
        if (box === null || link === undefined) return undefined;
        const card = [...box.querySelectorAll("[data-allocation-card]")].filter(el => sameKey(el.getAttribute("data-allocation-card") ?? "", link.booking) && sameKey(el.getAttribute("data-allocation-kind") ?? "", link.kind));
        const load = [...box.querySelectorAll("[data-allocation-resource]")].flatMap(el => sameKey(el.getAttribute("data-allocation-resource") ?? "", link.resource) ? [...el.querySelectorAll("[data-allocation-load]")] : []);
        const ends = [...card, ...load];
        for (const el of ends) el.setAttribute("data-link-lit", "");
        return () => { for (const el of ends) el.removeAttribute("data-link-lit"); };
    }, [root, link]);
}

/** What a link's grip reads of the board. */
interface GripScope { readonly board: PanelsBoard; readonly linkOf: (ribbon: LinkRibbon) => PanelLink | undefined; readonly ghost: (link: PanelLink) => string; readonly free: (link: PanelLink) => boolean }
const GripContext = createContext<GripScope | null>(null);

/**
 * A link's grip (A69): its line, or its caption, picks the link's allocation up as the board's drag of it. One component the
 * layer keeps, so a drag it starts outlives the links the drag draws. With a caption, the caption is its one control.
 */
function LinkGrip({ ribbon, part, render }: LinkGripProps) {
    const scope = useContext(GripContext), link = scope?.linkOf(ribbon), kind = link?.kind, booking = link?.booking, resource = link?.resource;
    const free = link !== undefined && scope!.free(link), surface = scope?.board.drag.surface ?? "";
    const grip = useMemo(() => kind === undefined || booking === undefined || resource === undefined ? undefined : { type: "link" as const, kind, booking, resource }, [kind, booking, resource]);
    const at = useMemo(() => free && grip !== undefined ? panelGripCoord(surface, grip) : null, [free, grip, surface]), label = link === undefined ? "" : scope!.ghost(link), styles = scope?.board.styles;
    const ghost = useMemo(() => styles === undefined ? null : <MoveGhost styles={styles} label={label} />, [styles, label]), handle = useDragEventChip(at, ghost, false, label);
    // A locked booking's link goes nowhere: a drag of it says why at the booking's card.
    const cardOf = useCallback((pressed: Element) => [...(pressed.closest("[data-allocation-panels]")?.querySelectorAll("[data-allocation-card]") ?? [])]
        .find(card => sameKey(card.getAttribute("data-allocation-card") ?? "", booking ?? "") && sameKey(card.getAttribute("data-allocation-kind") ?? "", kind ?? "")) ?? null, [booking, kind]);
    const refused = useRefusedDrag(scope?.board.drag.enabled === true && kind !== undefined && booking !== undefined ? scope.board.kindOf(kind)?.commands.bookingLocked(booking) : undefined, cardOf);
    if (scope === null || handle === undefined || grip === undefined || link === undefined) return <>{render({ ...refused })}</>;
    const { ref, onPointerDown, onKeyDown, ...control } = handle, { drag } = scope.board;
    const pointer = { ref, "data-scope": "allocation", "data-allocation-grip": "", onPointerDown: (event: ReactPointerEvent<SVGElement>) => { drag.arm(grip); onPointerDown?.(event); } };
    if (part === "line" && ribbon.label !== undefined) return <>{render(pointer)}</>;
    return <>{render({ ...pointer, ...control, onKeyDown: event => {
        if (event.key === "Enter") { takeKey(event); scope.board.selectLink(link); return; }
        if (event.key === " ") drag.arm(grip);
        onKeyDown?.(event);
    } })}</>;
}

const NO_RIBBONS: readonly LinkRibbon[] = [], NO_CLIP = { left: 0, width: 0 }, NO_HIT = () => ({});

/** The line from the card a drag is of to the pointer (A69): the only part drawn again as the pointer moves. */
function DragLine({ board, placed, booking, root, height }: { readonly board: PanelsBoard; readonly placed: readonly (LinkedPanel | undefined)[]; readonly booking: { readonly kind: string; readonly booking: string }; readonly root: RefObject<HTMLElement | null>; readonly height: number }) {
    const [at, setAt] = useState<{ readonly x: number; readonly y: number }>();
    useEffect(() => {
        const move = (event: PointerEvent) => {
            const box = root.current;
            // A pointer whose buttons are up carries no drag: the keyboard's has none to follow.
            if (box === null || event.buttons === 0) return;
            const r = box.getBoundingClientRect();
            setAt({ x: event.clientX - r.left, y: event.clientY - r.top - TOP });
        };
        document.addEventListener("pointermove", move, { passive: true });
        return () => document.removeEventListener("pointermove", move);
    }, [root]);
    const panel = placed.find(p => p?.type === "lanes" && sameKey(p.kind, booking.kind)), card = panel?.type === "lanes" ? cardRect(panel, booking.booking) : undefined;
    const line = at === undefined || card === undefined ? undefined : pointerLine(card, at, height);
    if (line === undefined) return null;
    const width = placed.reduce((most, p) => p === undefined ? most : Math.max(most, p.place.left + p.place.width), 0);
    return <Box css={board.styles.linkLines} data-allocation-link-lines="" style={{ height }}>
        <LinksLayer ribbons={NO_RIBBONS} width={width} height={height} clip={NO_CLIP} hit={NO_HIT} preview={{ was: undefined, line }} />
    </Box>;
}

/** The bars on what is selected: the card's own, and one on each of its landings under an open resource. */
function SelectedBars({ board, placed }: { readonly board: PanelsBoard; readonly placed: readonly (LinkedPanel | undefined)[] }) {
    const cardBox = useRef<HTMLDivElement>(null), hangFrom = useCallback(() => cardBox.current?.getBoundingClientRect() ?? null, []);
    const { selection, styles } = board, kind = selection?.type === "booking" ? board.kindOf(selection.kind) : undefined, id = selection?.type === "booking" ? selection.id : undefined;
    const booking = id === undefined ? undefined : kind?.plan.bookings.get(id);
    if (kind === undefined || id === undefined || booking === undefined || !kind.commands.canEdit(id) || kind.commands.bookingLocked(id) !== undefined) return null;
    const lanes = placed.find(p => p?.type === "lanes" && sameKey(p.kind, kind.slot)), holds = placed.find(p => p?.type === "holds" && sameKey(p.slot, kind.holder));
    const card = lanes?.type === "lanes" ? cardRect(lanes, id) : undefined, boxes: ReactNode[] = [];
    // A card whose own row is out of the view has its bar out of it too.
    const seen = (box: PanelRect, { under, height }: PanelPlace) => box.top + ROW_H / 2 > under && box.top + Math.min(box.height, ROW_H) / 2 < under + height;
    // One with no room over it, under its panel's head, has its bar under it.
    const below = (box: PanelRect, { under }: PanelPlace) => box.top - under < 30;
    const place = (box: PanelRect) => ({ left: box.left, top: TOP + box.top, width: box.width, height: box.height });
    if (card !== undefined && seen(card, lanes!.place)) boxes.push(<Box key="card" ref={cardBox} style={place(card)}><CardBar board={board} kind={kind} id={id} below={below(card, lanes!.place)} hangFrom={hangFrom} /></Box>);
    if (holds?.type === "holds") for (const resource of booking.allocations.keys()) {
        const own = moveRect(holds, { kind: kind.slot, booking: id, resource }, landsOn(booking, resource), kind.flow);
        if (own === undefined || !seen(own, holds.place)) continue;
        const left = Math.max(own.left, holds.place.left + LABEL_W), right = Math.min(own.left + own.width, holds.place.left + holds.place.width);
        if (right - left < 20) continue;
        boxes.push(<Box key={resource} style={place({ left, top: own.top + 8, width: right - left, height: 20 })}><PartBar board={board} kind={kind} id={id} resource={resource} below={below(own, holds.place)} /></Box>);
    }
    return boxes.length === 0 ? null : <Box css={styles.overLinks} data-allocation-over="">{boxes}</Box>;
}

/** One of a bar's buttons: what it does, on a pointer that would otherwise start a drag of what is under it. */
function BarButton({ icon, says, onClick, danger, ...rest }: { readonly icon: IconDefinition; readonly says: string; readonly onClick?: () => void; readonly danger?: boolean | undefined }) {
    const bar = useSlotStyles("iconBar");
    return <chakra.button type="button" {...rest} css={bar.action} aria-label={says} title={says} data-danger={danger === true ? "" : undefined} onPointerDown={event => event.stopPropagation()}
        {...(onClick === undefined ? {} : { onClick })}><FontAwesomeIcon icon={icon} aria-hidden="true" /></chakra.button>;
}

/** The bar on the card selected (§5.9): Unlink, Divide…, Revert, and back to its requests. */
export function CardBar({ board, kind, id, below, hangFrom }: { readonly board: PanelsBoard; readonly kind: KindBoard; readonly id: string; readonly below: boolean; /** Where the card is: what `Divide…` hangs under. */ readonly hangFrom: () => DOMRect | null }) {
    const bar = useSlotStyles("iconBar"), { commands, value: { labels } } = kind, booking = kind.plan.bookings.get(id)!, code = bookingCode(kind.context, booking, labels);
    const was = kind.held.bookings.get(id), draft = was === undefined || !kind.domain.sameBooking(was, booking), bins = booking.end.type === "some" ? Math.ceil((booking.end.value.getTime() - booking.at.getTime()) / kind.bin) : 1;
    const divide: ReactElement = <BarButton icon={faScissors} says={`Divide ${code}…`} />;
    return <Box css={bar.root} data-below={below ? "" : undefined} role="group" aria-label={`This ${one(labels.booking)}`} data-allocation-card-bar="">
        {booking.allocations.size > 0 && !kind.across && <BarButton icon={faLinkSlash} says={`Unlink ${code}`} onClick={() => commands.unlink(id)} />}
        {bins > 1 && booking.request.type === "some" && <DividePopover board={board} kind={kind} id={id} trigger={divide} hangFrom={hangFrom} />}
        {draft && was !== undefined && <BarButton icon={faRotateLeft} says={`Revert ${code}`} onClick={() => commands.revert(id)} />}
        <BarButton icon={faXmark} danger says={booking.request.type === "some" ? `Back to ${labels.request.other}` : `Remove the ${one(labels.reservation)}`} onClick={() => commands.remove(id)} />
    </Box>;
}

/** The bar on the booking selected's own bar under an open resource (§5.9): Unlink, and Split… while all of it is allocated. */
function PartBar({ board, kind, id, resource, below }: { readonly board: PanelsBoard; readonly kind: KindBoard; readonly id: string; readonly resource: string; readonly below: boolean }) {
    const bar = useSlotStyles("iconBar"), booking = kind.plan.bookings.get(id)!, part = booking.allocations.get(resource) ?? 0, name = board.holderOf(kind.holder)?.byKey.get(resource)?.label ?? resource;
    const splits = compareFloat(remainderOf(booking), 0) === 0 && compareFloat(part, 1) > 0;
    return <Box css={bar.root} data-below={below ? "" : undefined} role="group" aria-label="This allocation" data-allocation-part-bar={resource}>
        <BarButton icon={faLinkSlash} says={`Unlink from ${name}`} onClick={() => kind.commands.unlink(id, resource)} />
        {splits && <SplitPopover board={board} kind={kind} id={id} from={resource} trigger={<BarButton icon={faArrowsSplitUpAndLeft} says={`Split what is on ${name}…`} />} />}
    </Box>;
}

/** Fades the links in once a panel that opened or folded has all but come to rest. */
export function useSlide(root: RefObject<HTMLElement | null>, open: readonly string[]): void {
    const was = useRef<{ readonly open: string; readonly left: ReadonlyMap<string, number> } | undefined>(undefined), key = open.join("\u0000");
    useLayoutEffect(() => {
        const box = root.current;
        if (box === null) return;
        const panels = [...box.querySelectorAll<HTMLElement>(":scope > [data-allocation-panel-box]")], left = new Map(panels.map(el => [el.dataset.allocationPanelBox!, el.offsetLeft] as const));
        const before = was.current;
        was.current = { open: key, left };
        if (before === undefined || before.open === key || typeof box.animate !== "function") return;
        if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const timing = { duration: 280, easing: "cubic-bezier(0.2, 0, 0, 1)" }, opened = new Set(before.open.split("\u0000"));
        for (const el of panels) {
            const slot = el.dataset.allocationPanelBox!, moved = (before.left.get(slot) ?? el.offsetLeft) - el.offsetLeft;
            if (moved !== 0) el.animate([{ transform: `translateX(${moved}px)` }, { transform: "none" }], timing);
            if (opened.has(slot) !== open.includes(slot)) el.animate([{ opacity: 0 }, { opacity: 1 }], timing);
        }
        for (const el of box.querySelectorAll<HTMLElement>(":scope > [data-allocation-links], :scope > [data-allocation-channel], :scope > [data-allocation-over]")) {
            el.animate([{ opacity: 0 }, { opacity: 0, offset: 0.6 }, { opacity: 1 }], timing);
        }
    });
}
