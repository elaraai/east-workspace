/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `Divide…` and `Split…` of a board of panels (#2095): a booking cut in two at
 * a bin's edge, and an allocation shared with another resource — each a small
 * form in the shared popover, from the card's bar and from the Inspector.
 *
 * What `Divide…` would do is the board's preview (`PanelsBoard.cut`), which the
 * booking's card draws while the form is open: the form keeps nothing of its
 * own but that it is the one open, and closes as the board lets the preview go.
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { Box, Button, chakra, useSlotRecipe } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faMinus, faPlus } from "@fortawesome/free-solid-svg-icons";
import { FloatType, StringType, StructType, equalFor } from "@elaraai/east";
import { Fields, type FieldSpecValue } from "@elaraai/east-ui";
import { FieldForm, SliceEditPopover } from "@elaraai/east-ui-components";
import { Chooser } from "@elaraai/east-ui-components/internal";
import { splitOf } from "./actions.js";
import { canDivide, divideBounds, divideCut, divideEdges, divideHelp, divideRest, resourceName, resourcePlacements, resourceSections, type Moved } from "./allocations-model.js";
import { bookingCode } from "./inspector-model.js";
import { compareFloat, type AllocationStyles, type Booking } from "./model.js";
import { a } from "./nouns.js";
import { quantityText, startText, type HolderBoard, type KindBoard, type PanelsBoard } from "./panels-board.js";

const sameKey = equalFor(StringType);

/** How far under its booking's card a form hangs. */
const UNDER_CARD = { mainAxis: 5 };

/** Props of {@link DividePopover} and {@link SplitPopover}: the booking, and what opens the form. */
export interface BookingFormProps {
    readonly board: PanelsBoard;
    readonly kind: KindBoard;
    readonly id: string;
    /** The control that opens it. */
    readonly trigger: ReactElement;
}

/** The Inspector's styles, which a booking's forms are drawn in wherever they open from. */
export function useInspectorStyles(): AllocationStyles {
    const recipe = useSlotRecipe({ key: "allocationInspector" });
    return useMemo(() => recipe({}) as unknown as AllocationStyles, [recipe]);
}

/** A stepper's props: what it shows, and what each of its ends does; one with nothing to do is off. */
export interface BinStepperProps {
    readonly value: string;
    /** What each button is called. */
    readonly less: string;
    readonly more: string;
    readonly onLess: (() => void) | undefined;
    readonly onMore: (() => void) | undefined;
    /** Whether the board takes no edit until it lands: the strip looks off, as the fields beside it do. */
    readonly off?: boolean | undefined;
}

/** The shared stepper, a bin at a time: when a booking starts, how long it is, and where it is cut. */
export function BinStepper({ value, less, more, onLess, onMore, off = false }: BinStepperProps) {
    const stepper = useSlotRecipe({ key: "stepper" })({ tone: "neutral", size: "md" }) as unknown as AllocationStyles;
    return <Box css={stepper.root} data-allocation-stepper="" data-disabled={off ? "" : undefined}>
        <chakra.button type="button" css={stepper.button} aria-label={less} title={less} disabled={off || onLess === undefined} onClick={onLess}><FontAwesomeIcon icon={faMinus} /></chakra.button>
        <Box as="span" css={stepper.value} data-allocation-time="">{value}</Box>
        <chakra.button type="button" css={stepper.button} aria-label={more} title={more} disabled={off || onMore === undefined} onClick={onMore}><FontAwesomeIcon icon={faPlus} /></chakra.button>
    </Box>;
}

/** What `Divide…` asks: where, printed as its stepper says it, and how much goes with the part after. */
const DIVIDE_FIELDS = StructType({ at: StringType, quantity: FloatType });

/**
 * `Divide…` (§5.9): where to cut, and what goes with the part after. A booking with an amount in each bin is asked only where:
 * what goes is what the bins after the cut have.
 *
 * @param props - See {@link BookingFormProps}; and what the form hangs from, its trigger where it is not given
 * @returns The popover; nothing for a booking that cannot be cut in two
 */
