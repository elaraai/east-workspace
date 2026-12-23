/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Inspector (#2095): what is selected, its allocations, `Divide…`, and
 * the board's issues — the end pane's two tabs, made of `inspector.tsx`'s
 * parts.
 *
 * Details shows a refused drop's reason, a picked card's fits, then what is
 * selected: a booking of any kind, its own fields as that kind's form has them
 * and its allocations as cards (`allocations.tsx`); a resource, its stock
 * through the plan day and what lands on it and is drawn from it, or, where it
 * keeps none, its day's load; a free place in a lane; else the day's counts.
 * A booking of a panel run across has an amount for each of its bins in place
 * of its allocations, and a lane of it what each bin of the period has.
 * Issues lists the refusals holding Save, then every issue of the board.
 *
 * It reads the board alone (`panels-board.ts`): it works out no stock and
 * judges no fit, and every edit is one of the kind's commands.
 *
 * @packageDocumentation
 */

import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Box, Button, chakra } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowRight, faCircleCheck, faCircleExclamation, faLinkSlash, faRotateLeft, faScissors, faTriangleExclamation, faXmark } from "@fortawesome/free-solid-svg-icons";
import { DateTimeType, FloatType, StringType, StructType, equalFor, type option } from "@elaraai/east";
import { Fields, type FieldSpecValue } from "@elaraai/east-ui";
import { BannerView, FieldForm, fieldBreachText, fieldFormMessages, useDropCell, type BuilderFrameDock, type FieldFormWords } from "@elaraai/east-ui-components";
import { PinnedBar, PlaceholderShape, formatDatePattern, type ChooserOption, type ChooserSection } from "@elaraai/east-ui-components/internal";
import { FOCUS_HOME_PROPS, useFocusHome, viewSubject } from "../shared/focus-home.js";
import { useFieldAsk } from "../shared/schedule/field-ask.js";
import { ScheduleInspectorHead } from "../shared/schedule/inspector-head.js";
import { editedKeysOf } from "../shared/schedule/kind-keys.js";
import { NO_REFUSED_FIELDS, refusalText, type RefusedFields, type ScheduleRefusal } from "../shared/schedule/refusals.js";
import { Seg } from "../shared/schedule/segments.js";
import { DAY, dayStart } from "../shared/schedule/window.js";
import { drawnStatus } from "../shared/status.js";
import { linkedQuantity, remainderOf } from "./actions.js";
import {
    acrossHelp, acrossLengthHelp, acrossSteps, allocationCard, amountOver, bookingLine, canDivide, dayStats, lengthHelp, lengthLabel, mostBins, panelIssueGroups, panelStatus, quantityBounds, resourceName,
    resourceStats, startHelp, startSteps, type PanelStat,
} from "./allocations-model.js";
import { amountsOf, binStarts, laneTotals, mostIn, overBins, quantityStep } from "./amounts.js";
import { BookingAllocations, ResourceAllocations } from "./allocations.js";
import { BinStepper, DividePopover, useInspectorStyles } from "./divide.js";
import { Banners, CustomBooking, IssueItem, ListOption, Mates, Meter, RowFields, ValueRows, lockBannerOf, refusalsOf, statusOf } from "./inspector.js";
import {
    CHECKING, bannersOf, bookOptions, bookingCode, codeOf, factsOf, groupLine, kindLabel, narrowingNote, reservationStatus, resourceStatus, wasLine, type InspectorBanner, type InspectorWords, type ResourceAt,
} from "./inspector-model.js";
import { binLength, binsOf } from "./lane-time.js";
import { allocationWords, compareFloat, unavailableLine, type AllocationStyles, type Booking, type Issue, type ResourceRow, type Selection } from "./model.js";
import { a, counted, lower, one, other } from "./nouns.js";
import type { TakeFit } from "./panel-fit.js";
import { binNoun, dayText, loadLine, periodText, quantityText, startText, timeText, troubleText, type HolderBoard, type KindBoard, type PanelsBoard } from "./panels-board.js";
import { binsOfRequest, firstFree, panelDropTarget, panelTargetCoord, panelTargetKey, type PanelGrip, type PanelTarget } from "./panels-drag.js";
import { ChooserPopover } from "./table.js";
import { countedIssues } from "./toolbar.js";

const sameKey = equalFor(StringType);

/** What the Inspector takes beside the board. */
export interface PanelsInspectorArgs {
    /** The open tab, and what opens another. */
    readonly tab: string;
    readonly onTab: (tab: string) => void;
    /** Goes to the booking a refusal names, and to its field. */
    readonly onRefusal: (refusal: ScheduleRefusal) => void;
}

/** What every part reads. */
interface Part { readonly board: PanelsBoard; readonly styles: AllocationStyles }
/** What a kind's parts read. */
interface KindPart extends Part { readonly kind: KindBoard; readonly holder: HolderBoard; readonly words: InspectorWords }

/** The words a kind's parts are written with. */
function wordsOf(kind: KindBoard): InspectorWords {
    const { value, context, across, bin } = kind, { unit } = context;
    return {
        nouns: value.labels, quantity: n => quantityText(n, unit), number: n => quantityText(n, ""), lane: key => value.lanes.find(lane => sameKey(lane.key, key))?.label ?? key,
        load: (fill, row) => allocationWords().load(fill, row, unit), key: id => editedKeysOf(value.booking.kind).drawnOfText(id),
        ...(across ? { start: (at: Date) => startText(kind, at), span: (booking: Booking) => counted(binsOf(booking, bin), binNoun(bin)) } : {}),
    };
}

/** The board as today's parts read it, of one kind: its bookings, and what a press in the pane selects. */
function partsOf(board: PanelsBoard, kind: KindBoard) {
    const { value, domain, context, commands, plan, held } = kind;
    return {
        value, domain, context, commands, plan, held, storageKey: `${board.storageKey}.${kind.slot}`, m: board.words.m, refusals: board.refusals,
        inspect: (next: Selection) => board.inspect(next.type === "booking" ? { type: "booking", kind: kind.slot, id: next.id }
            : next.type === "resource" ? { type: "resource", slot: kind.holder, key: next.key } : { type: "slot", kind: kind.slot, lane: next.lane, at: new Date(next.at) }),
        setChooser: (id: string | undefined) => board.choose(id === undefined ? undefined : { kind: kind.slot, id }),
    };
}

/** Whether a grip asks the fits, which Details then lists: every one that puts a booking on a resource. */
const asksFits = (grip: PanelGrip | undefined): grip is Extract<PanelGrip, { type: "request" | "removed" | "port" | "link" }> =>
    grip !== undefined && (grip.type === "request" || grip.type === "removed" || grip.type === "port" || grip.type === "link");

/**
 * The end pane of the board.
 *
 * @param board - The board
 * @param args - The open tab, and where a refusal goes
 * @returns The pane; `undefined` for a board with no Inspector
 */
