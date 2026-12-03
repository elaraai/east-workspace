/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The builder's one toolbar (#936), as the shared `Toolbar`'s items
 * (`Query Editor Spec.md` §4.1), folding on one ladder as Studio's toolbars
 * do: the history item (#935), **Copy jq**, which shows its check for a
 * moment after it copies and folds to its icon,
 * **Save…** (the save popover's trigger), and **Run**, the one primary
 * button, its shortcut in a `Kbd`, which folds away first, and "Running" with
 * a spinner while a run goes. A row short of room still (#1229) folds Copy jq
 * and Save… into one ⋯ chip, in one step: its menu holds the two, Save…
 * opening the save popover from the chip; Run keeps its folded form. Where
 * even the whole ladder leaves the row too wide — a phone's — Run is its icon
 * alone, named Run, a rung of the row's floor (`FLOOR_RANK`, hand retest, 27
 * Oct 2026), so the row never runs past its end.
 *
 * In a query library's frame (east-workspace#1897) the row leads with the
 * frame's own items — Back to library, View · Edit — and the ⋯ chip always
 * stands at its end, holding the query's actions, Duplicate… and Delete…;
 * Copy jq and Save… fold into it over them, after a rule. A reader's new
 * query has no Save…, and no ⋯ chip unless Copy jq folds into it.
 *
 * **Visual · jq** is the Query tab's own ({@link viewToolbarItem}): the `seg`
 * strip Studio's canvas holds Desktop · Tablet in, at the top of the tab's
 * body, where a Library's band holds its search box, folding to its icons.
 * The result's controls are the results' own, in their band (#938).
 *
 * @packageDocumentation
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Box, Button, Kbd, Menu as ChakraMenu, chakra, useSlotRecipe } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCheck, faCode, faCopy, faDiagramProject, faEllipsis, faPlay } from "@fortawesome/free-solid-svg-icons";
import { ChipMenu, FLOOR_RANK, type ToolbarItem } from "@elaraai/east-ui-components";
import type { LibraryActions } from "../shared/library-frame.js";
import type { QueryWords } from "./model/words.js";
import { Tip, type Styles } from "./parts.js";

/** A view of the query: its steps, or its jq. */
export type QueryView = "visual" | "jq";

/**
 * The fold order of the builder's own items, lowest first, as Studio's
 * canvas ranks its own: Run's keys go first, then Copy jq folds to its icon,
 * then Copy jq and Save… fold into the ⋯ chip, in one step (#1229). The
 * history item folds after them all, at its own rank.
 */
const RANK_RUN_KEYS = 10;
const RANK_COPY = 20;
const RANK_MORE = 30;

/** The fold of Copy jq and Save… into the ⋯ chip: one bundle, applied together. */
const MORE_BUNDLE = "query.more";

/** Visual · jq's fold in the Query tab's band: to its icons. */
const RANK_VIEW = 40;

/** How long Copy jq shows its check. */
export const COPIED_MS = 1600;

/** What the builder's toolbar holds. */
export interface QueryToolbarOptions {
    /** The frame's own items at the start of the row, in a query library's frame: Back to library, View · Edit. None unless given. */
    readonly lead?: readonly ToolbarItem[] | undefined;
    /** The history item (#935). */
    readonly history: ToolbarItem;
    /** The text Copy jq copies: the program, or the jq as typed in the jq view. */
    readonly copyText: () => string;
    /** The save popover, its trigger the toolbar's Save…; `undefined` for a query with nowhere to save — a reader's. */
    readonly save: ReactNode | undefined;
    /** The save popover hanging from the ⋯ chip Copy jq and Save… fold into — given the chip, as its anchor. */
    readonly saveFrom: (anchor: ReactNode) => ReactNode;
    /** Opens the save popover — Save… in the ⋯ chip's menu. */
    readonly onSaveAs: () => void;
    /** Whether the save popover is open: the item it hangs from keeps its form. */
    readonly saving: boolean;
    /** The query's actions, in a query library's frame: the ⋯ chip then always stands at the row's end, holding them. */
    readonly actions?: LibraryActions | undefined;
    /** Whether a run goes. */
    readonly running: boolean;
    /** Runs the query. */
    readonly onRun: () => void;
    /** The words. */
    readonly words: QueryWords;
    /** The `queryBuilder` recipe's styles. */
    readonly styles: Styles;
}

/** Copying the program: it goes to the clipboard, and `copied` holds for a moment after. */
export function useCopy(copyText: () => string): { copied: boolean; copy: () => void } {
    const [copied, setCopied] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(timer.current), []);
    const copy = useCallback(() => {
        const text = copyText();
        if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) void navigator.clipboard.writeText(text).catch(() => {});
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), COPIED_MS);
    }, [copyText]);
    return { copied, copy };
}

