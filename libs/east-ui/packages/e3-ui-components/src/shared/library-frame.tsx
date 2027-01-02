/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a library that shows what a card opens in its own frame is made of
 * (east-workspace#1891) — the page library's pages and the query library's
 * saved queries, each read and edited in the library's one frame:
 *
 * - **The frame** ({@link LibraryStage}): the library, and what it shows in
 *   its place. While something shows, the library waits under it — mounted,
 *   laid out at the frame's size, out of sight and inert — so its rail, its
 *   scroll and the windows it read come back as they were left; as it shows
 *   again, the focus goes to the card that was opened.
 * - **What it shows** is its host's when given, else its own, kept for a
 *   reload — `useOpen` (`open.ts`) over the library's `Shows` type.
 * - **The lead of the toolbar's row**: Back to library first
 *   ({@link backToLibraryItems}), which never folds and is its arrow alone in
 *   a phone's frame; then View · Edit ({@link viewEditItem}), a switch that
 *   stands in the same place in both and folds last, to its icons — Edit
 *   counting the builder's unsaved changes while they wait
 *   ({@link useUnsavedChanges}).
 * - **A card's quieter buttons** ({@link CardIconButton}): Edit, a 24px ghost
 *   icon button at its foot's end, beside its More.
 * - **A confirmation** ({@link ConfirmPopover}): what cannot be undone, asked
 *   in a popover anchored to the control that asked — never a dialog — the
 *   focus on Cancel as it opens, its verb loading while the write runs, and
 *   what refused it said in it.
 * - **The notice** ({@link LibraryNoticeBand}): what was done, or what
 *   refused it, in a band under the library's toolbar, until it is closed,
 *   the next notice comes, or something is opened. One that comes while
 *   something shows stands over that.
 *
 * It says no words of its own: each host passes its own, from its own
 * message table. Its looks are the `libraryFrame` recipe's, and the recipes
 * of the shared parts it draws with.
 *
 * @packageDocumentation
 */

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Box, Button as ChakraButton, chakra, useRecipe, type SystemStyleObject } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowLeft, faEye, faPen, type IconDefinition } from "@fortawesome/free-solid-svg-icons";
import { BannerView, SliceEditPopover, type EditHistory, type SliceEditPopoverAnchor, type ToolbarItem } from "@elaraai/east-ui-components";
import { FOCUSABLE, changeCount, useSlotStyles } from "@elaraai/east-ui-components/internal";
import { NoAnswerYet, useLeave } from "./no-answer.js";
import { Seg } from "./schedule/segments.js";

// ============================================================================
// The frame
// ============================================================================

/** Props of {@link LibraryStage}. */
export interface LibraryStageProps {
    /** What the frame shows in the library's place; `undefined`, the library. */
    readonly shown: ReactNode | undefined;
    /** The key of the card that opened what shows — its `data-library-card` — which takes the focus as the library shows again. */
    readonly opened: string | undefined;
    /** The library's notice, which stands over what shows too: a refusal may come once something was opened. */
    readonly notice: ReactNode | undefined;
    /** The library: its own frame. */
    readonly children: ReactNode;
}

/**
 * A library's frame: the library, and what it shows in its place. The library
 * stays mounted while something else shows — out of sight, inert, and laid
 * out still — and as it shows again the focus goes to the action of the card
 * that was opened, else to the library's first control.
 *
 * @param props - What shows, the card that opened it, and the library
 * @returns The frame
 */
export function LibraryStage({ shown, opened, notice, children }: LibraryStageProps) {
    const styles = useSlotStyles("libraryFrame");
    const library = useRef<HTMLDivElement | null>(null);
    const waiting = shown !== undefined;
    const waited = useRef(waiting);
    const card = useRef(opened);
    useEffect(() => {
        if (opened !== undefined) card.current = opened;
    }, [opened]);
    useEffect(() => {
        const before = waited.current;
        waited.current = waiting;
        if (!before || waiting) return undefined;
        // What showed held the focus and went with it. A focus that went elsewhere of its own accord is left where it is.
        const frame = requestAnimationFrame(() => {
            const root = library.current;
            const active = document.activeElement;
            if (root === null || (active !== null && active !== document.body && active.isConnected)) return;
            const cards = [...root.querySelectorAll<HTMLElement>("[data-library-card]")];
            const back = cards.find((one) => one.getAttribute("data-library-card") === card.current);
            const target = back?.querySelector<HTMLElement>("[data-library-primary]") ?? back?.querySelector<HTMLElement>(FOCUSABLE) ?? root.querySelector<HTMLElement>(FOCUSABLE);
            target?.focus({ preventScroll: back === undefined });
            card.current = undefined;
        });
        return () => cancelAnimationFrame(frame);
    }, [waiting]);
    return (
        <Box css={styles.root} data-library-frame="">
            <Box ref={library} css={styles.library} data-library-stage="" {...(waiting ? { "data-waiting": "", "aria-hidden": true, inert: true } : {})}>
                {children}
            </Box>
            {waiting && <Box css={styles.shown} data-library-shown="">{notice}{shown}</Box>}
        </Box>
    );
}

