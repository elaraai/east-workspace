/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The conflicts button and its popover — where a person chooses, for each part
 * of a draft another write changed differently, which value stands (the
 * session's drafts carried over, `merge.ts`). The button is first among the
 * history bar's buttons, in both of the bar's forms — it is what turns Save
 * back on — while a conflict waits: the not-equal icon and how many wait, in
 * the warn tone. It never opens by itself. Its popover holds a card for each
 * conflict: the item, named as the collection names its issues, with Go to,
 * which shows the item and selects it (the history bar's `onConflict`, else
 * its issue click), told where the popover lies so the item lands beside it
 * — the popover staying open, and hanging by its frame's other side where it
 * would cover the item; where neither side clears the item, and in a narrow
 * frame, it closes; the part's label; Yours and
 * Theirs, a radio group whose choice applies at once as one step of the
 * history, which Undo takes back; and what both began from. A conflict at an
 * item's start or end (the session's `ranges`) shows on its range's one card,
 * labelled Dates, the range whole on each side, its two chosen together. Keep all mine and
 * Use all theirs choose every one, chosen or not, in one step. Once every one
 * is chosen, each card folds to a line saying how, which opens it again, and
 * the button leaves as the popover closes. A host's banner opens it with its
 * Choose ({@link useConflictsOpener}).
 *
 * A collection that shows a conflict where its steps do not say — a cell of a
 * column made from the part, at one day of several — says so itself
 * ({@link ConflictsControlProps.place}): the part's label in its own words,
 * what the label ends with where it does not show the place as it stands, and
 * Go to's words there. The card reads them; it knows no column and no day.
 *
 * In a phone's row the conflicts have no button of their own
 * ({@link ConflictsControlProps.square}): the Issues square — shown only while
 * an issue, warning or conflict stands, or while the conflicts panel stays open
 * (#1813) — counts the conflicts and opens them in the frame's bottom panel.
 * They lie there in the flow, over no item, so a Go to leaves them open; and as
 * they close the focus goes back to the square if it stayed, else to the row's
 * next live button (never dropped to the page).
 *
 * @packageDocumentation
 */
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentPropsWithRef, type ReactNode, type Ref } from "react";
import { Box, Button, chakra, Portal, Tooltip, VisuallyHidden, useRecipe, type SystemStyleObject } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCheck, faNotEqual } from "@fortawesome/free-solid-svg-icons";
import { SliceEditPopover } from "../slice/edit/index.js";
import { POPOVER_OVERFLOW } from "../overlays/popover/frame-bounds.js";
import { useSlotStyles } from "../theme/slot-styles.js";
import { StringType, equalFor, type EastType, type PatchPath } from "@elaraai/east";
import { conflictViewOf, rangeViewOf, wordRuns, type ConflictValueWords, type ConflictView, type RangeEnd } from "./conflict-view.js";
import { EditHistory } from "./history.js";
import type { ConflictPoint } from "./merge.js";
import type { EditingWords } from "./messages.js";
import { conflictFieldOf, conflictPartOf, type ConflictChoice, type ConflictRange, type ConflictTogether, type EditIssue, type EditSession, type EntryConflicts, type SettledConflict } from "./session.js";

/** Below this width the frame a history bar sits in is narrow: Go to closes the popover, which would cover the item. */
const NARROW_PX = 480;

/** What a Go to shows, as a builder draws it: its item, wearing the ring, selected. */
const SHOWN = "[data-conflict][data-selected]";
/** A box on the page, in client coordinates. */
type Box = Pick<DOMRectReadOnly, "left" | "right" | "top" | "bottom" | "width" | "height">;
/** Whether two boxes share any of their area: an item under the popover. */
const overlaps = (a: Box, b: Box): boolean =>
    a.width > 0 && a.height > 0 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** The most a count shows: past it, `99+`. */
const MOST_COUNTED = 99;
/** Past this many characters, a text reads two lines and opens in place with Show all. */
const LONG_TEXT = 80;
/** How many Skeleton cards stand in while the newest data is read. */
const SKELETONS = 2;

// ── A banner's Choose ───────────────────────────────────────────────────

/** For each session a history bar holds, what opens that bar's conflicts. */
const openers = new WeakMap<object, () => void>();
const openerListeners = new Set<() => void>();
let openerSerial = 0;
const openersMoved = (): void => {
    openerSerial++;
    for (const listener of openerListeners) listener();
};
const subscribeOpeners = (listener: () => void): (() => void) => {
    openerListeners.add(listener);
    return () => { openerListeners.delete(listener); };
};
const openerSnapshot = (): number => openerSerial;

/**
 * What opens the conflicts of the history bar holding a session — a banner's
 * Choose — while a bar holds it.
 *
 * @param session - The session
 * @returns The opener, or `undefined` while no history bar holds the session
 */
export function useConflictsOpener(session: object): (() => void) | undefined {
    useSyncExternalStore(subscribeOpeners, openerSnapshot, openerSnapshot);
    return openers.get(session);
}

/** The sessions a bar holds: its one, or each its history steps through. */
function heldSessions<W>(held: EditSession<W> | EditHistory<W>): (readonly [string, EditSession<W>])[] {
    if (!(held instanceof EditHistory)) return [["", held]];
    return held.keys.flatMap((key) => {
        const session = held.session(key);
        return session === undefined ? [] : [[key, session] as const];
    });
}

