/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The allocations of a board of panels, in the Inspector (#2095): a booking's,
 * a card each, with what is unallocated of it; and a resource's, those that
 * land on it and those drawn from it. A card changes its allocation in place:
 * its resource and its landing through the shared Chooser, its amount in a
 * field, and its × takes it off.
 *
 * Every figure and sentence is `allocations-model.ts`'s, every edit one of the
 * kind's commands. The two Choosers of an allocation, {@link ResourceChooser}
 * and {@link LandingChooser}, are the Table's too.
 *
 * @packageDocumentation
 */

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { Box, NumberInput, chakra, useSlotRecipe } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowRight, faArrowsSplitUpAndLeft, faChevronDown, faChevronUp, faPlus, faXmark } from "@fortawesome/free-solid-svg-icons";
import { StringType, equalFor } from "@elaraai/east";
import type { ChooserSection } from "@elaraai/east-ui-components/internal";
import { remainderOf, splitOf } from "./actions.js";
import {
    allocationCard, amountRefusal, bookingPlacements, bookingSections, bookingsToMove, landingChoices, mostOf, movedOf, movesToday, resourceName, resourcePlacements, resourceSections,
    type AllocationMeter,
} from "./allocations-model.js";
import { SplitPopover } from "./divide.js";
import { bookingCode } from "./inspector-model.js";
import { allocationsOf, compareFloat, parseDay, type AllocationStyles, type Booking } from "./model.js";
import { a, one } from "./nouns.js";
import type { Placement } from "./panel-fit.js";
import { allocationDrafted, landingText, type Figure } from "./panel-table-rows.js";
import { quantityText, whenText, type HolderBoard, type KindBoard, type PanelsBoard } from "./panels-board.js";
import { landsOn } from "./stock.js";
import { ChooserPopover } from "./table.js";

const sameKey = equalFor(StringType);
const NO_PLACEMENTS: readonly Placement[] = [];
const NO_SECTIONS: ChooserSection[] = [];

// ── The choosers ──

/** Props of {@link ResourceChooser}: the booking, the allocation it moves, and the control that opens it. */
export interface ResourceChooserProps {
    readonly board: PanelsBoard;
    readonly kind: KindBoard;
    readonly id: string;
    /** The allocation it moves, by its resource; `undefined` to place what is unallocated. */
    readonly from: string | undefined;
    /** The control that opens it, a plain button, told whether it is open. */
    readonly trigger: (open: boolean) => ReactElement;
}

/**
 * An allocation's resources, in the shared Chooser (§5.10): moves the allocation, or places what is unallocated, on the one
 * chosen (`link`). It holds whether it is open itself. Whether the booking takes an edit is the caller's to ask.
 *
 * @param props - See {@link ResourceChooserProps}
 * @returns The Chooser on its trigger
 */
export function ResourceChooser(props: ResourceChooserProps): ReactElement {
    const [open, setOpen] = useState(false);
    return <ResourceChoices {...props} open={open} onOpenChange={setOpen} />;
}

/** {@link ResourceChooser}, opened by whoever draws it. */
function ResourceChoices({ board, kind, id, from, trigger, open, onOpenChange }: ResourceChooserProps & { readonly open: boolean; readonly onOpenChange: (open: boolean) => void }): ReactElement {
    const booking = kind.plan.bookings.get(id), holder = board.holderOf(kind.holder), { ask } = kind.fit, name = useId();
    const moved = useMemo(() => booking === undefined ? undefined : movedOf(booking, from), [booking, from]);
    const placements = useMemo(() => !open || booking === undefined || holder === undefined || moved === undefined ? NO_PLACEMENTS : resourcePlacements({ kind, holder, id, booking, moved }),
        [open, kind, holder, id, booking, moved]);
    useEffect(() => { ask(placements); }, [ask, placements]);
    if (booking === undefined || holder === undefined || moved === undefined) return trigger(false);
    const sections = open ? resourceSections({ kind, holder, moved, placements, reply: kind.fit.reply(placements), day: board.day }) : NO_SECTIONS;
    return <ChooserPopover id={name} trigger={trigger(open)} open={open} onOpenChange={onOpenChange} sections={sections} placeholder={`Find ${a(holder.noun)}`}
        label={`${holder.noun.one} · ${bookingCode(kind.context, booking, kind.value.labels)} · ${quantityText(moved.quantity, holder.unit)}${from === undefined ? " unallocated" : ""}`}
        onChoose={key => { onOpenChange(false); if (from === undefined || !sameKey(key, from)) kind.commands.link(id, key, from); }} />;
}