// ============================================================================
// The lead of the toolbar's row
// ============================================================================

/** Back to library: the button, or — in a phone's frame — its arrow alone, named by its words. */
function BackToLibrary({ label, phone, onBack }: { label: string; phone: boolean; onBack: () => void }) {
    const styles = useSlotStyles("libraryFrame");
    if (phone) {
        return (
            <chakra.button type="button" css={styles.backPhone} aria-label={label} title={label} data-library-back="" onClick={onBack}>
                <FontAwesomeIcon icon={faArrowLeft} />
            </chakra.button>
        );
    }
    return (
        <ChakraButton type="button" variant="outline" size="sm" data-library-back="" onClick={onBack}>
            <Box as="span" css={styles.backIcon} aria-hidden><FontAwesomeIcon icon={faArrowLeft} /></Box>
            {label}
        </ChakraButton>
    );
}

/** The rule after Back to library. */
function LeadRule() {
    const styles = useSlotStyles("libraryFrame");
    return <Box css={styles.rule} aria-hidden data-library-rule="" />;
}

/**
 * Back to library, the first of a frame's toolbar: it leads the row, never
 * folds, and always goes to the library. A rule stands after it where the row
 * holds more of the lead. In a phone's frame it is its arrow alone, in a 44px
 * target, named by its words, and the rule is not drawn.
 *
 * @param label - Its words (`Back to library`)
 * @param onBack - Goes to the library
 * @param ruled - Whether a rule stands after it: more of the lead follows
 * @returns The items, for the start of the frame's toolbar
 */
export function backToLibraryItems(label: string, onBack: () => void, ruled: boolean): ToolbarItem[] {
    return [
        {
            key: "library-back", side: "start", version: label,
            forms: [<BackToLibrary label={label} phone={false} onBack={onBack} />],
            phone: { form: <BackToLibrary label={label} phone onBack={onBack} /> },
        },
        ...(ruled ? [{ key: "library-rule", side: "start" as const, forms: [<LeadRule />], phone: { form: null } }] : []),
    ];
}

/** What View · Edit shows: a result to read, or the builder. */
export type ViewOrEdit = "view" | "edit";

/** What {@link viewEditItem} is given. */
export interface ViewEditOptions {
    /** The switch's accessible name. */
    readonly label: string;
    /** View's word. */
    readonly view: string;
    /** View's tooltip — in both forms, and as icons its title — where its word needs one (#1958); none by default. */
    readonly viewHint?: string | undefined;
    /** Edit's word. */
    readonly edit: string;
    /** Which shows. */
    readonly active: ViewOrEdit;
    /** Switches. */
    readonly onPick: (next: ViewOrEdit) => void;
    /** The builder's unsaved changes, counted after Edit while any wait: the count as shown, and Edit's name with it (`Edit, 3 unsaved changes`). */
    readonly unsaved?: { readonly count: string; readonly name: string } | undefined;
    /** Its fold step's rank: after every other step of the row, so it folds last. */
    readonly rank: number;
}

/**
 * View · Edit: a switch that stands in the same place in both, for authors.
 * It folds last, to its icons — the eye and the pen — each named by its word.
 * A new word for View measures its forms again.
 *
 * @param options - Its words, View's tooltip, which shows, the switch, and the unsaved changes Edit counts
 * @returns The item, for the start of the frame's toolbar
 */