// ── The cards ───────────────────────────────────────────────────────────

const textEqual = equalFor(StringType);

/** A range's conflicts in one entry, gathered into the range's one card. */
interface RangeGroup {
    readonly id: string;
    readonly key: unknown;
    readonly range: ConflictRange;
    /** Each conflict at its start or end: where, its entry's values, and how it is chosen — `undefined` while it waits. */
    readonly points: { readonly point: ConflictPoint; readonly values: EntryConflicts | SettledConflict; readonly choice: ConflictChoice | undefined }[];
}

/** The conflicts at fields of one entry that change together, gathered for their one card. */
interface TogetherGroup {
    readonly id: string;
    readonly key: unknown;
    readonly together: ConflictTogether;
    /** Each conflict at one of the fields: where, its entry's values, and how it is chosen — `undefined` while it waits. */
    readonly points: { readonly point: ConflictPoint; readonly values: EntryConflicts | SettledConflict; readonly choice: ConflictChoice | undefined }[];
}

/** The entry's field a conflict is in, past the draft's own cases, if it is in one. */
function fieldOf(point: ConflictPoint): string | undefined {
    return conflictFieldOf(point);
}

/** One conflict, as the popover lists it — and a phone's Issues tab. */
export interface ConflictCard {
    /** Its session's key, its entry and its path — or its range: what it is known by while the popover is open. */
    readonly key: string;
    /** The conflict as an issue of its entry: what Go to goes to, and what names its item. */
    readonly issue: EditIssue;
    /** Where it is in its entry: the steps from the entry to the part — for a range, to its first end. */
    readonly at: PatchPath;
    /**
     * Its item: the entry, as the collection names it, then the steps down to the part's label — or the entry alone,
     * where its collection says where the conflict is ({@link ConflictPlaceWords}): the label then says all of it.
     */
    readonly item: string;
    /** It, in words. */
    readonly view: ConflictView;
    /** How it is chosen; `undefined` while it waits. */
    readonly choice: ConflictChoice | undefined;
    /** Where the newer value came from, as the source said it when it refused a Save; `undefined` where it said nothing. */
    readonly said: string | undefined;
    /** Choose it — one step of the history. */
    readonly settle: (choice: ConflictChoice) => boolean;
    /** What its label ends with, in the warning ink, where its collection does not show its place as it stands ({@link ConflictPlaceWords.notShown}). */
    readonly notShown?: string | undefined;
    /** Go to's words, where its collection has its own for it ({@link ConflictPlaceWords.goTo}); the card's own otherwise. */
    readonly goTo?: string | undefined;
}

/**
 * Where a conflict is as its collection shows it, in the collection's words
 * ({@link ConflictsControlProps.place}): what a card says in place of the
 * conflict's steps in words — its label these words, and its item its entry
 * alone, with none of the steps (`Item 1`) after its name.
 */
export interface ConflictPlaceWords {
    /** The part's label, a step at a time — a column's group, the column, the day it is shown at. */
    readonly label: readonly string[];
    /** What the label ends with where the collection does not show the place as it stands — `not shown`; `undefined` where it shows it. */
    readonly notShown?: string | undefined;
    /** Go to's words there — `Go to Dec 12`; `undefined` for the card's own. */
    readonly goTo?: string | undefined;
}

/** How a collection says where a conflict is ({@link ConflictPlaceWords}); `undefined` for a conflict it places by its steps, as the card words them. */
export type ConflictPlaceOf = (issue: EditIssue, at: PatchPath) => ConflictPlaceWords | undefined;

/**
 * Every conflict a bar's session or history holds, waiting or chosen, each as
 * a card: each session's in turn, its waiting ones first.
 *
 * @param held - The bar's session, or its history
 * @param words - The words
 * @param where - How the collection names an issue's place
 * @param item - How the collection names a conflict's item
 * @param value - How the collection writes a value
 * @param place - How the collection says where a conflict is, where its steps do not
 * @returns The cards
 */
