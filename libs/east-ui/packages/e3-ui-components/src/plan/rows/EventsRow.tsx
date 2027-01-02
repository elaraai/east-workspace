/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Event rows (`Plan Spec.md` §4·K7) — instant marks on the shared scale:
 * ● milestone dots, ◇/◆ decision diamonds (the span `diamond` slot,
 * verbatim), ▲ warn exception triangles. `icon` swaps the kind's default
 * glyph for an FA icon on the `markIcon` slot (12px, still kind-coloured);
 * labels print beside their mark on the `markLabel` slot, when there is room
 * (`Plan Spec.md` K7): from beside the glyph to as far short of the next
 * mark's glyph on the row, or to the window's end — whole, ellipsized, or not
 * at all below a letter and the ellipsis, as a bar's label (#1264). A mark
 * before the window prints none: only its words' tail would show, cut at the
 * window's edge (#1680's review). A mark and its label
 * both name the mark (`data-mark`), so either opens its popover from the
 * canvas's one overlay layer (#816).
 *
 * The glyph is a button named by its label, its kind (the glyph's meaning) and
 * its instant (#819); the printed label is then that name's echo, hidden from
 * a reader.
 *
 * On a row whose series declares a move's fields (#825) a mark moves to
 * another instant, or another row of its item type, by its glyph; an event
 * kind's mark moves its event (#1196), and wears the brand tint's ring while
 * its drafts change it. A locked mark (#1541, U9) takes no move, and a drag of
 * it is refused at its glyph. A mark a load wrote names its source after its
 * label, in the room that has, or alone there where it has no label
 * (`element-source.tsx`, east-workspace#2079). While a colouring is on, an
 * event's milestone is in its event's colour (`element-color.tsx`,
 * east-workspace#2172); an exception stays the warning it is.
 *
 * Every part is a plain element of its slot's class, made once a theme
 * (`useSlotClass`, #1780): a mark mounting works no style out.
 */

import { useMemo } from "react";
import { variant, type ValueTypeOf } from "@elaraai/east";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { IconName, IconPrefix } from "@fortawesome/fontawesome-svg-core";
import { Plan } from "@elaraai/e3-ui/internal";
import { getSomeorUndefined } from "@elaraai/east-ui-components";
import { useSlotClass } from "@elaraai/east-ui-components/internal";
import { usePlanScale, type PlanElementRefValue } from "../context.js";
import { usePlanElementSelect } from "./element-select.js";
import { usePlanElementOverlap } from "./element-overlap.js";
import { usePlanElementColor, type PlanElementColor } from "./element-color.js";
import { usePlanElementBounded, usePlanElementConflicted, usePlanElementDrafted } from "./element-draft.js";
import { usePlanElementOp } from "./element-optimise.js";
import { PlanSourceTag, usePlanElementOrigin } from "./element-source.js";
import { lockedTipFor, markName } from "../a11y.js";
import { useItemDescription } from "../../shared/color/describe.js";
import { statusAttributes } from "../../shared/status.js";
import type { PlanRowId } from "../model.js";
import { usePlanWords } from "../words.js";
import type { PlanRowMove } from "./SpanRow.js";
import { usePlanMovable } from "../edit/movable.js";
import type { PlanMovable } from "../edit/store.js";
import { nextPlaces } from "../../shared/time/places.js";

type Styles = Record<string, Record<string, unknown>>;
type EventsKindValue = Extract<ValueTypeOf<typeof Plan.Types.Row>["kind"], { type: "events" }>["value"];
type MarkValue = EventsKindValue["marks"][number];

/** Where a mark's label starts, past its glyph's centre: clear of the glyph — and where it ends, short of the next's. */
const MARK_LABEL_AT = 9;

export interface EventsRowProps {
    /** R2 context strip (#591) — marks keep their silhouette, shrink, and a
     *  K7 icon override falls back to the kind's default geometry. */
    ctx?: boolean | undefined;
    rowKey: string;
    /** The row's id — what an element click names the row by (#822). */
    rowId: PlanRowId;
    kind: EventsKindValue;
    styles: Styles;
    /** How its marks move (#825) — `undefined` when they do not. */
    move?: PlanRowMove | undefined;
}

/** One mark: its glyph and, inside the window, what stands beside it — one while it is dimmed, too. */
function Mark({ mark, x, until, rowKey, rowId, styles, ctx, move }: {
    mark: MarkValue; x: number; until: number; rowKey: string; rowId: PlanRowId; styles: Styles; ctx: boolean | undefined;
    move: PlanRowMove | undefined;
}) {
    const slot = useSlotClass();
    const color = usePlanElementColor(mark.key, mark.colors);
    // A milestone is in its event's colour (east-workspace#2172); an exception is the warning it is, and a decision its own.
    const worn = mark.kind.type === "milestone" ? color : undefined;
    return (
        // The mark and its label, as one: the group draws no box of its own.
        <span className={slot(styles.markGroup)}>
            <MarkGlyph mark={mark} x={x} rowKey={rowKey} rowId={rowId} styles={styles} ctx={ctx} move={move} color={worn} />
            {x >= 0 && x < 1 && <MarkLabel mark={mark} x={x} until={until} styles={styles} ctx={ctx} color={worn} />}
        </span>
    );
}

/** One mark's glyph — a button that moves, where its row takes moves (#825). */
function MarkGlyph({ mark, x, rowKey, rowId, styles, ctx, move, color }: {
    mark: MarkValue; x: number; rowKey: string; rowId: PlanRowId; styles: Styles; ctx: boolean | undefined;
    move: PlanRowMove | undefined;
    /** Its event's colour; `undefined` for a mark that takes none. */
    color: PlanElementColor | undefined;
}) {
    const scale = usePlanScale();
    const words = usePlanWords();
    const slot = useSlotClass();
    const ctxAttr = ctx === true ? "" : undefined;
    const frac = x.toFixed(4);
    const label = mark.label.type === "some" ? mark.label.value : undefined;
    const icon = mark.icon.type === "some" ? mark.icon.value : undefined;
    const isLocked = mark.locked?.type === "some";
    // A mark has one instant — its extent is that instant twice.
    // A locked mark takes no move (#1541, U9).
    const movable = useMemo<PlanMovable | undefined>(() => (move !== undefined && !isLocked
        ? { rowKey, key: mark.key, label: label ?? mark.key, kind: "mark", span: { start: mark.at, end: mark.at }, items: move.items, resize: false }
        : undefined), [move, rowKey, mark, label, isLocked]);
    const locked = lockedTipFor(mark.locked, words);
    const { handle, refused, carried } = usePlanMovable(movable, false, move !== undefined ? locked : undefined);
    const ref = variant("mark", { row: rowId, mark: mark.key }) as PlanElementRefValue;
    // An event's mark selects its event (#1197); any other mark, its row.
    const select = usePlanElementSelect(rowKey, mark.key, ref);
    // An event in an overlap pair wears the warn ring (#1198).
    const overlap = usePlanElementOverlap(mark.key);
    // An event its drafts changed wears the brand tint's ring (#1196).
    const drafted = usePlanElementDrafted(mark.key);
    // An event holding a conflict not yet chosen wears the warn ring.
    const conflict = usePlanElementConflicted(mark.key);
    // An event whose row breaks its kind's bounds wears the warn ring too, stored or changed (#1585).
    const bounds = usePlanElementBounded(mark.key);
    // What a run of the optimiser did to its event (#1409, R17), while it is still the run's draft.
    const op = usePlanElementOp(mark.key);
    const optimised = drafted ? op : undefined;
    const described = useItemDescription(color?.marks["data-item-said"], handle, optimised?.provenance);
    // Every glyph is the same button to a reader (#819) — and, where it
    // moves, the same draggable (#825).
    const common = {
        role: "button", "aria-label": markName(mark, scale, words),
        "data-mark": mark.key, "data-plan-frac": frac, style: { left: `${x * 100}%`, ...color?.style }, tabIndex: -1, onClick: select.onClick,
        ...color?.marks,
        // Its status (#1541): its glyph in its tone, and the open dot a tentative one draws as.
        ...statusAttributes(getSomeorUndefined(mark.status)),
        // A mark that moves takes the recipe's grab cursor, by its handle's `data-draggable`; any other, its hand.
        ...handle,
        ...refused,
        "aria-describedby": described.describedBy,
        "data-dragging": carried ? "" : undefined,
        "data-locked": isLocked ? "" : undefined,
        "data-plan-note": locked,
        "data-selected": select.selected ? "" : undefined,
        "data-overlap": overlap ? "" : undefined,
        "data-draft": drafted ? "" : undefined,
        "data-conflict": conflict ? "" : undefined,
        "data-bounds": bounds ? "" : undefined,
        "data-op": optimised?.op,
        "data-fill": optimised !== undefined ? "own" : undefined,
        title: optimised?.provenance,
        "aria-pressed": select.selectable ? select.selected : undefined,
    } as const;
    // ── R4 (#591) ──
    // A K7 override swaps the kind's geometry for the host's own
    // 12px FA icon. At strip size that has nowhere to go — a
    // detailed glyph at 6px is a blob — so a collapsed mark falls
    // back to its KIND's default silhouette. The kind is still
    // known, an outline survives smallness where an icon does not,
    // and the host's icon returns on expand.
    if (icon !== undefined && ctx !== true) {
        return (
            <div className={slot(styles.markIcon)} data-kind={mark.kind.type} {...common}>
                <FontAwesomeIcon icon={[icon.prefix as IconPrefix, icon.name as IconName]} />
                {described.words}
            </div>
        );
    }
    if (mark.kind.type === "decision") {
        return <div className={slot(styles.diamond)} data-ctx={ctxAttr} data-applied={mark.kind.value.applied ? "" : undefined} {...common} />;
    }
    if (mark.kind.type === "exception") return <div className={slot(styles.exceptionTri)} data-ctx={ctxAttr} {...common} />;
    return <div className={slot(styles.milestoneDot)} data-ctx={ctxAttr} {...common}>{described.words}</div>;
}

/** What stands beside a mark's glyph: its label, then its source's tag, in the room to the next mark; nothing, for one with neither. */
function MarkLabel({ mark, x, until, styles, ctx, color }: {
    mark: MarkValue; x: number;
    /** Where its room ends: the next mark's place, short of its glyph, or the window's end. */
    until: number;
    styles: Styles; ctx: boolean | undefined;
    /** Its event's colour, which dims it with its glyph; `undefined` for a mark that takes none. */
    color: PlanElementColor | undefined;
}) {
    const slot = useSlotClass();
    const label = mark.label.type === "some" ? mark.label.value : undefined;
    const origin = usePlanElementOrigin(mark.key, ctx);
    if (label === undefined && origin === undefined) return null;
    return (
        <div className={slot(styles.markLabel)} data-ctx={ctx === true ? "" : undefined} data-mark={mark.key} aria-hidden="true"
            style={{ left: `calc(${x * 100}% + ${MARK_LABEL_AT}px)`, width: `calc(${(until - x) * 100}% - ${MARK_LABEL_AT + (until < 1 ? MARK_LABEL_AT : 0)}px)`, ...color?.style }}>
            {label !== undefined && <span className={slot(styles.markLabelText)}>{label}</span>}
            <PlanSourceTag origin={origin} styles={styles} />
        </div>
    );
}

/** The event-row plot content — kind-glyph marks + labels. */
export function EventsRow({ rowKey, rowId, kind, styles, ctx, move }: EventsRowProps) {
    const scale = usePlanScale();
    // Render-bounds cull (#619): overscan marks sit clipped at rest and slide in on a brush pan.
    const placed = kind.marks.flatMap((mark) => {
        const x = scale.fracOf(mark.at);
        return Number.isFinite(x) && x > scale.renderMin && x < scale.renderMax ? [{ mark, x }] : [];
    });
    // Each mark's next place along the row past its own: where its label's room ends.
    const nextAt = nextPlaces(placed.map(({ x }) => x));
    return (
        <>
            {placed.map(({ mark, x }, i) => {
                // Its label's room (see the module docs): to the next mark short of its glyph, or to the window's end; none
                // for a mark outside the window.
                const next = nextAt[i];
                return (
                    <Mark key={mark.key} mark={mark} x={x} until={next !== undefined && next < 1 ? next : 1}
                        rowKey={rowKey} rowId={rowId} styles={styles} ctx={ctx} move={move} />
                );
            })}
        </>
    );
}
