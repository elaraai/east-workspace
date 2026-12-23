/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The narrow layout (`Allocation Spec.md` §9.12, A78, #1333): below 480px of
 * main, the Timeline is a card per resource the narrowing shows — its load
 * line, its bookings today with Unlink, Move, `Split…` and Back to Requests, and
 * `Book a request…` — and the Table a card per row in its time bands, with
 * `Book…`, `Reserve…`, `Allocate…`, a whole booking's `Split…`, `Unlink` and `Back
 * to Requests`, in the board's nouns. A choice is the Table's Chooser in its
 * anchored popover, asking the fit what its cell asks; Unlink and Back to
 * Requests act at once, each a
 * draft the history undoes, and Move takes a booking's allocation to another resource
 * (ruled 19 Oct). `Split…` is the Inspector's popover (`split.tsx`, #1362).
 * Every action is one of the board's commands. Nothing here registers a drag source, a drop
 * target or a handle; the cards' looks are the shared agenda part's, as the
 * Roster's and the Calendar's are. A day not read yet draws each resource's
 * card — its name and what is known of it without the day's read — or each
 * band's head and one placeholder card in it, its contents placeholders once
 * the reveal says so (#1398, CL2); a day whose read failed says so once, in
 * the first card in view (CL11). A booking a load wrote says which source it came
 * from (east-workspace#2079): after its words on its resource's card, under its
 * title on its own.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Box, Button, chakra } from "@chakra-ui/react";
import { variant, type SortedMap, type option } from "@elaraai/east";
import { LoadingFailedLine, PlaceholderShape, VirtualRows, formatDatePattern, useRowsTop } from "@elaraai/east-ui-components/internal";
import type { PeriodRead } from "../shared/loading.js";
import { SourceTag } from "../shared/source-tag.js";
import { GroupHeading, useGroupCollapse } from "../shared/schedule/group-heading.js";
import { editedKeysOf } from "../shared/schedule/kind-keys.js";
import { remainderOf, splitOf } from "./actions.js";
import { useBookingFocusTarget } from "./bin-focus.js";
import { requestChoices, type ChoiceWords } from "./choices.js";
import { bookingCode, matesOf, type InspectorWords, type Mate } from "./inspector-model.js";
import { NarrowedEmpty, type AllocationNarrowed } from "./narrowed.js";
import type { AllocationOptimised } from "./optimise.js";
import { SplitPopover } from "./split.js";
import { a, one, other, useNouns } from "./nouns.js";
import { ChoiceCell, ChooserPopover, openKey, type ChoiceScene, type Open } from "./table.js";
import { bandLine, narrowBands, ownsRow, rowStatus, tableBands, tableRows, type TableBand, type TableRow } from "./table-rows.js";
import type { TimelineFollow } from "./timeline.js";
import {
    allocationWords, compareFloat, focusOf, allocationsOf, type AllocationStyles, type AllocationValue, type Booking, type Day, type FitAsk, type Load, type ResourceLine, type Selection, type Slot,
} from "./model.js";

/** The cards' props: what a cell's Chooser reads, and the board's drafts, figures, selection and commands. */
export interface CardsProps extends ChoiceScene {
    value: AllocationValue;
    styles: AllocationStyles;
    /** The day as the record holds it: what a draft differs from. */
    held: Day | undefined;
    sameBooking: (a: Booking, b: Booking) => boolean;
    /** Whether a booking holds a conflict not yet chosen: it wears the warn ring. None by default. */
    conflicted?: ((id: string) => boolean) | undefined;
    /** Whether a booking's row breaks its form's bounds (#1585), stored or changed: it wears the warn ring too. None by default. */
    bounded?: ((id: string) => boolean) | undefined;
    loads: SortedMap<string, Load>;
    /** Each resource's line on the day (A19). */
    lines: ReadonlyMap<string, ResourceLine>;
    slots: readonly Slot[];
    /** Which layout the cards stand for. */
    layout: "timeline" | "table";
    /** The board's drag surface: the Table's bands keep their folds by it, the cards' with them. */
    surface: string;
    selection: Selection | undefined;
    /** An explicit inspection: what a card's head selects. */
    select: (next: Selection | undefined) => void;
    /** Selecting follows the selection (A12): its card scrolls into view. */
    follow: TimelineFollow;
    /** Whether the day takes edits: with none, the cards have no actions. */
    editable: boolean;
    /** The lanes the narrowing shows, by key; `none` for every one. */
    visibleLanes: option<Set<string>>;
    /** The sources a choice of the viewer's narrows, and its Clear filters, where nothing shows; `undefined` with no choice (#1621). */
    narrowed: AllocationNarrowed | undefined;
    /** Books a request onto a resource at the day's first free slot (A36), as a drop on its row does. */
    bookOnto: (request: string, resource: string) => void;
    /**
     * What the cards draw of the day's read (#1398): the day as read; a day not read yet — the day without its bookings handed
     * in as `plan`, each card's contents placeholders once the reveal says so; or one whose read failed — the failure said
     * once, in the first card in view.
     */
    read: PeriodRead;
    /** What the runs of the app's optimiser left on the day's bookings (#1409): each booking's operation, drawn on its card, and its provenance on hover. */
    optimised?: AllocationOptimised | undefined;
    /** Whether a run's highlight is on (#1409): a band's count flashes where the run changed its rows. */
    lit?: boolean | undefined;
}

/** The failure said once, in the first card in view (#1398, CL11): the day's words and its Retry. */
function ReadFailure({ read }: { read: Extract<PeriodRead, { state: "failed" }> }) {
    return <LoadingFailedLine message={read.message} retry={{ onRetry: read.retry }} />;
}

/**
 * The first card in view among a list's lines that `holds`, else the last one above it: where a failed day says so once
 * (#1398).
 *
 * @param count - The list's lines
 * @param holds - Whether a line is one that may say it
 * @param top - The line at the top of the view; `undefined` before the lines are placed
 * @returns The line's index; `undefined` with none that holds
 */
function firstInView(count: number, holds: (index: number) => boolean, top: number | undefined): number | undefined {
    const from = Math.max(0, top ?? 0);
    for (let i = from; i < count; i++) if (holds(i)) return i;
    for (let i = Math.min(from, count) - 1; i >= 0; i--) if (holds(i)) return i;
    return undefined;
}

/** Every resource's card may say a failed day's failure. */
const ANY_CARD = () => true;

/** What a card's Chooser has open: its row's cell (`Open`), or a resource card's `Book a request…`. */
type CardsOpen = Open | undefined;

/** The cards' words: a Chooser's and the inspector's, from the board's figures. */
interface CardWords { choice: ChoiceWords; inspector: InspectorWords }

/**
 * The narrow layout (see the module docs).
 *
 * @param props - See {@link CardsProps}
 * @returns A card per resource (the Timeline's), or per row (the Table's)
 */
export function AllocationCards(props: CardsProps) {
    const { value, context } = props;
    const nouns = useNouns();
    const unit = context.unit;
    const words = useMemo((): CardWords => {
        const board = allocationWords();
        const lane = (key: string) => value.lanes.find(l => l.key === key)?.label ?? key;
        return {
            choice: { quantity: v => board.quantity(v, unit), number: v => board.quantity(v, ""), lane, nouns },
            inspector: { nouns, quantity: v => board.quantity(v, unit), number: v => board.quantity(v, ""), lane, load: (fill, row) => board.load(fill, row, unit),
                key: id => editedKeysOf(value.booking.kind).drawnOfText(id) },
        };
    }, [value.lanes, value.booking.kind, unit, nouns]);
    return props.layout === "timeline" ? <ResourceCards props={props} words={words} /> : <RowCards props={props} words={words} />;
}

/** The Timeline's cards (A78): a card per resource the narrowing shows, in the resources' key order, as its rows are (A18). */
function ResourceCards({ props, words }: { props: CardsProps; words: CardWords }) {
    const { context, visibleResources, plan, styles } = props;
    const keys = useMemo(() => [...context.resources.keys()].filter(key => visibleResources.type === "none" || visibleResources.value.has(key)),
        [context.resources, visibleResources]);
    // Every booking's row, as the Table names it: what a booking's Move asks of.
    const rows = useMemo(() => new Map(tableRows(props.slots, plan).map(row => [row.key, row] as const)), [props.slots, plan]);
    const [open, setOpen] = useState<CardsOpen>();
    const getItemKey = useCallback((index: number) => keys[index]!, [keys]);
    // Selecting follows the selection (A12): the selected resource's card, or the card of the selected booking's resource.
    const focus = focusOf(props.selection, plan);
    const followed = focus === undefined ? -1 : keys.indexOf(focus);
    // The narrowing's empty state only under a choice of the viewer's that narrows the resources (#1398, CL13): a page's
    // scope that holds none leaves the cards empty, as a board with no resources does (#1621).
    const { narrowed } = props;
    if (keys.length === 0) return <Box css={styles.cards} data-allocation-cards="timeline">{narrowed?.resources === true && <NarrowedEmpty styles={styles} clear={narrowed.clear} />}</Box>;
    return <Box css={styles.cards} data-allocation-cards="timeline">
        <VirtualRows fillParent height={undefined} maxHeight={undefined} rootCss={styles.agenda} count={keys.length} getItemKey={getItemKey}
            estimateSize={() => 152} overscan={2} scrollToIndex={followed < 0 ? undefined : followed} scrollNonce={props.follow.nonce} scrollAlign="auto"
            renderRow={index => <Box css={styles.agendaItem}><ResourceCard props={props} words={words} resource={keys[index]!} rows={rows} open={open} setOpen={setOpen}
                index={index} count={keys.length} /></Box>} />
    </Box>;
}

/**
 * A resource's card: its name and its load line, one button that selects it; its bookings today; and `Book a request…`.
 * A day not read yet: its name and what its line knows without the day's read, a placeholder where its bookings go; a day
 * whose read failed, the failure in the first card in view (#1398).
 */
function ResourceCard({ props, words, resource, rows, open, setOpen, index, count }: {
    props: CardsProps; words: CardWords; resource: string; rows: ReadonlyMap<string, TableRow>; open: CardsOpen; setOpen: (open: CardsOpen) => void;
    /** Its place in the list: what keys its placeholder's width. */
    index: number;
    /** The cards in the list: the first in view of a failed day says so, which the card reads itself (CL9). */
    count: number;
}) {
    const { context, styles, plan, held, selection, read } = props;
    const failing = useRowsTop(top => read.state === "failed" && index === firstInView(count, ANY_CARD, top));
    const row = context.resources.get(resource)!;
    const line = props.lines.get(resource);
    const mates = matesOf(plan, held, resource, context, words.inspector);
    const selected = selection?.type === "resource" && selection.key === resource;
    return <Box css={styles.agendaCard} data-allocation-resource-card={resource} data-selected={selected ? "" : undefined} data-allocation-unread={read.state === "held" ? undefined : ""}>
        <chakra.button type="button" css={styles.agendaCardHead} aria-pressed={selected} onClick={() => props.select({ type: "resource", key: resource })}>
            <Box css={styles.agendaCardTitle}>{row.label}</Box>
            {line !== undefined && <Box css={styles.agendaLine} data-allocation-card-line="" data-tone={line.over ? "danger" : line.overlap || line.under ? "warning" : undefined}>{line.text}</Box>}
        </chakra.button>
        {/* A day not read yet: a placeholder where its bookings go, unseen until the frame's reveal says so; failed, its place kept, blank. */}
        {read.state !== "held" ? failing && read.state === "failed" ? <ReadFailure read={read} />
            : <Box css={styles.agendaLine} data-blank={read.state === "failed" ? "" : undefined}><PlaceholderShape kind="text" index={index} /></Box>
            : mates.length === 0 ? <Box css={styles.agendaLine}>no {other(props.value.labels.booking)} today</Box>
                : mates.map(mate => <ResourceBooking key={mate.id} props={props} words={words} resource={resource} mate={mate} row={rows.get(`booking:${mate.id}`)} open={open} setOpen={setOpen} />)}
        {props.editable && <Box css={styles.agendaActions}><BookOnto props={props} words={words} resource={resource} open={open} setOpen={setOpen} /></Box>}
    </Box>;
}

/**
 * A booking on a resource's card: its time, lane, code and what it puts there, one
 * button that selects it; then Unlink (its allocation there), Move (that allocation, to
 * another resource), `Split…` (what is left unallocated, or with nothing left
 * some of its allocation there, onto another resource) and Back to Requests — a
 * reservation's Move and Remove.
 */
function ResourceBooking({ props, words, resource, mate, row, open, setOpen }: {
    props: CardsProps; words: CardWords; resource: string; mate: Mate; row: TableRow | undefined; open: CardsOpen; setOpen: (open: CardsOpen) => void;
}) {
    const { plan, held, context, styles, commands } = props;
    const nouns = useNouns();
    const booking = plan.bookings.get(mate.id)!;
    const committed = held?.bookings.get(mate.id);
    const draft = committed === undefined || !props.sameBooking(committed, booking);
    const selected = props.selection?.type === "booking" && props.selection.id === mate.id;
    const reserved = booking.request.type === "none";
    const name = context.resources.get(resource)?.label ?? resource;
    // Its head takes the keyboard a pick in Search Records gives the booking (#1398).
    const given = useBookingFocusTarget<HTMLButtonElement>(mate.id);
    const move = row === undefined ? null : <ChoiceCell props={props} row={row} side="resource" part={resource} words={words.choice}
        open={open?.row === row.key && openKey(open.side, open.part) === openKey("resource", resource)} setOpen={setOpen}
        trigger={() => <Button size="xs" variant="outline" title={reserved ? `Move the ${one(nouns.reservation)} to another ${one(nouns.resource)}` : `Move the ${mate.quantity} on ${name} to another ${one(nouns.resource)}`}>Move</Button>} />;
    const split = reserved || splitOf(booking, resource) === undefined ? null : <SplitPopover id={mate.id} booking={booking} from={resource} context={context} plan={plan} commands={commands}
        fit={props.fit} words={words.inspector} shown={props.visibleResources} trigger={label => <Button size="xs" variant="outline" title={label} data-allocation-split-open="">Split…</Button>} />;
    // What a run of the optimiser did to the booking (#1409, R7, R17), while it is still the run's draft: its mark, and its provenance on hover.
    const op = draft ? props.optimised?.ops.get(mate.id) : undefined;
    const lockedReason = commands.bookingLocked(mate.id), says = commands.bookingSays(mate.id);
    return <Box css={styles.agendaBooking} data-allocation-card-booking={mate.id} data-draft={draft ? "" : undefined} data-locked={says !== undefined ? "" : undefined} data-conflict={props.conflicted?.(mate.id) === true ? "" : undefined}
        data-bounds={props.bounded?.(mate.id) === true ? "" : undefined} data-selected={selected ? "" : undefined} data-op={op?.op} data-fill={op === undefined ? undefined : "own"} title={says ?? op?.provenance}>
        <chakra.button ref={given} type="button" css={styles.agendaBookingHead} title={says ?? mate.tip} aria-pressed={selected} onClick={() => props.select({ type: "booking", id: mate.id })}>
            <span>{mate.time} · {mate.lane}</span><span>{mate.code}</span><span>{mate.quantity}</span>
            <SourceTag origin={commands.bookingOrigin(mate.id)} says={says} size="item" />
        </chakra.button>
        {props.editable && lockedReason === undefined && <Box css={styles.agendaActions}>
            {reserved ? <>
                {move}
                <Button size="xs" variant="outline" title={`Remove the ${one(nouns.reservation)} · the slot becomes free`} onClick={() => commands.remove(mate.id)}>Remove</Button>
            </> : <>
                <Button size="xs" variant="outline" title={`Unlink ${mate.code} from ${name}`} onClick={() => commands.unlink(mate.id, resource)}>Unlink</Button>
                {move}
                {split}
                <Button size="xs" variant="outline" onClick={() => commands.remove(mate.id)}
                    title={committed !== undefined ? `Remove ${mate.code} from the plan · it moves to ${nouns.request.other}` : `Return ${mate.code} to ${nouns.request.other}`}>
                    Back to {nouns.request.other}
                </Button>
            </>}
        </Box>}
    </Box>;
}

/**
 * A resource card's `Book a request…` (A78): the requests the plan has not
 * booked, each as the fit takes it on the resource — its fits, then those
 * that don't fit, then the requests already on the board — and a choice books
 * it there at the day's first free slot, as a drop on its row does (A36).
 */
function BookOnto({ props, words, resource, open, setOpen }: { props: CardsProps; words: CardWords; resource: string; open: CardsOpen; setOpen: (open: CardsOpen) => void }) {
    const { fit, context } = props;
    const nouns = useNouns();
    const id = `resource:${resource}`;
    const isOpen = open?.row === id;
    // The question (F1): the resource taken, of the day as drafted — a verdict for each request not booked.
    const ask = useMemo((): FitAsk => variant("take", { resource }), [resource]);
    const { ask: asking } = fit;
    useEffect(() => { if (isOpen) asking(ask); }, [isOpen, ask, asking]);
    const answer = fit.answer(ask);
    const sections = !isOpen ? [] : requestChoices({ plan: props.plan, context, day: props.day, words: words.choice, booking: undefined, resource, answer, shown: props.visibleRequests });
    const name = context.resources.get(resource)?.label ?? resource;
    return <ChooserPopover id={`${id}|book`} label={`Book ${a(nouns.request)} · ${name}`} open={isOpen} onOpenChange={next => setOpen(next ? { row: id, side: "request" } : undefined)}
        trigger={<Button size="xs" variant="outline">Book {a(nouns.request)}…</Button>} sections={sections} placeholder={`Find ${a(nouns.request)}`}
        onChoose={key => { setOpen(undefined); props.bookOnto(key, resource); }} />;
}

/** One line of the Table's cards: a band's head, a row's card, or a band's placeholder card while the day is not read (#1398). */
type Line = { kind: "band"; band: TableBand } | { kind: "row"; row: TableRow } | { kind: "unread"; band: TableBand };

/**
 * The Table's cards (A78): a card per row the narrowing shows, in the Table's bands, folded as the Table's are. A day not
 * read yet: each band's head, and one placeholder card in each that holds a slot (#1398).
 */
function RowCards({ props, words }: { props: CardsProps; words: CardWords }) {
    const { value, plan, styles, context, read } = props;
    const { visibleLanes, visibleResources, visibleRequests } = props;
    const bands = useMemo(() => narrowBands(tableBands(tableRows(props.slots, plan), plan, props.day, value.table.bands), plan, visibleLanes, visibleResources, visibleRequests),
        [props.slots, plan, props.day, value.table.bands, visibleLanes, visibleResources, visibleRequests]);
    const { collapsed, toggle } = useGroupCollapse(`${props.surface}.table`);
    const unread = read.state !== "held";
    const lines = useMemo((): Line[] => bands.flatMap(band => [{ kind: "band" as const, band },
        ...(collapsed.includes(band.key) ? [] : unread ? band.rows.length === 0 ? [] : [{ kind: "unread" as const, band }]
            : band.rows.map(row => ({ kind: "row" as const, row })))]), [bands, collapsed, unread]);
    const [open, setOpen] = useState<CardsOpen>();
    const getItemKey = useCallback((index: number) => {
        const l = lines[index]!;
        return l.kind === "band" ? `band:${l.band.key}` : l.kind === "unread" ? `unread:${l.band.key}` : l.row.key;
    }, [lines]);
    const board = allocationWords();
    // Selecting follows the selection (A12): the selected booking's or slot's card.
    const { selection } = props;
    const followed = selection === undefined ? -1 : lines.findIndex(l => l.kind === "row" && ownsRow(selection, l.row));
    // The narrowing's empty state only under a choice of the viewer's (#1398, CL13; a page's scope is none, #1621).
    const { narrowed } = props;
    if (lines.length === 0) return <Box css={styles.cards} data-allocation-cards="table">{narrowed !== undefined && <NarrowedEmpty styles={styles} clear={narrowed.clear} />}</Box>;
    return <Box css={styles.cards} data-allocation-cards="table">
        <VirtualRows fillParent height={undefined} maxHeight={undefined} rootCss={styles.agenda} count={lines.length} getItemKey={getItemKey}
            estimateSize={index => lines[index]!.kind === "band" ? 46 : 132} overscan={2} scrollToIndex={followed < 0 ? undefined : followed}
            scrollNonce={props.follow.nonce} scrollAlign="auto" renderRow={index => {
                const line = lines[index]!;
                if (line.kind === "band") {
                    const folded = collapsed.includes(line.band.key);
                    // A day not read yet: its band's count a placeholder, its line said once its rows land.
                    return <Box css={styles.agendaItem}><GroupHeading scope="allocation" group={{ key: line.band.key, label: line.band.label }} styles={styles} collapsed={folded} toggle={toggle}>
                        {unread ? read.state === "pending" && <PlaceholderShape kind="count" index={index} /> : <>
                            <Box as="span" css={styles.bandCount} data-allocation-band-count=""
                                data-opn={props.lit === true && line.band.rows.some(r => r.booking !== undefined && props.optimised?.ops.has(r.booking) === true) ? "" : undefined}>{line.band.rows.length}</Box>
                            <Box as="span" css={styles.groupMeta}>{bandLine(line.band, board.quantity(Math.round(line.band.quantity), context.unit), folded, value.labels)}</Box>
                        </>}
                    </GroupHeading></Box>;
                }
                if (line.kind === "unread") return <Box css={styles.agendaItem}><UnreadRowCard styles={styles} band={line.band} index={index} lines={lines} read={read} /></Box>;
                return <Box css={styles.agendaItem}><RowCard props={props} words={words} row={line.row} open={open} setOpen={setOpen} /></Box>;
            }} />
    </Box>;
}

/**
 * A band's placeholder card of a day not read, or whose read failed (#1398, CL2, CL11): its title, its line and its status
 * placeholders, unseen until the frame's reveal says so, or blank where the day failed — but in the first such card in
 * view, which says so once. It reads which line is at the top of the view itself (CL9).
 */
function UnreadRowCard({ styles, band, index, lines, read }: { styles: AllocationStyles; band: TableBand; index: number; lines: readonly Line[]; read: PeriodRead }) {
    const failing = useRowsTop(top => read.state === "failed" && index === firstInView(lines.length, i => lines[i]!.kind === "unread", top));
    return <Box css={styles.agendaCard} data-allocation-row-card={`unread:${band.key}`} data-allocation-unread=""
        data-blank={read.state === "failed" ? "" : undefined} aria-hidden={failing ? undefined : true}>
        {failing && read.state === "failed" ? <ReadFailure read={read} /> : <Box css={styles.agendaCardHead}>
            <Box css={styles.agendaCardTitle}><PlaceholderShape kind="label" index={index} /></Box>
            <Box css={styles.agendaLine}><PlaceholderShape kind="text" index={index + 1} /></Box>
            <Box css={styles.agendaStatus}><PlaceholderShape kind="enum" index={index} /></Box>
        </Box>}
    </Box>;
}

/**
 * A row's card: its lane and time, what it holds and its status, one button
 * that selects it; and its actions — a free slot's `Book…` and `Reserve…`, a
 * booking's `Allocate…`, `Split…` while it is wholly on its resources (with some
 * of it unallocated, `Allocate…` places that), `Unlink` and `Back to Requests`,
 * a reservation's `Book…`, `Reserve…` and `Remove` — each its cell's command.
 */
function RowCard({ props, words, row, open, setOpen }: { props: CardsProps; words: CardWords; row: TableRow; open: CardsOpen; setOpen: (open: CardsOpen) => void }) {
    const { plan, held, context, styles, commands } = props;
    const nouns = useNouns();
    const board = allocationWords();
    const unit = context.unit;
    const booking = row.booking === undefined ? undefined : plan.bookings.get(row.booking);
    const committed = row.booking === undefined ? undefined : held?.bookings.get(row.booking);
    const draft = booking !== undefined && (committed === undefined || !props.sameBooking(committed, booking));
    const allocations = booking === undefined ? [] : allocationsOf(booking);
    const remainder = booking === undefined ? 0 : remainderOf(booking);
    // A split or partly allocated booking: some of it is on a resource, and some is not (A70).
    const unallocated = allocations.length > 0 && compareFloat(remainder, 0) > 0;
    const check = allocations.some(part => { const l = props.lines.get(part.key); return l !== undefined && (l.over || l.overlap); });
    const status = rowStatus(row.kind, allocations.length > 0, check, draft);
    const selected = props.selection !== undefined && ownsRow(props.selection, row);
    // A booking's card's head takes the keyboard a pick in Search Records gives the booking (#1398).
    const given = useBookingFocusTarget<HTMLButtonElement>(row.booking);
    const lane = words.choice.lane(row.lane), time = formatDatePattern("HH:mm", row.at);
    const nameOf = (key: string) => context.resources.get(key)?.label ?? key;
    const code = booking === undefined ? undefined : bookingCode(context, booking, nouns);
    // What it holds: a booking's request and quantity, and where its allocations are and what they leave (A70); a reservation's resource; nothing.
    const holds = booking === undefined ? `no ${one(nouns.request)} · no ${one(nouns.resource)}`
        : booking.request.type === "none" ? `${nouns.reserved} on ${allocations[0] === undefined ? "nothing" : nameOf(allocations[0].key)} · no ${one(nouns.request)} yet`
            : `${code} · ${board.quantity(booking.quantity, unit)}`;
    const where = booking === undefined || booking.request.type === "none" ? undefined
        : allocations.length === 0 ? "not linked" : allocations.map(part => `${nameOf(part.key)} ${board.quantity(part.quantity, unit)}`).join(" · ");
    const chooser = (side: "request" | "resource", label: string, part?: string | null, title?: string) => <ChoiceCell props={props} row={row} side={side} part={part} words={words.choice}
        open={open?.row === row.key && openKey(open.side, open.part) === openKey(side, part)} setOpen={setOpen}
        trigger={() => <Button size="xs" variant="outline" title={title}>{label}</Button>} />;
    // What a run of the optimiser did to the row's booking (#1409, R7, R17), while it is still the run's draft: its mark, and its provenance on hover.
    const op = row.booking === undefined || !draft ? undefined : props.optimised?.ops.get(row.booking);
    const lockedReason = row.booking !== undefined ? commands.bookingLocked(row.booking) : undefined, says = row.booking !== undefined ? commands.bookingSays(row.booking) : undefined;
    return <Box css={styles.agendaCard} data-allocation-row-card={row.key} data-kind={row.kind} data-draft={draft ? "" : undefined}
        data-locked={says !== undefined ? "" : undefined}
        data-conflict={row.booking !== undefined && props.conflicted?.(row.booking) === true ? "" : undefined}
        data-bounds={row.booking !== undefined && props.bounded?.(row.booking) === true ? "" : undefined} data-selected={selected ? "" : undefined}
        data-op={op?.op} data-fill={op === undefined ? undefined : "own"} title={says ?? op?.provenance}>
        <chakra.button ref={given} type="button" css={styles.agendaCardHead} aria-pressed={selected}
            onClick={() => props.select(row.booking !== undefined ? { type: "booking", id: row.booking } : { type: "slot", lane: row.lane, at: row.slotAt.getTime() })}>
            <Box css={styles.agendaCardTitle}>{lane} · {time}</Box>
            {row.booking !== undefined && <SourceTag origin={commands.bookingOrigin(row.booking)} says={says} size="item" />}
            <Box css={styles.agendaLine}>{holds}</Box>
            {where !== undefined && <Box css={styles.agendaLine} data-tone={allocations.length === 0 ? "warning" : undefined}>{where}</Box>}
            {unallocated && <Box css={styles.agendaLine} data-tone="warning">{board.quantity(remainder, unit)} unallocated</Box>}
            <Box as="span" css={styles.agendaStatus} data-status={status}><Box as="span" css={styles.tableStatusDot} />{status === "Reserved" ? nouns.reserved : status}</Box>
        </chakra.button>
        {props.editable && lockedReason === undefined && <Box css={styles.agendaActions}>
            {row.kind !== "booking" && chooser("request", "Book…", undefined, row.kind === "reserved" ? `Book ${a(nouns.request)} into the ${one(nouns.reservation)}` : `Book ${a(nouns.request)} into ${lane} ${time}`)}
            {row.kind !== "booking" && chooser("resource", "Reserve…", undefined, row.kind === "reserved" ? `Move the ${one(nouns.reservation)} to another ${one(nouns.resource)}` : `Reserve ${a(nouns.resource)}`)}
            {row.kind === "reserved" && row.booking !== undefined
                && <Button size="xs" variant="outline" title={`Remove the ${one(nouns.reservation)} · the slot becomes free`} onClick={() => commands.remove(row.booking!)}>Remove</Button>}
            {row.kind === "booking" && row.booking !== undefined && <>
                {/* What it links: the remainder of a split or partly allocated booking (A71), else its one allocation, as its row's chevron does. */}
                {chooser("resource", "Allocate…", unallocated ? null : undefined,
                    allocations.length === 0 ? `Choose ${a(nouns.resource)}` : unallocated ? `Choose ${a(nouns.resource)} for the ${board.quantity(remainder, unit)} unallocated` : `Change the ${one(nouns.resource)}`)}
                {booking !== undefined && allocations.length > 0 && !unallocated && <SplitPopover id={row.booking} booking={booking} context={context} plan={plan} commands={commands} fit={props.fit}
                    words={words.inspector} shown={props.visibleResources} trigger={label => <Button size="xs" variant="outline" title={label} data-allocation-split-open="">Split…</Button>} />}
                {allocations.length > 0 && <Button size="xs" variant="outline" title={`Unlink ${code} from ${allocations.map(part => nameOf(part.key)).join(" and ")}`}
                    onClick={() => commands.unlink(row.booking!)}>Unlink</Button>}
                <Button size="xs" variant="outline" onClick={() => commands.remove(row.booking!)}
                    title={committed !== undefined ? `Remove ${code} from the plan · it moves to ${nouns.request.other}` : `Return ${code} to ${nouns.request.other}`}>
                    Back to {nouns.request.other}
                </Button>
            </>}
        </Box>}
    </Box>;
}