/** Copy jq: the program to the clipboard, and its check for a moment. */
function CopyJq({ copyText, label, done, iconOnly, styles }: {
    copyText: () => string; label: string; done: string; iconOnly: boolean; styles: Styles;
}) {
    const { copied, copy } = useCopy(copyText);
    const words = copied ? done : label;
    return (
        <Tip label={iconOnly ? words : ""}>
            <Button size="sm" variant="ghost" css={styles.copy} data-copied={copied ? "" : undefined} data-query-copy=""
                aria-label={iconOnly ? words : undefined} onClick={copy}>
                <FontAwesomeIcon icon={copied ? faCheck : faCopy} />{!iconOnly && words}
            </Button>
        </Tip>
    );
}

/** Props of {@link QueryMore}. */
interface QueryMoreProps {
    /** The text Copy jq copies. */
    readonly copyText: () => string;
    /** Opens the save popover; `undefined` for a query with nowhere to save, whose menu holds no Save…. */
    readonly onSaveAs: (() => void) | undefined;
    /** Whether the menu holds the builder's own items — Copy jq, Save… — which have folded into it. */
    readonly folded: boolean;
    /** The query's actions, under the builder's own after a rule. */
    readonly actions: LibraryActions | undefined;
    /** The words. */
    readonly words: QueryWords;
}

/**
 * The ⋯ chip Copy jq and Save… fold into (#1229): Copy jq copies — the menu
 * stays open, the item showing its check for a moment, as the button does —
 * and Save… opens the save popover, which hangs from the chip. In a query
 * library's frame it holds the query's actions too, under them after a rule,
 * and stands while the builder's own items have not folded, holding the
 * actions alone.
 */
function QueryMore({ copyText, onSaveAs, folded, actions, words }: QueryMoreProps) {
    const m = words.messages;
    const menu = useSlotRecipe({ key: "menu" })() as Styles;
    const { copied, copy } = useCopy(copyText);
    return (
        <ChipMenu label={m.more()} icon={faEllipsis} data="data-query-more" onSelect={(picked) => {
            if (picked === "copy") copy();
            else if (picked === "save") onSaveAs?.();
            else actions?.onSelect(picked);
        }}>
            {folded && (
                <ChakraMenu.Item value="copy" closeOnSelect={false} data-copied={copied ? "" : undefined}>
                    <Box as="span" css={menu.itemIndicator}><FontAwesomeIcon icon={copied ? faCheck : faCopy} /></Box>
                    {copied ? m.copied() : m.copyJq()}
                </ChakraMenu.Item>
            )}
            {folded && onSaveAs !== undefined && <ChakraMenu.Item value="save">{m.saveAs()}</ChakraMenu.Item>}
            {folded && actions !== undefined && <ChakraMenu.Separator />}
            {actions?.items}
        </ChipMenu>
    );
}

/** What the Query tab's band holds: Visual · jq. */
export interface ViewItemOptions {
    /** The view shown. */
    readonly view: QueryView;
    /** Shows a view. */
    readonly onView: (view: QueryView) => void;
    /** The words. */
    readonly words: QueryWords;
    /** The `queryBuilder` recipe's styles. */
    readonly styles: Styles;
    /** The `seg` recipe's styles. */
    readonly seg: Styles;
}