/** Props of {@link LandingChooser}: the booking, its allocation, and the control that opens it. */
export interface LandingChooserProps {
    readonly board: PanelsBoard;
    readonly kind: KindBoard;
    readonly id: string;
    /** The allocation, by its resource. */
    readonly resource: string;
    /** The control that opens it, a plain button, told whether it is open. */
    readonly trigger: (open: boolean) => ReactElement;
}

/**
 * When an allocation lands, in the shared Chooser (§5.10): as its booking starts, or a bin or a day later (`land`); one that
 * would leave a draw short is refused, saying whose. For a kind whose allocations land at a time of their own. It holds
 * whether it is open itself. Whether the booking takes an edit is the caller's to ask.
 *
 * @param props - See {@link LandingChooserProps}
 * @returns The Chooser on its trigger
 */
export function LandingChooser({ board, kind, id, resource, trigger }: LandingChooserProps): ReactElement {
    const [open, setOpen] = useState(false), name = useId();
    const booking = kind.plan.bookings.get(id), holder = board.holderOf(kind.holder);
    if (booking === undefined || holder === undefined || !booking.allocations.has(resource)) return trigger(false);
    const sections = open ? landingChoices({ kind, holder, id, booking, resource, day: board.day, period: board.period }) : NO_SECTIONS;
    return <ChooserPopover id={name} trigger={trigger(open)} open={open} onOpenChange={setOpen} sections={sections} placeholder={`Find a ${board.period === "day" ? "bin" : "day"}`}
        label={`${board.payload.stock.in} · ${bookingCode(kind.context, booking, kind.value.labels)} on ${resourceName(holder, resource)}`}
        onChoose={key => { setOpen(false); const at = parseDay(key); if (at.success) kind.commands.land(id, resource, at.value); }} />;
}

/** `+ {Request}` on a resource (§5.10): the plan day's bookings of a kind that are not on it, to put there. */
function BookingChooser({ board, holder, kind, resource, styles }: { board: PanelsBoard; holder: HolderBoard; kind: KindBoard; resource: string; styles: AllocationStyles }) {
    const [open, setOpen] = useState(false), name = useId(), { ask } = kind.fit, { request } = kind.value.labels;
    const moves = useMemo(() => open ? bookingsToMove(kind, resource) : [], [open, kind, resource]);
    const placements = useMemo(() => bookingPlacements(kind, resource, moves), [kind, resource, moves]);
    useEffect(() => { ask(placements); }, [ask, placements]);
    const sections = open ? bookingSections({ kind, holder, moves, reply: kind.fit.reply(placements), locked: kind.commands.bookingLocked }) : NO_SECTIONS;
    const there = `${kind.flow === "in" ? "to" : "from"} ${resourceName(holder, resource)}`;
    return <ChooserPopover id={name} open={open} onOpenChange={setOpen} sections={sections} placeholder={`Find ${a(request)}`} label={`${request.one} · ${there}`}
        onChoose={key => {
            setOpen(false);
            const from = moves.find(move => sameKey(move.id, key))?.moved.from;
            // The resource stays the one inspected: its command selects the booking.
            if (kind.commands.link(key, resource, from)) board.select({ type: "resource", slot: holder.slot, key: resource }, true);
        }}
        trigger={<chakra.button type="button" css={styles.link} disabled={board.retained} data-allocation-add={kind.slot} title={`Choose ${a(request)} ${there}`} aria-haspopup="listbox">
            <FontAwesomeIcon icon={faPlus} />{request.one}
        </chakra.button>} />;
}

