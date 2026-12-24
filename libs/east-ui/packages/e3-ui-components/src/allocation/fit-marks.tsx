/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What stands over a panel's rows while something is dragged or picked that a
 * fit judges (A27, A31): a label over each run of rows that refuse it for one
 * reason, and, where the best fit is out of view, a marker at the panel's edge
 * that says which it is and takes the drop for it.
 *
 * It reads how far the panel has scrolled, and where the drag rests, itself,
 * so neither draws the rows again.
 *
 * @packageDocumentation
 */

import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties, type RefObject } from "react";
import { Box } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowDown, faArrowUp, faFilter, faXmark } from "@fortawesome/free-solid-svg-icons";
import { StringType, equalFor } from "@elaraai/east";
import { useDropCell } from "@elaraai/east-ui-components";
import { formatDatePattern } from "@elaraai/east-ui-components/internal";
import { useScrollTop } from "../shared/links/scroll.js";
import type { HiddenWhy } from "../shared/schedule/hidden.js";
import { notOnPageText } from "../shared/schedule/words.js";
import { compareDate, type Fit } from "./model.js";
import { counted, type Noun } from "./nouns.js";
import { PANEL_HEAD } from "./panel-places.js";
import type { HolderRows } from "./panel-rows.js";
import { quantityText, type HolderBoard, type PanelsBoard } from "./panels-board.js";
import { useLeftOut } from "./panels-hidden.js";
import { panelDropTarget, panelTargetCoord, type PanelTarget } from "./panels-drag.js";
import { LABEL_W, ROW_H } from "./timeline-layout.js";

const sameKey = equalFor(StringType);

/** A run of rows refusing for one reason (A27): `Over max · 3 kilns · by 4–13 m³`, over the rows it gathers. */
export interface RefusalRun { readonly from: number; readonly to: number; readonly label: string; readonly meta: string; readonly tip: string }

type Refused = Extract<Fit, { type: "refused" }>["value"];

/**
 * The runs of rows beside one another that refuse for one reason, each with its group, how many it gathers, and the range of
 * their measures — `by 4–13 m³`, `next job Wed 19 – Thu 20` — and every row's own reason for its title.
 *
 * @param fits - What the fit says of each row, in order; `undefined` for a row it says nothing of, which ends a run
 * @param noun - What a row is
 * @param unit - The quantities' unit
 * @returns The runs
 */
export function refusalRuns(fits: readonly (Fit | undefined)[], noun: Noun, unit: string): RefusalRun[] {
    const out: RefusalRun[] = [];
    let run: { readonly from: number; to: number; readonly refusals: Refused[] } | undefined;
    const close = () => {
        if (run === undefined) return;
        const { from, to, refusals } = run, n = refusals.length, lead = refusals.flatMap(({ measure }) => measure.type === "none" ? [] : [measure.value.lead])[0];
        const amounts = refusals.flatMap(({ measure }) => measure.type === "amount" ? [measure.value.value] : []);
        const days = [...new Set(refusals.flatMap(({ measure }) => measure.type === "day" ? [measure.value.at] : []).sort(compareDate).map(at => formatDatePattern("ddd D", at)))];
        const low = Math.min(...amounts), high = Math.max(...amounts);
        const range = amounts.length > 0 ? `${lead} ${low === high ? quantityText(low, unit) : `${quantityText(low, "")}–${quantityText(high, unit)}`}`
            : days.length > 0 ? `${lead} ${days.length > 1 ? `${days[0]} – ${days[days.length - 1]}` : days[0]}` : "";
        out.push({ from, to, label: refusals[0]!.group, meta: [n > 1 ? counted(n, noun) : "", range].filter(part => part !== "").join(" · "), tip: refusals.map(({ reason }) => reason).join(" · ") });
        run = undefined;
    };
    fits.forEach((fit, i) => {
        const refusal = fit?.type === "refused" ? fit.value : undefined;
        if (refusal !== undefined && run !== undefined && sameKey(run.refusals[0]!.group, refusal.group)) { run.to = i; run.refusals.push(refusal); return; }
        close();
        if (refusal !== undefined) run = { from: i, to: i, refusals: [refusal] };
    });
    close();
    return out;
}

/** Where the best fit is, out of view, and what its marker says. */
export interface FitsMarker { readonly side: "above" | "below" | "hidden"; readonly label: string; readonly resource: string }

/** What {@link fitsMarker} is worked out from. */
export interface FitsMarkerArgs {
    /** The best fits, best first. */
    readonly ranks: readonly string[];
    readonly row: HolderRows["row"];
    /** How far the rows have scrolled, and the room they show in (px). */
    readonly top: number;
    readonly view: number;
    readonly nameOf: (key: string) => string;
    /** Why a resource with no row is not shown, as far as e3 has said. */
    readonly why: HiddenWhy | undefined;
}