export function usePanelsInspector(board: PanelsBoard, args: PanelsInspectorArgs): BuilderFrameDock | undefined {
    const styles = useInspectorStyles();
    if (!board.payload.inspector) return undefined;
    // The counted issues and the refusals holding Save.
    const count = countedIssues(board.issues.map(({ issue }) => issue)).length + board.refusals.length;
    return {
        label: "Inspector", icon: "sliders", size: "320px", persist: "local", active: board.selection !== undefined,
        ...(count > 0 ? { badge: count, mark: { icon: "triangle-exclamation", label: `${count} issue${count === 1 ? "" : "s"}`, tone: "warning" as const } } : {}),
        // A drag's fits are Details'; the viewer's tab comes back as it ends.
        tab: asksFits(board.drag.grip) || args.tab !== "issues" ? "details" : "issues", onTabChange: args.onTab,
        tabs: [
            { key: "details", label: "Details", body: <DetailsTab board={board} styles={styles} /> },
            { key: "issues", label: "Issues", count: board.read.state !== "held" && board.refusals.length === 0 ? undefined : count,
                body: <Box css={styles.root} data-allocation-inspector="issues"><IssuesTab board={board} styles={styles} onRefusal={args.onRefusal} /></Box> },
        ],
    };
}

/** The Details tab, in a region that keeps the keyboard as a control goes with its view (`focus-home.ts`). */
function DetailsTab(part: Part) {
    const { board, styles } = part, { refusal, drag, pick } = board, dragging = asksFits(drag.grip), inspected = dragging ? undefined : selected(part);
    // What is dragged or picked leads the pane: its fits, or, for a picked resource, how it is put to use.
    const subject = asksFits(drag.subject) || (pick !== undefined && drag.grip === undefined) ? drag.subject : undefined;
    const home = useFocusHome(subject !== undefined ? "drop" : viewSubject(inspected));
    return <Box ref={home.ref} css={styles.root} onFocus={home.onFocus} onBlur={home.onBlur} data-allocation-inspector="details">
        {refusal !== undefined && drag.grip === undefined && <Box css={styles.refusal} data-allocation-refusal="">
            <BannerView status="warning" icon={{ prefix: "fas", name: "triangle-exclamation" }} title={refusal.word} description={refusal.text} dismissible onDismiss={board.dismissRefusal} />
        </Box>}
        {subject !== undefined && <DropList {...part} subject={subject} dragging={dragging} />}
        {inspected ?? (subject === undefined && <Summary {...part} />)}
    </Box>;
}

/** What the selection shows, or `undefined` for none — a booking the drafts removed included. */
function selected({ board, styles }: Part): ReactNode | undefined {
    const { selection } = board;
    if (selection === undefined) return undefined;
    if (selection.type === "resource") {
        const holder = board.holderOf(selection.slot), row = holder?.byKey.get(selection.key);
        return holder === undefined || row === undefined ? undefined : <ResourceDetails key={`${selection.slot}|${selection.key}`} board={board} styles={styles} holder={holder} resource={selection.key} />;
    }
    const kind = board.kindOf(selection.kind), holder = kind === undefined ? undefined : board.holderOf(kind.holder);
    if (kind === undefined || holder === undefined) return undefined;
    const part = { board, styles, kind, holder, words: wordsOf(kind) };
    if (selection.type === "slot") return <SlotDetails key={`${selection.kind}|${selection.lane}|${selection.at.getTime()}`} {...part} lane={selection.lane} at={selection.at} />;
    const booking = kind.plan.bookings.get(selection.id), key = `${selection.kind}|${selection.id}`;
    if (booking === undefined) return undefined;
    return booking.request.type === "none" ? <ReservationDetails key={key} {...part} id={selection.id} booking={booking} /> : <BookingDetails key={key} {...part} id={selection.id} booking={booking} />;
}

/** Some counts, two to a line. */
function Stats({ styles, stats }: { styles: AllocationStyles; stats: readonly PanelStat[] }) {
    return <Box css={styles.stats} data-allocation-stats="">{stats.map(({ key, label, value, sub, tone }) => <Box key={key} css={styles.stat} data-allocation-stat={key}>
        <Box css={styles.statLabel}>{label}</Box><Box css={styles.statValue} data-tone={tone}>{value}</Box><Box css={styles.statSub}>{sub}</Box>
    </Box>)}</Box>;
}

// ── A picked card, or a drag, and its fits ──

/** What is dragged or picked, the best fits as drop targets — each a Book while a pick waits for its click — and what to do with it. */
function DropList({ board, styles, subject, dragging }: Part & { subject: PanelGrip; dragging: boolean }) {
    const { drag } = board;
    if (subject.type === "resource") {
        const holder = board.holderOf(subject.slot);
        return holder === undefined ? null : <DropHead styles={styles} eyebrow={holder.noun.one} title={resourceName(holder, subject.resource)}
            hint={board.narrow ? undefined : `Drag it onto ${holder.kinds.map(kind => a(kind.value.labels.booking)).join(" or ")} to link it${holder.kinds.some(kind => kind.fit.takes !== undefined) ? `, or a free ${one(holder.kinds[0]!.value.labels.lane)} ${one(binNoun(holder.kinds[0]!.bin))} to reserve it` : ""}. Esc clears.`} />;
    }
    const kind = board.kindOf(subject.kind), holder = kind === undefined ? undefined : board.holderOf(kind.holder);
    if (kind === undefined || holder === undefined) return null;
    const { lane } = kind.value.labels, bin = one(binNoun(kind.bin)), booking = subject.type === "request" ? undefined : kind.plan.bookings.get(subject.booking) ?? kind.held.bookings.get(subject.booking);
    const code = subject.type === "request" ? codeOf(kind.context, subject.request) : booking === undefined ? subject.booking : bookingCode(kind.context, booking, kind.value.labels);
    const quantity = subject.type === "request" ? kind.context.requests.get(subject.request)?.quantity
        : booking === undefined ? undefined : subject.type === "removed" ? booking.quantity : linkedQuantity(booking, subject.type === "link" ? subject.resource : undefined)?.quantity;
    const books = subject.type === "request" || subject.type === "removed";
    // A narrow board is a phone's: it has no drag, and no Esc.
    const clears = board.narrow ? "" : " Esc clears.";
    // Across, a resource takes an amount in each of its bins: a card goes on the bin it starts in, and no fit ranks them.
    if (kind.across) {
        return <DropHead styles={styles} eyebrow={kind.value.labels.request.one} title={quantity === undefined ? code : `${code} · ${quantityText(quantity, kind.context.unit)}`}
            hint={dragging ? `Drop it on the ${a(lane)}’s bin it starts in.` : `Click the bin it starts in${board.narrow ? "" : ", or drag it there"}: ${a(lane)} takes it from that bin on.${clears}`} />;
    }
    const land = !books ? undefined : firstFree(board, kind, booking === undefined ? binsOfRequest(kind, subject.type === "request" ? subject.request : undefined) : binsOf(booking, kind.bin));
    const hint = dragging ? `Drop on ${a(holder.noun)}${books ? ` or a ${one(lane)} ${bin}` : ""}, or on ${a(holder.noun)} here.`
        : land === undefined ? `No ${one(lane)} has room for it that day.${clears}`
            : `Book puts it in the day’s first free ${one(lane)} ${bin} (${kind.value.lanes.find(({ key }) => sameKey(key, land.lane))?.label ?? land.lane} ${timeText(land.at)}). Or click a free one, or a ranked ${one(holder.noun)}${board.narrow ? "" : ", or drag it there"}.${clears}`;
    const failure = kind.fit.error;
    return <DropHead styles={styles} eyebrow={`${holder.noun.other} that fit`} title={quantity === undefined ? code : `${code} · ${quantityText(quantity, kind.context.unit)}`} line={drag.basis} hint={hint}>
        {drag.ranks.map((resource, i) => <DropRow key={resource} board={board} styles={styles} subject={subject} target={{ type: "resource", slot: holder.slot, resource }} rank={i + 1}
            name={resourceName(holder, resource)} book={!dragging && kind.commands.canEdit()} />)}
        {drag.ranks.length === 0 && <Box css={styles.absent} data-allocation-drop-none="">{drag.pending ? CHECKING : failure !== undefined ? unavailableLine(failure) : `no ${one(holder.noun)} fits`}</Box>}
    </DropHead>;
}