export function DividePopover({ board, kind, id, trigger, hangFrom }: BookingFormProps & { /** The booking's card, which draws the cut while the form is open: the form hangs under it, not over it. */ readonly hangFrom?: (() => DOMRect | null) | undefined }) {
    const styles = useInspectorStyles(), booking = kind.plan.bookings.get(id), { cut, setCut } = board, { bin } = kind;
    // A booking's card and the Inspector may each hold this form: the one pressed is the one open.
    const [mine, setMine] = useState(false);
    const shown = mine && cut !== undefined && sameKey(cut.kind, kind.slot) && sameKey(cut.id, id) ? cut : undefined;
    // The board let the preview go — another selection, Esc over the board: the form is closed.
    if (mine && shown === undefined) setMine(false);
    const live = useRef({ mine, setCut });
    live.current = { mine, setCut };
    useEffect(() => () => { if (live.current.mine) live.current.setCut(undefined); }, []);
    const { unit } = kind.context, label = kind.value.labels.quantity, { least, most } = divideBounds(booking?.quantity ?? 0), { amounts } = kind.value.booking;
    const edges = booking === undefined ? [] : divideEdges(kind, booking), help = booking === undefined ? "" : divideHelp(kind, booking);
    const specs = useMemo(() => Fields.specs(DIVIDE_FIELDS, {
        at: Fields.readonly({ label: "Cut at", help }), quantity: Fields.number({ label, min: least, max: most, step: 1, ...(unit === "" ? {} : { unit }) }),
    }, amounts ? ["quantity"] : []), [help, label, least, most, unit, amounts]);
    const at = shown?.at, quantity = shown?.quantity ?? 0, says = at === undefined ? "" : startText(kind, at);
    const value = useMemo(() => ({ at: says, quantity }), [says, quantity]);
    const after = at === undefined || booking === undefined ? 1 : Math.round((at.getTime() - booking.at.getTime()) / bin);
    const cutAfter = useCallback((of: Booking, bins?: number) => { const next = divideCut(kind, of, bins); setCut({ kind: kind.slot, id, at: next.at, quantity: next.quantity }); }, [kind, setCut, id]);
    const before = edges.filter(k => k < after).at(-1), later = edges.find(k => k > after);
    const renderControl = useCallback((spec: FieldSpecValue) => spec.path[0] !== "at" || booking === undefined ? undefined
        : <BinStepper value={says} less="One bin earlier" more="One bin later"
            onLess={before === undefined ? undefined : () => cutAfter(booking, before)} onMore={later === undefined ? undefined : () => cutAfter(booking, later)} />, [says, before, later, booking, cutAfter]);
    const onChange = useCallback((path: readonly string[], next: unknown) => { if (path[0] === "quantity" && shown !== undefined) setCut({ ...shown, quantity: next as number }); }, [shown, setCut]);
    if (booking === undefined || !canDivide(kind, booking)) return null;
    const close = () => { setMine(false); setCut(undefined); };
    const divide = () => { if (shown === undefined) return; close(); kind.commands.divide(id, shown.at, shown.quantity); };
    return <SliceEditPopover open={shown !== undefined} onOpenChange={next => { if (next) { setMine(true); cutAfter(booking); } else close(); }} trigger={trigger} hangFrom={hangFrom} offset={hangFrom === undefined ? undefined : UNDER_CARD}
        label={`Divide ${bookingCode(kind.context, booking, kind.value.labels)} · ${quantityText(booking.quantity, unit)}`}
        footActions={<>
            <Button type="button" variant="outline" size="xs" data-allocation-divide-cancel="" onClick={close}>Cancel</Button>
            <Button type="button" variant="solid" size="xs" data-allocation-divide-run="" onClick={divide}>Divide</Button>
        </>}>
        {shown !== undefined && <Box css={styles.split} data-allocation-divide={id}>
            <FieldForm specs={specs} value={value} onChange={onChange} renderControl={renderControl} refusesBreaches live />
            <Box css={styles.divideRest} data-allocation-divide-rest="">{divideRest(kind, booking, shown, unit, kind.value.labels.booking)}</Box>
        </Box>}
    </SliceEditPopover>;
}

