/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Cards rows (`Plan Spec.md` §4·K6) — the Roster surface on the shared scale:
 * shift chips spanning whole buckets, wearing the lifecycle looks on the
 * recipe `cardChip` slot's `data-state` axis (confirmed brand tint · proposed
 * dashed · `proposed(removed)` warn strikethrough · estimated ghost). A chip's
 * popover and hover card come from the canvas's one overlay layer (#816).
 * Each chip is a button named by its label, span and state (#819).
 *
 * On a row whose series declares a move's fields (#825) a chip moves — by
 * itself or by an end, its ends drawn while it is in hand (#1780) — as a run
 * bar does; an event kind's chip moves its
 * event (#1196), and wears the drafted look while its drafts change it. A
 * locked chip (#1541, U9) takes no move, and a drag of it is refused at it. A
 * chip a load wrote names its source at its end (`element-source.tsx`,
 * east-workspace#2079). While a colouring is on, an event's chip takes its
 * event's colour, its look still saying how sure its job is
 * (`element-color.tsx`, east-workspace#2172).
 *
 * Every part is a plain element of its slot's class, made once a theme
 * (`useSlotClass`, #1780): a chip mounting works no style out.
 */

import { useMemo } from "react";
import { variant, type ValueTypeOf } from "@elaraai/east";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { IconName, IconPrefix } from "@fortawesome/fontawesome-svg-core";
import { Plan } from "@elaraai/e3-ui/internal";
import { getSomeorUndefined } from "@elaraai/east-ui-components";
import { useSlotClass } from "@elaraai/east-ui-components/internal";
import { usePlanScale, type PlanElementRefValue } from "../context.js";
import { runStateKey, type PlanRowMove } from "./SpanRow.js";
import { usePlanElementSelect } from "./element-select.js";
import { usePlanElementOverlap } from "./element-overlap.js";
import { PlanItemSwatch, usePlanElementColor } from "./element-color.js";
import { usePlanElementBounded, usePlanElementConflicted, usePlanElementDrafted } from "./element-draft.js";
import { usePlanElementOp } from "./element-optimise.js";
import { PlanSourceTag, usePlanElementOrigin } from "./element-source.js";
import { chipName, lockedTipFor } from "../a11y.js";
import { useItemDescription } from "../../shared/color/describe.js";
import { statusAttributes } from "../../shared/status.js";
import type { PlanRowId } from "../model.js";
import { usePlanWords } from "../words.js";
import { PlanMoveEdges, usePlanMovable } from "../edit/movable.js";
import type { PlanMovable } from "../edit/store.js";
import { PLAN_CELL_INSET } from "../geometry.js";

type Styles = Record<string, Record<string, unknown>>;
type CardsKindValue = Extract<ValueTypeOf<typeof Plan.Types.Row>["kind"], { type: "cards" }>["value"];
type ChipValue = CardsKindValue["chips"][number];

export interface CardsRowProps {
    /** R2 context strip (#591) — render this row's marks at strip size. */
    ctx?: boolean | undefined;

    rowKey: string;
    /** The row's id — what an element click names the row by (#822). */
    rowId: PlanRowId;
    kind: CardsKindValue;
    styles: Styles;
    /** How its chips move (#825) — `undefined` when they do not. */
    move?: PlanRowMove | undefined;
}

/** One chip — a button that moves, with its end handles, where its row takes moves (#825). */
function CardChip({ chip, left, width, rowKey, rowId, styles, ctx, move }: {
    chip: ChipValue; left: number; width: number;
    rowKey: string; rowId: PlanRowId; styles: Styles; ctx: boolean | undefined; move: PlanRowMove | undefined;
}) {
    const scale = usePlanScale();
    const words = usePlanWords();
    const slot = useSlotClass();
    const isLocked = chip.locked?.type === "some";
    // A locked chip takes no move (#1541, U9).
    const movable = useMemo<PlanMovable | undefined>(() => (move !== undefined && !isLocked
        ? { rowKey, key: chip.key, label: chip.label, kind: "chip", span: { start: chip.from, end: chip.to }, items: move.items, resize: move.resize }
        : undefined), [move, rowKey, chip, isLocked]);
    const icon = chip.icon.type === "some" ? chip.icon.value : undefined;
    const ref = variant("chip", { row: rowId, chip: chip.key }) as PlanElementRefValue;
    // An event's chip selects its event (#1197); any other chip, its row.
    const select = usePlanElementSelect(rowKey, chip.key, ref);
    // Its end handles while it is in hand — selected, a touch screen's way to them, among the rest.
    const locked = lockedTipFor(chip.locked, words);
    const { handle, ends, refused, carried } = usePlanMovable(movable, select.selected, move !== undefined ? locked : undefined);
    const origin = usePlanElementOrigin(chip.key, ctx);
    // Their class, made as the chip is drawn: never as a hover first draws them (#1594).
    const edgeClass = slot(styles.moveEdge);
    // An event in an overlap pair wears the warn ring (#1198).
    const overlap = usePlanElementOverlap(chip.key);
    // An event its drafts changed wears the brand tint in a brand border (#1196).
    const drafted = usePlanElementDrafted(chip.key);
    const conflict = usePlanElementConflicted(chip.key);
    // An event whose row breaks its kind's bounds wears the warn ring too, stored or changed (#1585).
    const bounds = usePlanElementBounded(chip.key);
    // What a run of the optimiser did to its event (#1409, R17), while it is still the run's draft.
    const op = usePlanElementOp(chip.key);
    const optimised = drafted ? op : undefined;
    const stateKey = runStateKey(chip.state);
    // Its event's colour while a colouring is on (east-workspace#2172): a draft, a removal and a rejection keep their fill.
    const color = usePlanElementColor(chip.key, chip.colors, drafted || stateKey === "propRemoved" || stateKey === "rejected");
    const described = useItemDescription(color.marks["data-item-said"], handle, optimised?.provenance);
    return (
        <div className={slot(styles.cardChip)}
            data-ctx={ctx === true ? "" : undefined}
            data-chip={chip.key}
            // Its label hides sooner beside an icon (#1264).
            data-icon={icon !== undefined ? "" : undefined}
            data-locked={isLocked ? "" : undefined}
            data-plan-note={locked}
            data-overlap={overlap ? "" : undefined}
            data-draft={drafted ? "" : undefined}
            data-conflict={conflict ? "" : undefined}
            data-bounds={bounds ? "" : undefined}
            data-op={optimised?.op}
            data-fill={optimised !== undefined ? "own" : undefined}
            title={optimised?.provenance}
            // Focusable: Enter opens its popover (#816), and the
            // row's Tab walk reaches it (#819).
            tabIndex={-1}
            role="button"
            aria-label={chipName(chip, scale, words)}
            data-plan-frac={left.toFixed(4)}
            data-state={stateKey}
            // Its status (#1541): its tone's ring, and the open ring a tentative one draws as.
            {...statusAttributes(getSomeorUndefined(chip.status))}
            {...color.marks}
            // In from its ends — the inset a link meets it by (#1258).
            style={{ left: `calc(${left * 100}% + ${PLAN_CELL_INSET}px)`, width: `calc(${width * 100}% - ${2 * PLAN_CELL_INSET}px)`, ...color.style }}
            {...handle}
            {...refused}
            aria-describedby={described.describedBy}
            // Carried by the keyboard (#825) — dimmed as a dragged origin is.
            data-dragging={carried ? "" : undefined}
            data-selected={select.selected ? "" : undefined}
            aria-pressed={select.selectable ? select.selected : undefined}
            onClick={select.onClick}
        >
            <PlanItemSwatch color={color} />
            {/* Its icon and its label, each drawn whole or not at all; a hidden or
                ellipsized label is said by its hover (#1264). */}
            {icon !== undefined && (
                <span className={slot(styles.cardChipIcon)} data-plan-icon="">
                    <FontAwesomeIcon icon={[icon.prefix as IconPrefix, icon.name as IconName]} />
                </span>
            )}
            <span className={slot(styles.cardChipLabel)} data-plan-label="">{chip.label}</span>
            <PlanSourceTag origin={origin} styles={styles} />
            {ends !== undefined && <PlanMoveEdges ends={ends} className={edgeClass} />}
            {described.words}
        </div>
    );
}

/** The cards-row plot content — whole-bucket shift chips. */
export function CardsRow({ rowKey, rowId, kind, styles, ctx, move }: CardsRowProps) {
    const scale = usePlanScale();
    return (
        <>
            {kind.chips.map((chip) => {
                const f0 = scale.fracOf(chip.from);
                // The chip's END — half-open on time / number, the far edge
                // of the named bucket on an ordinal axis (#631).
                const f1 = scale.endFracOf(chip.to);
                if (!Number.isFinite(f0) || !Number.isFinite(f1)) return null;
                // Render-bounds cull (#619): a chip wholly in the overscan
                // mounts at its true geometry (clipped at rest, revealed by a
                // brush pan); one touching the window keeps its clamped form
                // so the at-rest render is unchanged.
                if (f1 <= scale.renderMin || f0 >= scale.renderMax) return null;
                const outside = f1 <= 0 || f0 >= 1;
                const left = outside ? f0 : Math.max(0, f0);
                const width = Math.max(0, (outside ? f1 : Math.min(1, f1)) - left);
                return (
                    <CardChip key={chip.key} chip={chip} left={left} width={width}
                        rowKey={rowKey} rowId={rowId} styles={styles} ctx={ctx} move={move} />
                );
            })}
        </>
    );
}