export function viewEditItem({ label, view, viewHint, edit, active, onPick, unsaved, rank }: ViewEditOptions): ToolbarItem {
    const items = [
        { key: "view" as const, label: view, icon: faEye, hint: viewHint },
        { key: "edit" as const, label: edit, icon: faPen, ...(unsaved === undefined ? {} : { count: unsaved.count, name: unsaved.name }) },
    ];
    const seg = (iconsOnly: boolean) => (
        <Seg key={iconsOnly ? "icons" : "words"} label={label} name="view-edit" scope="library" items={items} active={active} iconsOnly={iconsOnly} onPick={onPick} />
    );
    return { key: "library-view-edit", side: "start", rank, version: `${active}|${view}|${unsaved?.count ?? ""}`, forms: [seg(false), seg(true)], phone: { form: seg(true) } };
}

/**
 * How many unsaved changes a builder's history holds, as a person counts
 * them — read wherever the builder's history is kept, whether or not the
 * builder is drawn: what Edit counts while the library shows the result.
 *
 * @typeParam W - The sessions' projection of an entry
 * @param history - The builder's history, as it keeps it
 * @returns The count, again as it moves
 */
export function useUnsavedChanges<W>(history: EditHistory<W>): number {
    useSyncExternalStore(history.subscribe, history.getSnapshot);
    return changeCount(history);
}

// ============================================================================
// What a card's, and a frame's, More holds
// ============================================================================

/**
 * An entry's actions in a menu (east-workspace#1895, #1898) — Duplicate…,
 * Delete… — as whoever holds the entry gives them to the menu that shows
 * them: a card's More, and a frame's toolbar's.
 */
export interface LibraryActions {
    /** The menu's items. */
    readonly items: ReactNode;
    /** Takes the pick of one of its items; a value that is none of them is left. */
    readonly onSelect: (value: string) => void;
    /** Hangs its popovers — the copy's name, the delete's question — from the menu's chip. */
    readonly hang: (chip: ReactNode) => ReactNode;
    /** Whether one of its popovers is open: its toolbar item keeps its form meanwhile. */
    readonly open: boolean;
}

// ============================================================================
// A card's quieter buttons
// ============================================================================

/** Props of {@link CardIconButton}. */
export interface CardIconButtonProps {
    /** Its accessible name, and its tooltip. */
    readonly label: string;
    /** Its icon. */
    readonly icon: IconDefinition;
    /** Its host's data attribute, set empty, for its tests. */
    readonly data?: `data-${string}` | undefined;
    /** What a press does. */
    readonly onPress: () => void;
}

/**
 * One of a card's quieter buttons, at its foot's end: the design system's
 * small ghost icon button, 24 × 24 with no border or fill — a card's Edit,
 * beside its More, which is the chip menu's bare trigger.
 *
 * @param props - Its name, its icon and its press
 * @returns The button
 */
export function CardIconButton({ label, icon, data, onPress }: CardIconButtonProps) {
    const iconButton = useRecipe({ key: "iconButton" });
    return (
        <chakra.button type="button" css={iconButton({ variant: "ghost", size: "2xs" }) as SystemStyleObject} aria-label={label} title={label}
            {...(data === undefined ? {} : { [data]: "" })} onClick={onPress}>
            <FontAwesomeIcon icon={icon} />
        </chakra.button>
    );
}

// ============================================================================
// A confirmation
// ============================================================================

/** Props of {@link ConfirmPopover}: what it hangs from, and what it asks. */
export type ConfirmPopoverProps = SliceEditPopoverAnchor & {
    /** Whether it is open. */
    readonly open: boolean;
    /** Opens or closes it — Esc, a press outside, Cancel, or the write once it is made. */
    readonly onOpenChange: (open: boolean) => void;
    /** Its head: what cannot be undone (`Can't be undone`). */
    readonly head: string;
    /** What it asks (`Delete Overview?`). */
    readonly title: string;
    /** What goes with it, in plain words: a {@link ConfirmSentence} each. Drawn only once it has opened, so what it reads to say them is read then. */
    readonly children?: ReactNode;
    /** Cancel's word. */
    readonly cancel: string;
    /** The named verb (`Delete page`). */
    readonly confirm: string;
    /** What it says once its write has had no answer for long. */
    readonly noAnswer: string;
    /** Does it — resolves to what refused it, or `undefined` once it is done. */
    readonly onConfirm: () => Promise<string | undefined>;
};