/** The head of what is dragged or picked — and how its fits are ranked — what is listed under it, and its hint. */
function DropHead({ styles, eyebrow, title, line = "", hint, children }: { styles: AllocationStyles; eyebrow: string; title: string; line?: string; hint: string | undefined; children?: ReactNode }) {
    return <>
        <Box css={styles.head} data-allocation-drop-head="" {...FOCUS_HOME_PROPS}><Box css={styles.eyebrow}>{eyebrow}</Box><Box css={styles.name}>{title}</Box>{line !== "" && <Box css={styles.when} data-allocation-drop-basis="">{line}</Box>}</Box>
        <PinnedBar lead={eyebrow} title={title} />
        <Box css={styles.section} data-allocation-drop-list="">{children}{hint !== undefined && <Box css={styles.line} data-allocation-drop-hint="">{hint}</Box>}</Box>
    </>;
}

/** A fit in the list: a drop target as its resource's row is, and with a pick its Book. */
function DropRow({ board, styles, subject, target, rank, name, book }: Part & { subject: PanelGrip; target: Extract<PanelTarget, { type: "resource" }>; rank: number; name: string; book: boolean }) {
    const { drag } = board, { veto, options } = panelDropTarget(drag, target), fit = drag.fits.get(target.resource), verdict = drag.verdict(subject, target);
    const ref = useDropCell(drag.enabled ? panelTargetCoord(drag.surface, target) : null, false, veto, undefined, options);
    return <Box ref={ref} css={styles.dropRow} data-allocation-drop-row={target.resource}>
        <Box as="span" css={styles.dropRank}>{rank}</Box>
        <Box as="span" data-drop-row="name">{name}</Box>
        <Box as="span" data-drop-row="action">{book && <Button size="xs" variant="outline" disabled={board.retained || verdict.run === undefined} title={verdict.caption} onClick={() => { verdict.run?.(); }}>Book</Button>}</Box>
        <Box as="span" data-drop-row="why">{fit?.type === "fits" ? fit.value.why : ""}</Box>
    </Box>;
}

// ── A booking ──

/** A booking: its head and actions, its banners, its own section, its allocations, its request's details and its `was` line. */
function BookingDetails({ board, styles, kind, holder, words, id, booking }: KindPart & { id: string; booking: Booking }) {
    const { commands, context, domain } = kind, { nouns } = words, { retained } = board, args = partsOf(board, kind);
    const editable = commands.canEdit(id) && commands.bookingLocked(id) === undefined, committed = kind.held.bookings.get(id);
    const draft = committed === undefined || !domain.sameBooking(committed, booking), code = bookingCode(context, booking, nouns);
    // The resources it is on that hold a day's load, each with its line that day.
    const on = holder.stocked || kind.across ? [] : [...booking.allocations.keys()].flatMap((key): ResourceAt[] => { const row = holder.byKey.get(key), load = holder.loads?.get(key), line = loadLine(holder, board.day, key); return row === undefined || load === undefined || line === undefined ? [] : [{ row, load, line }]; });
    const trouble = kind.across ? overOf(kind, holder, booking).length > 0 : on.some(({ line }) => line.overlap) ? true
        : [...booking.allocations.keys()].some(resource => allocationCard({ kind, holder, id, booking, resource, day: board.day }).figure.tone === "danger");
    const status = panelStatus(booking, committed, domain.sameBooking, nouns, trouble), refused = refusalsOf(args, id), request = booking.request.type === "some" ? context.requests.get(booking.request.value) : undefined;
    // What is more than its resources take, or have, is said on its cards: a banner says the rest.
    const issues = board.issues.flatMap(({ kind: of, issue }) => sameKey(of, kind.slot) && issue.kind.type !== "short" && issue.kind.type !== "over" ? [issue] : []);
    const banners = [...lockBannerOf(args, id), ...refused.banners, ...bannersOf({ issues, booking: { id, code }, resources: on, day: board.day, words, links: holder.stocked ? a(nouns.resource) : undefined })];
    return <>
        <ScheduleInspectorHead styles={styles} kind={{ name: committed === undefined ? `New ${one(nouns.booking)}` : `${nouns.booking.one} ${words.key(id)}`, icon: "box" }}
            title={`${code} · ${words.quantity(booking.quantity)}`} when={bookingLine(kind, holder, booking)} status={statusOf(status)} pending={status.pending} home>
            {editable && <Box css={styles.headActions} data-allocation-booking-actions="">
                {!kind.across && booking.allocations.size > 0 && <Button size="xs" variant="outline" disabled={retained} onClick={() => commands.unlink(id)}><FontAwesomeIcon icon={faLinkSlash} />Unlink</Button>}
                {canDivide(kind, booking) && <DividePopover board={board} kind={kind} id={id} trigger={
                    <Button size="xs" variant="outline" disabled={retained} title={`Divide ${code} · ${words.quantity(booking.quantity)}`} data-allocation-divide-open=""><FontAwesomeIcon icon={faScissors} />Divide…</Button>} />}
                {committed !== undefined && draft && <Button size="xs" variant="outline" disabled={retained} onClick={() => commands.revert(id)}><FontAwesomeIcon icon={faRotateLeft} />Revert</Button>}
                <Button size="xs" variant="outline" disabled={retained} onClick={() => commands.remove(id)}><FontAwesomeIcon icon={faXmark} />Back to {nouns.request.other}</Button>
            </Box>}
        </ScheduleInspectorHead>
        <Banners styles={styles} banners={banners} />
        <BookingSection board={board} styles={styles} kind={kind} holder={holder} words={words} id={id} booking={booking} committed={committed} editable={editable} refused={refused.fields} breaches={refused.breaches} />
        {kind.across ? <BookingAmounts board={board} styles={styles} kind={kind} holder={holder} words={words} id={id} booking={booking} committed={committed} editable={editable} />
            : <BookingAllocations board={board} kind={kind} holder={holder} id={id} booking={booking} styles={styles} editable={editable} />}
        {request !== undefined && request.details.length > 0 && <Box css={styles.section} data-allocation-details="">
            <Box as="dl" css={styles.rows}>{request.details.map((detail, i) => <Fragment key={i}>
                <Box as="dt" css={styles.rowLabel}>{detail.label}</Box><Box as="dd" css={styles.rowValue} data-text="">{detail.value}</Box>
            </Fragment>)}</Box>
        </Box>}
        {draft && <Box css={styles.was} data-allocation-was=""><span>{wasLine(committed, context, words)}</span></Box>}
    </>;
}