// ── A card's parts ──

/** An amount as its box shows it: whole or not, never grouped. */
const AMOUNT_FORMAT: Intl.NumberFormatOptions = { useGrouping: false, maximumSignificantDigits: 15 };

/** An allocation's amount, its unit inside its box: typed, stepped, or emptied of a change by Esc. One past its most is refused in words, and the box shows what is held again. */
function Amount({ board, styles, value, most, unit, label, refused, onAmount, onType }: {
    board: PanelsBoard; styles: AllocationStyles; value: number; most: number; unit: string; label: string; refused: boolean;
    /** Takes an amount; `false` where it is refused. */
    onAmount: (amount: number) => boolean; onType: () => void;
}) {
    const held = board.format.bare(value), [text, setText] = useState(held);
    // What is typed is the box's until it is taken or refused; what is held moves under it as the draft does.
    const typed = useRef(value);
    useEffect(() => { typed.current = value; setText(held); }, [value, held]);
    const restore = () => { typed.current = value; setText(held); };
    const take = (amount: number) => {
        if (Number.isFinite(amount) && compareFloat(amount, value) === 0) { setText(held); return; }
        if (!Number.isFinite(amount) || !onAmount(amount)) restore();
    };
    const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key !== "Escape" || text === held) return;
        // The Esc puts the amount back, and goes no further: the board's own lets the selection go.
        event.preventDefault(); event.stopPropagation();
        restore();
    };
    return <NumberInput.Root css={styles.allocationAmount} size="md" value={text} min={0} max={most} step={1} clampValueOnBlur={false} locale={board.format.locale} formatOptions={AMOUNT_FORMAT}
        inputMode="decimal" disabled={board.retained} data-allocation-amount="" data-refused={refused ? "" : undefined}
        onValueChange={({ value: next, valueAsNumber }) => { setText(next); typed.current = valueAsNumber; if (next !== held) onType(); }} onValueCommit={({ valueAsNumber }) => take(valueAsNumber)}>
        <NumberInput.Input aria-label={label} title={label} onKeyDown={onKeyDown} />
        {unit !== "" && <Box as="span" css={styles.allocationUnit} aria-hidden="true">{unit}</Box>}
        <NumberInput.Control>
            {/* A press of the stepper is an amount given: none waits for the box to be left. */}
            <NumberInput.IncrementTrigger onClick={() => take(typed.current)}><FontAwesomeIcon icon={faChevronUp} /></NumberInput.IncrementTrigger>
            <NumberInput.DecrementTrigger onClick={() => take(typed.current)}><FontAwesomeIcon icon={faChevronDown} /></NumberInput.DecrementTrigger>
        </NumberInput.Control>
    </NumberInput.Root>;
}

/** A card's meter: what else is there, then its own. */
function CardMeter({ styles, meter }: { styles: AllocationStyles; meter: AllocationMeter }) {
    const parts = useSlotRecipe({ key: "meter" })({ thickness: "md", tone: "brand" }) as unknown as AllocationStyles;
    return <Box css={styles.allocationMeter} role="img" title={meter.says} aria-label={meter.says} data-tone={meter.danger ? "danger" : undefined} data-allocation-meter="">
        <Box css={parts.track}>
            <Box css={parts.fill} data-part="rest" style={{ width: `${meter.rest}%` }} />
            <Box css={parts.fill} data-part="own" style={{ left: `${meter.rest}%`, width: `${meter.own}%` }} />
        </Box>
    </Box>;
}

