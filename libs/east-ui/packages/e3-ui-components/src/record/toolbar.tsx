/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Record's toolbar (`Record - DX Proposal.md` FR2–FR7): left to right the
 * title and the count of the record's rows, the day picker where the Record
 * shows a day (east-workspace#1844), the rail over its slice, Colour by where
 * the page lists ways to colour the rows (east-workspace#2172), the status
 * line, the cases on the ticked rows (east-workspace#1915, B5), Add and
 * Delete, and the history bar — the Sheet's items taken as parts, beside the
 * Record's own. The app's own items (`toolbarItems`) are placed among them by
 * the frame (`index.tsx`): a start item after the title, an end item after
 * Add and Delete.
 *
 * The cases are those every ticked row that may act is offered through the
 * Record's action column, in the column's order: each the outline button Add
 * and Delete are, its icon where it has one and its verb — a form's ending in
 * `…`, a choice's caret after it — and every one off while a ticked row can't
 * act. A press takes a button's case on every ticked row at once, or opens a
 * form's fields or a choice's reasons once for them all, hung from the button.
 *
 * One row, folded by the shared ladder (#952): the rail gives way first, as
 * it does in every builder's toolbar; then the title's count goes, then Add
 * and Delete fold to their icons, then the day picker to its short label,
 * then the cases — the first to its icon, its verb its tooltip, and the rest
 * into the toolbar's shared More, every one where the first has no icon —
 * then the day picker to its icon, and the history folds last. While a case's
 * form or reasons hang open from the row, the cases keep their form, so what
 * they hang from stays. The status line takes the row's
 * slack and nothing more, so it never holds a fold back: a row short of room
 * cuts its words with an ellipsis, down to nothing — and says so
 * ({@link RecordToolbar.statusCut}), so the footer says them whole. It says a
 * refused gesture's words in the danger tone.
 *
 * The day picker is drawn only where the Record reads its cells at a day and
 * the page gives it a way to change the day: one day, its arrows a day a step,
 * its popover the Days panel alone. Away from the viewer's today its trigger
 * is tinted, and while drafts stand at days it does not show it carries the
 * pending dot, each such day marked in the panel with the legend beside them.
 *
 * In a phone's frame (`Mobile Builder Frame Spec.md` FR2) the row is the
 * title and the rail's summary, then at the row's end the day picker's icon,
 * the rail's Filters button and Add as its icon; the status line says its words in the
 * footer's band (FR5), Delete and the cases are not drawn — a phone has no
 * select column, and a row is deleted from the inspector, its cases taken in
 * its action cell — and the history is the toolbar's second row.
 *
 * @packageDocumentation
 */

import { Box, chakra, Portal, Tooltip, useRecipe, type SystemStyleObject } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faAngleDown, faMinus, faPlus } from "@fortawesome/free-solid-svg-icons";
import type { IconDefinition, IconName } from "@fortawesome/fontawesome-svg-core";
import { StringType, equalFor } from "@elaraai/east";
import type { ToolbarItem } from "@elaraai/east-ui-components";
import { HOST_RANK, ToolbarMore, useSlotStyles, type SlotStyles, type ToolbarMoreLine } from "@elaraai/east-ui-components/internal";
import { verbOf, type ActionCase } from "../sheet/actions/model.js";
import type { SheetDraftsElsewhere } from "../sheet/parts.js";
import type { SheetToolbarParts } from "../sheet/Toolbar.js";
import { TimeNavigator } from "../shared/time/navigation.js";
import { useCutOff } from "../shared/use-cut-off.js";
import { recordMessages as m } from "./messages.js";
import type { RecordNoun } from "./status.js";

const stringEqual = equalFor(StringType);

/**
 * The Record's own fold ranks, after every step of the rail's (#952): the title's count, then Add and Delete to their
 * icons, then the day picker to its short label, then the cases on the ticked rows to their first's icon and More
 * (east-workspace#1915, B5), and later the day picker to its icon.
 */
const RECORD_RANK = { count: HOST_RANK, actions: HOST_RANK + 1, dayShort: HOST_RANK + 2, cases: HOST_RANK + 3, dayCompact: HOST_RANK + 4 } as const;

/** The title item's key: the app's own start items stand after it (east-workspace#1844, `toolbarItems`). */
export const RECORD_TITLE_ITEM = "record-title";

/** The day picker's one panel (east-workspace#1844): it picks a day, and offers no weeks. */
const DAYS_ONLY: readonly ("day" | "week")[] = ["day"];

/** The Record's day picker, as its toolbar draws it (east-workspace#1844). */
export interface RecordDayPicker {
    /** The Record's day: what its cells from data are read at and its ages count days to — the page's, as it gives it. */
    readonly day: Date;
    /** The viewer's today, as the Record's clock reads it: on any other day the trigger is tinted. */
    readonly today: Date;
    /** The drafts standing at days not shown: the trigger's dot, the Days panel's marks and its legend; `undefined` while none does. */
    readonly elsewhere: SheetDraftsElsewhere | undefined;
    /** Shows another day: asks the page, which hands it back as the Record's day. */
    readonly onChange: (day: Date) => void;
}

/**
 * The cases offered to the ticked rows, as the Record's toolbar draws them (east-workspace#1915, B5): those every ticked
 * row that may act is offered, through the Record's action column.
 */
export interface RecordCases {
    /** The cases, in the action column's order: with none, no case is drawn. */
    readonly cases: readonly ActionCase[];
    /** Whether every case is off, as Delete is off: a ticked row can't act (B5-6), or no gesture may be made now. */
    readonly off: boolean;
    /** The action column's header, as the grid draws it: what the cases' group is named by. */
    readonly column: string;
    /** The case whose form or reasons hang open from the toolbar, by its name: the cases keep their form while they do. */
    readonly held: string | undefined;
    /**
     * A case pressed — its button, or its line of More: taken at once on every ticked row, or its form or its reasons
     * opened once for them all, hung from the control pressed.
     */
    readonly onCase: (c: ActionCase, anchor: HTMLElement) => void;
}

/** Props of {@link useRecordToolbarItems}. */
export interface RecordToolbarProps {
    /** The record recipe's slot styles. */
    styles: SlotStyles;
    /** The Sheet's toolbar items, as parts: the rail, Colour by, the Elara eye and the history are the Record's. */
    parts: SheetToolbarParts;
    /** The title; `undefined` for a Record with none, which leads its row with the rail. */
    title: string | undefined;
    /** The record's rows, counted in the viewer's language; `undefined` while not known. */
    count: string | undefined;
    /** The status line's words. */
    status: string;
    /** Whether they say a gesture was refused: said in the danger tone. */
    refused: boolean;
    /** The Record's word for its rows. */
    noun: RecordNoun;
    /** Add, where the Record adds rows; `undefined` hides it. */
    onAdd: (() => void) | undefined;
    /** Delete of the ticked rows, where the Record deletes rows; `undefined` hides it. */
    onDelete: (() => void) | undefined;
    /** How many of the rows shown are ticked: Delete is off at none. */
    ticked: number;
    /** That count in the viewer's language: what Delete's tooltip says. */
    tickedCount: string;
    /**
     * Whether a gesture may be made now: Add and Delete are off while the session takes none — an Apply out — and while
     * the rows take none, a narrowing standing in or a far jump held.
     */
    writable: boolean;
    /**
     * The day picker (east-workspace#1844): where the Record reads its cells at a day and the page gives it a way to
     * change the day; `undefined` for none, and the row is as it was.
     */
    day: RecordDayPicker | undefined;
    /**
     * The cases offered to the ticked rows, before Add and Delete (east-workspace#1915, B5): where the Record has an
     * action column; `undefined` for none, and the row is as it was.
     */
    cases: RecordCases | undefined;
}

/** One of Add and Delete: its icon and, unfolded, its words — its tooltip on hover, the button disabled or not. */
function RecordAction({ css, icon, label, tip, disabled, labelled, part, onClick }: {
    css: SystemStyleObject | SystemStyleObject[];
    icon: IconDefinition;
    label: string;
    tip: string;
    disabled: boolean;
    /** Its words beside its icon; folded, its icon alone, named by its label. */
    labelled: boolean;
    /** What the tests and the visual invariants find it by. */
    part: "add" | "delete";
    onClick: () => void;
}) {
    return (
        <Tooltip.Root openDelay={250}>
            <Tooltip.Trigger asChild>
                {/* A span holds the hover: a disabled button takes no pointer events, and Delete's tooltip says why it is off. */}
                <span>
                    <chakra.button type="button" css={css} aria-label={labelled ? undefined : label} disabled={disabled}
                        data-record-action={part} onClick={onClick}>
                        <FontAwesomeIcon icon={icon} />
                        {labelled && label}
                    </chakra.button>
                </span>
            </Tooltip.Trigger>
            <Portal><Tooltip.Positioner><Tooltip.Content>{tip}</Tooltip.Content></Tooltip.Positioner></Portal>
        </Tooltip.Root>
    );
}

/**
 * One case offered to the ticked rows (east-workspace#1915, B5-3): its icon, where it has one, and its verb — a form's
 * ending in `…`, a choice's caret after it; folded, its icon alone, its verb its name and its tooltip. Off as Delete is.
 */
function RecordCase({ css, c, labelled, off, expanded, onCase }: {
    css: SystemStyleObject | SystemStyleObject[];
    c: ActionCase;
    /** Its verb beside its icon; folded, its icon alone, named by its verb. */
    labelled: boolean;
    /** Off: a ticked row can't act, or no gesture may be made now. */
    off: boolean;
    /** Whether its form or its reasons hang open from it. */
    expanded: boolean;
    onCase: (c: ActionCase, anchor: HTMLElement) => void;
}) {
    const verb = verbOf(c);
    // What a press opens, as an action cell's next half says it: nothing for a button, a form's popover, a choice's menu.
    const opens = c.kind === "button" ? undefined : c.kind === "form" ? "dialog" : "menu";
    const button = (
        <chakra.button type="button" css={css} aria-label={labelled ? undefined : verb} disabled={off}
            aria-haspopup={opens} aria-expanded={opens === undefined ? undefined : expanded}
            data-record-case={c.name} data-kind={c.kind} onClick={(event) => onCase(c, event.currentTarget)}>
            {c.icon !== undefined && <FontAwesomeIcon icon={["fas", c.icon as IconName]} />}
            {labelled && verb}
            {labelled && opens === "menu" && <FontAwesomeIcon icon={faAngleDown} data-record-case-caret="" />}
        </chakra.button>
    );
    if (labelled) return button;
    return (
        <Tooltip.Root openDelay={250}>
            <Tooltip.Trigger asChild>
                {/* A span holds the hover: an off button takes no pointer events. */}
                <span>{button}</span>
            </Tooltip.Trigger>
            <Portal><Tooltip.Positioner><Tooltip.Content>{verb}</Tooltip.Content></Tooltip.Positioner></Portal>
        </Tooltip.Root>
    );
}

/**
 * A case as a line of the toolbar's shared More (east-workspace#1915, B5-12): its verb and its icon, off as its button
 * is; what it opens hangs from More.
 *
 * @param c - The case
 * @param off - Whether every case is off
 * @param onCase - What a case pressed does
 * @returns The line
 */
function caseLine(c: ActionCase, off: boolean, onCase: RecordCases["onCase"]): ToolbarMoreLine {
    return {
        kind: "press", key: c.name, label: verbOf(c), icon: c.icon === undefined ? undefined : ["fas", c.icon as IconName], disabled: off,
        onPress: (anchor) => onCase(c, anchor),
    };
}

/** The Record's toolbar, as its frame takes it. */
export interface RecordToolbar {
    /** The items in the row's order, a falsy entry for each the Record has no use for. */
    readonly items: ReadonlyArray<ToolbarItem | false | undefined>;
    /** Whether the row cuts the status line's words for want of room: the footer then says them whole. */
    readonly statusCut: boolean;
}

/**
 * Builds the Record's toolbar items in the row's order — see the module docs.
 *
 * @param props - What the items show and drive
 * @returns The items, and whether the status line's words are cut
 */
export function useRecordToolbarItems(props: RecordToolbarProps): RecordToolbar {
    const { styles, parts, title, count, status, refused, noun, onAdd, onDelete, ticked, tickedCount, writable, day, cases } = props;
    const buttonRecipe = useRecipe({ key: "button" });
    const iconRecipe = useRecipe({ key: "iconButton" });
    const phoneStyles = useSlotStyles("toolbarPhone");
    const button = [buttonRecipe({ variant: "outline", size: "sm" }), styles.action] as SystemStyleObject[];
    const icon = [iconRecipe({ variant: "outline", size: "sm" }), styles.action] as SystemStyleObject[];
    // The status line takes the row's slack alone: where that cuts its words, the frame's footer says them.
    const statusLine = useCutOff(status);
    const addTip = m.addTip({ noun: noun.singular });
    const deleteTip = m.deleteTip({ n: ticked, count: tickedCount });

    const titleOf = (counted: boolean) => (
        <Box as="span" css={styles.title} data-slot="title">
            <Box as="span" css={styles.titleText} data-slot="titleText">{title}</Box>
            {counted && count !== undefined && <Box as="span" css={styles.titleCount} data-slot="titleCount">{count}</Box>}
        </Box>
    );
    // A phone's row counts the rows in the rail's summary, where there is a rail over a slice: the title's count is the row's
    // only count where there is none — the rail then empty, or a host's chips alone, the hidden columns'
    // (east-workspace#1844, A6-9).
    const titleItem: ToolbarItem | undefined = title === undefined ? undefined : {
        key: RECORD_TITLE_ITEM,
        forms: count === undefined ? [titleOf(false)] : [titleOf(true), titleOf(false)],
        rank: RECORD_RANK.count,
        version: count,
        phone: { form: titleOf(!parts.sliced) },
    };

    // The day picker (east-workspace#1844): the day shown, named in its trigger in every form, and the drafts at days it
    // does not show — the pending dot, each such day's mark in the Days panel and the legend — while any stands.
    const elsewhere = day?.elsewhere;
    const navOf = (form: { shortLabel?: boolean; compact?: boolean }) => day === undefined ? null : (
        <TimeNavigator date={day.day.getTime()} period="day" sunday={false} now={day.today} scope="record" panels={DAYS_ONLY}
            label={m.dayChoose()} marksAway namesDate compactIcon pending={elsewhere === undefined ? undefined : m.dayPending()}
            {...(elsewhere === undefined ? {} : {
                dayMarker: (d: Date) => (elsewhere.days.has(d) ? <Box as="span" css={styles.dayDraft} data-record-day-draft="" /> : null),
                legend: <><Box as="span" css={styles.dayDraft} />{m.dayLegendDrafts()}</>,
            })}
            onChange={(ms) => day.onChange(new Date(ms))} {...form} />
    );
    const dayItem: ToolbarItem | undefined = day === undefined ? undefined : {
        key: "record-day",
        forms: [navOf({}), navOf({ shortLabel: true }), navOf({ compact: true })],
        rank: [RECORD_RANK.dayShort, RECORD_RANK.dayCompact],
        // A phone's: its icon alone, leading the row's end cluster — the slack before it, after the title and the rail's
        // count, which keep their places. Its order is the rail's (1) and it is listed before the rail, so it stands
        // before the rail's Filters, and Add (2) after both.
        phone: { form: navOf({ compact: true }), order: 1 },
    };

    // The last gesture's words: a live region always there, so a screen reader hears each change of them.
    const statusItem: ToolbarItem = {
        key: "record-status",
        side: "end",
        forms: [<Box as="span" ref={statusLine.ref} css={styles.status} data-slot="status" data-tone={refused ? "refused" : undefined} role="status" aria-live="polite"
            title={status === "" ? undefined : status}>{status}</Box>],
        grow: true,
        // A phone's row has no room for them: its footer's band says them.
        phone: { form: null },
    };

    // The cases on the ticked rows (east-workspace#1915, B5): one group, named by the action column and the rows. Folded,
    // the first stands as its icon where it has one, and the toolbar's shared More holds the rest — every case, where the
    // first has no icon.
    const casesOf = (labelled: boolean) => {
        if (cases === undefined) return null;
        const offered = cases.cases;
        const first = offered[0];
        const alone = !labelled && first?.icon !== undefined ? first : undefined;
        const drawn = labelled ? offered : alone === undefined ? [] : [alone];
        const more = labelled ? [] : offered.slice(alone === undefined ? 0 : 1);
        const held = cases.held;
        return (
            <Box as="span" css={styles.actions} role="group" aria-label={m.casesGroup({ column: cases.column, nouns: noun.plural })} data-record-cases="">
                {drawn.map((c) => (
                    <RecordCase key={c.name} css={labelled ? button : icon} c={c} labelled={labelled} off={cases.off}
                        expanded={held !== undefined && stringEqual(held, c.name)} onCase={cases.onCase} />
                ))}
                {more.length > 0 && <ToolbarMore groups={[more.map((c) => caseLine(c, cases.off, cases.onCase))]} data-record-cases-more="" />}
            </Box>
        );
    };
    // Before Add and Delete; while a case's form or reasons hang open the cases keep their form, so what they hang from
    // stays. A phone's row draws none: a phone has no select column.
    const casesItem: ToolbarItem | undefined = cases === undefined || cases.cases.length === 0 ? undefined : {
        key: "record-cases",
        side: "end",
        forms: [casesOf(true), casesOf(false)],
        rank: RECORD_RANK.cases,
        // Its widths are its cases' words, icons and carets: the same cases, the same version.
        version: cases.cases.map((c) => `${c.name}\u0000${verbOf(c)}\u0000${c.icon ?? ""}\u0000${c.kind}`).join("\u0001"),
        held: cases.held !== undefined,
        phone: { form: null },
    };

    const actionsOf = (labelled: boolean) => (
        <Box as="span" css={styles.actions} data-slot="actions">
            {onAdd !== undefined && (
                <RecordAction css={labelled ? button : icon} icon={faPlus} label={m.add()} tip={addTip} disabled={!writable} labelled={labelled} part="add" onClick={onAdd} />
            )}
            {onDelete !== undefined && (
                <RecordAction css={labelled ? button : icon} icon={faMinus} label={m.delete()} tip={deleteTip} disabled={!writable || ticked === 0} labelled={labelled}
                    part="delete" onClick={onDelete} />
            )}
        </Box>
    );
    const actionsItem: ToolbarItem | undefined = onAdd === undefined && onDelete === undefined ? undefined : {
        key: "record-actions",
        side: "end",
        forms: [actionsOf(true), actionsOf(false)],
        rank: RECORD_RANK.actions,
        // A phone's: Add as its icon at the row's end, after the rail's Filters button; Delete is the inspector's.
        phone: {
            form: onAdd === undefined ? null : (
                <chakra.button type="button" css={phoneStyles.search} aria-label={addTip} title={addTip} disabled={!writable} data-record-action="add" onClick={onAdd}>
                    <FontAwesomeIcon icon={faPlus} />
                </chakra.button>
            ),
            order: 2,
        },
    };

    return { items: [titleItem, dayItem, ...parts.rail, parts.color, statusItem, casesItem, actionsItem, parts.optimise, parts.history], statusCut: statusLine.cut };
}