/** The bins of its lane a booking stands in that have more than the lane takes, from the period's first. */
function overOf(kind: KindBoard, holder: HolderBoard, booking: Booking): readonly number[] {
    const { bins } = holder, first = bins[0]?.from.getTime() ?? 0, from = Math.floor((booking.at.getTime() - first) / kind.bin), to = from + binsOf(booking, kind.bin);
    return overBins(laneTotals(kind.today.plan.bookings.values(), booking.lane, bins, kind.bin), holder.byKey.get(booking.lane)?.max ?? 0).flatMap(({ bin }) => bin >= from && bin < to ? [bin] : []);
}

/**
 * How much of a booking is in each of its bins, for a kind that holds one: a field a bin, from nothing to what the others
 * leave of its quantity, and what is in none over them.
 */
function BookingAmounts({ board, styles, kind, words, id, booking, committed, editable }: KindPart & { id: string; booking: Booking; committed: Booking | undefined; editable: boolean }) {
    const { bin, commands, context: { unit } } = kind, left = remainderOf(booking), at = booking.at.getTime();
    // Each field is its bin's by its place from the first: the names, and their bounds, are the form's.
    const { amounts, names, most, specs } = useMemo(() => {
        const amounts = amountsOf(booking, bin), names = amounts.map((_, i) => `b${i}`), most = amounts.map((_, i) => mostIn(booking, bin, i)), step = quantityStep(kind.value);
        const fields = binStarts(booking.at, names.length, bin).map((start, i) => [names[i]!, Fields.number({ label: startText(kind, start), min: 0, max: most[i]!, step, ...(unit === "" ? {} : { unit }) })] as const);
        return { amounts, names, most, specs: Fields.specs(StructType(names.map((name): [string, typeof FloatType] => [name, FloatType])), Object.fromEntries(fields)) };
    }, [kind, booking, bin, unit]);
    const rowOf = (of: readonly number[]) => Object.fromEntries(of.map((amount, i) => [`b${i}`, amount]));
    const { quantity } = booking, onChange = (path: readonly string[], next: unknown): string | undefined => {
        const i = names.findIndex(name => sameKey(name, path[0] ?? "")), why = i < 0 ? undefined : amountOver(next as number, most[i]!, quantity, unit);
        if (why === undefined && i >= 0) commands.setAmount(id, i, next as number);
        return why === undefined ? undefined : `${why}.`;
    };
    // Against what was saved, bin by bin where it still has the same ones.
    const was = committed !== undefined && committed.at.getTime() === at && binsOf(committed, bin) === amounts.length ? rowOf(amountsOf(committed, bin)) : undefined;
    return <chakra.fieldset css={[styles.edits, styles.fields]} disabled={board.retained} data-allocation-amounts="">
        <Box css={styles.sectionRow}>
            <Box css={styles.sectionHead}>Per {one(binNoun(bin))}</Box>
            {compareFloat(left, 0) > 0 && <Box as="span" css={styles.rowValue} data-tone="warning" data-allocation-unallocated="">{words.quantity(left)} unallocated</Box>}
        </Box>
        <FieldForm specs={specs} value={rowOf(amounts)} {...(was === undefined ? {} : { baseline: was })} onChange={onChange} readOnly={!editable} />
    </chakra.fieldset>;
}

/** A booking's own section's fields: its key, printed, its lane, its start, its length in bins and its quantity. */
const BOOKING_FIELDS = StructType({ key: StringType, lane: StringType, at: DateTimeType, bins: FloatType, quantity: FloatType });

/**
 * A booking's own section (§5.10): its key, its lane — a choice of a few, or, of a panel run across, whose lanes are its
 * rows, a list — its start and, for a kind with an end, its length, a bin at a time, and its quantity; then the row's own fields as the kind's form has them, or the kind's own form in place of the quantity and them.
 */