const FigureText = ({ figure, name }: { figure: Figure; name: string }) => <Box as="span" data-tone={figure.tone} data-quiet={figure.quiet ? "" : undefined} data-allocation-figure={name}>{figure.text}</Box>;

/** One allocation, as a card (§5.10): what it is of, its amount and its ×; why an amount is refused; when it lands, or what it finds; and what its resource then has. */
function AllocationRow({ board, kind, holder, id, booking, resource, styles, editable, lead, there, figure, meter, onUnlink }: {
    board: PanelsBoard; kind: KindBoard; holder: HolderBoard; id: string; booking: Booking; resource: string; styles: AllocationStyles; editable: boolean;
    /** What the card is of: the resource's field, or the booking's code. */
    lead: ReactNode;
    /** Its second row's start, where it does not land. */
    there: ReactNode;
    /** Its second row's end. */
    figure: ReactNode;
    meter: AllocationMeter | undefined;
    onUnlink: () => void;
}) {
    const [refusal, setRefusal] = useState<string>();
    const { labels } = kind.value, { unit } = holder, code = bookingCode(kind.context, booking, labels), name = resourceName(holder, resource), quantity = booking.allocations.get(resource) ?? 0;
    const lands = kind.flow === "in" && (holder.stocked || kind.value.booking.landing), says = landingText(holder, landsOn(booking, resource), board.day, board.period);
    const onAmount = (amount: number): boolean => {
        const why = amountRefusal({ booking, resource, amount, code, noun: holder.noun, unit });
        setRefusal(why);
        return why === undefined && kind.commands.setAllocation(id, resource, amount);
    };
    return <Box css={styles.allocation} data-draft={allocationDrafted(kind.held, id, booking, resource) ? "" : undefined} data-allocation-card={resource} data-allocation-of={id}>
        <Box css={styles.allocationMain}>
            {lead}
            {editable ? <Amount board={board} styles={styles} value={quantity} most={mostOf(booking, resource)} unit={unit} label={`${code} on ${name}${unit === "" ? "" : `, ${unit}`}`} refused={refusal !== undefined}
                onAmount={onAmount} onType={() => setRefusal(undefined)} />
                : <Box as="span" css={styles.fill} data-allocation-amount="">{quantityText(quantity, unit)}</Box>}
            {editable && <chakra.button type="button" css={styles.allocationRemove} disabled={board.retained} aria-label={`Unlink ${code} from ${name}`} title={`Unlink ${code} from ${name}`}
                data-allocation-unlink="" onClick={onUnlink}><FontAwesomeIcon icon={faXmark} /></chakra.button>}
        </Box>
        {refusal !== undefined && <Box css={styles.allocationRefusal} role="alert" data-allocation-amount-refusal="">{refusal}</Box>}
        <Box css={styles.allocationSub}>
            {lands ? <Box as="span" data-allocation-lands="">{board.payload.stock.in}{" "}
                {editable && kind.value.booking.landing ? <LandingChooser board={board} kind={kind} id={id} resource={resource} trigger={() =>
                    <chakra.button type="button" disabled={board.retained} aria-haspopup="listbox" title={`${code} lands on ${name} ${says} · choose a later ${board.period === "day" ? "bin" : "day"}`}>
                        <span>{says}</span><FontAwesomeIcon icon={faChevronDown} />
                    </chakra.button>} /> : says}
            </Box> : there ?? <span />}
            {figure}
        </Box>
        {meter !== undefined && <CardMeter styles={styles} meter={meter} />}
    </Box>;
}

// ── A booking's allocations ──

/** Which of a booking's Choosers is open: an allocation's, by its resource, or, `null`, what is unallocated's. */
type Which = string | null;

/**
 * A booking's allocations (§5.10): a card each, the largest first, then what is unallocated, and `Split…` while there is none.
 * Which booking's Chooser is open is the board's (`PanelsBoard.chooser`): opened from elsewhere, it is what is unallocated's,
 * or, with nothing left, the largest allocation's.
 *
 * @param props - The board, the booking and its kind, the Inspector's styles, and whether it takes an edit
 * @returns The section
 */