/**
 * A confirmation, anchored to the control that asked: what cannot be undone
 * in its head, what it asks and what goes with it in its body, and Cancel and
 * the named verb in its foot. The focus is on Cancel as it opens; Esc and a
 * press outside are Cancel. While the write runs the verb shows it and Cancel
 * is off; done, it closes; refused, it says why and stays. After ten seconds
 * without an answer it says so, and in a library Cancel becomes the way to
 * leave, as Esc and a press outside do: it takes nothing back, and the
 * library's notice says what refuses the write afterwards.
 *
 * It is the design system's edit popover (`SliceEditPopover`), never a
 * dialog: East has no modal (`libs/east-ui/CLAUDE.md` › No dialogs).
 *
 * @param props - What it hangs from, its words, and the write
 * @returns The trigger or the anchor, and the popover while open
 */
export function ConfirmPopover(props: ConfirmPopoverProps) {
    const { open, onOpenChange, head, title, children, cancel, confirm, noAnswer, onConfirm } = props;
    const hangs: SliceEditPopoverAnchor = props.trigger !== undefined ? { trigger: props.trigger } : { anchor: props.anchor };
    const styles = useSlotStyles("libraryFrame");
    const edit = useSlotStyles("sliceEdit");
    const [busy, setBusy] = useState(false);
    const [refused, setRefused] = useState<string | undefined>(undefined);
    const busyRef = useRef(false);
    const genRef = useRef(0);
    const { close, refusedLate } = useLeave(busy);
    // Each time it opens, it asks afresh.
    const [wasOpen, setWasOpen] = useState(open);
    if (open !== wasOpen) {
        setWasOpen(open);
        if (open) {
            setBusy(false);
            setRefused(undefined);
        }
    }
    useEffect(() => {
        genRef.current += 1;
        busyRef.current = false;
        return () => {
            genRef.current += 1;
            busyRef.current = false;
        };
    }, [open]);
    const run = async () => {
        if (busyRef.current) return;
        busyRef.current = true;
        const gen = genRef.current;
        setBusy(true);
        setRefused(undefined);
        // Said here; or, once it was left, where its host can.
        const refuse = (why: string) => { if (genRef.current === gen) setRefused(why); else refusedLate?.(`${title} ${why}`); };
        try {
            const why = await onConfirm();
            if (why !== undefined) refuse(why);
            else if (genRef.current === gen) onOpenChange(false);
        } catch (err) {
            refuse(err instanceof Error ? err.message : String(err));
        } finally {
            if (genRef.current === gen) {
                busyRef.current = false;
                setBusy(false);
            }
        }
    };
    return (
        <SliceEditPopover
            {...hangs}
            open={open}
            // While the write runs it stays: nothing closes it under its own verb, until it has waited long.
            onOpenChange={(next) => { if (next || close !== undefined || (!busy && !busyRef.current)) onOpenChange(next); }}
            label={head}
            headClose={false}
            footActions={
                <>
                    <ChakraButton type="button" variant="outline" size="xs" disabled={busy && close === undefined} data-confirm-cancel="" onClick={() => onOpenChange(false)}>{close ?? cancel}</ChakraButton>
                    <ChakraButton type="button" variant="solid" size="xs" loading={busy} data-confirm-verb="" onClick={() => { void run(); }}>{confirm}</ChakraButton>
                </>
            }
        >
            <Box css={styles.confirm} data-confirm="">
                <Box css={styles.confirmTitle} data-confirm-title="">{title}</Box>
                {children}
                <NoAnswerYet waiting={busy} text={noAnswer} />
                {refused !== undefined && <Box as="span" role="alert" css={edit.hintError} data-refused="">{refused}</Box>}
            </Box>
        </SliceEditPopover>
    );
}

/**
 * One sentence of what goes with a confirmation, in its popover's body.
 *
 * @param props - The sentence
 * @returns The sentence, a paragraph
 */
export function ConfirmSentence({ children }: { children: string }) {
    const styles = useSlotStyles("libraryFrame");
    return <Box as="p" css={styles.confirmBody} data-confirm-consequence="">{children}</Box>;
}

// ============================================================================
// The notice
// ============================================================================

/** What a library says under its toolbar of what was done, or of what refused it. */
export interface LibraryNotice {
    /** Whether it was done, or refused. */
    readonly status: "success" | "error";
    /** What it says (`Overview deleted.`). */
    readonly text: string;
}

/**
 * A library's notice: the banner's band under its toolbar, with a close —
 * what was done in the success tone, what refused it in the error's.
 *
 * @param props - The notice, and what closes it
 * @returns The band
 */
export function LibraryNoticeBand({ notice, onDismiss }: { notice: LibraryNotice; onDismiss: () => void }) {
    return <BannerView status={notice.status} form="band" title={notice.text} dismissible onDismiss={onDismiss} />;
}