/**
 * The marker of the best fit where its row is out of view: `2 fits below · #1 K-103 · drop here`; or, with no row, why it has
 * none — `#1 K-601 is hidden by Filters · drop here`.
 *
 * @param args - The fits, where their rows are, and what is in view
 * @returns The marker; `undefined` with the best fit in view, or with none
 */
export function fitsMarker({ ranks, row, top, view, nameOf, why }: FitsMarkerArgs): FitsMarker | undefined {
    const best = ranks[0];
    if (best === undefined || view <= 0) return undefined;
    const at = row(best), name = nameOf(best);
    if (at === undefined) return { side: "hidden", resource: best, label: `#1 ${name}${why === "filters" ? " is hidden by Filters" : why === "page" ? ` is ${notOnPageText([])}` : ""} · drop here` };
    const seen = (i: number) => i * ROW_H >= top && (i + 1) * ROW_H <= top + view;
    if (seen(at)) return undefined;
    const below = at * ROW_H > top, n = ranks.filter(key => { const i = row(key); return i !== undefined && !seen(i) && i * ROW_H > top === below; }).length;
    return { side: below ? "below" : "above", resource: best, label: `${n} fit${n === 1 ? "" : "s"} ${below ? "below" : "above"} · #1 ${name} · drop here` };
}

/** Props of {@link FitMarks}. */
export interface FitMarksProps {
    readonly board: PanelsBoard;
    readonly holder: HolderBoard;
    readonly rows: HolderRows;
    readonly pane: RefObject<HTMLElement | null>;
    /** How far the panel has scrolled across, and how far a label stands in from the plot's end (px). */
    readonly across: number;
    readonly end: number;
}

/** The labels, and the marker (see the module docs). */
export function FitMarks({ board, holder, rows, pane, across, end }: FitMarksProps) {
    const { drag, styles } = board, { subject, fits, ranks, grip, rest } = drag, kind = subject === undefined || subject.type === "resource" ? undefined : board.kindOf(subject.kind), under = board.summaries.of(holder.slot)?.height ?? 0;
    const judged = kind !== undefined && sameKey(kind.holder, holder.slot) && fits.size > 0, marking = judged && grip !== undefined;
    const top = useScrollTop(pane, marking), [view, setView] = useState(0), at = useSyncExternalStore(rest.subscribe, rest.get, rest.get);
    // Read once the panel is attached: its element is let go and taken again as it draws, after what it holds has laid out.
    useEffect(() => { if (marking && pane.current !== null) setView(pane.current.clientHeight - PANEL_HEAD - under); }, [marking, pane, under]);
    const why = useLeftOut(board, holder.slot, marking ? ranks[0] : undefined);
    // Worked out as the fits answer, never as the pointer moves.
    const runs = useMemo(() => judged ? refusalRuns(rows.rows.map(row => row.type === "resource" ? fits.get(row.key) : undefined), holder.noun, holder.unit) : [], [judged, rows, fits, holder]);
    if (!judged) return null;
    const marker = marking ? fitsMarker({ ranks, row: rows.row, top, view, nameOf: key => holder.byKey.get(key)?.label ?? key, why }) : undefined;
    // The label of the run the drag rests in steps aside for its row's own reason.
    const on = at?.target.type === "resource" && sameKey(at.target.slot, holder.slot) ? rows.row(at.target.resource) : undefined;
    return <>
        {runs.map(({ from, to, label, meta, tip }) => <Box key={from} css={styles.runLabel} title={tip} data-run="" data-from={from} data-to={to} data-pointer={on !== undefined && from <= on && on <= to ? "" : undefined}
            style={{ top: `${(from + to + 1) * ROW_H / 2 - 10}px`, "--reason-end": `${end}px` } as CSSProperties}>
            <FontAwesomeIcon icon={faXmark} aria-hidden="true" />{label}<Box as="span" css={styles.runMeta}>{meta}</Box>
        </Box>)}
        {marker !== undefined && <Marker key={marker.resource} board={board} holder={holder} marker={marker} style={{ top: `${marker.side === "above" ? top + 12 : top + Math.max(0, view - 40)}px`, left: `${LABEL_W + 12 + across}px` }} />}
    </>;
}

/** The marker: a drop on it goes to the best fit. */
function Marker({ board: { drag, styles }, holder, marker, style }: { readonly board: PanelsBoard; readonly holder: HolderBoard; readonly marker: FitsMarker; readonly style: CSSProperties }) {
    const target: PanelTarget = { type: "resource", slot: holder.slot, resource: marker.resource }, { veto, options } = panelDropTarget(drag, target);
    const ref = useDropCell(drag.enabled ? panelTargetCoord(drag.surface, target) : null, false, veto, undefined, options);
    return <Box ref={ref} css={styles.fitsMarker} data-allocation-marker={marker.side} style={style}>
        <FontAwesomeIcon icon={marker.side === "hidden" ? faFilter : marker.side === "below" ? faArrowDown : faArrowUp} aria-hidden="true" />{marker.label}
    </Box>;
}