export function conflictCards<W>(
    held: EditSession<W> | EditHistory<W>, words: EditingWords, where: ((issue: EditIssue) => string) | undefined,
    item: ((issue: EditIssue, at: PatchPath, steps: readonly string[]) => string | undefined) | undefined,
    value: ((issue: EditIssue, at: PatchPath, value: unknown, type: EastType | undefined) => string | undefined) | undefined,
    place?: ConflictPlaceOf | undefined,
): ConflictCard[] {
    const cards: ConflictCard[] = [];
    const history = held instanceof EditHistory ? held : undefined;
    for (const [sessionKey, session] of heldSessions(held)) {
        // The collection's name for the item, its steps included, where it gives one; else its entry's, then the steps.
        const itemOf = (issue: EditIssue, view: ConflictView, at: PatchPath) => {
            const own = item?.(issue, at, view.path);
            if (own !== undefined && own.length > 0) return own;
            const named = where?.(issue);
            return [named === undefined || named.length === 0 ? view.name : named, ...view.path].join(" / ");
        };
        // A choice is one step of the history, whichever conflicts it chooses.
        const settleAt = (id: string, paths: readonly string[]) => (to: ConflictChoice) =>
            (history !== undefined ? history.settleConflicts(sessionKey, id, paths, to) : session.settleTogether(id, paths, to));
        // A value in the collection's words, where it gives them for the conflict's issue.
        const valueOf = (issue: EditIssue): ConflictValueWords | undefined =>
            (value === undefined ? undefined : (at, held, type) => value(issue, at, held, type));
        const card = (id: string, key: unknown, point: ConflictPoint, values: EntryConflicts | SettledConflict, choice: ConflictChoice | undefined): ConflictCard => {
            const issue = session.conflictIssue(id, point);
            const view = conflictViewOf(session.draftType, {
                id, key, keyType: session.keyType, at: point.at, was: values.was, draft: values.draft, source: values.source,
            }, words, valueOf(issue));
            // Where its collection says it is, the label is the collection's words and the item its entry alone: the steps
            // down to the part — an item of a list by its place — say nothing the label does not.
            const placed = place?.(issue, point.at);
            const shown: ConflictView = placed === undefined ? view : { ...view, path: [], label: placed.label };
            return {
                key: `${sessionKey}\u0000${id}\u0000${point.path}`, issue, at: point.at, item: itemOf(issue, shown, point.at),
                view: shown, choice, said: values.said, settle: settleAt(id, [point.path]),
                notShown: placed?.notShown, goTo: placed?.goTo,
            };
        };
        // A range's card: each end read from its own conflict — as it read before it was chosen — else from the draft as
        // it stands, which a choice leaves there; chosen once every one of its conflicts is chosen alike.
        const rangeCard = ({ id, key, range, points }: RangeGroup): ConflictCard => {
            const current = points.find((at) => at.choice === undefined)?.values ?? points[0]!.values;
            const endAt = (field: string): RangeEnd => {
                const at = points.find((p) => { const name = fieldOf(p.point); return name !== undefined && textEqual(name, field); });
                return at === undefined ? { was: current.was, yours: current.draft, theirs: current.draft } : { was: at.values.was, yours: at.values.draft, theirs: at.values.source };
            };
            const view = rangeViewOf(session.draftType, range, { id, key, keyType: session.keyType, start: endAt(range.start), end: endAt(range.end) }, words);
            const issue = session.conflictIssue(id, points[0]!.point);
            const first = points[0]!.choice;
            const choice = points.every((at) => at.choice !== undefined && at.choice === first) ? first : undefined;
            const at = points[0]!.point.at;
            return {
                key: `${sessionKey}\u0000${id}\u0000${range.start}\u0000${range.end}`, issue, at, item: itemOf(issue, view, at), view, choice, said: current.said,
                settle: settleAt(id, points.map((at) => at.point.path)),
            };
        };
        // Fields that change together: one card, the lead's conflict as it reads — or, the lead not in conflict, the first
        // one's — under the value's own name; chosen once every one of its conflicts is chosen alike.
        const togetherCard = ({ id, key, together, points }: TogetherGroup): ConflictCard => {
            const shown = points.find((p) => { const name = fieldOf(p.point); return name !== undefined && textEqual(name, together.lead); }) ?? points[0]!;
            const issue = session.conflictIssue(id, shown.point);
            const read = conflictViewOf(session.draftType, {
                id, key, keyType: session.keyType, at: shown.point.at, was: shown.values.was, draft: shown.values.draft, source: shown.values.source,
            }, words, valueOf(issue));
            const shownField = fieldOf(shown.point);
            const lead = shownField !== undefined && textEqual(shownField, together.lead);
            const view = lead && together.label !== undefined ? { ...read, label: [together.label] } : read;
            const first = points[0]!.choice;
            const choice = points.every((at) => at.choice !== undefined && at.choice === first) ? first : undefined;
            return {
                key: `${sessionKey}\u0000${id}\u0000together\u0000${together.lead}`, issue, at: shown.point.at, item: itemOf(issue, view, shown.point.at), view, choice,
                said: shown.values.said, settle: settleAt(id, points.map((at) => at.point.path)),
            };
        };
        // Each conflict in turn, one at an item's start or end gathered into its range's card, and one at fields that change
        // together into theirs, where the first of them shows.
        const items: (ConflictCard | RangeGroup | TogetherGroup)[] = [];
        const groups = new Map<string, RangeGroup | TogetherGroup>();
        const add = (id: string, key: unknown, point: ConflictPoint, values: EntryConflicts | SettledConflict, choice: ConflictChoice | undefined) => {
            const part = conflictPartOf(point, session.ranges, session.together);
            if (part === undefined) { items.push(card(id, key, point, values, choice)); return; }
            const at = `${id}\u0000${part.key}`;
            let group = groups.get(at);
            if (group === undefined) {
                group = "range" in part ? { id, key, range: part.range, points: [] } : { id, key, together: part.together, points: [] };
                groups.set(at, group);
                items.push(group);
            }
            group.points.push({ point, values, choice });
        };
        for (const entry of session.conflicts.values()) for (const point of entry.points) add(entry.id, entry.key, point, entry, undefined);
        for (const settled of session.settled) add(settled.id, settled.key, settled.point, settled, settled.choice);
        for (const item of items) cards.push("view" in item ? item : "range" in item ? rangeCard(item) : togetherCard(item));
    }
    return cards;
}

/** A ref given a node, whichever kind it is. */
function assign<T>(ref: Ref<T> | undefined, node: T | null): void {
    if (typeof ref === "function") ref(node);
    else if (ref !== null && ref !== undefined) ref.current = node;
}

