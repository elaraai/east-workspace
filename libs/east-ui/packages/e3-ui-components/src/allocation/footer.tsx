/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { useRef } from "react";
import { Box } from "@chakra-ui/react";
import { OptimiseLegendItem } from "@elaraai/east-ui-components";
import { FooterMore, LoadingLine, footerCut, useFooterFit, useRevealed, useSlotStyles, type LoadingLineValue } from "@elaraai/east-ui-components/internal";
import type { AllocationStyles } from "./model.js";
import { one, useNouns, type Nouns } from "./nouns.js";

/** One item of a legend: its swatch, by its kind (`legendSwatch`), and its words. */
export interface LegendItem { readonly kind: string; readonly label: string }

/**
 * Each layout's legend, as the mock's footer lists it (§8): a link is `Link`, its width unexplained (ruled 17 Oct), and
 * the Table's chip the board's nouns' (#1338).
 *
 * @param nouns - The board's nouns
 * @returns Each layout's items
 */
export const legends = (nouns: Nouns) => ({
    timeline: [
        { kind: "booking", label: nouns.booking.one }, { kind: "draft", label: "Unsaved" }, { kind: "load", label: "Today's load" },
        { kind: "prior", label: nouns.priorJob }, { kind: "next", label: nouns.nextJob }, { kind: "overlap", label: "Overlap" },
        { kind: "link", label: "Link" }, { kind: "draftLink", label: "Unsaved link" },
    ],
    table: [
        { kind: "booking", label: `${nouns.request.one} or ${one(nouns.resource)}` }, { kind: "draft", label: "Unsaved" }, { kind: "empty", label: "Empty · drop here" },
        { kind: "reserved", label: nouns.reserved }, { kind: "free", label: "Free" },
    ],
});

/**
 * The shared footer rail (`builderFooter`, east-workspace#1748) with the
 * layout's legend (A79) — no counts, hints or
 * status — and at its trailing end the shared loading line (#1398, CL3): the
 * day being read — `Loading Tue, May 11, 2027` — or why it could not be, with
 * Retry. The rail never wraps and never cuts a word: the legend stays whole
 * and in place, ending at a whole item, then "…", only where it cannot fit.
 * The line shows on the frame's one reveal clock (CL4, its `LoadingReveal`),
 * which the day's placeholders keep too — or says what a run of the app's
 * optimiser does (#1409), at once. During a run's highlight the legend ends
 * with `Elara change`.
 */
export function AllocationFooter(props: Omit<LegendFooterProps, "items">) {
    return <LegendFooter {...props} items={legends(useNouns())[props.layout]} />;
}

/** Props of {@link LegendFooter}. */
export interface LegendFooterProps {
    styles: AllocationStyles; layout: "timeline" | "table";
    /** The layout's legend. */
    items: readonly LegendItem[];
    /** What the day's read says: the day being read, or why it could not be; `undefined` while it has landed. */
    line: LoadingLineValue | undefined;
    /** A run of the app's optimiser (#1409): what its line says while the call is out or just stopped, and whether its highlight is on. */
    optimise?: { readonly line: LoadingLineValue | undefined; readonly legend: boolean } | undefined;
}

/**
 * The footer rail over a legend of the board's own (see {@link AllocationFooter}): a board of panels' is its panels'
 * (`panels-footer.tsx`).
 */
export function LegendFooter({ styles, layout, items, line, optimise }: LegendFooterProps) {
    const ref = useRef<HTMLDivElement>(null);
    const fit = useFooterFit(ref);
    const shown = useRevealed() === true;
    const elara = optimise?.legend === true;
    const runLine = optimise?.line;
    const units = items.length + (elara ? 1 : 0);
    const footer = useSlotStyles("builderFooter");
    return <Box ref={ref} css={footer.root} data-allocation-footer={layout}>
        {items.map((item, i) => <Box as="span" key={item.kind} css={footer.item} data-allocation-legend={item.kind}
            data-footer-unit="" data-footer-cut={footerCut(i, fit)}>
            <Box as="span" aria-hidden="true" css={styles.legendSwatch} data-kind={item.kind} />{item.label}
        </Box>)}
        {elara && <OptimiseLegendItem css={footer.item} cut={footerCut(items.length, fit)} />}
        <FooterMore shown={fit.kept < units} />
        {/* A run's line shows at once, whatever the reveal says: a run is not a read (#1409). */}
        <LoadingLine value={runLine ?? line} shown={shown || runLine !== undefined} form={fit.form} />
    </Box>;
}