/** What `Split…` takes: a quantity. */
const SPLIT_FIELDS = StructType({ quantity: FloatType });

/**
 * `Split…`: another resource, and how much of the allocation goes there, landing as the booking starts.
 *
 * @param props - The booking, the allocation to take off, and what opens the form
 * @returns The popover on its trigger; nothing for a booking with nothing to split
 */
export function SplitPopover({ board, kind, id, from, trigger }: BookingFormProps & { /** The allocation to take off; the largest where it is not given. */ readonly from?: string | undefined }) {
    const booking = kind.plan.bookings.get(id), holder = board.holderOf(kind.holder), take = booking === undefined ? undefined : splitOf(booking, from);
    return booking === undefined || holder === undefined || take === undefined ? null
        : <SplitForm board={board} kind={kind} id={id} booking={booking} holder={holder} take={take} trigger={trigger} />;
}

/** The form of a booking that has something to split. */
function SplitForm({ board, kind, id, booking, holder, take, trigger }: BookingFormProps & { readonly booking: Booking; readonly holder: HolderBoard; readonly take: NonNullable<ReturnType<typeof splitOf>> }) {
    const styles = useInspectorStyles(), { from, held, least, most, initial } = take, { unit } = holder, nouns = kind.value.labels;
    const [open, setOpen] = useState(false), [quantity, setQuantity] = useState(initial), form = useRef<HTMLDivElement>(null);
    // Opened again, or what it takes moved: it takes its default again.
    useEffect(() => { if (!open) setQuantity(initial); }, [open, initial]);
    const placed = compareFloat(quantity, most) > 0 ? most : compareFloat(quantity, least) < 0 ? least : quantity;
    const moved = useMemo((): Moved => ({ from, quantity: placed, at: booking.at }), [from, placed, booking.at]);
    const placements = useMemo(() => open ? resourcePlacements({ kind, holder, id, booking, moved }) : [], [open, kind, holder, id, booking, moved]);
    const { ask } = kind.fit;
    useEffect(() => { ask(placements); }, [ask, placements]);
    // The resource it is taken off is one the booking is on: it is no choice, nor a current one.
    const sections = open ? resourceSections({ kind, holder, moved: { ...moved, from: undefined }, placements, reply: kind.fit.reply(placements), day: board.day }) : [];
    const specs = useMemo(() => Fields.specs(SPLIT_FIELDS, { quantity: Fields.number({ label: nouns.quantity, min: least, max: most, step: 1, ...(unit === "" ? {} : { unit }) }) }), [nouns.quantity, least, most, unit]);
    const value = useMemo(() => ({ quantity: placed }), [placed]);
    const onChange = useCallback((path: readonly string[], next: unknown) => { if (path[0] === "quantity") setQuantity(next as number); }, []);
    const amount = quantityText(held, unit);
    return <SliceEditPopover open={open} onOpenChange={setOpen} trigger={trigger}
        label={`Split ${bookingCode(kind.context, booking, nouns)} · ${from === undefined ? `${amount} unallocated` : `${amount} on ${resourceName(holder, from)}`}`}
        initialFocusEl={() => form.current?.querySelector<HTMLElement>("[data-chooser] input") ?? null}>
        <Box ref={form} css={styles.split} data-allocation-split={id}>
            <FieldForm specs={specs} value={value} onChange={onChange} refusesBreaches />
            {open && <Chooser sections={sections} placeholder={`Find ${a(holder.noun)}`} surface="inline" onChoose={key => { setOpen(false); kind.commands.split(id, key, placed, from); }} />}
        </Box>
    </SliceEditPopover>;
}