/** Props of the button: what it says, and the popover's trigger props, which it takes as its own. */
type ConflictsButtonProps = {
    /** Its tooltip. */
    tip: string;
    /** Its accessible name. */
    label: string;
    /** How many wait, as it shows them; `undefined` once none does. */
    count: string | undefined;
    /** Its styles: the icon button's, then the bar's slot. */
    chrome: (SystemStyleObject | undefined)[];
    /** The count's styles. */
    countChrome: SystemStyleObject | undefined;
    /** Where the bar keeps the button, beside the popover's own ref. */
    anchor: { current: HTMLButtonElement | null };
} & Omit<ComponentPropsWithRef<"button">, "children" | "color">;

/**
 * The button: the popover's trigger, and a tooltip's — the popover's props land on it last, so the toolbar reads its
 * state. Its id is the popover's, so the tooltip is told it too: it finds the button it hangs from by its id, and
 * with its own it found none, and hung at the page's top.
 */
function ConflictsButton({ tip, label, count, chrome, countChrome, anchor, ref, ...trigger }: ConflictsButtonProps) {
    return (
        <Tooltip.Root openDelay={250} ids={trigger.id === undefined ? undefined : { trigger: trigger.id }}>
            <Tooltip.Trigger asChild>
                <chakra.button type="button" {...trigger} css={chrome} aria-label={label} data-conflicts="" data-settled={count === undefined ? "" : undefined}
                    ref={(node: HTMLButtonElement | null) => { anchor.current = node; assign(ref, node); }}>
                    <FontAwesomeIcon icon={faNotEqual} />
                    {count !== undefined && <Box as="span" css={countChrome} aria-hidden>{count}</Box>}
                </chakra.button>
            </Tooltip.Trigger>
            <Portal><Tooltip.Positioner><Tooltip.Content>{tip}</Tooltip.Content></Tooltip.Positioner></Portal>
        </Tooltip.Root>
    );
}

/**
 * Props of {@link ConflictsControl}.
 *
 * @typeParam W - The collection's projection of an entry
 */
export interface ConflictsControlProps<W> {
    /** The bar's session, or the history it steps through. */
    session: EditSession<W> | EditHistory<W>;
    /** The collection's words. */
    words: EditingWords;
    /**
     * Go to a conflict — the collection shows where it is: its issue, where it is in its entry, and the popover's box
     * as it stays open over the page, for the item to land beside it rather than under it — `undefined` where a
     * phone's view, which is no popover, holds the conflicts.
     */
    onIssue: (issue: EditIssue, at: PatchPath, popover: DOMRectReadOnly | undefined) => void;
    /** Where an issue is, in the collection's words — a conflict's item; its entry's key in words by default. */
    where?: ((issue: EditIssue) => string) | undefined;
    /**
     * A conflict's item in the collection's words, its steps included — a
     * step's own name (`Scanned`), where the steps in words would name it by
     * its place (`Item 2`) or its key; handed the steps in words the card
     * names it by after the entry's name, to keep those it does not name
     * otherwise. `undefined` for {@link where}'s name, then the steps.
     */
    item?: ((issue: EditIssue, at: PatchPath, steps: readonly string[]) => string | undefined) | undefined;
    /** An issue's text as the collection shows it — what the source said of a conflict's entry; as written by default. */
    issueText?: ((message: string) => string) | undefined;
    /**
     * A value in the collection's words — a lane's label where a step holds
     * the lane's key, a date as its column writes it: what a card shows for
     * each side; `undefined`, or none given, for the card's own reading.
     */
    value?: ((issue: EditIssue, at: PatchPath, value: unknown, type: EastType | undefined) => string | undefined) | undefined;
    /**
     * Where a conflict is as the collection shows it, in its own words — the
     * label a card shows in place of the steps in words, what it ends with
     * where the collection does not show the place as it stands, and Go to's
     * words there; `undefined`, or none given, for a conflict placed by its
     * steps. The same function while what it says holds: the cards are made
     * again as it changes.
     */
    place?: ConflictPlaceOf | undefined;
    /** Locked while a run of the app's optimiser is out: it opens, and its choices are off. */
    locked: boolean;
    /**
     * In a phone's row, the square that opens the conflicts in place of a button of their own — the row's Issues:
     * drawn while any issue, warning or conflict stands (or while the panel stays open), and `null` at none (#1813),
     * told what it opens ({@link ConflictsSquare}). The conflicts open from it where the row's popovers open, the
     * frame's bottom panel, and the focus goes back to it if it stayed, else to the row's next live button.
     */
    square?: ((conflicts: ConflictsSquare) => ReactNode) | undefined;
    /**
     * In a phone's row, called when the conflicts panel closes, the Issues square has left (0 issues remain), and no
     * enabled button in the row can take focus back — so the bar can hold and focus its fallback button instead of
     * dropping focus to the page.
     */
    onFocusFallback?: (() => void) | undefined;
}