export function BookingAllocations({ board, kind, holder, id, booking, styles, editable }: {
    board: PanelsBoard; kind: KindBoard; holder: HolderBoard; id: string; booking: Booking; styles: AllocationStyles; editable: boolean;
}) {
    const { chooser, choose } = board, { unit, noun } = holder, allocations = allocationsOf(booking), left = remainderOf(booking), loose = compareFloat(left, 0) > 0;
    const [picked, setPicked] = useState<Which>();
    const opened = editable && !board.retained && chooser !== undefined && sameKey(chooser.kind, kind.slot) && sameKey(chooser.id, id);
    // Closed from elsewhere, by a selection or an Esc over the board: the next one opened from there is not the last one picked here.
    if (!opened && picked !== undefined) setPicked(undefined);
    const which: Which | undefined = !opened ? undefined : picked !== undefined ? picked : loose || allocations.length === 0 ? null : allocations[0]!.key;
    const toggle = (of: Which) => (open: boolean) => { setPicked(open ? of : undefined); choose(open ? { kind: kind.slot, id } : undefined); };
    const isOpen = (of: Which) => which !== undefined && (of === null ? which === null : which !== null && sameKey(which, of));
    const take = splitOf(booking), splits = editable && !loose && take !== undefined && compareFloat(take.held, 1) > 0;
    const code = bookingCode(kind.context, booking, kind.value.labels), amount = `${quantityText(left, unit)} unallocated`;
    return <Box css={styles.section} data-allocation-assigned="">
        <Box css={styles.sectionRow}>
            <Box css={styles.sectionHead}>{kind.flow === "in" ? "Allocations" : `${board.payload.stock.out} from`}</Box>
            {splits && <Box as="span" css={styles.sectionActions}><SplitPopover board={board} kind={kind} id={id} trigger={
                <chakra.button type="button" css={styles.link} disabled={board.retained} data-allocation-split-open=""
                    title={`Split ${code} · ${quantityText(take.held, unit)} on ${resourceName(holder, take.from ?? "")}`}><FontAwesomeIcon icon={faArrowsSplitUpAndLeft} />Split…</chakra.button>} /></Box>}
        </Box>
        <Box css={styles.allocations} data-allocation-cards="">
            {allocations.map(({ key, quantity }) => {
                const card = allocationCard({ kind, holder, id, booking, resource: key, day: board.day }), name = resourceName(holder, key);
                const field = (open: boolean) => <chakra.button type="button" css={styles.resourceField} data-allocation-resource-field="" disabled={!editable || board.retained} data-disabled={editable && board.retained ? "" : undefined}
                    {...(editable ? { "aria-haspopup": "listbox" as const, title: `Move the ${quantityText(quantity, unit)} on ${name} to another ${one(noun)}` } : { title: name })}>
                    <span>{name}</span>{editable && <FontAwesomeIcon icon={open ? faChevronUp : faChevronDown} />}
                </chakra.button>;
                return <AllocationRow key={key} board={board} kind={kind} holder={holder} id={id} booking={booking} resource={key} styles={styles} editable={editable} meter={card.meter}
                    lead={editable ? <ResourceChoices board={board} kind={kind} id={id} from={key} open={isOpen(key)} onOpenChange={toggle(key)} trigger={field} /> : field(false)}
                    there={card.there !== undefined && <FigureText figure={card.there} name="there" />}
                    figure={<Box as="span" data-tone={card.figure.tone} data-allocation-figure="left">
                        <chakra.button type="button" title={`Open ${name}`} data-allocation-open="" onClick={() => board.inspect({ type: "resource", slot: holder.slot, key })}>
                            <span>{card.figure.text}</span><FontAwesomeIcon icon={faArrowRight} />
                        </chakra.button>
                    </Box>}
                    onUnlink={() => kind.commands.unlink(id, key)} />;
            })}
            {(loose || allocations.length === 0) && (editable
                ? <ResourceChoices board={board} kind={kind} id={id} from={undefined} open={isOpen(null)} onOpenChange={toggle(null)} trigger={() =>
                    <chakra.button type="button" css={[styles.resourceField, styles.allocationRest]} data-unlinked="" data-allocation-rest="" disabled={board.retained} data-disabled={board.retained ? "" : undefined}
                        aria-haspopup="listbox" title={loose ? `Choose ${a(noun)} for the ${amount}` : `Choose ${a(noun)}`}>
                        <span>{`+ Choose ${a(noun)}`}</span><span>{loose ? amount : ""}</span>
                    </chakra.button>} />
                : <Box css={styles.remainder} data-allocation-rest="">{loose ? amount : `no ${one(noun)}`}</Box>)}
        </Box>
    </Box>;
}

