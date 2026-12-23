/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Inspector (`Allocation Spec.md` §8, §9.8, A55–A64, #1331): the end
 * pane's two tabs. Details shows a refused drop's note (A40), the drop list
 * during a drag or a pick (A34), else the selection — a bin (A56–A59), a free
 * slot (A60), a reservation (A61), a resource (A62) — else the summary (A63);
 * Issues groups every issue with its fix (A64), the refusals holding Save
 * ahead of them, each over its bin's form too — a reservation's as well, its
 * own fields a bin's (#1525). A bin's Assigned to holds its
 * parts (A70–A74, #1332): each part's quantity a field, the remainder in
 * warn, `Split…` to put the remainder — or, with none, some of a part — on
 * another resource (`split.tsx`, #1362), and Find a fit. A field a refusal
 * names is ringed and says the app's words for it under it (ruled 13 Nov
 * 2026) — its quantity too, which the Bin section draws.
 * The bin's own fields — those no role maps — are the bin kind's: its form
 * over its `fields` (`FieldForm`), or its own `inspector` over the row, in
 * place of the quantity and the rows (#1372). The kind's form holds its
 * quantity too, which the Bin section draws: to the bounds a hint gives it,
 * a quantity they don't hold said once, in the field's help line (#1585). Each
 * of a bin's forms says a bound in the tone its Save stands in: a warning as
 * stored, an error once its change is refused. A bin's key is printed first
 * among its facts, and a reservation's in a section of its own: what Search
 * Records finds them by (#1398). Every edit is one of the
 * board's commands, a draft of the bins' session until Save; every fit is the
 * app's answer; every figure and word is e3-ui's or `inspector-model.ts`'s. The parts are the shared inspector's — its head,
 * its sections, its counts — with FieldForm, the Chooser, the anchored
 * popover, the banner, the segments, the stepper and the meter; the
 * `allocationInspector` recipe owns every style.
 *
 * While what main shows is retained — a narrowing of it being read, or one
 * that could not be read (#1398, CL8) — the board takes no edit until it
 * lands, and Details' fields are off, as every builder's are meanwhile: a
 * bin's lane, time and quantity, its own fields or its own form, its
 * resource, a part's quantity, and a reservation's fields. None takes a value
 * the board would drop. So are its buttons that edit, in their places:
 * Unlink, Revert, Back to Arrivals, a fit's Link or Move, `Split…`, a Book,
 * a Reserve and a reservation's Remove — none pressed to do nothing, unsaid.
 * Find a fit, `Open resource →` and a bin of a resource's day edit nothing,
 * and stay on.
 *
 * Details keeps the keyboard (#1398): a control that goes with the view it was
 * pressed in — Back to Arrivals, Unlink, Revert, Remove, a Book or a Reserve, a
 * bin of a resource's day, `Open resource →`, a fit's Link or Move, the
 * refusal's dismissal — leaves the focus on the heading of the view drawn in
 * its place (`../shared/focus-home.ts`), never on the page's body.
 *
 * While the head of any view — the drop list's among them — has scrolled wholly
 * out of the pane's body, a compact bar at the body's top says what the view is
 * of: the head's eyebrow and its title (east-ui-components' `PinnedBar`,
 * 8 Dec 2026).
 *
 * @packageDocumentation
 */

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { Box, Button, chakra, useSlotRecipe } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
    faArrowRight, faArrowsSplitUpAndLeft, faChevronDown, faChevronUp, faCircleCheck, faCircleExclamation, faLinkSlash, faMagnifyingGlass, faMinus, faPlus,
    faRotateLeft, faTriangleExclamation, faXmark,
} from "@fortawesome/free-solid-svg-icons";
import { DateTimeType, FloatType, OptionType, StringType, StructType, equalFor, none, some, variant, type SortedMap, type option } from "@elaraai/east";
import { Fields, type FieldSpecValue } from "@elaraai/east-ui";
import {
    BannerView, EastChakraComponent, FieldForm, fieldBreachText, fieldFormMessages, getSomeorUndefined, useDropCell, useFormatters, useTrackedEvaluation, type BuilderFrameDock,
    type EditIssue, type FieldFormWords,
} from "@elaraai/east-ui-components";
import { Chooser, PinnedBar, PlaceholderShape, formatDatePattern } from "@elaraai/east-ui-components/internal";
import { FOCUS_HOME_PROPS, useFocusHome, viewSubject } from "../shared/focus-home.js";
import { lockText } from "../shared/lock.js";
import type { PeriodRead } from "../shared/loading.js";
import { useFieldAsk } from "../shared/schedule/field-ask.js";
import { ScheduleInspectorHead } from "../shared/schedule/inspector-head.js";
import { editedKeysOf } from "../shared/schedule/kind-keys.js";
import { NO_REFUSED_FIELDS, refusalsOfEntry, refusalsText, refusedFields, type RefusedFields } from "../shared/schedule/refusals.js";
import { drawnStatus, type DrawnStatus } from "../shared/status.js";
import { Seg } from "../shared/schedule/segments.js";
import { linkedQuantity, remainderOf, splitOf, type AllocationCommands } from "./actions.js";
import { resourceChoices } from "./choices.js";
import { dropTarget, landing, placeAsk, rowCoord, type AllocationDrag, type Grip, type Refusal, type Target } from "./drag.js";
import { fitFailure, type AllocationFit } from "./fit.js";
import {
    CHECKING, alternativesOf, bannersOf, batchLine, binCode, binStatus, bookOptions, dropHeadOf, factsOf, fixLabel, groupLine, issueGroups, matesOf,
    narrowingNote, rankedFits, readingLine, reservationStatus, reserveOptions, resourceStatus, stepHelp, summaryHints, summaryLine, summaryStats, verdictLine, wasLine,
    type BookOption, type InspectorBanner, type InspectorStatus, type InspectorWords, type ResourceAt,
} from "./inspector-model.js";
import type { AllocationMessages } from "./messages.js";
import {
    allocationWords, arrivalVerdict, compareFloat, partsOf, unavailableLine, type AllocationDomain, type AllocationValue, type Bin, type Context, type Day,
    type Issue, type Load, type ResourceLine, type Selection, type Slot,
} from "./model.js";
import { a, one, other } from "./nouns.js";
import { SplitPopover } from "./split.js";
import type { ReserveProbe } from "./table.js";
import { resourceAxis } from "./timeline-layout.js";
import { countedIssues } from "./toolbar.js";

type Styles = Record<string, Record<string, unknown>>;

/**
 * The Bin section's fields (A57): its key, printed — what Search Records finds it by (#1398) — its lane and its time, each
 * drawn by the board in the shared field, and its quantity.
 */
const BIN_FIELDS = StructType({ key: StringType, lane: StringType, at: DateTimeType, quantity: FloatType });
/** A reservation's own field: its key, printed (#1398). */
const RESERVATION_FIELDS = StructType({ key: StringType });
/** A printed field takes no edit. */
const NO_EDIT = () => {};
/** A part's field (A71): its quantity, an Option so its Clear unlinks it. */
const PART = OptionType(FloatType);
/**
 * A bin's parts as a struct: a field per part, named by its resource's key, as the bin's parts are keyed — the key the
 * shared field shows — in the parts' order, as a list: an object would list a key like an integer first (#1574).
 */
const partsType = (keys: readonly string[]) => StructType(keys.map(key => [key, PART] as const));

/**
 * A refusal holding Save (#1525), as the board says it: the app's `ready` refusing a drafted bin, named by its code —
 * or by its key, for a bin the board can't read — and its field by its form's label.
 */
export interface AllocationRefusal {
    /** The bin kind's slot, or the record's key, whose session refuses. */
    readonly kind: string;
    /** The refusal's issue: its entry's key's text, its field and the app's message. */
    readonly issue: EditIssue;
    /** Its bin in words: its code, `LD-2231`. */
    readonly title: string;
    /** Its field and the app's message: `Grade: Choose the grade`. */
    readonly text: string;
}

/** The Inspector's args: what the board knows, and what it can do. */
export interface InspectorArgs {
    value: AllocationValue;
    domain: AllocationDomain;
    context: Context;
    /** The plan day. */
    day: Date;
    /** The day as drafted, and as the record holds it. */
    plan: Day;
    held: Day | undefined;
    loads: SortedMap<string, Load>;
    lines: ReadonlyMap<string, ResourceLine>;
    slots: readonly Slot[];
    /** Every issue: the built-in checks', then the app's. */
    issues: readonly Issue[];
    layout: "timeline" | "table";
    selection: Selection | undefined;
    /** An inspection: what a click in the inspector selects, showing it in Details (A8). */
    inspect: (next: Selection) => void;
    drag: AllocationDrag;
    fit: AllocationFit;
    commands: AllocationCommands;
    /** Whether what main shows is retained while a narrowing of it is read, or one failed (#1398, CL8): Details' fields, and its buttons that edit, are off. */
    retained: boolean;
    /** The day without a bin, and a free slot's question with the day it is asked of: what a reservation's and a free slot's questions ask the fit. */
    without: (bin: string) => Day;
    reserving: (lane: string, at: Date) => ReserveProbe;
    /** What the narrowing shows of each source; `none`, every row. */
    shown: { lanes: option<Set<string>>; resources: option<Set<string>>; arrivals: option<Set<string>> };
    /** A refused drop's reason (A40), and its dismissal. */
    refusal: Refusal | undefined;
    dismissRefusal: () => void;
    /** The bin whose resource Chooser is open in the pane (A8, A21, A64), and opening or closing it. */
    chooser: string | undefined;
    setChooser: (bin: string | undefined) => void;
    /** Books the picked arrival onto a resource, as a click on a ranked resource does (A11, A36). */
    book: (target: Target) => void;
    /** The day's first free slot, of the lanes that show (A36). */
    firstFree: () => { lane: string; at: Date } | undefined;
    /** The open tab, the board's. */
    tab: string;
    onTab: (tab: string) => void;
    storageKey: string;
    /** Finds a fit for a bin's unallocated quantity (A74, #1332): with none — no Library's Resources tab to show the fits in — nothing offers it. */
    onFind?: ((bin: string) => void) | undefined;
    /** Whether a bin's find is asked and its answer for the drafts as they are is on its way: its button reads `Finding…`. */
    finding?: ((bin: string) => boolean) | undefined;
    /** The board's message table: what a bin's Details call its key. */
    m: AllocationMessages;
    /** Every refusal holding Save, of every day's drafts (#1525): listed ahead of the issues, and over its bin's form. */
    refusals: readonly AllocationRefusal[];
    /** What the board's read says of the day in view (#1398): until its bins and the check's record land, the Issues list shows it is loading (#1595). */
    read: PeriodRead;
    /** A refusal's Show pressed: its bin shown on its day and selected. */
    onRefusal: (refusal: AllocationRefusal) => void;
}

/** What every part reads. */
interface Part { args: InspectorArgs; styles: Styles; words: InspectorWords; horizonEnd: Date }

/** `1 issue`, `3 issues`. */
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const timeText = (at: Date) => formatDatePattern("HH:mm", at);
const dayLong = (at: Date) => formatDatePattern("ddd D MMM", at);
const keyEqual = equalFor(StringType);

/** A bin's refusals holding Save, as its Details show them. */
interface BinRefusals {
    /** Its Details' first banner, over its form. */
    readonly banners: InspectorBanner[];
    /** The fields they name, which its forms ring, each with the app's words for it, said under it. */
    readonly fields: RefusedFields;
    /**
     * The tone its forms say a number outside its bounds in (#1585): as stored, refused nothing, it warns; its change
     * refused, holding Save, it is an error.
     */
    readonly breaches: "warn" | "error";
}

/**
 * A bin's refusals holding Save (#1525), as its Details' first banner — over its form, as the Calendar's shows an
 * event's — the fields they name, which its form rings, and the tone its forms say a bound it breaks in.
 */
function refusalsOf(args: InspectorArgs, id: string): BinRefusals {
    const own = refusalsOfEntry(args.refusals, args.value.bin.kind.key, id).map(r => r.issue);
    if (own.length === 0) return { banners: [], fields: NO_REFUSED_FIELDS, breaches: "warn" };
    return {
        banners: [{ status: "warning", title: "Not saved yet", text: refusalsText(own, args.value.bin.kind.fields) }],
        fields: refusedFields(own),
        breaches: "error",
    };
}

/** A bin's notice of why it takes no edit: its lock's reason and what it stops — a loaded bin's read only too (east-workspace#2079). */
function lockBannerOf({ commands, m }: InspectorArgs, id: string): InspectorBanner[] {
    const says = commands.binSays(id);
    return says === undefined ? [] : [{ status: "neutral", title: lockText(says, m), text: m.lockStops() }];
}

/**
 * The end pane (see the module docs).
 *
 * @param args - See {@link InspectorArgs}
 * @returns The pane, or `undefined` when the board has no inspector
 */
export function useAllocationInspector(args: InspectorArgs): BuilderFrameDock | undefined {
    const recipe = useSlotRecipe({ key: "allocationInspector" });
    const styles = useMemo(() => recipe({}) as unknown as Styles, [recipe]);
    const { value, context } = args;
    const board = allocationWords();
    const unit = context.unit;
    const words = useMemo((): InspectorWords => ({
        nouns: value.labels, quantity: v => board.quantity(v, unit), number: v => board.quantity(v, ""),
        lane: key => value.lanes.find(l => l.key === key)?.label ?? key, load: (fill, row) => board.load(fill, row, unit),
        key: id => editedKeysOf(value.bin.kind).drawnOfText(id),
    }), [value.labels, value.lanes, value.bin.kind, board, unit]);
    // The Timeline's resource axis's end: what `none planned to` names (A58, A85).
    const horizon = value.settings.horizon;
    const horizonEnd = useMemo(() => resourceAxis(args.day, Number(board.ms(horizon.before)), Number(board.ms(horizon.after))).to, [args.day, board, horizon]);
    if (!value.inspector) return undefined;
    // The counted issues and the refusals holding Save (#1525).
    const count = countedIssues(args.issues).length + args.refusals.length;
    // A drag shows Details, where its drop list is (A22, A34); the viewer's tab comes back as it ends.
    const dragging = args.drag.grip !== undefined;
    const part: Part = { args, styles, words, horizonEnd };
    return {
        label: "Inspector", icon: "sliders", size: "320px", persist: "local", active: args.selection !== undefined,
        // The rail's badge is the issues' count (A55), and its mark says there are some.
        ...(count > 0 ? { badge: count, mark: { icon: "triangle-exclamation", label: plural(count, "issue"), tone: "warning" as const } } : {}),
        tab: dragging || args.tab !== "issues" ? "details" : "issues", onTabChange: args.onTab,
        tabs: [
            { key: "details", label: "Details", body: <DetailsTab {...part} /> },
            { key: "issues", label: "Issues", count: args.read.state !== "held" && args.refusals.length === 0 ? undefined : count, body: <Box css={styles.root} data-allocation-inspector="issues"><IssuesTab {...part} /></Box> },
        ],
    };
}

/** The Details tab, in a region that keeps the keyboard as a control goes with its view, on the heading of the view drawn in its place. */
function DetailsTab(part: Part) {
    // The subject Details show, shown from the pane's start (#1680's review): the drop list while a drag or a pick is on,
    // which leads them; else the key the selection's view is drawn under, none for the Summary.
    const home = useFocusHome(part.args.drag.subject !== undefined ? "drop" : viewSubject(selected(part)));
    return <Box ref={home.ref} css={part.styles.root} onFocus={home.onFocus} onBlur={home.onBlur} data-allocation-inspector="details"><Details {...part} /></Box>;
}

/** Details (A55): the refusal's note, the drop list during a drag or a pick, else what is selected, else the summary. */
function Details(part: Part) {
    const { args, styles } = part;
    const dragging = args.drag.grip !== undefined;
    const subject = args.drag.subject;
    const inspected = dragging ? undefined : selected(part);
    return <>
        {args.refusal !== undefined && !dragging && <Box css={styles.refusal} data-allocation-refusal="">
            <BannerView status="warning" icon={{ prefix: "fas", name: "triangle-exclamation" }} title={args.refusal.word} description={args.refusal.text}
                dismissible onDismiss={args.dismissRefusal} />
        </Box>}
        {subject !== undefined && <DropList {...part} subject={subject} dragging={dragging} />}
        {inspected ?? (subject === undefined && <Summary {...part} />)}
    </>;
}

/** What the selection shows, or `undefined` for none — a bin the drafts removed included. */
function selected(part: Part): ReactNode | undefined {
    const { selection, plan } = part.args;
    if (selection === undefined) return undefined;
    if (selection.type === "bin") {
        const bin = plan.bins.get(selection.id);
        if (bin === undefined) return undefined;
        return bin.arrival.type === "none" ? <ReservationDetails key={selection.id} {...part} id={selection.id} bin={bin} />
            : <BinDetails key={selection.id} {...part} id={selection.id} bin={bin} />;
    }
    if (selection.type === "slot") return <SlotDetails key={`${selection.lane}|${selection.at}`} {...part} lane={selection.lane} at={new Date(selection.at)} />;
    return part.args.context.resources.has(selection.key) ? <ResourceDetails key={selection.key} {...part} resource={selection.key} /> : undefined;
}

/** The resources a bin is on, or one inspected: their rows, loads and lines. */
function resourcesAt(args: InspectorArgs, keys: readonly string[]): ResourceAt[] {
    return keys.flatMap(key => {
        const row = args.context.resources.get(key), load = args.loads.get(key), line = args.lines.get(key);
        return row === undefined || load === undefined || line === undefined ? [] : [{ row, load, line }];
    });
}

/** A head's status, as the shared head draws it. */
const statusOf = (status: InspectorStatus): DrawnStatus => drawnStatus(status.word, status.tone, status.ring);

/** The banners, each the shared banner in its section (A56, A62): a warning's or an error's with its mark, a lock's neutral notice as every builder says it. */
function Banners({ styles, banners }: { styles: Styles; banners: readonly InspectorBanner[] }) {
    return <>{banners.map((banner, i) => <Box key={i} css={styles.banner} data-allocation-banner={banner.title}>
        <BannerView status={banner.status} title={banner.title} description={banner.text}
            {...(banner.status === "neutral" ? {} : { icon: { prefix: "fas", name: banner.status === "error" ? "circle-exclamation" : "triangle-exclamation" } as const })} />
    </Box>)}</>;
}

/**
 * The drop list (A34, A86): what is dragged or picked, the three best fits as
 * drop targets — each a Book while a pick waits for its click — and the
 * layout's hint.
 */
function DropList({ subject, dragging, ...part }: Part & { subject: Grip; dragging: boolean }) {
    const { args, styles, words } = part;
    const { drag, context } = args;
    const head = dropHeadOf({
        subject, dragging, layout: args.layout, day: args.day, plan: args.plan, held: args.held, context, loads: args.loads, lines: args.lines,
        quantity: drag.asked?.quantity, basis: drag.answer?.basis, firstFree: dragging ? undefined : args.firstFree(), words,
    });
    const fits = head.fits ? rankedFits(drag.answer, drag.ranks, context) : [];
    return <>
        <Box css={styles.head} data-allocation-drop-head="" {...FOCUS_HOME_PROPS}>
            <Box css={styles.eyebrow}>{head.eyebrow}</Box>
            <Box css={styles.name}>{head.title}</Box>
            {head.meta !== "" && <Box css={styles.when}>{head.meta}</Box>}
        </Box>
        {/* While the head has scrolled out of the pane's body, its bar says what is dragged or picked. */}
        <PinnedBar lead={head.eyebrow} title={head.title} />
        <Box css={styles.section} data-allocation-drop-list="">
            {fits.map(fit => <DropRow key={fit.key} {...part} target={{ kind: "resource", resource: fit.key }} rank={fit.rank} name={fit.name} why={fit.why} book={!dragging} />)}
            {head.fits && fits.length === 0 && <Box css={styles.absent} data-allocation-drop-none="">
                {args.fit.error !== undefined || drag.unavailable !== undefined ? "fits unavailable" : drag.answer === undefined ? CHECKING : `no ${one(words.nouns.resource)} has a gap that fits`}
            </Box>}
            <Box css={styles.line} data-allocation-drop-hint="">{head.hint}</Box>
        </Box>
    </>;
}

/**
 * A fit in the drop list: a drop target as its resource's row is (A26) — the
 * board's one drop target, so a drag resting on it draws the resource's links
 * and marks its bins as its row does (A29, A65) — and with a pick its Book (A34).
 */
function DropRow({ args, styles, target, rank, name, why, book }: Part & { target: Extract<Target, { kind: "resource" }>; rank: number; name: string; why: string; book: boolean }) {
    const { drag } = args;
    const { veto, options } = dropTarget(drag, target);
    const ref = useDropCell(drag.enabled ? rowCoord(drag.surface, target.resource) : null, false, veto, undefined, options);
    return <Box ref={ref} css={styles.dropRow} data-allocation-drop-row={target.resource}>
        <Box as="span" css={styles.dropRank}>{rank}</Box>
        <Box as="span" data-drop-row="name">{name}</Box>
        <Box as="span" data-drop-row="action">{book && args.commands.canEdit() && <Button size="xs" variant="outline" disabled={args.retained} onClick={() => args.book(target)}>Book</Button>}</Box>
        <Box as="span" data-drop-row="why">{why}</Box>
    </Box>;
}

/** A bin (A56–A59): its head and actions, its banners, the Bin section, Assigned to, the other gaps that fit, its arrival's details and its `was` line. */
function BinDetails({ id, bin, ...part }: Part & { id: string; bin: Bin }) {
    const { args, styles, words } = part;
    const { context, held, domain, commands, issues, day, plan, fit } = args;
    const nouns = words.nouns;
    const binLock = commands.binLocked(id);
    const editable = commands.canEdit() && binLock === undefined;
    const committed = held?.bins.get(id);
    const draft = committed === undefined || !domain.sameBin(committed, bin);
    const parts = partsOf(bin);
    const current = parts[0]?.key;
    const at = resourcesAt(args, parts.map(p => p.key));
    const status = binStatus(bin, committed, domain.sameBin, at.map(r => r.line), nouns);
    const code = binCode(context, bin, nouns);
    const arrival = bin.arrival.type === "some" ? context.arrivals.get(bin.arrival.value) : undefined;
    const refused = refusalsOf(args, id);
    const lockBanner = lockBannerOf(args, id);
    const banners = [...lockBanner, ...refused.banners, ...bannersOf({ issues, bin: { id, code }, resources: at, day, words })];
    // Its connector's question (A23, F1): asked as the bin was selected; its answer ranks the other gaps (A59).
    const asked = placeAsk(plan, { kind: "port", bin: id });
    const alternatives = alternativesOf(asked === undefined ? undefined : fit.answer(asked.ask), current, context);
    const moves = linkedQuantity(bin, undefined)?.from !== undefined;
    // Find a fit (A74): a bin's action while its parts leave some of it unallocated. It edits nothing, so a day that takes no edit offers it too.
    const find = args.onFind !== undefined && compareFloat(remainderOf(bin), 0) > 0 ? args.onFind : undefined;
    return <>
        <ScheduleInspectorHead styles={styles} kind={{ name: committed === undefined ? `New ${one(nouns.bin)}` : `${nouns.bin.one} ${id}`, icon: "box" }} title={`${code} · ${words.quantity(bin.quantity)}`}
            when={arrival?.meta.type === "some" ? arrival.meta.value : undefined} status={statusOf(status)} pending={status.pending} home>
            {(editable || find !== undefined) && <Box css={styles.headActions} data-allocation-bin-actions="">
                {/* Each an edit: off while main is retained (CL8), as the fields are. */}
                {editable && bin.parts.size > 0 && <Button size="xs" variant="outline" disabled={args.retained} onClick={() => commands.unlink(id)}><FontAwesomeIcon icon={faLinkSlash} />Unlink</Button>}
                {editable && committed !== undefined && draft && <Button size="xs" variant="outline" disabled={args.retained} onClick={() => commands.revert(id)}><FontAwesomeIcon icon={faRotateLeft} />Revert</Button>}
                {editable && <Button size="xs" variant="outline" disabled={args.retained} onClick={() => commands.remove(id)}><FontAwesomeIcon icon={faXmark} />Back to {nouns.arrival.other}</Button>}
                {find !== undefined && <Button size="xs" variant="outline" data-allocation-find="" onClick={() => find(id)}>
                    <FontAwesomeIcon icon={faMagnifyingGlass} />{args.finding?.(id) === true ? "Finding…" : "Find a fit"}
                </Button>}
            </Box>}
        </ScheduleInspectorHead>
        <Banners styles={styles} banners={banners} />
        <BinSection {...part} id={id} bin={bin} committed={committed} refused={refused.fields} breaches={refused.breaches} />
        <AssignedTo {...part} id={id} bin={bin} current={current} at={at[0]} breaches={refused.breaches} />
        <Box css={styles.section} data-allocation-alternatives="">
            <Box css={styles.sectionHead}>{bin.parts.size > 0 ? "Other gaps that fit" : "Gaps that fit"}</Box>
            {alternatives === undefined ? <Box css={styles.absent}>{fit.error !== undefined ? "fits unavailable" : CHECKING}</Box>
                : alternatives.length === 0 ? <Box css={styles.absent}>no other free gap is long enough</Box>
                    : alternatives.map(o => <Box key={o.key} css={styles.option} data-ranked="" data-allocation-alternative={o.key}>
                        <Box as="span" css={styles.rank}>{o.rank}</Box>
                        <Box css={styles.optionText}><Box css={styles.optionName}>{o.name}</Box><Box css={styles.optionLine} title={o.why}>{o.why}</Box></Box>
                        {editable ? <Button size="xs" variant="outline" disabled={args.retained} onClick={() => commands.link(id, o.key, undefined)}>{moves ? "Move" : "Link"}</Button> : <span />}
                    </Box>)}
        </Box>
        {arrival !== undefined && arrival.details.length > 0 && <Box css={styles.section} data-allocation-details="">
            <Box as="dl" css={styles.rows}>{arrival.details.map((detail, i) => <Fragment key={i}>
                <Box as="dt" css={styles.rowLabel}>{detail.label}</Box><Box as="dd" css={styles.rowValue} data-text="">{detail.value}</Box>
            </Fragment>)}</Box>
        </Box>}
        {draft && <Box css={styles.was} data-allocation-was=""><span>{wasLine(committed, context, words)}</span></Box>}
    </>;
}

/**
 * The Bin section (A57): its key, printed — what Search Records finds it by
 * (#1398) — its lane — the shared segments, a change its lane's slot in the
 * same hour — its time — the shared stepper, a slot at a time — and its
 * quantity, each a field of the shared form; on a day that takes no edit its
 * lane, by its name, and its time are printed as the form prints every field,
 * with no segments or stepper (the hand retest); then the row's own
 * fields, the bin kind's form over its `fields` — each field a refusal names
 * (`refused`) ringed, the app's words for it under it, the quantity's among
 * them — and the app's columns as rows; or, with the bin kind's
 * own `inspector`, that form over the row in place of the quantity, the
 * fields and the rows. A number outside its field's bounds is said in the tone
 * the bin's Save stands in (`breaches`, #1585), and the quantity takes the
 * keyboard where an issue gone to names the kind's field it is.
 */
function BinSection({ id, bin, committed, refused, breaches, ...part }: Part & {
    id: string; bin: Bin; committed: Bin | undefined; refused: RefusedFields; breaches: "warn" | "error";
}) {
    const { args, styles, words } = part;
    const { value, slots, plan, commands, day, context, shown } = args;
    const nouns = words.nouns;
    const editable = commands.canEdit() && commands.binLocked(id) === undefined;
    const form = value.bin.kind.inspector.type === "some" ? value.bin.kind.inspector.value : undefined;
    // Its lane's slots, in time order, and the one it is in.
    const laneSlots = useCallback((lane: string) => slots.filter(s => s.lane === lane), [slots]);
    const own = laneSlots(bin.lane);
    const index = own.findIndex(s => s.bins.includes(id));
    const { move } = commands;
    const toSlot = useCallback((lane: string, k: number) => {
        const slot = laneSlots(lane)[k];
        if (slot !== undefined) move(id, lane, landing(slots, plan, lane, slot.at, id));
    }, [laneSlots, move, id, slots, plan]);
    // The lanes the narrowing shows, and its own (A92).
    const lanes = value.lanes.filter(l => shown.lanes.type === "none" || shown.lanes.value.has(l.key) || l.key === bin.lane);
    // The quantity a split or partly allocated bin keeps is what its parts take; a bin wholly on one resource takes its part with it.
    const parts = partsOf(bin);
    const whole = parts.length === 1 && compareFloat(parts[0]!.quantity, bin.quantity) === 0;
    const min = whole ? 0 : parts.reduce((n, p) => n + p.quantity, 0);
    // What the bin kind's form holds its quantity to (#1585): the least and the most a hint gives its field — the least the
    // parts take where that is the higher, never past the most — so a quantity they don't hold is said under the field.
    const bounds = useMemo(() => {
        const field = getSomeorUndefined(value.bin.kind.schedule.quantity);
        const spec = field === undefined ? undefined : value.bin.kind.fields.find(s => s.path.length === 1 && keyEqual(s.path[0]!, field));
        return spec?.editor.type === "number" ? { least: getSomeorUndefined(spec.editor.value.min), most: getSomeorUndefined(spec.editor.value.max) } : {};
    }, [value.bin.kind]);
    const most = bounds.most;
    const higher = bounds.least !== undefined && compareFloat(bounds.least, min) > 0 ? bounds.least : min;
    const least = most !== undefined && compareFloat(higher, most) > 0 ? most : higher;
    // The stepper's help says how it steps: a day that takes no edit has no stepper, and says nothing of it.
    const help = editable ? stepHelp(own, bin.lane, value.every, day, words) : undefined;
    // The field an issue gone to asks for (#1585): the kind's quantity is drawn here, its row's other fields by the form
    // under it, which reads its own.
    const asked = useFieldAsk(value.bin.kind.key, id);
    const quantityField = getSomeorUndefined(value.bin.kind.schedule.quantity);
    const focus = asked !== undefined && quantityField !== undefined && keyEqual(asked, quantityField) ? "quantity" : undefined;
    // What a refusal says of the kind's quantity, which this form draws as its own: ringed here, the app's words under it.
    const quantityRefused = quantityField === undefined ? undefined : refused.get(quantityField);
    const quantityIssues = useMemo((): RefusedFields => (quantityRefused === undefined ? NO_REFUSED_FIELDS : new Map([["quantity", quantityRefused]])), [quantityRefused]);
    const quantityLabel = nouns.quantity;
    const keyLabel = args.m.binKey();
    const specs = useMemo(() => Fields.specs(BIN_FIELDS, {
        key: Fields.readonly({ label: keyLabel }),
        lane: Fields.reference({ label: nouns.lane.one, of: "lanes" }),
        at: Fields.readonly({ label: `${nouns.bin.one} time`, ...(help === undefined ? {} : { help }) }),
        quantity: Fields.number({ label: quantityLabel, min: least, ...(most === undefined ? {} : { max: most }), step: 1,
            ...(context.unit === "" ? {} : { unit: context.unit }) }),
    }, form !== undefined ? ["quantity"] : []), [keyLabel, nouns.lane.one, nouns.bin.one, help, quantityLabel, least, most, context.unit, form]);
    // Every lane by its name: what a lane the form prints says.
    const laneNames = useMemo(() => ({ lanes: value.lanes.map(l => ({ key: l.key, label: l.label })) }), [value.lanes]);
    const stepper = useSlotRecipe({ key: "stepper" })({ tone: "neutral", size: "md" }) as unknown as Styles;
    const hourly = value.every.type === "hours" && compareFloat(value.every.value, 1) === 0;
    const earlier = hourly ? "One hour earlier" : "One slot earlier", later = hourly ? "One hour later" : "One slot later";
    const renderControl = useCallback((spec: FieldSpecValue): ReactNode | undefined => {
        // A day that takes no edit — a published one — prints its lane and its time as the rest of the form is printed: no
        // segments or stepper, whose controls, though off, looked editable (the hand retest).
        if (!editable) return undefined;
        if (spec.path[0] === "lane") {
            return <Seg fullWidth label={nouns.lane.one} scope="allocation" name="inspector-lane" items={lanes.map(l => ({ key: l.key, label: l.label, disabled: !editable }))}
                active={bin.lane} onPick={lane => { if (lane !== bin.lane) toSlot(lane, Math.max(0, index)); }} />;
        }
        if (spec.path[0] === "at") {
            // Its fieldset turns its buttons off while main is retained (CL8); marked, the strip looks off as the fields beside it do.
            return <Box css={stepper.root} data-allocation-stepper="" data-disabled={args.retained ? "" : undefined}>
                <chakra.button type="button" css={stepper.button} aria-label={earlier} title={earlier} disabled={!editable || index <= 0}
                    onClick={() => toSlot(bin.lane, index - 1)}><FontAwesomeIcon icon={faMinus} /></chakra.button>
                <Box as="span" css={stepper.value} data-allocation-time="">{timeText(bin.at)}</Box>
                <chakra.button type="button" css={stepper.button} aria-label={later} title={later} disabled={!editable || index < 0 || index >= own.length - 1}
                    onClick={() => toSlot(bin.lane, index + 1)}><FontAwesomeIcon icon={faPlus} /></chakra.button>
            </Box>;
        }
        return undefined;
    }, [nouns.lane.one, lanes, editable, bin.lane, bin.at, toSlot, index, own.length, stepper, earlier, later, args.retained]);
    const { setQuantity } = commands;
    // A quantity under what its parts take, or under nothing, its command refuses: the field says what they take, and
    // shows what the bin holds. One past a hint's bound is the draft's, flagged as it stands.
    const format = useFormatters();
    const fieldWords = useMemo((): FieldFormWords => ({ ...format, m: fieldFormMessages }), [format]);
    const onChange = useCallback((path: readonly string[], next: unknown) => {
        if (path[0] !== "quantity" || setQuantity(id, next as number)) return undefined;
        return compareFloat(next as number, min) < 0 ? fieldBreachText({ side: "min", bound: min }, fieldWords) : undefined;
    }, [setQuantity, id, min, fieldWords]);
    const shownKey = words.key(id);
    const shownValue = useMemo(() => ({ key: shownKey, lane: bin.lane, at: bin.at, quantity: bin.quantity }), [shownKey, bin.lane, bin.at, bin.quantity]);
    // What the drafts began from: the bin as the day holds it, or nothing for a new one, every field of which is a draft.
    const baseline = useMemo(() => committed === undefined ? {} : { key: shownKey, lane: committed.lane, at: committed.at, quantity: committed.quantity }, [committed, shownKey]);
    // Off while main is retained (CL8): the board takes no edit until it lands.
    return <chakra.fieldset css={[styles.edits, styles.fields]} disabled={args.retained} data-allocation-bin-section="">
        <Box css={styles.sectionHead}>{nouns.bin.one}</Box>
        <FieldForm specs={specs} value={shownValue} baseline={baseline} options={laneNames} onChange={onChange} readOnly={!editable} renderControl={renderControl}
            issues={quantityIssues} focus={focus} breaches={breaches} />
        {form !== undefined ? <CustomBin {...part} id={id} bin={bin} form={form} /> : <>
            <RowFields {...part} id={id} bin={bin} committed={committed} refused={refused} breaches={breaches} />
            <ValueRows {...part} bin={bin} />
        </>}
    </chakra.fieldset>;
}

/**
 * The row's own fields (`Builder Interfaces Spec.md` §1, rule 2): the bin kind's form over its `fields` but its quantity,
 * the Bin section's (#1585), each edit one command, a draft until Save, and each field a refusal names ringed (#1525),
 * the app's words for it under it — the one a refusal gone to names taking the keyboard as the form draws it — and a
 * number outside its bounds said in the
 * tone the bin's Save stands in (`breaches`).
 */
function RowFields({ args, id, bin, committed, refused, breaches }: Part & {
    id: string; bin: Bin; committed: Bin | undefined; refused: RefusedFields; breaches: "warn" | "error";
}) {
    const { value, commands } = args;
    const { field } = commands;
    const onChange = useCallback((path: readonly string[], next: unknown) => { field(id, path, next); }, [field, id]);
    const focus = useFieldAsk(value.bin.kind.key, id);
    const specs = useMemo(() => {
        const quantity = getSomeorUndefined(value.bin.kind.schedule.quantity);
        return value.bin.kind.fields.filter(spec => quantity === undefined || !keyEqual(spec.path[0]!, quantity));
    }, [value.bin.kind]);
    if (specs.length === 0) return null;
    return <FieldForm specs={specs} value={bin.row} baseline={committed?.row ?? {}} onChange={onChange} readOnly={!commands.canEdit() || commands.binLocked(id) !== undefined} issues={refused} focus={focus}
        breaches={breaches} />;
}

/** The app's columns as rows (A57): each column's text, in warn-text 600 when its tone warns; read through the app's callbacks over the bin's row. */
function ValueRows({ args, styles, bin }: Part & { bin: Bin }) {
    const { value, domain } = args;
    const read = useCallback(() => {
        const bytes = domain.encodeRow(bin.row);
        return value.columns.map(column => {
            const tone = column.tone.type === "some" ? column.tone.value(bytes) : undefined;
            return { key: column.key, label: column.label, text: column.text(bytes), warn: tone?.type === "some" && (tone.value.type === "warning" || tone.value.type === "danger") };
        });
    }, [value.columns, domain, bin.row]);
    const { result } = useTrackedEvaluation(read);
    // A column that fails shows nothing, as the Table's does.
    if (!result.ok || result.value.length === 0) return null;
    return <Box as="dl" css={styles.rows} data-allocation-values="">{result.value.map(row => <Fragment key={row.key}>
        <Box as="dt" css={styles.rowLabel}>{row.label}</Box>
        <Box as="dd" css={styles.rowValue} data-tone={row.warn ? "warning" : undefined}>{row.text}</Box>
    </Fragment>)}</Box>;
}

/** The bin kind's own form (`Schedule.events(record, { …, inspector })`): over the bin's row, its writer one command of the bins' session — a draft until Save, never a write of the record. */
function CustomBin({ args, styles, id, bin, form, words }: Part & { id: string; bin: Bin; form: Extract<InspectorArgs["value"]["bin"]["kind"]["inspector"], { type: "some" }>["value"] }) {
    const { domain, commands, storageKey } = args;
    // The writer stays the same function while the bin does: the latest commands run it.
    const live = useRef(commands);
    live.current = commands;
    const bytes = useMemo(() => domain.encodeRow(bin.row), [domain, bin.row]);
    const write = useCallback((edited: Uint8Array): null => { live.current.row(id, edited); return null; }, [id]);
    const read = useCallback(() => form(bytes, write), [form, bytes, write]);
    const { result } = useTrackedEvaluation(read);
    if (!result.ok) return <Box role="alert" css={styles.error}>The {one(words.nouns.bin)} form could not be rendered.</Box>;
    return <chakra.fieldset css={styles.edits} disabled={!commands.canEdit() || commands.binLocked(id) !== undefined} data-allocation-bin-form="">
        <Box css={styles.custom}><EastChakraComponent value={result.value} storageKey={`${storageKey}.inspector.bin.${id}`} /></Box>
    </chakra.fieldset>;
}

/** The shared meter's track, its fill in the load's tone, and the min tick (A58). */
function Meter({ styles, at, tone }: { styles: Styles; at: ResourceAt; tone: "brand" | "warning" | "danger" }) {
    const meter = useSlotRecipe({ key: "meter" })({ thickness: "md", tone }) as unknown as Styles;
    const { row, load } = at;
    const fill = row.max > 0 ? Math.min(100, load.fill / row.max * 100) : 0, tick = row.max > 0 ? Math.min(100, row.min / row.max * 100) : 0;
    return <Box css={styles.meter} data-allocation-meter="" role="img" aria-label={`${row.label}: ${Math.round(fill)}% of its max`}>
        <Box css={meter.track}><Box css={meter.fill} style={{ width: `${fill}%` }} /></Box>
        <Box css={styles.meterTick} style={{ left: `${tick}%` }} data-allocation-min="" />
    </Box>;
}

/**
 * The job before the day · Hold · the next job (A58, A62): each labelled in the app's words, as the Timeline's legend
 * names them — `Prior job` · `Hold` · `Next job` unless the app's `labels` say otherwise (review of #1481, finding 7).
 */
function Facts({ styles, at, words, day, horizonEnd }: { styles: Styles; at: ResourceAt; words: InspectorWords; day: Date; horizonEnd: Date }) {
    const facts = factsOf(at, day, horizonEnd, words);
    return <Box as="dl" css={styles.rows} data-allocation-facts="">
        <Box as="dt" css={styles.rowLabel}>{words.nouns.priorJob}</Box><Box as="dd" css={styles.rowValue}>{facts.before}</Box>
        <Box as="dt" css={styles.rowLabel}>{words.nouns.hold}</Box><Box as="dd" css={styles.rowValue} data-absent={facts.hold.absent ? "" : undefined}>{facts.hold.text}</Box>
        <Box as="dt" css={styles.rowLabel}>{words.nouns.nextJob}</Box><Box as="dd" css={styles.rowValue} data-tone={facts.next.warn ? "warning" : undefined}>{facts.next.text}</Box>
    </Box>;
}

/** A resource's bins today (A58, A62): a click selects one; the inspected one bold. */
function Mates({ args, styles, words, resource, current }: Part & { resource: string; current: string | undefined }) {
    const mates = matesOf(args.plan, args.held, resource, args.context, words);
    if (mates.length === 0) return <Box css={styles.absent}>no {other(words.nouns.bin)} today</Box>;
    return <Box css={styles.mates} data-allocation-mates="">{mates.map(mate => <chakra.button key={mate.id} type="button" css={styles.mate} title={mate.tip}
        data-current={mate.id === current ? "" : undefined} data-allocation-mate={mate.id} onClick={() => args.inspect({ type: "bin", id: mate.id })}>
        <span data-mate="time">{mate.time}</span><span data-mate="lane">{mate.lane}</span><span data-mate="code">{mate.code}</span><span data-mate="quantity">{mate.quantity}</span>
    </chakra.button>)}</Box>;
}

/**
 * Assigned to (A58): the resource field — its name, or `+ Choose a resource`
 * in warn — which opens the shared Chooser in the pane, every section of it
 * the fit's answer, as the Table's chevron does (A48); then the fill and its
 * meter, the group line, the jobs before and after the day and the hold between, the resource's bins today
 * and the batch line. Not linked: the field, and the layout's hint.
 */
function AssignedTo({ id, bin, current, at, breaches, ...part }: Part & {
    id: string; bin: Bin; current: string | undefined; at: ResourceAt | undefined; breaches: "warn" | "error";
}) {
    const { args, styles, words, horizonEnd } = part;
    const { commands, context, fit, chooser, setChooser, day } = args;
    const nouns = words.nouns;
    const editable = commands.canEdit() && commands.binLocked(id) === undefined;
    // Its resource field is off, its Chooser closed, while main is retained (CL8).
    const open = chooser === id && editable && !args.retained;
    // The question the Table's resource cell asks (A48): the bin placed with what its link carries.
    const quantity = linkedQuantity(bin, current)?.quantity ?? bin.quantity;
    const ask = useMemo(() => variant("place", { subject: variant("bin", id), quantity }), [id, quantity]);
    const { ask: asking } = fit;
    useEffect(() => { if (open) asking(ask); }, [open, ask, asking, args.plan]);
    const sections = open ? resourceChoices({ context, words, binRow: true, current, answer: fit.answer(ask), failure: fitFailure(fit, ask), shown: args.shown.resources }) : [];
    // Closed from its keys or by a choice, the Chooser gives the focus back to the field, as a popover gives it to its trigger:
    // the field drawn once it has closed, linked or not.
    const fieldRef = useRef<HTMLButtonElement>(null);
    const refocus = useRef(false);
    useLayoutEffect(() => {
        if (!refocus.current || open) return;
        refocus.current = false;
        fieldRef.current?.focus({ preventScroll: true });
    });
    const close = () => { refocus.current = true; setChooser(undefined); };
    const name = current === undefined ? undefined : context.resources.get(current)?.label ?? current;
    // Off on a published day too, where it prints the resource; switched off while main is retained, it is marked, so it
    // looks off as the fields beside it do.
    const field = <chakra.button ref={fieldRef} type="button" css={styles.resourceField} data-unlinked={current === undefined ? "" : undefined} data-allocation-resource-field=""
        data-disabled={editable && args.retained ? "" : undefined} disabled={!editable || args.retained} aria-haspopup="listbox" aria-expanded={open} title={`Choose the ${one(nouns.resource)} · the same list as the Table’s chevron`}
        onClick={() => setChooser(open ? undefined : id)}>
        <span>{name ?? `+ Choose ${a(nouns.resource)}`}</span>
        {editable && <FontAwesomeIcon icon={open ? faChevronUp : faChevronDown} />}
    </chakra.button>;
    const choices = open && <Chooser sections={sections} placeholder={`Find ${a(nouns.resource)}`} surface="inline" autoFocus
        onChoose={key => { close(); if (key !== current) commands.link(id, key, current); }} onClose={close} />;
    // `Split…` (A71, #1362) on every bin with something to split: the remainder, or with none some of its largest part, onto another resource —
    // off while main is retained (CL8), as the fields are.
    const remainder = remainderOf(bin);
    const split = editable && splitOf(bin) !== undefined ? <SplitPopover id={id} bin={bin} context={context} plan={args.plan} commands={commands} fit={fit} words={words}
        shown={args.shown.resources} trigger={label => <chakra.button type="button" css={styles.link} disabled={args.retained} data-allocation-split-open="" title={label}>
            <FontAwesomeIcon icon={faArrowsSplitUpAndLeft} />Split…
        </chakra.button>} /> : undefined;
    const opener = current !== undefined && at !== undefined
        ? <chakra.button type="button" css={styles.link} onClick={() => args.inspect({ type: "resource", key: current })}>Open {one(nouns.resource)}<FontAwesomeIcon icon={faArrowRight} /></chakra.button>
        : undefined;
    const head = <Box css={styles.sectionRow}>
        <Box css={styles.sectionHead}>Assigned to</Box>
        {(split !== undefined || opener !== undefined) && <Box as="span" css={styles.sectionActions}>{split}{opener}</Box>}
    </Box>;
    if (current === undefined || at === undefined) {
        return <Box css={styles.section} data-allocation-assigned="">
            {head}
            <Box css={styles.sectionRow}>{field}</Box>
            {choices}
            <Box css={styles.line}>{args.layout === "table" ? "Or use the chevron on its row in the table." : `Or drag the ${one(nouns.bin)}’s connector onto ${a(nouns.resource)} row.`}</Box>
        </Box>;
    }
    const tone = at.line.over ? "danger" : at.line.under ? "warning" : undefined;
    return <Box css={styles.section} data-allocation-assigned="">
        {head}
        <Box css={styles.sectionRow}>{field}<Box as="span" css={styles.fill} data-tone={tone} data-allocation-fill="">{words.load(at.load.fill, at.row)}</Box></Box>
        {choices}
        <Meter styles={styles} at={at} tone={tone === "danger" ? "danger" : tone === "warning" ? "warning" : "brand"} />
        <Box css={styles.line}>{groupLine(at.row, words)}</Box>
        <Facts styles={styles} at={at} words={words} day={day} horizonEnd={horizonEnd} />
        <Box css={styles.sectionHead}>On this {one(nouns.resource)} today</Box>
        <Mates {...part} resource={current} current={id} />
        <Box css={styles.line} data-allocation-batch="">{batchLine(at.load, words)}</Box>
        <Parts {...part} id={id} bin={bin} remainder={remainder} breaches={breaches} />
    </Box>;
}

/**
 * A bin's parts (A70, A71): each part's quantity a field of the shared form,
 * in its resources' order, labelled by its resource; its Clear unlinks the
 * part, as nothing on it does; each holds at most itself and the remainder —
 * one typed past it refused, the field saying so, and one stored past it said
 * in the tone the bin's Save stands in (`breaches`, #1585). Then what the
 * parts leave unallocated, in warn. Every edit is a command.
 */
function Parts({ args, styles, words, id, bin, remainder, breaches }: Part & { id: string; bin: Bin; remainder: number; breaches: "warn" | "error" }) {
    const { context, commands, held } = args;
    const editable = commands.canEdit() && commands.binLocked(id) === undefined;
    const code = binCode(context, bin, words.nouns);
    const keys = useMemo(() => [...bin.parts.keys()], [bin.parts]);
    // Each part's field: its resource's name, from none to what it holds and the remainder together.
    const specs = useMemo(() => Fields.specs(partsType(keys), Object.fromEntries(keys.map(key => [key,
        Fields.number({ label: context.resources.get(key)?.label ?? key, min: 0, max: (bin.parts.get(key) ?? 0) + remainder, step: 1,
            ...(context.unit === "" ? {} : { unit: context.unit }) })]))), [keys, bin.parts, remainder, context]);
    const value = useMemo(() => Object.fromEntries(keys.map(key => [key, some(bin.parts.get(key)!)])), [keys, bin.parts]);
    // What the drafts began from: the parts as the day holds the bin, none where it held nothing.
    const committed = held?.bins.get(id);
    const baseline = useMemo(() => committed === undefined ? undefined : Object.fromEntries(keys.map(key => {
        const was = committed.parts.get(key);
        return [key, was === undefined ? none : some(was)];
    })), [committed, keys]);
    const { setPart, unlink } = commands;
    const onChange = useCallback((path: readonly string[], next: unknown) => {
        const key = path[0];
        if (key === undefined || !bin.parts.has(key)) return;
        const part = next as option<number>;
        if (part.type === "none") unlink(id, key); else setPart(id, key, part.value);
    }, [bin.parts, id, setPart, unlink]);
    // The form's Clear is a part's Unlink, in the Table's words for it (A84).
    const format = useFormatters();
    const formWords = useMemo((): FieldFormWords => ({ ...format, m: { ...fieldFormMessages, clear: ({ label }) => `Unlink ${code} from ${label}` } }), [format, code]);
    // Off while main is retained (CL8), as the bin's own fields are.
    return <chakra.fieldset css={[styles.edits, styles.parts]} disabled={args.retained} data-allocation-parts="">
        <Box css={styles.sectionHead}>Parts</Box>
        <FieldForm specs={specs} value={value} baseline={baseline} onChange={onChange} readOnly={!editable} words={formWords} breaches={breaches} refusesBreaches />
        {compareFloat(remainder, 0) > 0 && <Box css={styles.remainder} data-allocation-remainder="">{words.quantity(remainder)} unallocated</Box>}
    </chakra.fieldset>;
}

/** One booking or reservation in a list (A60, A61): its name and figure, its line, and its button. */
function ListOption({ styles, name, quantity, line, warn, children, testid }: { styles: Styles; name: string; quantity: string; line: string; warn: boolean; children: ReactNode; testid: string }) {
    return <Box css={styles.option} data-allocation-option={testid}>
        <Box css={styles.optionText}>
            <Box css={styles.optionName}><span>{name}</span><span data-option="quantity">{quantity}</span></Box>
            <Box css={styles.optionLine} data-tone={warn ? "warning" : undefined} title={line}>{line}</Box>
        </Box>
        {children}
    </Box>;
}

/** A free slot (A60): what it is, every arrival it can book, the five best resources to reserve it on, and the hint. */
function SlotDetails({ lane, at, ...part }: Part & { lane: string; at: Date }) {
    const { args, styles, words } = part;
    const { commands, fit, plan, held, context, day, slots, loads, shown } = args;
    const nouns = words.nouns;
    const editable = commands.canEdit();
    // The question a free row's resource cell asks (A48): a reservation in the slot, under the key Reserve there would make
    // (ruling 13) — none while that key is still to be made, or where none can be.
    const probe = args.reserving(lane, at);
    const asked = probe === undefined || "unkeyed" in probe ? undefined : probe;
    const { ask: asking } = fit;
    useEffect(() => { if (asked !== undefined) asking(asked.ask, asked.of); }, [asked, asking]);
    const reserve = asked === undefined ? undefined : reserveOptions(fit.answer(asked.ask, asked.of), loads, context, shown.resources, words);
    // None coming: a reservation in the slot has no key, the board's fit failed — said in its banner — or the record refused
    // the day with the probe on it (rule 10).
    const unkeyed = probe !== undefined && "unkeyed" in probe ? probe.unkeyed : undefined;
    const failure = asked === undefined ? undefined : fitFailure(fit, asked.ask, asked.of);
    const books = bookOptions({ plan, held, context, day, shown: shown.arrivals, words });
    const where = landing(slots, plan, lane, at, undefined);
    const run = (option: BookOption) => option.grip.kind === "arrival" ? commands.book(option.grip.arrival, lane, where, undefined) : commands.restore(option.grip.bin, lane, where, undefined);
    return <>
        <ScheduleInspectorHead styles={styles} kind={{ name: "Slot", icon: "clock" }} title={`${words.lane(lane)} · ${timeText(at)}`}
            when={`${dayLong(day)} · no ${one(nouns.arrival)} · no ${one(nouns.resource)}`} status={drawnStatus("Free", "neutral")} home />
        <Box css={styles.section} data-allocation-book="">
            <Box css={styles.sectionHead}>Book {a(nouns.arrival)}</Box>
            {books.length === 0 ? <Box css={styles.absent}>no {other(nouns.arrival)} to book</Box>
                : books.map(o => <ListOption key={o.key} styles={styles} name={o.code} quantity={o.quantity} line={o.line} warn={o.warn} testid={o.key}>
                    {editable ? <Button size="xs" variant="outline" disabled={args.retained} onClick={() => run(o)}>Book</Button> : <span />}
                </ListOption>)}
        </Box>
        <Box css={styles.section} data-allocation-reserve="">
            <Box css={styles.sectionHead}>Reserve {a(nouns.resource)}</Box>
            {reserve === undefined ? <Box css={styles.absent}>{unkeyed !== undefined ? unavailableLine(unkeyed)
                : failure === undefined ? CHECKING : fit.error !== undefined ? "fits unavailable" : unavailableLine(failure)}</Box>
                : reserve.length === 0 ? <Box css={styles.absent}>no {one(nouns.resource)} has a gap that fits</Box>
                    : reserve.map(o => <ListOption key={o.key} styles={styles} name={o.name} quantity={o.range} line={o.line} warn={false} testid={o.key}>
                        {editable ? <Button size="xs" variant="outline" disabled={args.retained} onClick={() => commands.reserve(lane, where, o.key)}>Reserve</Button> : <span />}
                    </ListOption>)}
            <Box css={styles.line}>Or drag {a(nouns.arrival)} or {a(nouns.resource)} from the library onto this row.</Box>
        </Box>
    </>;
}

/**
 * A reservation (A61): what it is, its key and its own fields — the bin
 * kind's, as a bin's are, each a refusal holding Save names ringed (#1525) —
 * the resource it holds with Remove and `Open resource →`, its fill and
 * meter, every arrival checked against the resource — one take of it, asked
 * of the day without the reservation — its `was` line and Revert.
 */
function ReservationDetails({ id, bin, ...part }: Part & { id: string; bin: Bin }) {
    const { args, styles, words } = part;
    const { commands, fit, plan, held, context, day, domain, shown, drag } = args;
    const nouns = words.nouns;
    const binLock = commands.binLocked(id);
    const editable = commands.canEdit() && binLock === undefined;
    const committed = held?.bins.get(id);
    const refused = refusalsOf(args, id);
    const form = args.value.bin.kind.inspector.type === "some" ? args.value.bin.kind.inspector.value : undefined;
    const status = reservationStatus(bin, committed, domain.sameBin, nouns);
    const resource = partsOf(bin)[0]?.key;
    const at = resource === undefined ? undefined : resourcesAt(args, [resource])[0];
    const name = resource === undefined ? undefined : context.resources.get(resource)?.label ?? resource;
    // What the resource takes (A61, ruled 17 Oct): one question, of the day without the reservation it would fill.
    const of = args.without(id);
    const ask = useMemo(() => resource === undefined ? undefined : variant("take", { resource }), [resource]);
    const { ask: asking } = fit;
    useEffect(() => { if (ask !== undefined) asking(ask, of); }, [ask, of, asking]);
    const answer = ask === undefined ? undefined : fit.answer(ask, of);
    const failure = ask === undefined ? undefined : fitFailure(fit, ask, of);
    const books = bookOptions({ plan, held, context, day, shown: shown.arrivals, words });
    // A committed bin the drafts removed is checked as its own drag into the reservation is: its own question, asked once the pane has rendered.
    const target: Target = { kind: "lane", lane: bin.lane, at: bin.at, card: id };
    const { verdict } = drag;
    useEffect(() => { for (const o of books) if (o.grip.kind === "removed") verdict(o.grip, target); },
        // The bookings and the drafts are the questions.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [plan, id]);
    // What the list says of an option; nothing for an arrival the landed answer names no verdict for, which it leaves out as
    // the Table's Chooser does (rule 6).
    const lineOf = (o: BookOption): { line: string; warn: boolean; enabled: boolean } | undefined => {
        if (resource === undefined) return { line: o.line, warn: o.warn, enabled: true };
        if (o.grip.kind === "arrival") {
            const reading = arrivalVerdict(answer, failure, o.grip.arrival);
            return reading === undefined ? undefined : readingLine(reading);
        }
        const v = drag.peek(o.grip, target);
        if (v.pending) return verdictLine(undefined);
        if (v.unavailable !== undefined) return { line: unavailableLine(v.unavailable), warn: true, enabled: false };
        return v.allowed ? { line: v.reason ?? o.line, warn: false, enabled: true } : { line: `doesn’t fit · ${v.reason ?? v.caption}`, warn: true, enabled: false };
    };
    const listed = books.flatMap((o) => { const said = lineOf(o); return said === undefined ? [] : [{ o, said }]; });
    const run = (o: BookOption) => o.grip.kind === "arrival" ? commands.fillWith(id, o.grip.arrival) : commands.restoreInto(o.grip.bin, id);
    const draft = committed !== undefined && !domain.sameBin(committed, bin);
    // Its key, printed, as a bin's is among its facts: what Search Records finds it by (#1398) — a new one's a draft, as its every field is.
    const keyLabel = args.m.binKey();
    const keySpecs = useMemo(() => Fields.specs(RESERVATION_FIELDS, { key: Fields.readonly({ label: keyLabel }) }), [keyLabel]);
    const shownKey = words.key(id);
    const keyValue = useMemo(() => ({ key: shownKey }), [shownKey]);
    const keyBaseline = useMemo(() => committed === undefined ? {} : { key: shownKey }, [committed, shownKey]);
    return <>
        <ScheduleInspectorHead styles={styles} kind={{ name: committed === undefined ? `New ${one(nouns.reservation)}` : `${nouns.reserved} slot`, icon: "bookmark" }}
            title={`${words.lane(bin.lane)} · ${timeText(bin.at)}`} when={name === undefined ? `${nouns.reserved} · no ${one(nouns.arrival)} yet` : `${nouns.reserved} on ${name} · no ${one(nouns.arrival)} yet`}
            status={statusOf(status)} pending={status.pending} home />
        {/* Its lock and refusals holding Save (#1525), over what it holds. */}
        <Banners styles={styles} banners={[...lockBannerOf(args, id), ...refused.banners]} />
        {/* Off while main is retained (CL8), as a bin's fields are. */}
        <chakra.fieldset css={[styles.edits, styles.fields]} disabled={args.retained} data-allocation-reservation="">
            <Box css={styles.sectionHead}>{nouns.reservation.one}</Box>
            <FieldForm specs={keySpecs} value={keyValue} baseline={keyBaseline} onChange={NO_EDIT} readOnly />
            {/* Its own fields, as a bin's: a field a refusal names is set right here. */}
            {form !== undefined ? <CustomBin {...part} id={id} bin={bin} form={form} />
                : <RowFields {...part} id={id} bin={bin} committed={committed} refused={refused.fields} breaches={refused.breaches} />}
        </chakra.fieldset>
        <Box css={styles.section} data-allocation-assigned="">
            <Box css={styles.sectionRow}>
                <Box css={styles.sectionHead}>Assigned to</Box>
                <Box as="span" css={styles.sectionRow}>
                    {editable && <Button size="xs" variant="outline" disabled={args.retained} title={`Remove the ${one(nouns.reservation)} · the slot becomes free`} onClick={() => commands.remove(id)}><FontAwesomeIcon icon={faXmark} />Remove</Button>}
                    {resource !== undefined && <chakra.button type="button" css={styles.link} onClick={() => args.inspect({ type: "resource", key: resource })}>Open {one(nouns.resource)}<FontAwesomeIcon icon={faArrowRight} /></chakra.button>}
                </Box>
            </Box>
            {at !== undefined && <>
                <Box css={styles.sectionRow}>
                    <Box as="span" css={styles.resourceName}>{at.row.label}</Box>
                    <Box as="span" css={styles.fill} data-tone={at.line.over ? "danger" : undefined} data-allocation-fill="">{words.load(at.load.fill, at.row)}</Box>
                </Box>
                <Meter styles={styles} at={at} tone={at.line.over ? "danger" : "brand"} />
                <Box css={styles.line}>{groupLine(at.row, words)}</Box>
            </>}
        </Box>
        <Box css={styles.section} data-allocation-book="">
            <Box css={styles.sectionHead}>Book {a(nouns.arrival)}</Box>
            {listed.length === 0 ? <Box css={styles.absent}>no {other(nouns.arrival)} to book</Box>
                : listed.map(({ o, said }) => <ListOption key={o.key} styles={styles} name={o.code} quantity={o.quantity} line={said.line} warn={said.warn} testid={o.key}>
                    {editable ? <Button size="xs" variant="outline" disabled={!said.enabled || args.retained} onClick={() => run(o)}>Book</Button> : <span />}
                </ListOption>)}
            {name !== undefined && <Box css={styles.line}>Each {one(nouns.arrival)} is checked against {name}. Book is off when it doesn’t fit.</Box>}
        </Box>
        {draft && <Box css={styles.was} data-allocation-was="">
            <span>{wasLine(committed, context, words)}</span>
            {editable && <Button size="sm" variant="outline" disabled={args.retained} onClick={() => commands.revert(id)}><FontAwesomeIcon icon={faRotateLeft} />Revert</Button>}
        </Box>}
    </>;
}

/** A resource (A62): its status, its group and range, its banners, today's fill and meter, the jobs before and after the day and the hold, its bins today and the hint. */
function ResourceDetails({ resource, ...part }: Part & { resource: string }) {
    const { args, styles, words, horizonEnd } = part;
    const nouns = words.nouns;
    const at = resourcesAt(args, [resource])[0];
    if (at === undefined) return null;
    const status = resourceStatus(at.load, at.line);
    const banners = bannersOf({ issues: args.issues, resources: [at], day: args.day, words });
    const idle = Number(at.load.bins) === 0;
    const hint = at.load.state.type === "busy" && idle ? `Busy ${other(nouns.resource)} take no load until their current job is released.`
        : args.layout === "table" ? `Choose it with the ${one(nouns.resource)} chevron on a row, or drag it from the Library onto a row.`
            : `Drag ${a(nouns.bin)}’s connector or ${a(nouns.arrival)} onto this row to load it.`;
    return <>
        <ScheduleInspectorHead styles={styles} kind={{ name: nouns.resource.one, icon: "cube" }} title={at.row.label} when={groupLine(at.row, words)} status={statusOf(status)} home />
        <Banners styles={styles} banners={banners} />
        <Box css={styles.section} data-allocation-fill-section="">
            <Box css={styles.sectionRow}>
                <Box css={styles.sectionHead}>Today's fill</Box>
                <Box as="span" css={styles.fill} data-tone={at.line.over ? "danger" : undefined} data-allocation-fill="">{words.load(at.load.fill, at.row)}</Box>
            </Box>
            <Meter styles={styles} at={at} tone={at.line.over ? "danger" : "brand"} />
            <Facts styles={styles} at={at} words={words} day={args.day} horizonEnd={horizonEnd} />
        </Box>
        <Box css={styles.section} data-allocation-bins="">
            <Box css={styles.sectionHead}>{nouns.bin.other} on it today</Box>
            <Mates {...part} resource={resource} current={undefined} />
            <Box css={styles.line}>{hint}</Box>
        </Box>
    </>;
}

/** Nothing selected (A63): the day, the board's title and size, its four counts, the narrowing's note and three hints. */
function Summary({ args, styles, words }: Part) {
    const { value, plan, held, domain, loads, issues, shown } = args;
    const nouns = words.nouns;
    const stats = summaryStats({ plan, held, sameBin: domain.sameBin, loads, issues, refused: args.refusals.length, words });
    const count = (keys: option<Set<string>>, total: number) => keys.type === "none" ? total : keys.value.size;
    const note = narrowingNote([
        { shown: count(shown.lanes, value.lanes.length), total: value.lanes.length, noun: nouns.lane },
        { shown: count(shown.resources, value.resources.length), total: value.resources.length, noun: nouns.resource },
        { shown: count(shown.arrivals, value.arrivals.length), total: value.arrivals.length, noun: nouns.arrival },
    ]);
    return <>
        <ScheduleInspectorHead styles={styles} kind={{ name: `Plan · ${dayLong(args.day)}`, icon: "calendar-day" }} title={value.settings.title}
            when={summaryLine(value.lanes.length, value.resources.length, nouns)} home />
        <Box css={styles.stats} data-allocation-stats="">{stats.map(stat => <Box key={stat.key} css={styles.stat} data-allocation-stat={stat.key === "bins" ? "Bins" : stat.label}>
            <Box css={styles.statLabel}>{stat.label}</Box>
            <Box css={styles.statValue} data-tone={stat.tone}>{stat.value}</Box>
            <Box css={styles.statSub}>{stat.sub}</Box>
        </Box>)}</Box>
        {note !== undefined && <Box css={styles.note} data-allocation-scope="">{note}</Box>}
        <Box as="ul" css={styles.hints} data-allocation-hints="">{summaryHints(nouns).map(hint => <Box as="li" key={hint} css={styles.hint}>{hint}</Box>)}</Box>
    </>;
}

/**
 * Issues (A64): the refusals holding Save first (#1525), each its bin's code
 * and `Show →`, and its field and the app's message; then each group with its
 * mark and its count, each issue its title and `Show →`, its detail and its
 * fix — the resource Chooser of the bin it names, or Find a fit. With none of
 * either, `No issues`: never while Save is held.
 */
function IssuesTab(part: Part) {
    const { args, styles, words } = part;
    const groups = issueGroups(args.issues);
    const refusals = args.refusals;
    if (groups.length === 0 && refusals.length === 0) {
        // Until the day's bins and the check's record are read what the check finds is not known (#1595): the list shows it
        // is loading, and a read that failed is said on the board, once.
        if (args.read.state === "pending") return <Box css={styles.empty} data-allocation-issues-loading=""><PlaceholderShape kind="label" index={0} /></Box>;
        if (args.read.state === "failed") return null;
        return <Box css={styles.empty} data-allocation-issues-empty="">
            <Box as="span" css={styles.emptyIcon} aria-hidden="true"><FontAwesomeIcon icon={faCircleCheck} /></Box>
            <Box css={styles.emptyTitle}>No issues</Box>
            <Box css={styles.emptyHint}>Every {one(words.nouns.arrival)} sits within its gap and its max.</Box>
        </Box>;
    }
    return <Box css={styles.issues} data-allocation-issues="">
        {refusals.length > 0 && <Box css={styles.issueGroup} data-allocation-issue-group="refusals">
            <Box css={styles.issueHead} data-tone="warning">
                <FontAwesomeIcon icon={faTriangleExclamation} aria-hidden="true" /><span>Not saved yet</span><Box as="span" css={styles.issueCount}>{refusals.length}</Box>
            </Box>
            {refusals.map((refusal, i) => <Box key={i} css={styles.issue} data-allocation-issue="refusal">
                <Box css={styles.issueTop}>
                    <Box as="span" css={styles.issueTitle} title={refusal.title}>{refusal.title}</Box>
                    <chakra.button type="button" css={styles.link} onClick={() => args.onRefusal(refusal)}>Show<FontAwesomeIcon icon={faArrowRight} /></chakra.button>
                </Box>
                <Box css={styles.issueDetail}>{refusal.text}</Box>
            </Box>)}
        </Box>}
        {groups.map(group => <Box key={group.key} css={styles.issueGroup} data-allocation-issue-group={group.key}>
            <Box css={styles.issueHead} data-tone={group.tone}>
                {group.tone === "danger" ? <FontAwesomeIcon icon={faCircleExclamation} aria-hidden="true" /> : group.tone === "warning" ? <FontAwesomeIcon icon={faTriangleExclamation} aria-hidden="true" /> : null}
                <span>{group.label}</span><Box as="span" css={styles.issueCount}>{group.issues.length}</Box>
            </Box>
            {group.issues.map((issue, i) => <IssueItem key={i} {...part} issue={issue} />)}
        </Box>)}
    </Box>;
}

/** One issue (A64): its title and `Show →`, which selects its bin or resource; its detail; its fix. */
function IssueItem({ args, styles, words, issue }: Part & { issue: Issue }) {
    const { plan, held, context, commands } = args;
    const codeOfBin = (bin: string) => { const b = plan.bins.get(bin) ?? held?.bins.get(bin); return b === undefined ? bin : binCode(context, b, words.nouns); };
    const label = fixLabel(issue, codeOfBin, words.nouns);
    const show = issue.bin.type === "some" ? { type: "bin" as const, id: issue.bin.value }
        : issue.resource.type === "some" ? { type: "resource" as const, key: issue.resource.value } : undefined;
    const fix = issue.fix.type === "some" ? issue.fix.value : undefined;
    // The bin a fix opens the resource Chooser of: its own, or the one a resource's issue names to move.
    const chosen = fix?.type === "move" ? fix.value : fix?.type === "choose" && issue.bin.type === "some" ? issue.bin.value : undefined;
    const choose = chosen !== undefined && commands.canEdit() && commands.binLocked(chosen) === undefined && plan.bins.has(chosen) ? () => { args.inspect({ type: "bin", id: chosen }); args.setChooser(chosen); } : undefined;
    // Find a fit (A74): a Partly allocated issue's fix, and a Not linked one's beside its Choose, while the bin has some unallocated.
    // It edits nothing, so a day that takes no edit offers it too.
    const named = issue.bin.type === "some" ? plan.bins.get(issue.bin.value) : undefined;
    const find = issue.bin.type === "some" && named !== undefined && args.onFind !== undefined && (fix?.type === "find" || issue.kind.type === "unlinked")
        && compareFloat(remainderOf(named), 0) > 0 ? issue.bin.value : undefined;
    return <Box css={styles.issue} data-allocation-issue={issue.kind.type}>
        <Box css={styles.issueTop}>
            <Box as="span" css={styles.issueTitle} title={issue.title}>{issue.title}</Box>
            {show !== undefined && <chakra.button type="button" css={styles.link} onClick={() => args.inspect(show)}>Show<FontAwesomeIcon icon={faArrowRight} /></chakra.button>}
        </Box>
        <Box css={styles.issueDetail}>{issue.detail}</Box>
        {((choose !== undefined && label !== undefined) || find !== undefined) && <Box css={styles.issueActions}>
            {choose !== undefined && label !== undefined && <Button size="xs" variant="outline" onClick={choose}>{label}</Button>}
            {find !== undefined && <Button size="xs" variant="outline" data-allocation-find="" onClick={() => args.onFind!(find)}>
                {args.finding?.(find) === true ? "Finding…" : "Find a fit"}
            </Button>}
        </Box>}
    </Box>;
}