/** What a phone's row is told of the conflicts, for the square that opens them ({@link ConflictsControlProps.square}). */
export interface ConflictsSquare {
    /** Whether the conflicts are the square's to open: one waits, or they show, every one chosen. */
    readonly shown: boolean;
    /** Whether they show. */
    readonly open: boolean;
    /** Opens them, or closes them. */
    readonly toggle: () => void;
    /** What the square is named while they are its to open, as their own button is: how many wait, or that every one is chosen. */
    readonly label: string;
    /** Its tooltip then: what a press chooses, why the choices are off, or what is left to save. */
    readonly tip: string;
    /** The square's button: where the focus goes back to as they close. */
    readonly button: Ref<HTMLButtonElement>;
    /**
     * Whether they are going from under the focus with nothing left to choose or to show — their drafts discarded
     * while they showed: the square, off by then, stays focusable for the focus they hand back.
     */
    readonly closing: boolean;
}

/**
 * The conflicts button and its popover — see the module docs. It follows the
 * session itself, so it stays current wherever the host draws it.
 *
 * @typeParam W - The collection's projection of an entry
 * @param props - The session, the collection's words, and how it goes to and names an issue
 * @returns The button while a conflict waits, or while its popover is open; else nothing
 */
export function ConflictsControl<W>({ session, words, onIssue, where, item, issueText, value, place, locked, square, onFocusFallback }: ConflictsControlProps<W>) {
    const serial = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
    const { m } = words;
    const bar = useSlotStyles("editHistory");
    const styles = useSlotStyles("editConflicts");
    const iconRecipe = useRecipe({ key: "iconButton" });
    const iconStyles = useMemo(() => iconRecipe({ size: "sm", variant: "outline" }), [iconRecipe]);
    const [open, setOpen] = useState(false);
    const [opener] = useState(() => () => setOpen(true));
    const anchor = useRef<HTMLButtonElement | null>(null);
    // Keep the history row that holds the phone's Issues square so focus can land on the next button if the square leaves on close.
    const rowRef = useRef<HTMLElement | null>(null);
    const setAnchor = useCallback((node: HTMLButtonElement | null) => {
        anchor.current = node;
        if (node !== null) rowRef.current = node.closest<HTMLElement>("[data-slot='history']");
    }, []);
    const onFocusFallbackRef = useRef(onFocusFallback);
    onFocusFallbackRef.current = onFocusFallback;
    // The popover's box as it floats open: where a Go to tells the collection it lies.
    const popover = useRef<HTMLDivElement | null>(null);
    const bodyId = useId();

    // A banner's Choose opens this bar's popover, for each session it holds.
    const ours = useRef(new Set<object>());
    useEffect(() => {
        const now = new Set<object>(heldSessions(session).map(([, held]) => held));
        let moved = false;
        for (const held of ours.current) {
            if (now.has(held)) continue;
            if (Object.is(openers.get(held), opener)) openers.delete(held);
            ours.current.delete(held);
            moved = true;
        }
        for (const held of now) {
            if (Object.is(openers.get(held), opener)) continue;
            openers.set(held, opener);
            ours.current.add(held);
            moved = true;
        }
        if (moved) openersMoved();
    }, [session, serial, opener]);
    useEffect(() => {
        const held = ours.current;
        return () => {
            for (const session of held) if (Object.is(openers.get(session), opener)) openers.delete(session);
            held.clear();
            openersMoved();
        };
    }, [opener]);

    const waiting = session.unsettled;
    const chosen = session.chosen;
    const shown = waiting > 0 || (open && chosen > 0);
    // A phone's square takes focus back when conflicts close if it stayed (remaining conflicts, issues, or warnings);
    // when it leaves at 0 issues (#1813), focus moves to the row's first live button (or its fallback) — never dropped
    // to the page, and never stolen from a control a person moved focus to.
    const inRow = square !== undefined;
    const restoreFocus = useRef(false);
    const moveFocusBack = useCallback(() => {
        if (!inRow) return;
        const active = document.activeElement;
        const view = document.getElementById(bodyId)?.closest('[role="dialog"]');
        if (active !== null && active !== document.body && view?.contains(active) !== true) return;
        const current = anchor.current;
        if (current !== null && current.isConnected && !current.disabled) {
            current.focus({ preventScroll: true });
            return;
        }
        const row = rowRef.current;
        if (row !== null && row.isConnected) {
            const next = [...row.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
                !btn.disabled
                && getComputedStyle(btn).display !== "none"
                && (btn.parentElement === null || getComputedStyle(btn.parentElement).display !== "none"),
            );
            if (next !== undefined) {
                next.focus({ preventScroll: true });
                return;
            }
        }
        onFocusFallbackRef.current?.();
    }, [inRow, bodyId]);
    // Nothing left to choose, and nothing chosen to show: it closes, before the page is drawn again.
    useLayoutEffect(() => {
        if (shown || !open) return;
        const active = document.activeElement;
        const view = document.getElementById(bodyId)?.closest('[role="dialog"]');
        if (inRow && (active === null || active === document.body || view?.contains(active) === true)) restoreFocus.current = true;
        setOpen(false);
    }, [shown, open, inRow, bodyId]);
    useLayoutEffect(() => {
        if (!restoreFocus.current || (open && shown)) return;
        restoreFocus.current = false;
        moveFocusBack();
    }, [open, shown, moveFocusBack]);

    // The cards, read while it is open: each keeps its place, and one new to it goes last.
    const order = useRef(new Map<string, number>());
    const cards = useMemo(() => {
        if (!open) {
            order.current = new Map();
            return [];
        }
        const seen = order.current;
        const all = conflictCards(session, words, where, item, value, place);
        for (const card of all) if (!seen.has(card.key)) seen.set(card.key, seen.size);
        return all.sort((a, b) => seen.get(a.key)! - seen.get(b.key)!);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the session is mutable: its serial says it moved
    }, [open, session, serial, words, where, item, value, place]);
    const done = cards.length > 0 && cards.every((card) => card.choice !== undefined);
    // The lines a person opened again, once every one was chosen.
    const [reopened, setReopened] = useState<ReadonlySet<string>>(() => new Set());
    const off = locked || session.carrying;

    // A card that leaves while it holds the focus hands it to the card now in its place.
    const focused = useRef<{ key: string; index: number } | undefined>(undefined);
    useLayoutEffect(() => {
        const was = focused.current;
        if (was === undefined || cards.some((card) => card.key === was.key)) return;
        focused.current = undefined;
        const active = document.activeElement;
        if (active !== null && active !== document.body) return;
        const next = cards[Math.min(was.index, cards.length - 1)];
        if (next === undefined) return;
        document.getElementById(bodyId)?.querySelector<HTMLElement>(`[data-conflict-seq="${order.current.get(next.key)}"] :is(input, button)`)?.focus();
    }, [cards, bodyId]);

    const n = cards.length;
    const count = waiting > MOST_COUNTED ? `${words.number(MOST_COUNTED)}+` : words.number(waiting);
    // Every one chosen: Save is on only where something is left to save — each choice of the newer value leaves nothing.
    const tip = waiting > 0
        ? (locked ? m.conflictsLockedTip({ n: waiting, count: words.number(waiting) }) : m.conflictsTip({ n: waiting, count: words.number(waiting) }))
        : (session.pending > 0 ? m.conflictsSettled : m.conflictsSettledNothing)({ n: chosen, count: words.number(chosen) });
    // The cards whose long values are open in place.
    const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
    const close = () => {
        if (inRow) {
            const active = document.activeElement;
            const view = document.getElementById(bodyId)?.closest('[role="dialog"]');
            if (active === null || active === document.body || active === anchor.current || view?.contains(active) === true) restoreFocus.current = true;
        }
        setOpen(false);
        setReopened(new Set());
        setOpened(new Set());
    };
    // The side of the builder's frame the popover hangs by, off the item a Go to showed under it, until it closes; and
    // the watch for that item.
    const [away, setAway] = useState<"start" | "end" | undefined>(undefined);
    const watching = useRef<(() => void) | undefined>(undefined);
    useEffect(() => () => watching.current?.(), []);
    useEffect(() => {
        if (open) return;
        watching.current?.();
        setAway(undefined);
    }, [open]);
    const hangFrom = useMemo(() => (away === undefined ? undefined : (): DOMRectInit | null => {
        const by = anchor.current?.getBoundingClientRect();
        const frame = anchor.current?.closest("[data-builder-frame]")?.getBoundingClientRect();
        return by === undefined || frame === undefined ? null : { x: away === "start" ? frame.left : frame.right, y: by.top, width: 0, height: by.height };
    }), [away]);
    // The item Go to shows, as it shows — at once, or once its rows are read: the one in the builder's frame that takes
    // the focus or the selection, wearing the ring. Under the popover, the popover hangs by a side of the frame that
    // leaves it clear; where neither does, it closes, as in a narrow frame, and the button stays.
    const watchShown = () => {
        watching.current?.();
        const frame = anchor.current?.closest<HTMLElement>("[data-builder-frame]");
        if (frame === null || frame === undefined) return;
        let item: Element | null = null;
        let selected = false;
        let placing = 0;
        const place = () => {
            placing = 0;
            // The popover's own box, as it holds it: a phone's view, which floats over nothing, has none.
            const content = popover.current;
            if (item === null || !item.isConnected || content === null) return;
            // One found by its selection is still selected: a selection Go to replaced is no longer its item.
            if (selected && !item.matches(SHOWN)) return;
            const at = item.getBoundingClientRect();
            const over = content.getBoundingClientRect();
            if (!overlaps(at, over)) return;
            // Where it would hang by each side, as Zag places it there: in from the side, at the height it has now.
            const bounds = frame.getBoundingClientRect();
            const clear = (["start", "end"] as const).find((side) => {
                const left = side === "start" ? bounds.left + POPOVER_OVERFLOW : bounds.right - POPOVER_OVERFLOW - over.width;
                return !overlaps(at, { left, right: left + over.width, top: over.top, bottom: over.bottom, width: over.width, height: over.height });
            });
            if (clear !== undefined) setAway(clear);
            else close();
        };
        const seen = (el: Element | null, by: "focus" | "selection") => {
            if (el === null || !frame.contains(el) || !el.hasAttribute("data-conflict")) return;
            item = el;
            selected = by === "selection";
            if (placing === 0) placing = requestAnimationFrame(place);
        };
        const onFocus = (e: FocusEvent) => { seen(e.target instanceof Element ? e.target : null, "focus"); };
        const observer = new MutationObserver((records) => {
            for (const record of records) {
                if (record.type === "attributes") {
                    if (record.target instanceof Element && record.target.hasAttribute("data-selected")) seen(record.target, "selection");
                } else {
                    for (const node of record.addedNodes) if (node instanceof Element) seen(node.matches(SHOWN) ? node : node.querySelector(SHOWN), "selection");
                }
            }
        });
        observer.observe(frame, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-selected"] });
        document.addEventListener("focusin", onFocus);
        watching.current = () => {
            observer.disconnect();
            document.removeEventListener("focusin", onFocus);
            if (placing !== 0) cancelAnimationFrame(placing);
            watching.current = undefined;
        };
        // Shown already, as Go to left it: focused, else selected.
        const active = document.activeElement;
        if (active !== null && active.hasAttribute("data-conflict")) seen(active, "focus");
        else seen(frame.querySelector(SHOWN), "selection");
    };
    const goTo = (card: ConflictCard) => {
        onIssue(card.issue, card.at, popover.current?.getBoundingClientRect());
        // A phone's row: its conflicts lie in the frame's bottom panel, in the flow, over no item — they stay as they are.
        if (inRow) return;
        // In a narrow frame the popover would cover the item: it closes, and the button stays. A frame not laid out has no width.
        const toolbar = anchor.current?.closest<HTMLElement>("[data-toolbar]") ?? anchor.current?.parentElement;
        const width = toolbar?.getBoundingClientRect().width ?? 0;
        if (width > 0 && width < NARROW_PX) close();
        else watchShown();
    };
    // Where the newer value came from — what the source said, else that it changed — then what both began from.
    const sourceOf = (card: ConflictCard): string => (card.said === undefined ? m.conflictChangedSince() : issueText?.(card.said) ?? card.said);
    const contextOf = (card: ConflictCard): string => [sourceOf(card), ...(card.view.was === undefined ? [] : [m.conflictWas({ value: card.view.was })])].join(" · ");
    // A value longer than its two lines opens in place with Show all, never in a second popover.
    const long = (card: ConflictCard) => [[card.view.yours, card.view.yoursForm], [card.view.theirs, card.view.theirsForm]]
        .some(([value, form]) => form === "text" && (value!.length > LONG_TEXT || value!.includes("\n")));
    const choiceRow = (card: ConflictCard, seq: number, choice: ConflictChoice) => {
        const checked = card.choice === choice;
        const name = choice === "draft" ? m.conflictYours() : m.conflictTheirs();
        const value = choice === "draft" ? card.view.yours : card.view.theirs;
        const form = choice === "draft" ? card.view.yoursForm : card.view.theirsForm;
        // Open, two texts mark the words that differ in each.
        const isOpen = opened.has(card.key);
        const runs = isOpen && card.view.yoursForm === "text" && card.view.theirsForm === "text" ? wordRuns(card.view.yours, card.view.theirs) : undefined;
        const shown = runs === undefined ? value
            : (choice === "draft" ? runs.a : runs.b).map((run, i) => (run.differs ? <mark key={i}>{run.text}</mark> : <Fragment key={i}>{run.text}</Fragment>));
        // Theirs reads with where it came from and what both began from, as the line under it shows them.
        const said = choice === "draft" ? [name, value] : [name, value, contextOf(card)];
        return (
            // Off while a run is out: aria-disabled, never disabled, so it keeps its place and the focus.
            <chakra.label css={styles.choice} data-checked={checked ? "" : undefined} data-disabled={off ? "" : undefined} data-choice={choice}>
                <chakra.input type="radio" css={styles.radio} name={`${bodyId}-${seq}`} value={choice} checked={checked} aria-disabled={off ? true : undefined}
                    aria-label={said.join(", ")} onChange={() => { if (!off) card.settle(choice); }} />
                <Box as="span" css={styles.radioMark} aria-hidden />
                <Box as="span" css={styles.choiceName}>{name}</Box>
                <Box as="span" css={styles.choiceValue} data-form={form} data-open={isOpen ? "" : undefined}>{shown}</Box>
            </chakra.label>
        );
    };
    const head = (card: ConflictCard, itemId?: string) => (
        <Box css={styles.head}>
            <Box as="span" css={styles.mark} data-chosen={card.choice === undefined ? undefined : ""} aria-hidden>
                {card.choice !== undefined && <FontAwesomeIcon icon={faCheck} />}
            </Box>
            <Box as="span" id={itemId} css={styles.item} data-conflict-item="">{card.item}</Box>
            <chakra.button type="button" css={styles.goTo} data-conflict-go="" onClick={() => goTo(card)}>{card.goTo ?? m.conflictGoTo()}</chakra.button>
        </Box>
    );
    const cardOf = (card: ConflictCard, index: number) => {
        const seq = order.current.get(card.key)!;
        const track = { onFocus: () => { focused.current = { key: card.key, index }; } };
        const label = card.view.label;
        if (done && !reopened.has(card.key)) {
            const how = card.choice === "source" ? m.conflictTaken({ value: card.view.theirs }) : m.conflictKept({ value: card.view.yours });
            return (
                <Box key={card.key} css={styles.card} data-conflict-card="" data-conflict-seq={seq} {...track}>
                    {head(card)}
                    <chakra.button type="button" css={styles.line} onClick={() => setReopened((was) => new Set([...was, card.key]))}>
                        {[...(label.length === 0 ? [] : [label.join(", ")]), how].join(" · ")}
                    </chakra.button>
                </Box>
            );
        }
        const labelId = `${bodyId}-${seq}-label`;
        const itemId = `${bodyId}-${seq}-item`;
        return (
            <Box key={card.key} css={styles.card} data-conflict-card="" data-conflict-seq={seq} data-waiting={card.choice === undefined ? "" : undefined} {...track}>
                {head(card, itemId)}
                {label.length > 0 && (
                    <Box id={labelId} css={styles.label} data-conflict-label="">
                        {label.join(" · ")}
                        {/* Not shown as it stands — at another day than the collection shows: said after its place, in the warning ink. */}
                        {card.notShown !== undefined && <>{" · "}<span data-not-shown="">{card.notShown}</span></>}
                    </Box>
                )}
                <Box role="radiogroup" aria-labelledby={label.length > 0 ? `${itemId} ${labelId}` : itemId} css={styles.choices}>
                    {choiceRow(card, seq, "draft")}
                    {choiceRow(card, seq, "source")}
                </Box>
                <Box css={styles.context} aria-hidden>{contextOf(card)}</Box>
                {long(card) && (
                    <chakra.button type="button" css={styles.showAll} aria-expanded={opened.has(card.key)} data-conflict-show=""
                        onClick={() => setOpened((was) => { const next = new Set(was); if (next.has(card.key)) next.delete(card.key); else next.add(card.key); return next; })}>
                        {opened.has(card.key) ? m.conflictShowLess() : m.conflictShowAll()}
                    </chakra.button>
                )}
            </Box>
        );
    };
    // What the popover holds, whatever opens it: its head, where the focus lands, its foot and its cards.
    const label = session.carrying ? m.conflictsTitle() : <>{m.conflictsTitle()} · <Box as="span" css={styles.headCount}>{words.number(n)}</Box></>;
    const onOpenChange = (next: boolean) => (next ? setOpen(true) : close());
    const initialFocusEl = () => {
        // The first conflict still waiting, else the first card.
        const at = document.getElementById(bodyId);
        return at?.querySelector<HTMLElement>("[data-waiting] input") ?? at?.querySelector<HTMLElement>("[data-conflict-card] button") ?? null;
    };
    const footActions = <>
        <Button size="xs" variant="outline" aria-disabled={off ? true : undefined} onClick={() => { if (!off) session.settleAll("draft"); }}>{m.conflictsKeepAll()}</Button>
        <Button size="xs" variant="outline" aria-disabled={off ? true : undefined} onClick={() => { if (!off) session.settleAll("source"); }}>{m.conflictsTakeAll()}</Button>
    </>;
    const body = (
        <Box id={bodyId} data-conflicts-body="" data-hung={away}>
            {session.carrying ? (
                // Still checking: the live dot and its line, then Skeleton cards in the cards' final layout.
                <>
                    <Box css={styles.notice} data-conflicts-notice="checking"><Box as="span" css={styles.live} aria-hidden />{m.historyStatus({ status: "carrying" })}</Box>
                    {Array.from({ length: SKELETONS }, (_, i) => <Box key={i} css={styles.skeleton} data-conflict-skeleton="" aria-hidden><span /><span /><span /></Box>)}
                </>
            ) : (
                <>
                    {done
                        ? <Box css={styles.intro} data-done=""><FontAwesomeIcon icon={faCheck} />
                            {(session.pending > 0 ? m.conflictsSettled : m.conflictsSettledNothing)({ n, count: words.number(n) })}</Box>
                        : <Box css={styles.intro}>{m.conflictsIntro()}</Box>}
                    {locked && <Box css={styles.notice} data-conflicts-notice="locked"><Box as="span" css={styles.live} aria-hidden />{m.conflictsLocked()}</Box>}
                    {cards.map(cardOf)}
                </>
            )}
        </Box>
    );
    const trigger = square === undefined ? undefined : square({
        shown, open: open && shown, toggle: () => (open ? close() : setOpen(true)),
        label: waiting > 0 ? m.conflicts({ n: waiting, count: words.number(waiting) }) : tip, tip,
        button: setAnchor, closing: open && !shown,
    });
    return (
        <>
            {/* Said as conflicts appear, from a region there before them. */}
            <VisuallyHidden aria-live="polite" data-conflicts-said="">{waiting > 0 ? m.conflictsAppeared({ n: waiting, count: words.number(waiting) }) : ""}</VisuallyHidden>
            {square !== undefined ? (
                trigger !== null && trigger !== undefined && trigger !== false && (
                    // A phone's row: its Issues square opens them while any issue, warning or conflict stands — never a button of their own.
                    <SliceEditPopover open={open && shown} onOpenChange={onOpenChange} label={label} size="lg" flush keepOnFocusOut contentRef={popover}
                        initialFocusEl={initialFocusEl} footActions={footActions}
                        anchor={trigger}>
                        {body}
                    </SliceEditPopover>
                )
            ) : shown && (
                <SliceEditPopover open={open} onOpenChange={onOpenChange} label={label} size="lg" flush
                    // Go to moves the focus to the item: the popover stays open beside it, but in a narrow frame.
                    keepOnFocusOut
                    hangFrom={hangFrom}
                    contentRef={popover}
                    initialFocusEl={initialFocusEl}
                    trigger={
                        <ConflictsButton tip={tip} label={waiting > 0 ? m.conflicts({ n: waiting, count: words.number(waiting) }) : tip}
                            count={waiting > 0 ? count : undefined} chrome={[iconStyles, bar.conflicts]} countChrome={bar.conflictsCount} anchor={anchor} />
                    }
                    footActions={footActions}>
                    {body}
                </SliceEditPopover>
            )}
        </>
    );
}