function BookingSection({ board, styles, kind, words, id, booking, committed, editable, refused, breaches }: KindPart & {
    id: string; booking: Booking; committed: Booking | undefined; editable: boolean; refused: RefusedFields; breaches: "warn" | "error";
}) {
    const { value, commands, bin, across, context: { unit } } = kind, { nouns } = words, { drag, refuse, retained } = board, { span } = value.booking, args = partsOf(board, kind);
    const form = value.booking.kind.inspector.type === "some" ? value.booking.kind.inspector.value : undefined;
    const offsetOf = (key: string) => { const lane = value.lanes.find(of => sameKey(of.key, key)); return lane === undefined ? 0 : binLength(lane.offset); };
    const hours = board.payload.panels.find(({ slot }) => sameKey(slot, kind.lanes))?.hours ?? { from: 0, to: 24 }, offset = offsetOf(booking.lane);
    const bins = binsOf(booking, bin), steps = across ? acrossSteps(booking, bin, board.range) : startSteps({ booking, bin, offset, hours });
    /** Moves it as a drag of its card would: where its lane is taken, the board says by what. */
    const moveTo = (lane: string, at: Date) => {
        const verdict = drag.verdict({ type: "body", kind: kind.slot, booking: id }, { type: "lane", kind: kind.slot, lane, at });
        if (verdict.allowed) verdict.run?.(); else refuse(verdict.refusal?.text ?? verdict.caption);
    };
    const toLane = (lane: string) => {
        const shift = offsetOf(lane) - offset, at = booking.at.getTime(), first = steps.first.getTime();
        // A kind with no end books into its bin, after what is there already.
        moveTo(lane, new Date((span ? at : first + Math.floor((at - first) / bin) * bin) + shift));
    };
    const visible = kind.lanesShown.keys, lanes = value.lanes.filter(({ key }) => visible.type === "none" || visible.value.has(key) || sameKey(key, booking.lane));
    const { taken, least, most } = quantityBounds(value, booking);
    const omit: ("bins" | "quantity")[] = [...(span ? [] : ["bins" as const]), ...(form !== undefined ? ["quantity" as const] : [])], omitted = omit.join();
    const longest = across ? mostBins(booking, bin, board.holderOf(kind.holder)?.bins.length ?? 1) : undefined, step = across ? quantityStep(value) : 1;
    const help = !editable ? undefined : across ? acrossHelp(bin, board.period, board.day) : startHelp(steps, bin), long = longest === undefined ? lengthHelp(bins, bin) : acrossLengthHelp(longest, bin, nouns.quantity), keyLabel = board.words.m.bookingKey(), starts = span ? "From" : `${nouns.booking.one} time`;
    const specs = useMemo(() => Fields.specs(BOOKING_FIELDS, {
        key: Fields.readonly({ label: keyLabel }), lane: Fields.reference({ label: nouns.lane.one, of: "lanes" }), at: Fields.readonly({ label: starts, ...(help === undefined ? {} : { help }) }),
        bins: Fields.readonly({ label: lengthLabel(bin), help: long }),
        quantity: Fields.number({ label: nouns.quantity, min: least, ...(most === undefined ? {} : { max: most }), step, ...(unit === "" ? {} : { unit }) }),
        // The fields left out stand for the kind and its form.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, omit), [keyLabel, nouns.lane.one, starts, help, bin, long, nouns.quantity, least, most, step, unit, omitted]);
    const laneNames = useMemo(() => ({ lanes: value.lanes.map(({ key, label }) => ({ key, label })) }), [value.lanes]);
    // The field an issue gone to asks for: the kind's quantity is drawn here, the row's others by the form under it.
    const asked = useFieldAsk(value.booking.kind.key, id), quantityField = value.booking.kind.schedule.quantity.type === "some" ? value.booking.kind.schedule.quantity.value : undefined;
    const focus = asked !== undefined && quantityField !== undefined && sameKey(asked, quantityField) ? "quantity" : undefined, quantityRefused = quantityField === undefined ? undefined : refused.get(quantityField);
    const issues = useMemo((): RefusedFields => quantityRefused === undefined ? NO_REFUSED_FIELDS : new Map([["quantity", quantityRefused]]), [quantityRefused]);
    const longer = longest === undefined ? booking.at.getTime() + (bins + 1) * bin <= dayStart(booking.at).getTime() + DAY : bins < longest;
    const renderControl = (spec: FieldSpecValue): ReactNode | undefined => {
        // One that takes no edit prints its fields, with no control that looks like it would.
        if (!editable) return undefined;
        switch (spec.path[0]) {
            // The lanes of a panel run across are its rows, as many as there are: the form's own list of them.
            case "lane": return across ? undefined : <Seg fullWidth label={nouns.lane.one} scope="allocation" name="inspector-lane" items={lanes.map(({ key, label }) => ({ key, label }))} active={booking.lane}
                onPick={lane => { if (!sameKey(lane, booking.lane)) toLane(lane); }} />;
            case "at": return <BinStepper value={startText(kind, booking.at)} less={`One ${one(binNoun(bin))} earlier`} more={`One ${one(binNoun(bin))} later`} off={retained}
                onLess={steps.earlier === undefined ? undefined : () => moveTo(booking.lane, steps.earlier!)} onMore={steps.later === undefined ? undefined : () => moveTo(booking.lane, steps.later!)} />;
            case "bins": return <BinStepper value={`${bins}`} less="One fewer" more="One more" off={retained}
                onLess={bins <= 1 ? undefined : () => { commands.resize(id, bins - 1); }} onMore={!longer ? undefined : () => { commands.resize(id, bins + 1); }} />;
            default: return undefined;
        }
    };
    const { setQuantity } = commands, { format } = board, fieldWords = useMemo((): FieldFormWords => ({ ...format, m: fieldFormMessages }), [format]);
    const picked = useRef(toLane);
    picked.current = toLane;
    const onChange = useCallback((path: readonly string[], next: unknown) => {
        if (path[0] === "lane") { picked.current(next as string); return undefined; }
        if (path[0] !== "quantity" || setQuantity(id, next as number)) return undefined;
        return compareFloat(next as number, taken) < 0 ? fieldBreachText({ side: "min", bound: taken }, fieldWords) : undefined;
    }, [setQuantity, id, taken, fieldWords]);
    const shownKey = words.key(id), shown = useMemo(() => ({ key: shownKey, lane: booking.lane, at: booking.at, bins, quantity: booking.quantity }), [shownKey, booking.lane, booking.at, bins, booking.quantity]);
    const baseline = useMemo(() => committed === undefined ? {} : { key: shownKey, lane: committed.lane, at: committed.at, bins: binsOf(committed, bin), quantity: committed.quantity }, [committed, shownKey, bin]);
    return <chakra.fieldset css={[styles.edits, styles.fields]} disabled={retained} data-allocation-booking-section="">
        <Box css={styles.sectionHead}>{nouns.booking.one}</Box>
        <FieldForm specs={specs} value={shown} baseline={baseline} options={laneNames} onChange={onChange} readOnly={!editable} renderControl={renderControl} issues={issues} focus={focus} breaches={breaches} />
        {form !== undefined ? <CustomBooking args={args} styles={styles} words={words} id={id} booking={booking} form={form} /> : <>
            <RowFields args={args} id={id} booking={booking} committed={committed} refused={refused} breaches={breaches} />
            <ValueRows args={args} styles={styles} booking={booking} />
        </>}
    </chakra.fieldset>;
}

// ── A free place, and a reservation ──

/** Books a request where nothing is: the kind's requests not booked, and its bookings the drafts removed, each with why it can't go there. */
function RequestChooser({ board, styles, kind, words, target, where }: KindPart & { target: PanelTarget; where: string }) {
    const { drag, day } = board, { nouns } = words, [open, setOpen] = useState(false), name = useId(), { askAt } = drag, at = panelTargetKey(target);
    useEffect(() => {
        if (open) askAt(target);
        // The key stands for the place.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, at, askAt]);
    const options = bookOptions({ plan: kind.plan, held: kind.held, context: kind.context, day, shown: kind.requestsShown.keys, words, booked: kind.value.booked });
    if (options.length === 0) return <Box css={styles.absent} data-allocation-book-none="">no {other(nouns.request)} to book</Box>;
    const offered = !open ? [] : options.map(({ key, grip, code, quantity, line, warn }) => {
        const of: PanelGrip = grip.kind === "request" ? { type: "request", kind: kind.slot, request: grip.request } : { type: "removed", kind: kind.slot, booking: grip.booking };
        const verdict = drag.verdict(of, target);
        const option: ChooserOption = { key, label: code, range: quantity, line: verdict.pending ? CHECKING : verdict.allowed ? line || undefined : verdict.reason ?? verdict.caption, state: verdict.pending ? "disabled" : verdict.allowed ? "enabled" : "refused", warn: warn && verdict.allowed && !verdict.pending };
        return { option, verdict };
        // One the fit's answer names no verdict for has none (rule 6): it is not offered.
    }).filter(({ verdict }) => verdict.unnamed !== true);
    const sections: ChooserSection[] = [
        { label: `Book ${where}`, options: offered.filter(({ verdict }) => verdict.allowed).map(({ option }) => option) },
        { label: "Doesn’t fit", options: offered.filter(({ verdict }) => !verdict.allowed).map(({ option }) => option) },
    ].filter(section => section.options.length > 0);
    return <ChooserPopover id={name} open={open} onOpenChange={setOpen} sections={sections} placeholder={`Find ${a(nouns.request)}`} label={`${nouns.request.one} · ${where}`}
        onChoose={key => { setOpen(false); offered.find(({ option }) => sameKey(option.key, key))?.verdict.run?.(); }}
        trigger={<chakra.button type="button" css={[styles.resourceField, styles.allocationRest]} data-unlinked="" data-allocation-book-open="" disabled={board.retained} data-disabled={board.retained ? "" : undefined} aria-haspopup="listbox"
            title={`Choose ${a(nouns.request)} to book ${where}`}><span>{`+ Choose ${a(nouns.request)}`}</span><span /></chakra.button>} />;
}

/** A free place in a lane: what it is, and the requests to book there. */
function SlotDetails({ lane, at, ...part }: KindPart & { lane: string; at: Date }) {
    const { styles, kind, words } = part, { nouns } = words, when = startText(kind, at), where = `${words.lane(lane)} ${kind.across ? "from " : ""}${when}`;
    return <>
        <ScheduleInspectorHead styles={styles} kind={{ name: nouns.lane.one, icon: "clock" }} title={`${words.lane(lane)} · ${when}`} when={kind.across ? `no ${one(nouns.request)}` : `${dayText(at)} · no ${one(nouns.request)}`} status={drawnStatus("Free", "neutral")} home />
        <Box css={styles.section} data-allocation-book="">
            <Box css={styles.sectionHead}>Book {a(nouns.request)}</Box>
            {kind.commands.canEdit() ? <>
                <RequestChooser {...part} target={{ type: "lane", kind: kind.slot, lane, at }} where={where} />
                <Box css={styles.line}>Or drag {a(nouns.request)} from the library onto this bin.</Box>
            </> : <Box css={styles.absent}>this day takes no edit</Box>}
        </Box>
        {kind.commands.canEdit() && kind.fit.takes !== undefined && <ReserveList {...part} takes={kind.fit.takes} target={{ type: "lane", kind: kind.slot, lane, at }} />}
    </>;
}

/** How many resources a free bin offers to hold. */
const RESERVE_OFFERS = 5;

/** The resources a free bin may hold for no request yet (A60): the first that have nothing that day, each as the fit says of it. */
function ReserveList({ board, styles, holder, words, takes, target }: KindPart & { takes: TakeFit; target: Extract<PanelTarget, { type: "lane" }> }) {
    const { nouns } = words, visible = holder.shown.keys, { drag, day } = board;
    const offered = useMemo(() => holder.resources.filter(({ key }) => (visible.type !== "some" || visible.value.has(key)) && Number(holder.loads?.get(key)?.bookings ?? 0n) === 0
        && !holder.byKey.get(key)!.jobs.some(({ start, end }) => start.getTime() < day.getTime() + DAY && end.getTime() > day.getTime())).slice(0, RESERVE_OFFERS), [holder, visible, day]);
    const keys = offered.map(({ key }) => key).join("\u0000"), { ask } = takes;
    useEffect(() => {
        for (const { key } of offered) ask(key);
        // The resources offered are what is asked of.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [keys, ask]);
    return <Box css={styles.section} data-allocation-reserve="">
        <Box css={styles.sectionHead}>Reserve {a(nouns.resource)}</Box>
        {offered.length === 0 ? <Box css={styles.absent}>every {one(nouns.resource)} has something that day</Box> : offered.map(({ key, label, min, max }) => {
            const grip = { type: "resource" as const, slot: holder.slot, resource: key }, verdict = drag.verdict(grip, target);
            return <ListOption key={key} styles={styles} testid={key} name={label} quantity={`${quantityText(min, "")}–${quantityText(max, holder.unit)}`} warn={!verdict.allowed} line={verdict.pending ? "checking fits…" : verdict.reason ?? verdict.caption}>
                <Button size="xs" variant="outline" disabled={board.retained || verdict.pending || !verdict.allowed} onClick={() => board.drop(grip, target)}>Reserve</Button>
            </ListOption>;
        })}
        <Box css={styles.line}>Or drag {a(nouns.resource)} from the library onto this bin.</Box>
    </Box>;
}

/** A reservation, as stored: what it is, its own fields, its resources, and the requests that may fill it. */
function ReservationDetails({ id, booking, ...part }: KindPart & { id: string; booking: Booking }) {
    const { board, styles, kind, holder, words } = part, { commands, domain, value } = kind, { nouns } = words, { retained } = board, args = partsOf(board, kind);
    const editable = commands.canEdit(id) && commands.bookingLocked(id) === undefined, committed = kind.held.bookings.get(id), draft = committed !== undefined && !domain.sameBooking(committed, booking);
    const status = reservationStatus(booking, committed, domain.sameBooking, nouns), refused = refusalsOf(args, id), where = `${words.lane(booking.lane)} ${timeText(booking.at)}`;
    const form = value.booking.kind.inspector.type === "some" ? value.booking.kind.inspector.value : undefined;
    return <>
        <ScheduleInspectorHead styles={styles} kind={{ name: committed === undefined ? `New ${one(nouns.reservation)}` : `${nouns.reservation.one} ${words.key(id)}`, icon: "bookmark" }} title={`${words.lane(booking.lane)} · ${timeText(booking.at)}`}
            when={`${dayText(booking.at)} · no ${one(nouns.request)} yet`} status={statusOf(status)} pending={status.pending} home>
            {editable && <Box css={styles.headActions} data-allocation-booking-actions="">
                {draft && <Button size="xs" variant="outline" disabled={retained} onClick={() => commands.revert(id)}><FontAwesomeIcon icon={faRotateLeft} />Revert</Button>}
                <Button size="xs" variant="outline" disabled={retained} title={`Remove the ${one(nouns.reservation)} · its bin becomes free`} onClick={() => commands.remove(id)}><FontAwesomeIcon icon={faXmark} />Remove</Button>
            </Box>}
        </ScheduleInspectorHead>
        <Banners styles={styles} banners={[...lockBannerOf(args, id), ...refused.banners]} />
        <chakra.fieldset css={[styles.edits, styles.fields]} disabled={retained} data-allocation-reservation="">
            <KeyField label={board.words.m.bookingKey()} text={words.key(id)} stored={committed !== undefined} />
            {form !== undefined ? <CustomBooking args={args} styles={styles} words={words} id={id} booking={booking} form={form} />
                : <RowFields args={args} id={id} booking={booking} committed={committed} refused={refused.fields} breaches={refused.breaches} />}
        </chakra.fieldset>
        {booking.allocations.size > 0 && <Box css={styles.section} data-allocation-assigned="">
            <Box css={styles.sectionHead}>{holder.noun.one}</Box>
            {[...booking.allocations.keys()].map(key => <chakra.button key={key} type="button" css={styles.link} onClick={() => board.inspect({ type: "resource", slot: holder.slot, key })}>
                {resourceName(holder, key)}<FontAwesomeIcon icon={faArrowRight} />
            </chakra.button>)}
        </Box>}
        {editable && <Box css={styles.section} data-allocation-book="">
            <Box css={styles.sectionHead}>Book {a(nouns.request)}</Box>
            <RequestChooser {...part} target={{ type: "booking", kind: kind.slot, booking: id }} where={where} />
        </Box>}
    </>;
}

/** A reservation's key, printed: what Search Records finds it by. */
function KeyField({ label, text, stored }: { label: string; text: string; stored: boolean }) {
    const specs = useMemo(() => Fields.specs(StructType({ key: StringType }), { key: Fields.readonly({ label }) }), [label]), value = useMemo(() => ({ key: text }), [text]);
    return <FieldForm specs={specs} value={value} baseline={stored ? value : NO_FIELDS} onChange={NO_CHANGE} readOnly />;
}
const NO_FIELDS = {}, NO_CHANGE = () => undefined;

// ── A resource ──

/** A resource: what it has through the plan day, what lands on it and what is drawn from it; or, where it keeps no stock, its day's load and its bookings. */
function ResourceDetails({ board, styles, holder, resource }: Part & { holder: HolderBoard; resource: string }) {
    const row = holder.byKey.get(resource)!, { unit, noun } = holder, load = holder.loads?.get(resource), first = holder.kinds[0]!, words = wordsOf(first), view = holder.today(resource);
    const at: ResourceAt | undefined = load === undefined ? undefined : { row, load, line: allocationWords().line(board.day, row, load, unit, lower(first.value.labels.reserved)) };
    const trouble = holder.stocked ? troubleText(view, unit, "day") !== undefined : at?.line.over === true || at?.line.overlap === true;
    const about = board.issues.flatMap(({ kind, issue }): Issue[] => issue.resource.type === "some" && sameKey(issue.resource.value, resource) && holder.kinds.some(({ slot }) => sameKey(slot, kind)) ? [issue] : []);
    const banners = holder.stocked ? countedIssues(about).map((issue): InspectorBanner => ({ status: issue.tone.type === "danger" ? "error" : "warning", title: kindLabel(issue), text: issue.detail }))
        : bannersOf({ issues: about, resources: at === undefined ? [] : [at], day: board.day, words });
    const when = holder.stocked ? [row.group.type === "some" ? row.group.value : "", row.meta.type === "some" ? row.meta.value : "", `max ${quantityText(row.max, unit)}`, dayText(board.day)].filter(part => part !== "").join(" · ")
        : `${groupLine(row, words)} · ${dayText(board.day)}`;
    return <>
        <ScheduleInspectorHead styles={styles} kind={{ name: noun.one, icon: "cube" }} title={row.label} when={when} status={trouble ? drawnStatus("Check", "warning") : at === undefined || first.across ? undefined : statusOf(resourceStatus(at.load, at.line))} home />
        <Banners styles={styles} banners={banners} />
        {holder.stocked ? <>
            <Stats styles={styles} stats={resourceStats(holder, holder.kinds, resource, board.payload.stock)} />
            <ResourceAllocations board={board} holder={holder} resource={resource} flow="in" styles={styles} />
            <ResourceAllocations board={board} holder={holder} resource={resource} flow="out" styles={styles} />
        </> : at !== undefined && <>
            {first.across ? <LaneBins styles={styles} kind={first} holder={holder} row={row} /> : <Box css={styles.section} data-allocation-fill-section="">
                <Box css={styles.sectionRow}>
                    <Box css={styles.sectionHead}>Today's fill</Box>
                    <Box as="span" css={styles.fill} data-tone={at.line.over ? "danger" : undefined} data-allocation-fill="">{words.load(at.load.fill, row)}</Box>
                </Box>
                <Meter styles={styles} at={at} tone={at.line.over ? "danger" : "brand"} />
                <ResourceRows styles={styles} at={at} words={words} day={board.day} end={holder.bins[holder.bins.length - 1]!.to} />
            </Box>}
            {holder.kinds.map(kind => <Box key={kind.slot} css={styles.section} data-allocation-bookings={kind.slot}>
                <Box css={styles.sectionHead}>{kind.value.labels.booking.other} on it {kind.across && board.period !== "day" ? `in ${periodText(board.period, board.day)}` : "today"}</Box>
                <Mates args={{ ...partsOf(board, kind), plan: kind.today.plan, held: kind.today.held }} styles={styles} words={wordsOf(kind)} resource={resource} current={undefined} />
            </Box>)}
        </>}
    </>;
}

/** What a resource had before the day, for how long it is held, and what it has next (A62), in the app's words for each. */
function ResourceRows({ styles, at, words, day, end }: { styles: AllocationStyles; at: ResourceAt; words: InspectorWords; day: Date; end: Date }) {
    const { before, hold, next } = factsOf(at, day, end, words), { nouns } = words;
    return <Box as="dl" css={styles.rows} data-allocation-facts="">
        <Box as="dt" css={styles.rowLabel}>{nouns.priorJob}</Box><Box as="dd" css={styles.rowValue}>{before}</Box>
        <Box as="dt" css={styles.rowLabel}>{nouns.hold}</Box><Box as="dd" css={styles.rowValue} data-absent={hold.absent ? "" : undefined}>{hold.text}</Box>
        <Box as="dt" css={styles.rowLabel}>{nouns.nextJob}</Box><Box as="dd" css={styles.rowValue} data-tone={next.warn ? "warning" : undefined}>{next.text}</Box>
    </Box>;
}

/** What each bin of the period has of the most a lane takes: `20 of 120 t`; more than that in danger, nothing said so. */
function LaneBins({ styles, kind, holder, row }: { styles: AllocationStyles; kind: KindBoard; holder: HolderBoard; row: ResourceRow }) {
    const totals = laneTotals(kind.today.plan.bookings.values(), row.key, holder.bins, kind.bin), over = new Set(overBins(totals, row.max).map(({ bin }) => bin));
    return <Box css={styles.section} data-allocation-lane-bins="">
        <Box css={styles.sectionHead}>Per {one(binNoun(kind.bin))}</Box>
        <Box as="dl" css={styles.rows}>{totals.map((total, i) => <Fragment key={i}>
            <Box as="dt" css={styles.rowLabel}>{startText(kind, holder.bins[i]!.from)}</Box>
            <Box as="dd" css={styles.rowValue} data-tone={over.has(i) ? "danger" : undefined} data-absent={compareFloat(total, 0) === 0 ? "" : undefined}>{compareFloat(total, 0) === 0 ? "nothing" : `${quantityText(total, "")} of ${quantityText(row.max, holder.unit)}`}</Box>
        </Fragment>)}</Box>
    </Box>;
}

// ── Nothing selected ──

/** The day: the board's title and size, its counts, the narrowing's note and its hints. */
function Summary({ board, styles }: Part) {
    const { payload, kinds, holders, day, period } = board, across = kinds.filter(kind => kind.across), shownOf = (keys: option<ReadonlySet<string>>, total: number) => keys.type === "none" ? total : keys.value.size;
    const size = payload.panels.flatMap(({ slot }) => {
        const holder = board.holderOf(slot), kind = kinds.find(({ lanes }) => sameKey(lanes, slot));
        return holder !== undefined ? [counted(holder.resources.length, holder.noun)] : kind === undefined ? [] : [counted(kind.value.lanes.length, kind.value.labels.lane)];
    });
    const note = narrowingNote([
        ...holders.map(({ noun, shown, resources }) => ({ shown: shownOf(shown.keys, resources.length), total: resources.length, noun })),
        ...kinds.flatMap(({ value: { labels, lanes, requests }, lanesShown, requestsShown }) => [
            { shown: shownOf(lanesShown.keys, lanes.length), total: lanes.length, noun: labels.lane }, { shown: shownOf(requestsShown.keys, requests.length), total: requests.length, noun: labels.request },
        ]),
    ]);
    const hints = [
        ...(across.length === kinds.length ? [] : ["Select a box, in a panel or on a rail, to see what shares its allocation."]),
        ...(board.editable ? across.flatMap(({ value: { labels: { booking } }, bin }) => [...(board.narrow ? [] : [`Drag ${a(booking)} to move it, or either end to change its ${other(binNoun(bin))}.`]), `Double-click an amount to type another. Tab goes to the next ${one(binNoun(bin))}.`]) : []),
        ...holders.map(({ noun, stocked, kinds: on }) => `Select ${a(noun)} to see ${stocked ? "its stock, and all that moves it" : on[0]!.across ? `what each ${one(binNoun(on[0]!.bin))} has on it` : "what is on it"}.`),
        "Changes wait for Save. Undo and Redo are in the toolbar.",
    ];
    return <>
        <ScheduleInspectorHead styles={styles} kind={{ name: `Plan · ${across.length === kinds.length && period !== "day" ? periodText(period, day) : formatDatePattern("ddd D MMM", day)}`, icon: "calendar-day" }} title={payload.settings.title} when={size.join(" · ")} home />
        <Stats styles={styles} stats={dayStats(kinds, holders, { period, day })} />
        {note !== undefined && <Box css={styles.note} data-allocation-scope="">{note}</Box>}
        <Box as="ul" css={styles.hints} data-allocation-hints="">{hints.map(hint => <Box as="li" key={hint} css={styles.hint}>{hint}</Box>)}</Box>
    </>;
}

// ── Issues ──

/** The refusals holding Save, then every issue of the board in its group: each selects its booking, or its resource. */
function IssuesTab({ board, styles, onRefusal }: Part & Pick<PanelsInspectorArgs, "onRefusal">) {
    const groups = panelIssueGroups(board.issues), { refusals, read, editing } = board;
    if (groups.length === 0 && refusals.length === 0) {
        // Until the bookings are read what the checks find is not known; a read that failed is said on the board, once.
        if (read.state === "pending") return <Box css={styles.empty} data-allocation-issues-loading=""><PlaceholderShape kind="label" index={0} /></Box>;
        if (read.state === "failed") return null;
        return <Box css={styles.empty} data-allocation-issues-empty="">
            <Box as="span" css={styles.emptyIcon} aria-hidden="true"><FontAwesomeIcon icon={faCircleCheck} /></Box>
            <Box css={styles.emptyTitle}>No issues</Box>
            <Box css={styles.emptyHint}>Nothing is short, over its max or left unallocated.</Box>
        </Box>;
    }
    const head = (label: string, count: number, tone: "warning" | "danger" | undefined) => <Box css={styles.issueHead} data-tone={tone}>
        {tone !== undefined && <FontAwesomeIcon icon={tone === "danger" ? faCircleExclamation : faTriangleExclamation} aria-hidden="true" />}<span>{label}</span><Box as="span" css={styles.issueCount}>{count}</Box>
    </Box>;
    return <Box css={styles.issues} data-allocation-issues="">
        {refusals.length > 0 && <Box css={styles.issueGroup} data-allocation-issue-group="refusals">
            {head("Not saved yet", refusals.length, "warning")}
            {refusals.map((refusal, i) => {
                // A booking by its code, or by its key for one the board can't read; a period's row by its key.
                const kind = board.kindOf(refusal.kind), booking = kind?.plan.bookings.get(refusal.issue.entry) ?? kind?.held.bookings.get(refusal.issue.entry);
                const title = kind === undefined || booking === undefined ? editing?.schedule.drawnKey(refusal.kind, refusal.issue.entry) ?? refusal.issue.entry : bookingCode(kind.context, booking, kind.value.labels);
                return <Box key={i} css={styles.issue} data-allocation-issue="refusal">
                    <Box css={styles.issueTop}>
                        <Box as="span" css={styles.issueTitle} title={title}>{title}</Box>
                        <chakra.button type="button" css={styles.link} onClick={() => onRefusal(refusal)}>Show<FontAwesomeIcon icon={faArrowRight} /></chakra.button>
                    </Box>
                    <Box css={styles.issueDetail}>{refusalText(refusal.issue, kind?.value.booking.kind.fields ?? [])}</Box>
                </Box>;
            })}
        </Box>}
        {groups.map(group => <Box key={group.key} css={styles.issueGroup} data-allocation-issue-group={group.key}>
            {head(group.label, group.issues.length, group.tone)}
            {group.issues.map(({ kind: slot, issue }, i) => {
                const kind = board.kindOf(slot);
                return kind === undefined ? null : <IssueItem key={i} args={partsOf(board, kind)} styles={styles} words={wordsOf(kind)} issue={issue} />;
            })}
        </Box>)}
    </Box>;
}
