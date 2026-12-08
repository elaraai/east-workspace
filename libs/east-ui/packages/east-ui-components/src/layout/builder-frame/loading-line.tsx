/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The footer's one loading line (#1398, CL3, CL4, CL12) — the same part in
 * every builder's footer rail (`theme/slot-recipes/builder-footer.ts`), in a
 * slot of its own at the rail's trailing end, so the legend never moves as it
 * comes and goes.
 *
 * - **What it says** is the builder's, in its record's noun
 *   ({@link LoadingLineValue}): `Loading work orders 8,301–8,500`,
 *   `Loading 12–18 Mar`, `Filtering work orders…`, `Couldn't read Wed 12 May`
 *   with Retry — and its short form, the shared parts' own words
 *   (`Loading…`, `Filtering…`, `Couldn't read`).
 * - **When it shows** is the builder's one reveal clock
 *   (`useLoadingReveal`): a read in flight shows after 150 ms, and stays at
 *   least 300 ms once shown, its last words kept meanwhile; a failure shows
 *   at once and stays until it is retried. A newer read replaces the words in
 *   place: the slot never empties between two reads.
 * - **How it fits** is the rail's ({@link useFooterFit}): its full text if it
 *   fits whole, else its short form, else its dot alone with its full text
 *   kept for screen readers; a failure keeps "● Retry". No word is ever cut.
 * - **Assistive technology**: the line is a polite live region (`role
 *   status`) whose words change once a load, never a page; its dot, its short
 *   form and the copies the fit measures are `aria-hidden`.
 * - **A run of the app's optimiser** (#1409) takes the same slot: `busy` —
 *   `Optimising W11 · 7 s`, the Elara dot with the live pulse, the seconds
 *   beside the words `aria-hidden` and ticking, so the line is announced once
 *   — and, after Stop, `note` — `Stopped · nothing changed`, its dot still.
 *   Both show at once, whatever the reveal says: a run is not a read.
 * - **Drafts at dates the builder is not showing** (east-workspace#1844)
 *   take the same slot: `drafts` — `3 unsaved at Sat, Dec 12, 2026, not
 *   shown`, the brand's dot still — at once, as a note does.
 * - **A line's action**: a line may offer one thing to do about what it says
 *   (`action`), a link at its end as a failure's Retry is — `Go to Dec 12` —
 *   its words in the full form and beside the dot alone, its short words
 *   (`Go to`) in the short form, and heard by its full words in every form.
 * - **Its styles** are made as its rail is drawn, each part's, ahead of the
 *   read that first shows it (`useSlotClass`, #1594): a rule first added to
 *   the page's styles as a line shows has the page's styles worked out again
 *   in that frame — in the middle of the zoom, the pan or the drag whose read
 *   it tells of.
 * - **On a phone** (`BuilderFrame` at 560px or narrower) the footer is laid
 *   over main's foot while the line or a live notice shows, and shows nothing
 *   else of its rail: main never resizes as a read comes and goes, so a
 *   Schematic never refits its drawing for one (ruled 7 Nov 2026, revising
 *   `Mobile Builder Frame Spec.md` R5, which moved the line into the toolbar's
 *   second row — a row a read-only builder drew for the line alone).
 *
 * A builder's footer marks its legend's items `data-footer-unit` — its hints
 * also `data-footer-hints` on the rail — and the fit cuts them whole
 * (`data-footer-cut`), {@link FooterMore} ending a cut legend. A rail marked
 * `data-footer-fold` folds its legend whole where not even its first item
 * fits, the item holding its units cut with them. An item that
 * takes the rail's slack, shrinking as the room left it shrinks — the Sheet's
 * message — is marked `data-footer-slack`: the fit fits it at no width, as
 * the room it takes is what the fit leaves.
 *
 * @packageDocumentation
 */

import { useCallback, useLayoutEffect, useMemo, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { Box, chakra, type SystemStyleObject } from "@chakra-ui/react";
import { loadingMessages } from "../../collections/loading/messages.js";
import { useSlotClass, useSlotStyles } from "../../theme/slot-styles.js";
import { FOOTER_UNFIT, fitFooter, type FooterFit, type FooterFitInput, type LoadingLineForm } from "./footer-fit.js";

type Styles = Record<string, SystemStyleObject>;

/**
 * A line's words: plain text, and what it names — a range, a period — set in
 * the line's strong ink; or plain text alone, as a table whose words set
 * nothing strong gives them.
 */
export type LoadingLineText = string | readonly (string | { readonly strong: string })[];

/**
 * What a line offers to do about what it says (east-workspace#1844): a link at its end, the footer's link, as a failure's
 * Retry is.
 */
export interface LoadingLineAction {
    /** Its words in the full form and beside the dot alone, and what it is heard by in every form: `Go to Dec 12`. */
    readonly label: string;
    /** Its words in the short form, after the short words that say the rest: `Go to`. Its label where left out. */
    readonly short?: string | undefined;
    /** Takes it. */
    readonly onAction: () => void;
}

/**
 * What the footer's line says: a read in flight, or one that failed; a run of the app's optimiser out, or stopped
 * (#1409); drafts at dates the builder is not showing (east-workspace#1844).
 */
export type LoadingLineValue =
    | {
        readonly kind: "loading";
        /** Its full text: `Loading work orders 8,301–8,500`, the range strong. */
        readonly text: LoadingLineText;
        /** Its short form: the shared `Loading…`, or `Filtering…` for a narrowing. */
        readonly short: LoadingLineText;
        /** What it offers to do, a link at its end; none where left out. */
        readonly action?: LoadingLineAction | undefined;
    }
    | {
        readonly kind: "busy";
        /** Its full text: `Optimising W11`, the period strong — announced once. */
        readonly text: LoadingLineText;
        /** Its short form: `Optimising…`. */
        readonly short: LoadingLineText;
        /** What ticks beside the words in the full form, unheard: the seconds, `7 s`, padded so the line never shifts. */
        readonly aside?: string | undefined;
        /** What it offers to do, a link at its end; none where left out. */
        readonly action?: LoadingLineAction | undefined;
    }
    | {
        readonly kind: "note";
        /** Its full text: `Stopped · nothing changed`. */
        readonly text: LoadingLineText;
        /** Its short form: `Stopped`. */
        readonly short: LoadingLineText;
        /** What it offers to do, a link at its end; none where left out. */
        readonly action?: LoadingLineAction | undefined;
    }
    | {
        readonly kind: "drafts";
        /** Its full text: `3 unsaved at Sat, Dec 12, 2026, not shown`, the count strong. */
        readonly text: LoadingLineText;
        /** Its short form: `3 unsaved at Dec 12`, the count strong. */
        readonly short: LoadingLineText;
        /** What it offers to do — `Go to Dec 12`, which shows them — a link at its end; none where left out. */
        readonly action?: LoadingLineAction | undefined;
    }
    | {
        readonly kind: "failed";
        /** Its full text: `Couldn't read work orders 8,301–8,500`. */
        readonly text: LoadingLineText;
        /** Its short form, before its Retry: the shared `Couldn't read`. */
        readonly short: LoadingLineText;
        /** Why it failed, when known: the line's title, and heard with its words — never drawn, so the line stays one line (the failed run's own line draws it in place, CL11). */
        readonly reason?: string | undefined;
        /** Asks again. */
        readonly onRetry: () => void;
        /** Its Retry's words: the shared `Retry` unless given. */
        readonly retry?: string | undefined;
    };

/** A line's words as plain text: what the line is called by, and what a screen reader hears. */
export function loadingLineText(text: LoadingLineText): string {
    return typeof text === "string" ? text : text.map((part) => (typeof part === "string" ? part : part.strong)).join("");
}

/** Props of {@link LoadingLine}. */
export interface LoadingLineProps {
    /** What is in flight, or what failed; `undefined` while nothing is. */
    readonly value: LoadingLineValue | undefined;
    /** Whether a read in flight shows yet: the builder's reveal (`useLoadingReveal`). A failure shows whatever it says. */
    readonly shown: boolean;
    /** The form the rail's fit gives it ({@link useFooterFit}). */
    readonly form: LoadingLineForm;
}

/** The line's words, the strong parts in their ink. */
function Words({ text, styles }: { text: LoadingLineText; styles: Styles }) {
    if (typeof text === "string") return <>{text}</>;
    return <>{text.map((part, i) => (typeof part === "string" ? part : <Box key={i} as="b" css={styles.strong}>{part.strong}</Box>))}</>;
}

/** What ticks beside a busy line's words — the seconds — in its full form alone. */
function asideOf(value: LoadingLineValue): string | undefined {
    return value.kind === "busy" ? value.aside : undefined;
}

/** The link at a line's end: its words in each form, what a press does, and whether it is a failure's Retry. */
interface LineLink {
    readonly label: string;
    readonly short: string;
    readonly press: () => void;
    readonly retry: boolean;
}

/** The link at a line's end: a failed read's Retry, or the action a line offers; none where it offers none. */
function linkOf(value: LoadingLineValue): LineLink | undefined {
    if (value.kind === "failed") {
        const label = value.retry ?? loadingMessages.retry();
        return { label, short: label, press: value.onRetry, retry: true };
    }
    const action = value.action;
    return action === undefined ? undefined : { label: action.label, short: action.short ?? action.label, press: action.onAction, retry: false };
}

/** The parts of one form of the line, as the measure lays them out unseen. */
function Form({ form, value, styles, link }: { form: LoadingLineForm; value: LoadingLineValue; styles: Styles; link: LineLink | undefined }) {
    const aside = asideOf(value);
    return (
        <Box as="span" css={styles.form} data-form={form}>
            <Box as="span" css={styles.dot} />
            {form === "full" && <span><Words text={value.text} styles={styles} /></span>}
            {form === "full" && aside !== undefined && <Box as="span" css={styles.aside}><Box as="span" css={styles.sep}>·</Box>{aside}</Box>}
            {form === "short" && <span><Words text={value.short} styles={styles} /></span>}
            {link !== undefined && form !== "dot" && <Box as="span" css={styles.sep}>·</Box>}
            {link !== undefined && <Box as="span" css={styles.link}>{form === "short" ? link.short : link.label}</Box>}
        </Box>
    );
}

/**
 * The footer's loading line — see the module docs. Place it last in the rail.
 *
 * @param props - What it says, whether it shows yet, and its form
 * @returns The line's slot: an empty live region while nothing shows
 */
export function LoadingLine({ value, shown, form }: LoadingLineProps) {
    const styles: Styles = useSlotStyles("builderFooterLine");
    // Every part's styles made now, while the line says nothing: none is first made as a read shows it (see the module docs).
    const made = useSlotClass();
    useMemo(() => { for (const part of Object.values(styles)) made(part); }, [styles, made]);
    // What it said last: a read in flight, kept through the hold once it has landed (CL4) — state the render adjusts
    // as what it says moves, never a ref written as it renders, so a render React throws away keeps no words of its
    // own. A failure, a run out and a note show at once, and are kept through no hold.
    const [kept, setKept] = useState<LoadingLineValue | undefined>(undefined);
    const held = kept?.kind === "loading" ? kept : undefined;
    const now = value !== undefined && value.kind !== "loading" ? value : shown ? value ?? held : undefined;
    if (now !== kept) setKept(now);
    if (now === undefined) {
        return <Box as="span" css={styles.root} data-footer-line="" data-idle="" role="status" aria-live="polite" />;
    }
    const failed = now.kind === "failed";
    const reason = failed ? now.reason : undefined;
    const aside = asideOf(now);
    const link = linkOf(now);
    // The link's words in this form: its short words in the short form, heard by its full words, which say what it does.
    const linkWords = link === undefined ? undefined : form === "short" ? link.short : link.label;
    return (
        <Box as="span" css={styles.root} data-footer-line="" data-form={form} data-failed={failed ? "" : undefined} role="status" aria-live="polite"
            data-loading-line={now.kind} title={reason}>
            <Box as="span" css={styles.dot} aria-hidden="true" data-line-dot="" />
            <Box as="span" css={styles.text} data-line-text=""><Words text={now.text} styles={styles} /></Box>
            {reason !== undefined && <Box as="span" css={styles.reason} data-line-reason="">{`: ${reason}`}</Box>}
            {aside !== undefined && (
                <Box as="span" css={styles.aside} aria-hidden="true" data-line-aside=""><Box as="span" css={styles.sep}>·</Box>{aside}</Box>
            )}
            <Box as="span" css={styles.short} aria-hidden="true" data-line-short=""><Words text={now.short} styles={styles} /></Box>
            {link !== undefined && <Box as="span" css={styles.sep} aria-hidden="true">·</Box>}
            {link !== undefined && (
                <chakra.button type="button" css={styles.link} data-line-link="" data-line-retry={link.retry ? "" : undefined}
                    aria-label={linkWords === link.label ? undefined : link.label}
                    onClick={(event: MouseEvent) => { event.stopPropagation(); link.press(); }}>
                    {linkWords}
                </chakra.button>
            )}
            <Box as="span" css={styles.measure} aria-hidden="true" data-line-measure="">
                <Form form="full" value={now} styles={styles} link={link} />
                <Form form="short" value={now} styles={styles} link={link} />
                <Form form="dot" value={now} styles={styles} link={link} />
            </Box>
        </Box>
    );
}

/** Props of {@link FooterMore}. */
export interface FooterMoreProps {
    /** Whether the rail's fit cut its legend: `fit.kept` below its units. */
    readonly shown: boolean;
    /** Its words: the shared `…` unless given. */
    readonly children?: ReactNode;
}

/**
 * The "…" that ends a legend the rail's fit cut short — laid out unseen while
 * none is, so the fit measures it whole. Place it after the legend's units.
 *
 * @param props - Whether the legend is cut
 * @returns The mark
 */
export function FooterMore({ shown, children }: FooterMoreProps) {
    const styles: Styles = useSlotStyles("builderFooterLine");
    return (
        <Box as="span" css={styles.more} data-footer-more="" data-footer-cut={shown ? undefined : ""} aria-hidden="true">
            {children ?? loadingMessages.more()}
        </Box>
    );
}

/**
 * Whether a unit of the rail is cut: the attribute its element takes.
 *
 * @param index - The unit's place among the rail's units
 * @param fit - The rail's fit
 * @returns `""` for a unit the fit cut, `undefined` for one it keeps
 */
export function footerCut(index: number, fit: FooterFit): "" | undefined {
    return index >= fit.kept ? "" : undefined;
}

/** A length a computed style gives, in px. */
function px(value: string): number {
    const n = Number.parseFloat(value);
    return Number.isFinite(n) ? n : 0;
}

/**
 * An item's width at its natural size: as it is laid out, and what it clips
 * past that — so an item the flex layout shrinks, its words cut by its
 * `overflow`, measures the same whatever room the rest of the rail leaves it.
 *
 * @param item - The item
 * @returns Its natural width, in px
 */
function naturalWidth(item: Element): number {
    return item.getBoundingClientRect().width + Math.max(0, item.scrollWidth - item.clientWidth);
}

/**
 * The rail as the fit reads it: its content width and gap from its computed
 * style, and each of its items' own width — each legend unit, cut or not, at
 * its natural size, the "…", each of the line's forms as its measure lays it
 * out, and every other item at its natural size too. An item out of the flow,
 * or not displayed, takes no room. So nothing the fit measures moves with the
 * fit, and a measure never loops.
 *
 * Units are the rail's own items (`data-footer-unit`, a legend's), or run on
 * inside one item of it (`data-footer-units`, the Sheet's hints, each
 * carrying its own separator), with no gap between them but that item's.
 * An item that takes the rail's slack (`data-footer-slack`, the Sheet's
 * message) shrinks to what the fit leaves it: it is fitted at no width, its
 * gap counted.
 *
 * @param rail - The rail
 * @returns What it is made of
 */
export function measureFooter(rail: HTMLElement): FooterFitInput {
    const view = rail.ownerDocument.defaultView;
    const style = (el: Element) => (view ?? window).getComputedStyle(el);
    const css = style(rail);
    const available = rail.clientWidth - px(css.paddingInlineStart) - px(css.paddingInlineEnd);
    const gap = px(css.columnGap);
    const fixed: number[] = [];
    const units: number[] = [];
    let unitGap = gap;
    let more = 0;
    let line: FooterFitInput["line"];
    let lineCap = 0.64;
    for (const child of rail.children) {
        const width = child.getBoundingClientRect().width;
        if (child.hasAttribute("data-footer-line")) {
            if (child.hasAttribute("data-idle")) continue;
            const formWidth = (form: LoadingLineForm) => child.querySelector(`[data-line-measure] > [data-form="${form}"]`)?.getBoundingClientRect().width ?? 0;
            line = { full: formWidth("full"), short: formWidth("short"), dot: formWidth("dot") };
            const cap = style(child).maxWidth;
            if (cap.endsWith("%")) lineCap = px(cap) / 100;
            continue;
        }
        if (child.hasAttribute("data-footer-more")) { more = width; continue; }
        if (child.hasAttribute("data-footer-unit")) { units.push(width); continue; }
        if (child.hasAttribute("data-footer-units")) {
            for (const unit of child.children) if (unit.hasAttribute("data-footer-unit")) units.push(unit.getBoundingClientRect().width);
            unitGap = px(style(child).columnGap);
            continue;
        }
        const own = style(child);
        if (own.display === "none" || own.position === "absolute" || own.position === "fixed") continue;
        // An item taking the rail's slack is fitted at no width; any other at its natural width, however the layout shrank it.
        fixed.push(child.hasAttribute("data-footer-slack") ? 0 : naturalWidth(child));
    }
    return { available, gap, fixed, units, unitGap, more, hints: rail.hasAttribute("data-footer-hints"), line, lineCap, fold: rail.hasAttribute("data-footer-fold") };
}

/**
 * How a footer rail fits its legend and its loading line on one line (CL3):
 * the rail measured after each render, as it resizes and as fonts arrive, and
 * fitted by `fitFooter` — the units it keeps whole, the "…", the line's form.
 * It moves only when the fit does: what it measures — the items' own widths
 * and the rail's — does not change with the fit, so a measure never loops.
 *
 * @param rail - The rail
 * @returns How it fits: before its first measure, every unit kept and the line whole
 */
export function useFooterFit(rail: RefObject<HTMLElement | null>): FooterFit {
    const [fit, setFit] = useState<FooterFit>(FOOTER_UNFIT);
    const measure = useCallback(() => {
        const el = rail.current;
        if (el === null) return;
        const next = fitFooter(measureFooter(el));
        setFit((was) => (was.kept === next.kept && was.form === next.form ? was : next));
    }, [rail]);
    // After every render: what the rail holds may have moved.
    useLayoutEffect(() => { measure(); });
    useLayoutEffect(() => {
        const el = rail.current;
        if (el === null) return undefined;
        const run = () => measure();
        const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(run);
        observer?.observe(el);
        const fonts = el.ownerDocument.fonts as FontFaceSet | undefined;
        fonts?.addEventListener?.("loadingdone", run);
        void fonts?.ready?.then(run, () => undefined);
        return () => {
            observer?.disconnect();
            fonts?.removeEventListener?.("loadingdone", run);
        };
    }, [rail, measure]);
    return fit;
}