// ── A resource's allocations ──

/**
 * What lands on a resource on the plan day, or what is drawn from it (§5.10): a card a booking, in time order, and a
 * `+ {Request}` for each kind that does.
 *
 * @param props - The board, the resource, whether its bookings land or draw, and the Inspector's styles
 * @returns The section; nothing where no kind does
 */
export function ResourceAllocations({ board, holder, resource, flow, styles }: { board: PanelsBoard; holder: HolderBoard; resource: string; flow: "in" | "out"; styles: AllocationStyles }) {
    const kinds = holder.kinds.filter(kind => kind.flow === flow), { stock } = board.payload;
    if (kinds.length === 0) return null;
    const cards = movesToday(holder, resource, flow).flatMap(({ kind: slot, booking: id }): ReactElement[] => {
        const kind = kinds.find(of => sameKey(of.slot, slot)), booking = kind?.plan.bookings.get(id);
        if (kind === undefined || booking === undefined) return [];
        const { commands, value } = kind, code = bookingCode(kind.context, booking, value.labels), card = allocationCard({ kind, holder, id, booking, resource, day: board.day });
        const lane = value.lanes.find(({ key }) => sameKey(key, booking.lane))?.label ?? booking.lane;
        return [<AllocationRow key={`${slot}|${id}`} board={board} kind={kind} holder={holder} id={id} booking={booking} resource={resource} styles={styles}
            editable={commands.canEdit(id) && commands.bookingLocked(id) === undefined} meter={undefined}
            lead={<chakra.button type="button" css={styles.allocationCode} title={`Inspect ${code}`} data-allocation-open="" onClick={() => board.inspect({ type: "booking", kind: slot, id })}>{code}</chakra.button>}
            there={<Box as="span">{`${lane} · ${whenText(booking.at, board.day)}`}</Box>} figure={<FigureText figure={card.figure} name="left" />}
            // Its amount taken to nothing: the resource stays the one inspected, where an unlinked booking would take its place.
            onUnlink={() => { commands.setAllocation(id, resource, 0); }} />];
    });
    const adds = board.editable ? kinds.filter(kind => kind.commands.canEdit()) : [];
    return <Box css={styles.section} data-allocation-flow={flow}>
        <Box css={styles.sectionRow}>
            <Box css={styles.sectionHead}>{flow === "in" ? `${stock.in} here` : `${stock.out} from here`}</Box>
            {adds.length > 0 && <Box as="span" css={styles.sectionActions}>{adds.map(kind => <BookingChooser key={kind.slot} board={board} holder={holder} kind={kind} resource={resource} styles={styles} />)}</Box>}
        </Box>
        {cards.length > 0 ? <Box css={styles.allocations} data-allocation-cards="">{cards}</Box>
            : <Box css={styles.allocationNone} data-allocation-none="">{`No ${kinds.map(kind => one(kind.value.labels.request)).join(" or ")} today`}</Box>}
    </Box>;
}