/**
 * Visual · jq, an item of the Query tab's band (`Query Editor Spec.md` §4.2):
 * the `seg` strip, folding to its icons.
 *
 * @param options - The view, what picking one does, the words and the styles ({@link ViewItemOptions})
 * @returns The item
 */
export function viewToolbarItem(options: ViewItemOptions): ToolbarItem {
    const { view, onView, words, styles, seg } = options;
    const m = words.messages;
    const views = (iconsOnly: boolean) => (
        <Box css={seg.root} role="group" aria-label={m.viewLabel()} data-query-view={view}>
            {(["visual", "jq"] as const).map((v) => {
                const pressed = v === view;
                const label = m.view({ view: v });
                return (
                    <chakra.button key={v} type="button" css={seg.item} data-state={pressed ? "on" : "off"} aria-pressed={pressed}
                        {...(iconsOnly ? { "aria-label": label, title: label } : {})} onClick={() => onView(v)}>
                        <Box as="span" css={styles.viewIcon} aria-hidden><FontAwesomeIcon icon={v === "visual" ? faDiagramProject : faCode} /></Box>
                        {!iconsOnly && <span>{label}</span>}
                    </chakra.button>
                );
            })}
        </Box>
    );
    return { key: "view", side: "start", forms: [views(false), views(true)], rank: RANK_VIEW, version: view };
}

/**
 * The builder's toolbar items — see the module docs.
 *
 * @param options - The history item, the result's controls, the save popover, the run, and the words ({@link QueryToolbarOptions})
 * @returns The items, in their order along the row
 */
export function queryToolbarItems(options: QueryToolbarOptions): ToolbarItem[] {
    const { lead = [], history, copyText, save, saveFrom, onSaveAs, saving, actions, running, onRun, words, styles } = options;
    const m = words.messages;
    const run = (keys: boolean) => (
        <Tip label={m.runTip()}>
            <Button size="sm" variant="solid" loading={running} loadingText={m.running()} data-query-run="" onClick={onRun}>
                <FontAwesomeIcon icon={faPlay} />{m.run()}{keys && <Kbd>{m.runKeys()}</Kbd>}
            </Button>
        </Tip>
    );
    // At the row's floor: the icon alone, named Run, its spinner alone while a run goes.
    const runIcon = (
        <Tip label={m.runTip()}>
            <Button size="sm" variant="solid" loading={running} aria-label={m.run()} data-query-run="" onClick={onRun}>
                <FontAwesomeIcon icon={faPlay} />
            </Button>
        </Tip>
    );
    const copy = (iconOnly: boolean) => (
        <CopyJq copyText={copyText} label={m.copyJq()} done={m.copied()} iconOnly={iconOnly} styles={styles} />
    );
    // The ⋯ chip: the builder's own items once they fold into it, and the query's actions, whose popovers hang from it too.
    const more = (folded: boolean) => {
        const chip = <QueryMore copyText={copyText} onSaveAs={save === undefined ? undefined : onSaveAs} folded={folded} actions={actions} words={words} />;
        const hung = actions === undefined ? chip : actions.hang(chip);
        // Only hang the save popover from ⋯ once Save… has folded into it; before then Save… holds its own popover.
        return folded && save !== undefined ? saveFrom(hung) : hung;
    };
    const held = saving || actions?.open === true;
    return [
        ...lead,
        history,
        { key: "copy", side: "end", forms: [copy(false), copy(true), null], rank: [RANK_COPY, RANK_MORE], bundle: [undefined, MORE_BUNDLE] },
        ...(save === undefined ? [] : [{ key: "save", side: "end" as const, forms: [save, null], rank: RANK_MORE, bundle: MORE_BUNDLE, held: saving }]),
        // The save popover hangs from whichever of Save… and the ⋯ chip shows: open, it holds them both. In a query
        // library's frame the chip stands from the first, holding the query's actions.
        { key: "more", side: "end", rank: RANK_MORE, bundle: MORE_BUNDLE, held, forms: [actions === undefined ? null : more(false), more(true)] },
        { key: "run", side: "end", forms: [run(true), run(false), runIcon], rank: [RANK_RUN_KEYS, FLOOR_RANK], version: running },
    ];
}
