/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `Toolbar` — one row of chrome, folded by one ladder (#952).
 *
 * Every slice-rail host lays its chrome in one: the Plan's toolbar, the
 * Sheet's, the Table's eyebrow, `Slice.Rail`. A component author lists its
 * items; each has FORMS, widest first, and each fold step (form `i` →
 * `i + 1`) a RANK. The toolbar merges every item's steps into one fold
 * sequence, by rank with ties in item order (`./fold.ts`), and renders the
 * shortest prefix of it whose row fits. Anything an author adds folds with
 * the rest just by being an item — give it forms and a rank.
 *
 * **Nothing is found by trying on screen.** The toolbar measures each form it
 * renders and keeps the width. It chooses from those widths in a layout
 * effect, before the browser paints; a form it has not measured yet is
 * rendered, measured and corrected in the same pre-paint pass. No
 * intermediate configuration is ever painted.
 *
 * **Its configuration is a function of its width.** The row takes its width
 * from its container and every item keeps its own, so nothing the toolbar
 * renders moves the numbers it chooses from. A width change is taken
 * synchronously, from the row's `ResizeObserver`, so the first frame painted
 * at a width is the configuration for that width: no settle timer, no relax
 * to everything live, no ladder answering another. An item's own content
 * moving (a label, a font arriving) is taken on the next frame.
 *
 * An item holding an open overlay (a popover or menu hanging from a trigger
 * inside it) keeps its form, and the row folds around it; so does an item an
 * author marks `held`. Held at a form its steps folded it to, it makes no room
 * for the rest of the row: the steps below that step's rung which the row's
 * width alone takes stay applied, so nothing beside it unfolds into the room
 * its fold made and the row under an open menu is the row it opened from,
 * while more room unfolds the rest around it as the width says
 * (east-workspace#1915: the Record's More, its ticked rows' cases folded,
 * moved under its own menu as Add and Delete unfolded beside it). One marked
 * `foldsLast` keeps its form only while
 * anything else in the row can fold: the toolbar chooses as though it were
 * held, and where even that row does not fit, chooses again letting it fold
 * on — never back while it is so marked — so the row always fits (the key
 * search's box while its query stands, which then shows its query and its
 * pick in the popover its icon opens, ruled 26 Oct 2026, "Find folds"). What
 * an item keeps whatever its form
 * (`keep`) the toolbar renders apart from its forms, in no place of the row —
 * a portal its forms show where they place it — so it outlives every fold
 * (the key search's box, its query, its matches and its pick).
 * A tooltip is no such overlay: it shows wherever the
 * pointer rests, an item a narrowing row moves under it included, and an item
 * held for it would be left unfolded past the row's end (#1333). An overlay's
 * trigger turns its `data-state` in the overlay's own render, after the
 * toolbar has chosen, so the toolbar watches its triggers' state and chooses
 * again, before paint, when one opens or closes (#1231): a row left folded
 * around an overlay that has closed would not be the configuration for its
 * width.
 *
 * Steps of several items can make one BUNDLE (#1229), given as `rank` is: they
 * apply together, so a chip that takes the place of other controls draws in
 * the step that hides them (`./fold.ts`). A held item holds its bundles as they
 * stand — applied, or not — so the controls a chip's open menu holds never
 * unfold beside it: every other item sharing one keeps to the side of its step
 * of it the bundle stands on, and takes its other steps as the row's width
 * says, so the row folds what is left around the held one (the Schematic's
 * tools fold to their chip beside the box its Find's query holds, its View
 * held off, #1404). An item that joins the row while its bundle is held takes
 * the bundle as it stands — folded where the bundle applies — so a control
 * appearing beside a held chip (the Schematic's steps, shown with a selection
 * beside the View its Find's query holds, on a phone, #1395) joins it folded,
 * never pushing the row past its end. A bundle a held range keeps from its
 * step is held too, so none is ever split.
 *
 * Below the ladder lies the row's FLOOR (hand retest, 27 Oct 2026): a step
 * ranked at {@link FLOOR_RANK} or past it is one of its rungs. The toolbar
 * chooses from the ladder alone first — an item that folds last let go where
 * the ladder needs it — and only where every step of it leaves the row too
 * wide does it take the floor's rungs, the fewest that fit: the rail's icon
 * drops its caret, then the Elara eye goes into its builder's View, as its
 * entry there, where that View takes it — the two items' rungs one bundle,
 * applying together as a bundle's steps do (ruled 27 Oct 2026, "Into the View
 * menu") — so the history and Save stay in the row at a phone's width. The
 * rungs are listed apart from the ladder (`data-toolbar-floor`), so the
 * ladder still ends with the history's step. An item holding an open overlay
 * on a rung of the floor — the menu of the items its rung took out of the
 * row, a View listing the eye — holds the row on its floor: every step
 * ranked below that rung stays applied, the whole ladder among them, at any
 * width, so nothing beside it unfolds into the room the rung made and the row
 * under an open menu is the row it opened from (east-workspace#1844).
 */

import { createContext, Fragment, memo, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Box } from "@chakra-ui/react";
import { useSlotStyles } from "../theme/slot-styles.js";
import {
    FIT_TOLERANCE_PX, FLOOR_RANK, chooseFolds, estimateWidth, foldSequence, formsAt, heldRung, onLadder, rowWidth as widthOfRow,
    stepsBelow, stepsTaken, type FoldItem, type FoldRange, type FoldStep,
} from "./fold.js";

export { FLOOR_RANK } from "./fold.js";

/** A rank past every slice-rail step (0–7): what an item's steps take unless it names its own. */
export const DEFAULT_RANK = 100;

/** One item of a {@link Toolbar}. */
export interface ToolbarItem {
    /** Its identity in the row — stable across renders. */
    key: string;
    /** The row's start cluster (the default), or its end cluster. */
    side?: "start" | "end" | undefined;
    /** Its forms, widest first. A one-form item never folds; a form that is
     *  `null` (or `false`) hides the item. */
    forms: ReadonlyArray<ReactNode>;
    /** Each fold step's rank — one for every step, or one per step (the step
     *  from form `i` to `i + 1` is `rank[i]`). Lower folds first; defaults to
     *  {@link DEFAULT_RANK}. A step at {@link FLOOR_RANK} or past it is a rung
     *  of the row's floor, taken only once the whole ladder has applied and the
     *  row still does not fit. */
    rank?: number | ReadonlyArray<number> | undefined;
    /** Each fold step's bundle, given as `rank` is (`undefined` for a step
     *  with none): steps of several items that share one apply together. A
     *  bundle's steps share one rank. */
    bundle?: string | ReadonlyArray<string | undefined> | undefined;
    /** Keep the current form whatever the width — an overlay hangs from the
     *  item. (An open popover or menu inside the item holds it anyway.) */
    held?: boolean | undefined;
    /** Keep the current form only while anything else in the row can fold:
     *  once every other step the row may take still leaves it too wide, the
     *  item folds on — never back while it is so marked — so the row always
     *  fits. (`held` keeps it whatever the width.) */
    foldsLast?: boolean | undefined;
    /** What the item keeps whatever its form: rendered by the toolbar apart
     *  from its forms, in no place of the row — a portal, which its forms show
     *  where they place its container — so it outlives every fold. */
    keep?: ReactNode;
    /** Changes when the item's content does: the widths its other forms were
     *  measured at are then forgotten, and measured again when next rendered. */
    version?: unknown;
    /** In a phone's frame (560 px or narrower, `BuilderFrame`) the item leaves the row and draws this in the toolbar's
     *  second row instead, always shown (`Mobile Builder Frame Spec.md` FR6): the history, and the Elara eye before it.
     *  A toolbar outside a frame never draws it. */
    secondRow?: ReactNode;
    /** The narrowest frame, in px, whose second row takes the item: below it the item stays in the first row, folding
     *  there as it does on a wider frame — the eye, whose room the second row's 44px buttons leave only from 312px.
     *  Every phone's frame by default. */
    secondRowFrom?: number | undefined;
    /** In a phone's frame (560 px or narrower, `BuilderFrame`) the item's one form, in place of its ladder: the Filters
     *  button the rail is there, the Search Records button the key search is (`Mobile Builder Frame Spec.md` FR2). Its
     *  `order` places it in the row — items with none keep theirs, before those with one — and `grow` gives it the row's
     *  slack (the view tabs, which scroll inside it). Where none grows and no item of the row's own ends it, the first
     *  placed by its `order` that does not `shrink` leads the row's end cluster, the slack before it: the rail's button
     *  and Search Records stand at the row's end. A toolbar outside a frame never draws it. */
    phone?: { readonly form: ReactNode; readonly order?: number | undefined; readonly grow?: boolean | undefined; readonly shrink?: boolean | undefined } | undefined;
    /** Takes the row's slack, and may shrink to nothing: set by the frame for a phone form that `grow`s. */
    grow?: boolean | undefined;
    /** Takes no slack, and gives way once the row has nothing left to fold, down to nothing: set by the frame for a phone form that `shrink`s, the count line. */
    shrink?: boolean | undefined;
}

export interface ToolbarProps {
    /** The items, in their order along the row (the end cluster's after the
     *  start's). Falsy entries are skipped, so an item can be listed as
     *  `condition && { … }`. */
    items: ReadonlyArray<ToolbarItem | false | null | undefined>;
    /** The gap between items: `md` 10px, `lg` 12px (the default), `none` — no gap and no padding, a phone's row. */
    gap?: "md" | "lg" | "none" | undefined;
}

/** An open overlay inside an item: a Zag popover's or menu's trigger, open — never a tooltip's, which holds nothing. */
const OPEN_OVERLAY = '[data-part="trigger"][data-state="open"]:not([data-scope="tooltip"])';

/** An overlay's trigger, whose `data-state` says whether it hangs open — a tooltip's is none. */
const OVERLAY_TRIGGER = '[data-part="trigger"]:not([data-scope="tooltip"])';

/** The most measure-and-choose passes one change may take — each measures a
 *  form it had not, so a real toolbar settles in a few. */
const MAX_PASSES = 32;

/** A form's width is taken as moved past this many CSS px. */
const MOVED_PX = 0.5;

/** What the toolbar has measured of one item. */
interface Measured {
    /** Width by form index, in CSS px. */
    widths: Map<number, number>;
    /** The item's `version` those widths were measured at. */
    version: unknown;
}

const NO_FORMS: ReadonlyMap<string, number> = new Map();

function isItem(it: ToolbarItem | false | null | undefined): it is ToolbarItem {
    return typeof it === "object" && it !== null;
}

function isEmptyForm(form: ReactNode): boolean {
    return form === null || form === undefined || form === false;
}

/**
 * The width an item counts for in the row. One that gives way counts whole, whatever it has given: the row folds the
 * rest first, and cuts it only where they cannot. Its whole is its content laid on one line (`data-toolbar-weighing`,
 * the recipe's), as a line that wraps its parts away — a phone's count, its noun before its figures — is narrower
 * than its whole once it has given way.
 */
function weigh(el: HTMLElement): number {
    if (!el.hasAttribute("data-toolbar-shrink")) return el.getBoundingClientRect().width;
    el.setAttribute("data-toolbar-weighing", "");
    const whole = Math.max(el.scrollWidth, el.firstElementChild?.scrollWidth ?? 0);
    el.removeAttribute("data-toolbar-weighing");
    return whole;
}

/** An item's per-step ranks. */
function ranksOf(it: ToolbarItem): number[] {
    const steps = Math.max(0, it.forms.length - 1);
    const r = it.rank;
    if (r === undefined) return Array.from({ length: steps }, () => DEFAULT_RANK);
    if (typeof r === "number") return Array.from({ length: steps }, () => r);
    return Array.from({ length: steps }, (_s, i) => r[i] ?? r[r.length - 1] ?? DEFAULT_RANK);
}

/** An item's per-step bundles. */
function bundlesOf(it: ToolbarItem): (string | undefined)[] {
    const steps = Math.max(0, it.forms.length - 1);
    const b = it.bundle;
    if (b === undefined || typeof b === "string") return Array.from({ length: steps }, () => b);
    return Array.from({ length: steps }, (_s, i) => b[i]);
}

/** An item as the fold model sees it — held to the range of its forms `held`, when something holds it. */
function foldItemOf(it: ToolbarItem, held: FoldRange | undefined): FoldItem {
    return { forms: it.forms.length, ranks: ranksOf(it), empty: it.forms.map(isEmptyForm), held, bundles: bundlesOf(it) };
}

/**
 * Context letting a kept leaf component inside a {@link Toolbar} (such as a folded async count summary watcher)
 * forget a folded item's cached widths and ask the toolbar to re-measure it without re-rendering the host frame.
 * No-ops when the item is already at form 0 (where `ResizeObserver` observes its live DOM box directly).
 */
const ToolbarFoldedInvalidateContext = createContext<((key: string) => void) | null>(null);

/**
 * Returns a stable callback that invalidates a toolbar item's measured widths if the item is currently folded
 * (`form > 0`), prompting its enclosing {@link Toolbar} to re-measure it without re-rendering the host frame.
 *
 * @returns Invalidation callback, or `null` outside a {@link Toolbar}
 */
export function useToolbarFoldedInvalidate(): ((key: string) => void) | null {
    return useContext(ToolbarFoldedInvalidateContext);
}

/**
 * Renders one row of items, each in the widest form that lets the row fit —
 * folded by one ladder over every item's steps (see the module doc).
 */
export const Toolbar = memo(function Toolbar({ items, gap }: ToolbarProps) {
    const styles = useSlotStyles("toolbar", { gap });
    const list = items.filter(isItem);
    const [chosen, setChosen] = useState<ReadonlyMap<string, number>>(NO_FORMS);
    const chosenRef = useRef(chosen);
    chosenRef.current = chosen;
    // A width change asks for a render; the render's layout effect measures and chooses.
    const [, setTick] = useState(0);
    const rowRef = useRef<HTMLDivElement | null>(null);
    const measured = useRef(new Map<string, Measured>());
    const invalidateIfFolded = useCallback((key: string) => {
        if ((chosenRef.current.get(key) ?? 0) === 0) return;
        measured.current.get(key)?.widths.clear();
        setTick((t) => t + 1);
    }, []);
    const passes = useRef(0);
    const rowWidth = useRef(0);
    const observer = useRef<ResizeObserver | null>(null);
    const observed = useRef(new Set<Element>());
    const frame = useRef(0);

    const formOf = (it: ToolbarItem): number => Math.min(Math.max(chosen.get(it.key) ?? 0, 0), it.forms.length - 1);

    // The row's width, and an item's own content, as the browser lays them out.
    useLayoutEffect(() => {
        if (typeof ResizeObserver === "undefined") return undefined;
        const ro = new ResizeObserver((entries) => {
            const row = rowRef.current;
            if (row === null) return;
            let rowMoved = false;
            let itemMoved = false;
            for (const entry of entries) {
                if (entry.target === row) {
                    const px = row.getBoundingClientRect().width;
                    if (Math.abs(px - rowWidth.current) > MOVED_PX) rowMoved = true;
                    continue;
                }
                const el = entry.target as HTMLElement;
                const key = el.dataset["toolbarItem"];
                if (key === undefined) continue;
                // An item that grows takes the slack the rest leave: weighed at no width, it moves nothing the toolbar chooses by.
                if (el.hasAttribute("data-toolbar-grow")) continue;
                const known = measured.current.get(key)?.widths.get(Number(el.dataset["toolbarForm"]));
                if (known === undefined || Math.abs(known - weigh(el)) > MOVED_PX) itemMoved = true;
            }
            // A width change is taken before this frame paints: the frame
            // shows the configuration for the width it is painted at.
            if (rowMoved) flushSync(() => setTick((t) => t + 1));
            // Content moving is taken next frame — changing the row inside
            // the observer's own delivery would leave its notice undelivered.
            else if (itemMoved && frame.current === 0) {
                frame.current = requestAnimationFrame(() => {
                    frame.current = 0;
                    setTick((t) => t + 1);
                });
            }
        });
        observer.current = ro;
        if (rowRef.current !== null) ro.observe(rowRef.current);
        // An overlay opening or closing inside an item moves what holds its
        // form: chosen again before this frame paints, as a width change is.
        const triggers = typeof MutationObserver === "undefined" ? null : new MutationObserver((records) => {
            if (records.some((r) => r.target instanceof Element && r.target.matches(OVERLAY_TRIGGER))) flushSync(() => setTick((t) => t + 1));
        });
        if (triggers !== null && rowRef.current !== null) {
            triggers.observe(rowRef.current, { subtree: true, attributes: true, attributeFilter: ["data-state"] });
        }
        const seen = observed.current;
        return () => {
            ro.disconnect();
            triggers?.disconnect();
            observer.current = null;
            seen.clear();
            if (frame.current !== 0) cancelAnimationFrame(frame.current);
            frame.current = 0;
        };
    }, []);

    // Measure what is on screen, and choose: before paint, after every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- it runs after EVERY render by design: any render can move what the row draws, so it measures what was drawn. It ends: a pass that changes no form returns, and MAX_PASSES bounds a change.
    useLayoutEffect(() => {
        const row = rowRef.current;
        if (row === null) return;
        const cache = measured.current;
        const keys = new Set(list.map((it) => it.key));
        for (const key of cache.keys()) if (!keys.has(key)) cache.delete(key);
        for (const it of list) {
            const m = cache.get(it.key);
            if (m === undefined) cache.set(it.key, { widths: new Map(), version: it.version });
            else if (!Object.is(m.version, it.version)) {
                m.widths.clear();
                m.version = it.version;
            }
        }
        // The forms each item is held to: an item holding an open overlay, or marked held, keeps its form.
        const holds = new Map<string, FoldRange>();
        const onScreen = new Set<Element>();
        for (const el of row.children) {
            if (!(el instanceof HTMLElement)) continue;
            const key = el.dataset["toolbarItem"];
            const m = key !== undefined ? cache.get(key) : undefined;
            if (key === undefined || m === undefined) continue;
            const form = Number(el.dataset["toolbarForm"]);
            // An item that grows is weighed at no width: it takes the slack the rest leave, never a width of its own.
            const px = el.hasAttribute("data-toolbar-grow") ? 0 : weigh(el);
            const was = m.widths.get(form);
            // Its content moved: what the other forms measured is not known any more.
            if (was !== undefined && Math.abs(was - px) > MOVED_PX) m.widths.clear();
            m.widths.set(form, px);
            if (el.querySelector(OPEN_OVERLAY) !== null) holds.set(key, { least: form, most: form });
            onScreen.add(el);
            observer.current?.observe(el);
        }
        for (const el of observed.current) if (!onScreen.has(el)) observer.current?.unobserve(el);
        observed.current = onScreen;
        for (const it of list) if (it.held === true) holds.set(it.key, { least: formOf(it), most: formOf(it) });
        // An item that folds last keeps its form while anything else in the row can fold; only where nothing else can and
        // the row still does not fit does it fold on, never back (below).
        const last = list.filter((it) => it.foldsLast === true && !holds.has(it.key));
        // Whether a bundle applies as the row stands: its members the toolbar has placed stand past their steps of it.
        const applies = (bundle: string) => list.some((it) => chosen.has(it.key) && bundlesOf(it).some((b, i) => b === bundle && formOf(it) > i));
        /**
         * The forms each item is held to — each item that folds last kept to its form, or, `letGo`, to it and every form
         * it may fold on to; each holding an open overlay or marked held, unless `direct` is false: the row as though
         * nothing held it — and the bundles every held item holds.
         */
        const heldWith = (letGo: boolean, direct = true): Map<string, FoldRange> => {
            const held = new Map<string, FoldRange>(direct ? holds : []);
            for (const it of last) held.set(it.key, { least: formOf(it), most: letGo ? it.forms.length - 1 : formOf(it) });
            // A held item holds its bundles as they stand: each member keeps to the side of its step of one the bundle
            // stands on — past it where the bundle applies, so a member joining the row as it is held joins folded, never
            // unfolding beside the chip holding it; short of it where it does not — and takes its other steps as the row's
            // width says. A bundle a member's range keeps from its step is held in turn, so none is ever split.
            const holding = new Set<string>();
            for (let grew = true; grew;) {
                grew = false;
                for (const it of list) {
                    const range = held.get(it.key);
                    if (range === undefined) continue;
                    bundlesOf(it).forEach((b, i) => {
                        // Its step `i` takes it from form `i` to `i + 1`: kept from it while its range lies on one side.
                        if (b === undefined || holding.has(b) || (range.most > i && range.least <= i)) return;
                        holding.add(b);
                        grew = true;
                    });
                }
                for (const it of list) {
                    const was = held.get(it.key) ?? { least: 0, most: it.forms.length - 1 };
                    let { least, most } = was;
                    bundlesOf(it).forEach((b, i) => {
                        if (b === undefined || !holding.has(b)) return;
                        if (applies(b)) least = Math.max(least, i + 1);
                        else most = Math.min(most, i);
                    });
                    // A member placed astride two bundles that disagree keeps the form it has.
                    if (least > most) least = most = formOf(it);
                    if (least === was.least && most === was.most) continue;
                    held.set(it.key, { least, most });
                    grew = true;
                }
            }
            return held;
        };

        const boxWidth = row.getBoundingClientRect().width;
        rowWidth.current = boxWidth;
        const computed = getComputedStyle(row);
        const px = (value: string) => Number.parseFloat(value) || 0;
        const available = boxWidth - px(computed.paddingLeft) - px(computed.paddingRight)
            - px(computed.borderLeftWidth) - px(computed.borderRightWidth);
        // A row that is not laid out (not in the page yet, or no layout at
        // all) has nothing to fit: it folds nothing.
        if (available <= 0) return;
        const widthOf = (i: number, form: number) => estimateWidth(cache.get(list[i]!.key)!.widths, form);
        const gapPx = px(computed.columnGap);
        /**
         * The fewest steps whose row fits, each item held to its range — on the ladder alone, or with the floor's rungs
         * below it, the first steps `keep` counts of its sequence applied whatever the width: the forms they give, and
         * whether their row fits.
         */
        const fold = (held: ReadonlyMap<string, FoldRange>, floor: boolean, keep?: (sequence: readonly FoldStep[]) => number) => {
            const foldItems = list.map((it) => {
                const item = foldItemOf(it, held.get(it.key));
                return floor ? item : onLadder(item);
            });
            const sequence = foldSequence(foldItems);
            const from = keep === undefined ? 0 : keep(sequence);
            const at = formsAt(foldItems, sequence, chooseFolds(foldItems, sequence, widthOf, available, gapPx, from));
            return { forms: at, fits: widthOfRow(foldItems, at, widthOf, gapPx) <= available + FIT_TOLERANCE_PX };
        };
        // The rung the row is held on, the last of them: that of an item holding its form — an overlay open from it, or
        // marked held — past its first, a step of its ladder or a rung of its floor. A form an item that folds last keeps
        // is no such hold.
        let rung: number | undefined;
        for (const it of list) {
            const range = holds.get(it.key);
            const on = range === undefined ? undefined : heldRung(foldItemOf(it, range));
            if (on !== undefined && (rung === undefined || on > rung)) rung = on;
        }
        const at = rung;
        const onFloor = at !== undefined && at >= FLOOR_RANK;
        // What a row held on a rung keeps applied whatever its width, lest the rest unfold into the room the rung made
        // and move the row under the menu that holds it: on its floor, every step ranked below the rung, the whole ladder
        // among them; on its ladder, the steps below the rung that its width alone takes — chosen as though nothing held
        // it — so more room still unfolds the rest around the held item, as the SnapGrid's do around its View chip.
        let keep: ((sequence: readonly FoldStep[]) => number) | undefined;
        if (at !== undefined && onFloor) keep = (sequence) => stepsBelow(sequence, at);
        else if (at !== undefined) {
            const alone = fold(heldWith(false, false), false).forms;
            keep = (sequence) => stepsTaken(sequence, at, alone);
        }
        // The items that fold last kept to their forms; where even every other step leaves the row too wide, let fold on.
        // The widths are lower bounds until measured, so a row they say is too wide is: none is let go before it must be.
        // Where even the whole ladder leaves it too wide, the floor's rungs below it, the fewest that fit. A row held on a
        // rung of its floor is chosen with its floor at once.
        let choice = onFloor ? fold(heldWith(last.length > 0), true, keep) : fold(heldWith(false), false, keep);
        if (!onFloor && !choice.fits && last.length > 0) choice = fold(heldWith(true), false, keep);
        if (!onFloor && !choice.fits) choice = fold(heldWith(last.length > 0), true, keep);
        const forms = choice.forms;
        if (list.every((it, i) => formOf(it) === forms[i])) {
            passes.current = 0;
            return;
        }
        if (passes.current >= MAX_PASSES) {
            passes.current = 0;
            return;
        }
        passes.current += 1;
        setChosen(new Map(list.map((it, i) => [it.key, forms[i]!] as const)));
    });

    const start = list.filter((it) => it.side !== "end");
    const end = list.filter((it) => it.side === "end");
    // Every item's form of its forms, hidden ones too (`key=form/forms;…`) —
    // what the page says it folded — and the ladder it folds them on, every
    // step in the order it applies (`key>form …`), and the floor's rungs below
    // it, likewise: for the visual invariants to hold a host's fold order to,
    // at any width.
    const state = list.map((it) => `${it.key}=${formOf(it)}/${it.forms.length}`).join(";");
    const steps = foldSequence(list.map((it) => foldItemOf(it, undefined)));
    const named = (onFloor: boolean) => steps.filter((step) => (step.rank >= FLOOR_RANK) === onFloor)
        .map((step) => `${list[step.item]!.key}>${step.to}`).join(" ");
    const ladder = named(false);
    const floor = named(true);
    let folds = 0;
    const render = (it: ToolbarItem, firstEnd: boolean) => {
        const form = formOf(it);
        folds += form;
        const node = it.forms[form];
        if (isEmptyForm(node)) return null;
        return (
            <Box key={it.key} css={styles.item} data-toolbar-item={it.key} data-toolbar-form={form}
                data-toolbar-end={firstEnd ? "" : undefined} data-toolbar-grow={it.grow === true ? "" : undefined} data-toolbar-shrink={it.shrink === true ? "" : undefined}>
                {node}
            </Box>
        );
    };
    const startNodes = start.map((it) => render(it, false));
    let endLed = false;
    const endNodes = end.map((it) => {
        const node = render(it, !endLed);
        if (node !== null) endLed = true;
        return node;
    });
    // What each item keeps whatever its form: rendered whatever form it takes, and in no place of the row — a portal.
    const keeps = list.map((it) => (it.keep === undefined ? null : <Fragment key={it.key}>{it.keep}</Fragment>));
    return (
        <ToolbarFoldedInvalidateContext.Provider value={invalidateIfFolded}>
            <Box ref={rowRef} css={styles.root} data-toolbar="" data-toolbar-folds={folds} data-toolbar-state={state}
                data-toolbar-ladder={ladder} data-toolbar-floor={floor === "" ? undefined : floor}>
                {startNodes}
                {endNodes}
                {keeps}
            </Box>
        </ToolbarFoldedInvalidateContext.Provider>
    );
});
