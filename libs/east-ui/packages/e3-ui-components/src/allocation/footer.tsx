/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { useRef } from "react";
import { Box } from "@chakra-ui/react";
import { OptimiseLegendItem } from "@elaraai/east-ui-components";
import { FooterMore, LoadingLine, footerCut, useFooterFit, useRevealed, useSlotStyles, type LoadingLineValue } from "@elaraai/east-ui-components/internal";
import type { AllocationStyles } from "./model.js";

/** One item of a legend: its swatch, by its kind (`legendSwatch`), and its words. */
export interface LegendItem { readonly kind: string; readonly label: string }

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

/** The footer rail (A79): the builders' shared one, over the legend of what the board shows (`panels-footer.tsx`), and the one loading line. */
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
