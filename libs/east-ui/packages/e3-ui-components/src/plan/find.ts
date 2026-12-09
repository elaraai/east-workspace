/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Search Records for `<Plan>` (#1513, #1812, #1903, #1904): navigation over
 * the Plan's `rows` source (top-level rows by primary key and scalar `search`
 * fields, plus nested child rows via fan-out `field.set` `index.keys` search
 * fields) and over the Plan's event kinds (slice-backed, deduplicated per shared
 * source, and read-whole).
 *
 * - **Top-level rows** match by primary key, falling back to scalar `search`
 *   fields (`namedBy`). Scalar keys show `Name · Key` where they differ; complex
 *   keys show `Name` alone (disambiguating on same-page collisions) or the
 *   human-formatted key when unnamed (#1903).
 * - **Nested child rows (#1904)** match typed prefixes over Set String fields
 *   declared in `rows`'s `search` (`namedSetFields`, e.g. press codes or line
 *   names). Each match lists `Value · Field · Parent` (with hidden status when
 *   filtered out); picking clears hiding filters on `rows`, jumps to the owning
 *   top-level row's window, unfolds only the matched child's ancestors
 *   (materializing lazily under #1847), and focuses the child row.
 * - **Events (#1904)** match by event key (deduplicated per shared `part` when
 *   multiple `Schedule.events.kinds` cases read one record) or in-memory for
 *   read-whole kinds. Each line names the event's key/title, kind name, formatted
 *   start instant (or backlog), and any hiding choices across BOTH its event
 *   source (excluding the Plan's window range) and the `rows` source. Picking
 *   clears hiding filters, shifts the axis window to the event's start when
 *   outside the current window, resolves and unfolds the event's row (top-level,
 *   nested via `standingFields` / resident rows / `rows` lookup, or unassigned),
 *   scrolls to it, and selects the event.
 *
 * @packageDocumentation
 */

import { useLayoutEffect, useMemo, useRef, type MutableRefObject } from "react";
import {
    DateTimeType, OptionType, SortedMap, StringType, compareFor, decodeBeast2For, encodeBeast2For, equalFor, fromEastTypeValue,
    isValueOf, none, printFor, some, variant, type EastType, type StructType, type ValueTypeOf, type option,
} from "@elaraai/east";
import type { PlanEventItemType, PlanPayloadType } from "@elaraai/e3-ui/internal";
import { RecordSliceWhereType, recordSliceBase, recordSliceChoicesOf, recordSliceScoped, standingFields, type RecordSliceChoiceType } from "@elaraai/east-ui/internal";
import type { KeySearchSource } from "@elaraai/east-ui-components";
import { awaitTracked, recordSlicePage, recordSlicePosition, recordSliceRows } from "@elaraai/east-ui-components/internal";
import { indexedBindingOf } from "../platform/indexed-paged.js";
import type { PlanController, PlanRowTarget } from "./controller/index.js";
import { rowKeyOf, type PlanRowIndex, type PlanRowValue } from "./model.js";
import type { RowKey } from "./plan-state.js";
import { drawSeries, landingResourceOf, landingRowId, type PlanLandingValue } from "./root/landings.js";
import type { PlanEventPart, PlanSourcePart } from "./root/sources.js";
import type { PlanTreeSeamValue, TreeJumpResult } from "./root/tree.js";
import type { PlanWindowPart } from "./root/window.js";
import { holdsElement } from "./rows/element-select.js";
import type { PlanScale } from "./scale.js";
import type { PlanWords } from "./words.js";
import { SCHEDULE_READ_WINDOW } from "../shared/schedule/cells.js";
import { EMPTY_SCHEDULE_DRAFTS, heldRowOf, type ScheduleEditing, type ScheduleHeldRows } from "../shared/schedule/editing.js";
import { printEventRef } from "../shared/schedule/event-ref.js";
import { draftsOffPage, hiddenLine, hiddenOf, type RowHiding, type SourceHidden, type SourceHiding } from "../shared/schedule/hidden.js";
import type { HiddenPicks, HiddenSource } from "../shared/schedule/hidden-pick.js";
import {
    NO_TIME_RANGE, asNumberInstant, instantOfSchedule, scheduleInstantNumber, scheduleOfInstant, timeRange,
    type ScheduleInstantValue, type ScheduleRange,
} from "../shared/schedule/instant.js";
import { STRING_KEYS, kindKeys, type KindKeys } from "../shared/schedule/kind-keys.js";
import {
    hasNameCollision, namedBy, namedSetFields, rowsWithin, searchHeading, useSearchRecords,
    type Found, type PickTurn, type SoughtSource,
} from "../shared/schedule/search-records.js";

/** One event kind, as the Plan's payload carries it. */
export type PlanEventKindValue = ValueTypeOf<typeof PlanPayloadType>["events"][number];
/** One event item, as Plan draws it. */
export type PlanEventItemValue = ValueTypeOf<typeof PlanEventItemType>;

const OptionalStringType = OptionType(StringType);
const stringEqual = equalFor(StringType);
const compareString = compareFor(StringType);
const printString = printFor(StringType);
const printOptionalString = printFor(OptionalStringType);
const printWhere = printFor(RecordSliceWhereType);
const printDateTime = printFor(DateTimeType);
/** The box's `resetKey`: what tells this search from a paged source's own. */
const PLAN_ROWS_FIND = "plan-rows";
/** Full span for read-whole time-axis event kinds. */
const EVER_TIME: ScheduleRange = timeRange(new Date(-8_640_000_000_000_000), new Date(8_640_000_000_000_000));
/** Full span for read-whole number-axis event kinds. */
const EVER_NUMBER: ScheduleRange = { from: asNumberInstant(-1e15), to: asNumberInstant(1e15) };
const NO_NUMBER_RANGE: ScheduleRange = { from: asNumberInstant(0), to: asNumberInstant(0) };

/** A String value, or the String an Option holds; `undefined` for `none`, empty text, or any other value. */
function nameText(value: unknown): string | undefined {
    if (isValueOf(value, StringType)) {
        const text = value as string;
        return stringEqual(text, "") ? undefined : text;
    }
    if (isValueOf(value, OptionalStringType)) {
        const opt = value as option<string>;
        return opt.type === "some" && !stringEqual(opt.value, "") ? opt.value : undefined;
    }
    return undefined;
}

/**
 * Whether a search is this one, over the source the canvas pages: where the toolbar folds it first (`shell/Toolbar.tsx`).
 *
 * @param search - The Plan's search; `undefined` with none
 * @returns Whether it is {@link usePlanRowsFind}'s
 */
export function isPlanRowsFind(search: KeySearchSource | undefined): boolean {
    return search?.resetKey === PLAN_ROWS_FIND;
}

/** A Search Records match in `<Plan>`: a top-level row, a nested child row, or an event (#1904). */
export type PlanFoundItem =
    | {
        readonly kind: "row";
        readonly id: string;
        readonly key: unknown;
        readonly keyLabel: string;
        readonly named: string | undefined;
        readonly leanText: string | undefined;
        readonly keys: KindKeys;
    }
    | {
        readonly kind: "child";
        readonly id: string;
        readonly key: unknown;
        readonly keyLabel: string;
        readonly named: string | undefined;
        readonly keys: KindKeys;
        readonly field: string;
        readonly fieldLabel: string;
        readonly value: string;
    }
    | {
        readonly kind: "event";
        readonly eventKind: PlanEventKindValue;
        readonly item: PlanEventItemValue;
        readonly keyLabel: string;
        readonly keys: KindKeys;
        readonly sourceName: string;
        readonly part: PlanSourcePart | undefined;
        readonly rowObj: unknown;
        readonly rowBytes: Uint8Array | undefined;
        readonly drafted: boolean;
    };

/** An event source group for Search Records: either a deduplicated slice `part` shared by 1+ kinds, or a read-whole kind (#1904). */
export type PlanEventSearchGroup =
    | { readonly kind: "slice"; readonly source: string; readonly part: PlanSourcePart; readonly kinds: readonly PlanEventKindValue[] }
    | { readonly kind: "whole"; readonly eventKind: PlanEventKindValue };

/**
 * Groups a Plan's event kinds into deduplicated search sources (#1904):
 * kinds sharing a single slice `part` (e.g. `Schedule.events.kinds` cases over one record) become ONE slice group
 * so every matching record is listed once; un-sliced kinds with `entries: none` become read-whole groups;
 * un-sliced paged kinds (`entries: some`) are skipped.
 *
 * @param kinds - The Plan's event kinds, in payload order
 * @param parts - Each event kind's resolved slice part (`planEventParts`)
 * @returns Ordered, deduplicated event search groups
 */
export function groupPlanEventSources(
    kinds: readonly PlanEventKindValue[],
    parts: readonly PlanEventPart[],
): PlanEventSearchGroup[] {
    const groups: PlanEventSearchGroup[] = [];
    const byPart = new Map<PlanSourcePart, { source: string; part: PlanSourcePart; kinds: PlanEventKindValue[] }>();
    for (const kind of kinds) {
        const resolved = parts.find((p) => stringEqual(p.kind.key, kind.key))?.part;
        if (resolved !== undefined) {
            let group = byPart.get(resolved);
            if (group === undefined) {
                group = { source: kind.source, part: resolved, kinds: [] };
                byPart.set(resolved, group);
                groups.push({ kind: "slice", source: group.source, part: group.part, kinds: group.kinds });
            }
            group.kinds.push(kind);
        } else if (kind.entries.type === "none") {
            groups.push({ kind: "whole", eventKind: kind });
        }
    }
    return groups;
}

/**
 * Builds the deduplicated `HiddenSource` list for `<HideSources>` over a Plan's slice-backed event kinds (#1904).
 * Each source whose range field holds the Plan's axis window passes that field as `window`, so the date window never
 * marks an event as hidden and clearing hiding filters preserves the window.
 *
 * @param kinds - The Plan's event kinds
 * @param parts - Each event kind's resolved slice part
 * @param windowParts - The slice sources holding the Plan's axis window
 * @returns One `HiddenSource` per distinct slice-backed event source
 */
export function planEventHiddenSources(
    kinds: readonly PlanEventKindValue[],
    parts: readonly PlanEventPart[],
    windowParts: readonly PlanWindowPart[],
): HiddenSource[] {
    const out: HiddenSource[] = [];
    for (const group of groupPlanEventSources(kinds, parts)) {
        if (group.kind !== "slice") continue;
        const holdsWindow = windowParts.some((wp) => Object.is(wp.part, group.part) || stringEqual(wp.source, group.source));
        const range = holdsWindow && group.part.config.range.type === "some" ? group.part.config.range.value : undefined;
        const first = group.kinds[0]!;
        const keyType = first.editing.keyType.type === "some" ? first.editing.keyType.value : undefined;
        out.push({ key: group.source, part: group.part, window: range, keyType });
    }
    return out;
}

/**
 * Matches a nested descendant row beneath top-level entry `entryId` for a Set search value (e.g. a press code or line name, #1904).
 * Prefers (1) exact own last path segment, (2) exact gutter label, (3) gutter label starting with `${value} · `,
 * breaking ties by shallowest nesting depth first, then row order.
 *
 * @param entryId - The owning top-level entry's key text (`path[0]`)
 * @param value - The matched Set string value
 * @param rows - Candidate drawn rows of the entry
 * @returns The best matching descendant row, or `undefined`
 */
export function matchNestedChildRow(entryId: string, value: string, rows: readonly PlanRowValue[]): PlanRowValue | undefined {
    let best: { row: PlanRowValue; tier: number; depth: number } | undefined;
    for (const row of rows) {
        if (row.id.type !== "entry") continue;
        const path = row.id.value.path;
        if (path.length < 2 || !stringEqual(path[0]!, entryId)) continue;
        const last = path[path.length - 1]!;
        const tier = stringEqual(last, value) ? 1
            : stringEqual(row.gutter.label, value) ? 2
                : row.gutter.label.startsWith(`${value} · `) ? 3
                    : 0;
        if (tier === 0) continue;
        if (best === undefined || tier < best.tier || (tier === best.tier && path.length < best.depth)) {
            best = { row, tier, depth: path.length };
        }
    }
    return best?.row;
}

/**
 * Computes the target axis window `[min, max)` to bring an event's start instant into view (#1904).
 * Returns `undefined` when the event is unscheduled (`none`), the axis is ordinal or mismatches the instant's arm,
 * or the event's start already lies inside the current `[window.min, window.max)` (avoiding unnecessary jumps).
 * Otherwise shifts the window preserving the current bucket count `scale.n`, placing the event ~1/3 from the left edge.
 *
 * @param scale - The canvas's current scale
 * @param start - The event's start instant
 * @returns Target `[min, max)` on the axis's domain, or `undefined` to keep the current window
 */
export function eventTargetWindow(scale: PlanScale | undefined, start: option<ScheduleInstantValue>): readonly [number, number] | undefined {
    if (scale === undefined || start.type === "none" || scale.kind === "ordinal") return undefined;
    if ((scale.kind === "time") !== (start.value.type === "time")) return undefined;
    const atNum = scheduleInstantNumber(start.value);
    const winMin = scale.toNumber(scale.window.min);
    const winMax = scale.toNumber(scale.window.max);
    if (atNum >= winMin && atNum < winMax) return undefined;
    if (scale.n > 0) {
        const at = instantOfSchedule(start.value);
        const lead = Math.floor(scale.n / 3);
        const min = scale.offset(scale.floor(at), -lead);
        const max = scale.offset(min, scale.n);
        const minNum = scale.toNumber(min);
        const maxNum = scale.toNumber(max);
        if (maxNum > minNum) return [minNum, maxNum];
    }
    const span = Math.max(1, winMax - winMin);
    const minNum = atNum - Math.floor(span / 3);
    return [minNum, minNum + span];
}

/** Extracts the full East StructType of an event record row from `editing.entryType` (accurate on copy-backed kinds too, #1725). */
function entryRowStruct(entryType: PlanEventKindValue["editing"]["entryType"]): StructType | undefined {
    try {
        const decoded = fromEastTypeValue(entryType);
        return decoded.type === "Struct" ? decoded : undefined;
    } catch {
        return undefined;
    }
}

/** Formats one value of a standing leading field into its Plan row path segment text. */
function printPathSegment(type: EastType, raw: unknown): string | undefined {
    if (type.type === "String") return isValueOf(raw, StringType) ? raw as string : undefined;
    if (type.type === "Variant") {
        const cases = type.cases as Record<string, EastType>;
        if (Object.keys(cases).length === 2 && cases["none"]?.type === "Null" && cases["some"] !== undefined) {
            if (!isValueOf(raw, type)) return undefined;
            const opt = raw as option<unknown>;
            return opt.type === "some" ? printPathSegment(cases["some"], opt.value) : undefined;
        }
    }
    return isValueOf(raw, type) ? printFor(type)(raw as never) : undefined;
}

/**
 * Extracts the ancestor path segments (`under`) an event stands beneath from its row via a time-ordered series index's
 * `standingFields` (#1710, #1904) — e.g. `[hallKey, lineKey, pressCode]` from `index.flatSeries({ on: ["hall", "line", "holder"], ... })`.
 * Uses `editing.entryType` (the full record row type) so leading `on` fields are typed accurately on copy-backed kinds (#1725).
 *
 * @param eventKind - The event's kind (for `editing.entryType` field types)
 * @param eventPart - The event's slice part (for index declarations)
 * @param landing - The target landing (either the resource's landing or its child landing)
 * @param rowObj - The decoded full event row object
 * @param rowsKeys - Optional top-level `rows` key metadata (fallback for `standing[0]`)
 * @returns Outermost-first path segments preceding the resource key, or `undefined` when unavailable
 */
export function extractStandingUnder(
    eventKind: { readonly editing: Pick<PlanEventKindValue["editing"], "entryType"> },
    eventPart: Pick<PlanSourcePart, "config"> | undefined,
    landing: Pick<PlanLandingValue, "depth" | "under">,
    rowObj: unknown,
    rowsKeys?: KindKeys,
): readonly string[] | undefined {
    const standing = Number(landing.depth) - (landing.under.type === "some" ? 2 : 1);
    if (standing <= 0 || eventPart === undefined || rowObj === null || typeof rowObj !== "object") return undefined;
    const record = rowObj as Record<string, unknown>;
    const rowStruct = entryRowStruct(eventKind.editing.entryType);
    const fields = rowStruct?.fields as Record<string, EastType> | undefined;
    for (const index of eventPart.config.indexes) {
        const names = standingFields(index, standing);
        if (names === undefined) continue;
        const steps: string[] = [];
        let ok = true;
        for (let i = 0; i < names.length; i++) {
            const fieldName = names[i]!;
            if (!Object.hasOwn(record, fieldName)) { ok = false; break; }
            const raw = record[fieldName];
            const fieldType = fields?.[fieldName];
            let seg: string | undefined;
            if (fieldType !== undefined) {
                seg = printPathSegment(fieldType, raw);
            } else if (i === 0 && rowsKeys !== undefined) {
                try { seg = rowsKeys.textOf(raw); } catch { seg = undefined; }
            } else {
                seg = nameText(raw);
            }
            if (seg === undefined) { ok = false; break; }
            steps.push(seg);
        }
        if (ok && steps.length === standing) return steps;
    }
    return undefined;
}

/** Resolved navigation target for a picked Plan event (#1904). */
export type ResolvedEventRow =
    /** Known target row key (with optional top-level `entryId` for paged `rows` jumps). */
    | { readonly kind: "exact"; readonly entryId: string | undefined; readonly rowKey: RowKey }
    /** Nested resource without `standingFields` and not resident: caller looks up owning entry via `rowsPart` indexes. */
    | {
        readonly kind: "lookup";
        readonly resourceSlot: string;
        readonly resourceKey: string;
        readonly childKey: string | undefined;
        readonly targetLanding: PlanLandingValue;
        readonly targetSeries: string;
    }
    /** Event has no drawable row target on this canvas (e.g. unassigned over paged rows). */
    | { readonly kind: "none" };

/** Finds a row matching an event's resource + optional child landing among candidate rows (#1904). */
export function matchEventLandingRow(
    rows: readonly PlanRowValue[],
    targetLanding: PlanLandingValue,
    targetSeries: string,
    resourceSlot: string,
    resourceKey: string,
    childKey: string | undefined,
): PlanRowValue | undefined {
    for (const row of rows) {
        if (row.id.type !== "entry" || !stringEqual(row.id.value.series, targetSeries)) continue;
        const res = landingResourceOf({ landing: targetLanding, path: row.id.value.path });
        if (res === undefined) continue;
        if (!stringEqual(res.ref.kind, resourceSlot) || !stringEqual(res.ref.key, resourceKey)) continue;
        if (childKey !== undefined && (res.beneath === undefined || !stringEqual(res.beneath, childKey))) continue;
        return row;
    }
    return undefined;
}

/**
 * Resolves a Plan event to its target row (and owning top-level entry on paged Plans) (#1904):
 * 1. Unassigned event -> unassigned row (inline) or `none` (paged).
 * 2. Top-level resource (`landing.top === true`) -> exact `entryId` and `rowKey`.
 * 3. Nested resource with `standingFields` on the event's series index -> exact `entryId` and `rowKey` without probing.
 * 4. Resident match in `residentRows` -> exact `entryId` and `rowKey`.
 * 5. Nested resource on paged rows without `standingFields` -> `lookup` descriptor for `rowsPart` index lookup.
 */
export function resolveEventRowTarget(args: {
    readonly eventKind: Pick<PlanEventKindValue, "key" | "draw" | "child"> & { readonly editing: Pick<PlanEventKindValue["editing"], "entryType"> };
    readonly item: Pick<PlanEventItemValue, "start" | "resource" | "child">;
    readonly rowObj: unknown;
    readonly landings: readonly PlanLandingValue[];
    readonly eventPart: Pick<PlanSourcePart, "config"> | undefined;
    readonly residentRows: readonly PlanRowValue[];
    readonly pagedRows: boolean;
    readonly rowsKeys?: KindKeys | undefined;
}): ResolvedEventRow {
    const { eventKind, item, rowObj, landings, eventPart, residentRows, pagedRows, rowsKeys } = args;
    // Backlog events (`start: none`) live in the Backlog tab rather than on timeline rows (matching Calendar's `laidOn`).
    if (item.start.type === "none") return { kind: "none" };
    if (item.resource.type === "none") {
        if (pagedRows) return { kind: "none" };
        return { kind: "exact", entryId: undefined, rowKey: rowKeyOf(landingRowId(`${eventKind.key}.unassigned`, [eventKind.draw.type])) };
    }
    const { kind: resourceSlot, key: resourceKey } = item.resource.value;
    const baseLanding = landings.find((l) => stringEqual(l.key, resourceSlot));
    const childKey = item.child.type === "some" ? item.child.value : undefined;
    const childOf = eventKind.child.type === "some" ? eventKind.child.value.of : undefined;
    const childLanding = childKey !== undefined && childOf !== undefined
        ? landings.find((l) => stringEqual(l.key, childOf))
        : undefined;
    const targetLanding = childLanding ?? baseLanding;
    if (targetLanding === undefined) return { kind: "none" };
    const targetSeries = drawSeries(targetLanding, eventKind.draw.type);
    if (targetSeries === undefined) return { kind: "none" };

    // 1. Top-level landing: resource key IS the top-level entry key.
    if (baseLanding?.top === true) {
        const path = childLanding !== undefined && childKey !== undefined ? [resourceKey, childKey] : [resourceKey];
        return { kind: "exact", entryId: resourceKey, rowKey: rowKeyOf(landingRowId(targetSeries, path)) };
    }

    // 2. Nested landing with time-ordered series index `standingFields` (#1710).
    const under = extractStandingUnder(eventKind, eventPart, targetLanding, rowObj, rowsKeys);
    if (under !== undefined && under.length > 0) {
        const path = childLanding !== undefined && childKey !== undefined ? [...under, resourceKey, childKey] : [...under, resourceKey];
        return { kind: "exact", entryId: under[0]!, rowKey: rowKeyOf(landingRowId(targetSeries, path)) };
    }

    // 3. Resident row already loaded on the canvas (inline Plans or resident paged window).
    const resident = matchEventLandingRow(residentRows, targetLanding, targetSeries, resourceSlot, resourceKey, childKey);
    if (resident !== undefined && resident.id.type === "entry") {
        return { kind: "exact", entryId: resident.id.value.path[0], rowKey: resident.key };
    }

    // 4. Nested paged resource without `standingFields`: look up owning entry via `rowsPart` indexes on pick.
    if (pagedRows) {
        return { kind: "lookup", resourceSlot, resourceKey, childKey, targetLanding, targetSeries };
    }
    return { kind: "none" };
}

/** Formats the `label` and box `text` of any Plan Search Records match (`row`, `child`, or `event`) (#1812, #1903, #1904). */
export function formatPlanFoundLine(
    found: Found<PlanFoundItem>,
    page: readonly Found<PlanFoundItem>[],
    words: PlanWords,
): { readonly label: string; readonly text: string } {
    const { item, hidden } = found;
    const hiddenSuffix = hidden === undefined ? undefined : hiddenLine(hidden, words, words.m);
    if (item.kind === "row") {
        const collides = item.keys.complex && hasNameCollision(
            found,
            page,
            (entry) => (entry.item.kind === "row" ? entry.item.named ?? entry.item.keyLabel : undefined),
            (a, b) => a.item.kind === "row" && b.item.kind === "row",
        );
        const heading = searchHeading({
            keys: item.keys, id: item.id, keyLabel: item.keyLabel, name: item.named,
            nameFirst: true, collides, boxText: item.leanText,
        });
        const base = heading.parts.join(" · ");
        return {
            text: heading.text,
            label: hiddenSuffix === undefined ? base : `${base} · ${hiddenSuffix}`,
        };
    }
    if (item.kind === "child") {
        // Disambiguate when two distinct complex-keyed parents on this page share a display name (never colliding two children of one parent).
        const collides = item.keys.complex && hasNameCollision(
            found,
            page,
            (entry) => (entry.item.kind === "child" ? entry.item.named ?? entry.item.keyLabel : undefined),
            (a, b) => a.item.kind === "child" && b.item.kind === "child" && !stringEqual(a.item.id, b.item.id),
        );
        const parentHeading = searchHeading({
            keys: item.keys, id: item.id, keyLabel: item.keyLabel, name: item.named, nameFirst: true, collides,
        });
        const parentLabel = parentHeading.parts.join(" · ");
        const parts: string[] = [item.value];
        if (!stringEqual(item.fieldLabel, "") && !stringEqual(item.fieldLabel, item.value)) parts.push(item.fieldLabel);
        if (!stringEqual(parentLabel, "") && !stringEqual(parentLabel, item.value)) parts.push(parentLabel);
        if (hiddenSuffix !== undefined) parts.push(hiddenSuffix);
        return { text: item.value, label: parts.join(" · ") };
    }
    // Event match (#1904): show human-formatted key + title (deduplicated), kind name, formatted start (or backlog), and hidden reason.
    // Complex-keyed events (e.g. Struct `{ order, press }` work orders) intentionally keep their formatted `keyLabel` visible alongside
    // `title` so the identifier the viewer searched for stays readable in the dropdown.
    const title = !stringEqual(item.item.title, "") ? item.item.title : undefined;
    let headingParts: readonly string[];
    let boxText: string;
    if (item.keys.complex) {
        headingParts = title === undefined || stringEqual(title, item.keyLabel) ? [item.keyLabel] : [item.keyLabel, title];
        boxText = item.keyLabel;
    } else {
        const heading = searchHeading({
            keys: item.keys, id: item.item.key, keyLabel: item.keyLabel, name: title, collides: false,
        });
        headingParts = heading.parts;
        boxText = heading.text;
    }
    const when = item.item.start.type === "none"
        ? words.m.libraryTab({ tab: "backlog" }).toLowerCase()
        : item.item.start.value.type === "time"
            ? `${words.weekdayDate(item.item.start.value.value)} ${words.time(item.item.start.value.value)}`
            : words.number(item.item.start.value.value);
    const parts = [...headingParts, item.eventKind.name, when, ...(hiddenSuffix === undefined ? [] : [hiddenSuffix])];
    return { text: boxText, label: parts.join(" · ") };
}

/** Formats an exact-match literal for `lookupOwningRowEntry`, wrapping in `some(...)` for scalar `Option<String>` fields. */
export function owningRowLookupLiteral(resourceKey: string, optionalScalar: boolean): string {
    return optionalScalar ? printOptionalString(some(resourceKey)) : printString(resourceKey);
}

/** Looks up the owning top-level entry key text for a nested `resourceKey` via `rowsPart`'s Set or scalar search indexes. */
async function lookupOwningRowEntry(
    rowsPart: PlanSourcePart,
    rowsKeys: KindKeys,
    resourceKey: string,
    resourceSlot?: string,
): Promise<string | undefined> {
    const base = recordSliceBase(rowsPart);
    const setCandidates = namedSetFields(rowsPart);
    const scalarCandidates = namedBy(rowsPart, "").map((n) => n.field);
    const allFields = [...new Set([...setCandidates, ...scalarCandidates])];
    const slotLower = resourceSlot?.toLowerCase();
    // Prefer fields matching/prefixing the target resource slot (e.g. `presses` for slot `press`), then remaining Set fields, then scalars.
    const ordered = slotLower === undefined ? allFields : [
        ...allFields.filter((f) => f.toLowerCase() === slotLower || f.toLowerCase().startsWith(slotLower)),
        ...allFields.filter((f) => !(f.toLowerCase() === slotLower || f.toLowerCase().startsWith(slotLower))),
    ];
    for (const field of ordered) {
        const schema = rowsPart.config.fields.find((f) => stringEqual(f.fieldId, field));
        const literal = owningRowLookupLiteral(resourceKey, schema?.optional === true && !schema.set);
        const where = new SortedMap([...base, [field, variant("values", [literal])]], compareString);
        try {
            const entries = await awaitTracked(
                () => recordSlicePage(rowsPart, { where, area: none }, 0n, 1n) as option<readonly { readonly key: unknown }[]>,
            );
            if (entries.length > 0) return rowsKeys.textOf(entries[0]!.key);
        } catch {
            // Field/index combination did not match; try next searchable field.
        }
    }
    return undefined;
}

/** Current axis range for reading one event via `planEvent`, matching the kind's axis arm. */
function rangeForKind(kind: PlanEventKindValue, scale: PlanScale | undefined): ScheduleRange {
    if (scale !== undefined) {
        const from = scheduleOfInstant(scale.window.min);
        const to = scheduleOfInstant(scale.window.max);
        if (from !== undefined && to !== undefined && from.type === kind.axis.type && to.type === kind.axis.type) {
            return { from, to };
        }
    }
    return kind.axis.type === "number" ? NO_NUMBER_RANGE : NO_TIME_RANGE;
}

/** What {@link usePlanRowsFind} reads. */
export interface PlanRowsFindProps {
    /** The part of the source the canvas pages its rows from; `undefined` with none, or over inline rows. */
    readonly part: PlanSourcePart | undefined;
    /**
     * The keys its rows are held by (`planRowKeys`): what a key typed into the box is read at, and its keys ordered by;
     * `undefined` with no part.
     */
    readonly keys: KindKeys | undefined;
    /** The hidden pick over `rows`. */
    readonly pick: SourceHidden;
    /** The Plan's event kinds (empty when searching rows only or when `searchRecords` is false). */
    readonly kinds?: readonly PlanEventKindValue[] | undefined;
    /** Slice-backed event kinds paired with their parts (`planEventParts`). */
    readonly eventParts?: readonly PlanEventPart[] | undefined;
    /** Hidden picks for each slice-backed event source, keyed by source name (`HideSources`). */
    readonly eventPicks?: HiddenPicks | undefined;
    /** The series the event kinds land on (`landings`). */
    readonly landings?: readonly PlanLandingValue[] | undefined;
    /** The Plan's event editing session (drafts); `undefined` when read-only or no events. */
    readonly editing?: ScheduleEditing | undefined;
    /** The rows held by the cells reader for event kinds read by cells. */
    readonly heldCells?: MutableRefObject<ScheduleHeldRows | undefined> | undefined;
    /** The canvas's current scale (for window shifts on event pick). */
    readonly scale?: PlanScale | undefined;
    /** Moves the Plan's axis window (`writePlanWindow`). */
    readonly moveWindow?: ((min: number, max: number) => void) | undefined;
    /** Live ref to the canvas's current row index (for resident row lookup). */
    readonly indexRef?: MutableRefObject<PlanRowIndex | undefined> | undefined;
    /** Clears what hides a row/event, saying so where the Plan says a gesture's error; `false` where it could not. */
    readonly clear: (hidden: readonly SourceHiding[] | undefined) => boolean;
    /** The canvas's controller: what goes to the row / selects events. */
    readonly controller: PlanController;
    /** The canvas's words. */
    readonly words: PlanWords;
    /** Says why a pick could not go to its row; `undefined` as the next begins. */
    readonly onError: (words: string | undefined) => void;
    /** Active `Plan.series.tree` seam when the Plan uses a flat parent-keyed tree (drives 1-RTT `jumpToPath`). */
    readonly treeSeam?: PlanTreeSeamValue | undefined;
    /** Tree jump action from `usePlanTree` (resolves ancestors and pins target windows in minimal RTT waves). */
    readonly treeJump?: ((ancestorIds: readonly string[], nextWhere?: ReadonlyMap<string, ValueTypeOf<typeof RecordSliceChoiceType>>) => Promise<TreeJumpResult>) | undefined;
}

const NO_EVENT_KINDS: readonly PlanEventKindValue[] = [];
const NO_EVENT_PARTS: readonly PlanEventPart[] = [];
const NO_LANDINGS: readonly PlanLandingValue[] = [];
const NO_EVENT_PICKS: HiddenPicks = new Map();

/**
 * Search Records' source over a Plan's `rows` source (top-level + nested `field.set` rows) and its event kinds (#1513, #1904).
 *
 * @param props - The sources, keys, hidden picks, landings, scale/window mover, controller, words, and error callback
 * @returns The box's source; `undefined` when nothing is searchable
 */
export function usePlanRowsFind({
    part, keys, pick, kinds = NO_EVENT_KINDS, eventParts = NO_EVENT_PARTS, eventPicks = NO_EVENT_PICKS,
    landings = NO_LANDINGS, editing, heldCells, scale, moveWindow, indexRef, clear, controller, words, onError,
    treeSeam, treeJump,
}: PlanRowsFindProps): KeySearchSource | undefined {
    const latest = useRef({ part, keys, pick, landings, editing, heldCells, scale, moveWindow, indexRef, clear, controller, words, onError, eventPicks, treeSeam, treeJump });
    useLayoutEffect(() => {
        latest.current = { part, keys, pick, landings, editing, heldCells, scale, moveWindow, indexRef, clear, controller, words, onError, eventPicks, treeSeam, treeJump };
    });

    const eventGroups = useMemo(() => groupPlanEventSources(kinds, eventParts), [kinds, eventParts]);

    const sources = useMemo((): SoughtSource<PlanFoundItem>[] => {
        const list: SoughtSource<PlanFoundItem>[] = [];
        if (part !== undefined && keys !== undefined) {
            // On a scoped page (#1621) the query is asked of the rows' keys among the scope's rows, read through the index on
            // exactly the scope's fields, whose key is the scope's value: the index key never names the row there.
            const byKey = recordSliceScoped(part);
            // The first String non-Set field the rail searches: what a row's line names it by beside its key (#1812).
            const nameField = part.config.search.find((fieldId) => {
                const field = part.config.fields.find((candidate) => stringEqual(candidate.fieldId, fieldId));
                return field !== undefined && stringEqual(field.kind, "string") && !field.set;
            });
            const fieldLabels = new Map(part.config.fields.map((f) => [f.fieldId, f.label] as const));
            list.push({
                part, keys, pick, searchSets: true,
                read: ({ id, key, row, entry, setMatch }) => {
                    const fromRow = row !== undefined && nameField !== undefined ? nameText((row as Record<string, unknown>)[nameField]) : undefined;
                    const fromIndex = !byKey && setMatch === undefined ? nameText(entry.ik.value) : undefined;
                    const named = fromRow ?? fromIndex;
                    const keyLabel = keys.labelOf(key);
                    if (setMatch !== undefined) {
                        return some(some<PlanFoundItem>({
                            kind: "child", id, key, keyLabel, named, keys,
                            field: setMatch.field, fieldLabel: fieldLabels.get(setMatch.field) ?? setMatch.field, value: setMatch.value,
                        }));
                    }
                    const leanText = row === undefined && !byKey && fromIndex !== undefined ? fromIndex : undefined;
                    return some(some<PlanFoundItem>({ kind: "row", id, key, keyLabel, named, leanText, keys }));
                },
            });
        }

        for (const group of eventGroups) {
            if (group.kind === "slice") {
                const firstKind = group.kinds[0]!;
                const evKeys = firstKind.editing.keyType.type === "some" ? kindKeys(firstKind.editing.keyType.value) : STRING_KEYS;
                const kindCodecs = group.kinds.map((eventKind) => {
                    const rowStruct = entryRowStruct(eventKind.editing.entryType);
                    return {
                        eventKind,
                        rowStruct,
                        encodeRow: rowStruct === undefined ? undefined : encodeBeast2For(rowStruct),
                        decodeRow: rowStruct === undefined ? undefined : decodeBeast2For(rowStruct),
                    };
                });
                const eventPick = eventPicks.get(group.source);
                list.push({
                    part: group.part,
                    keys: evKeys,
                    pick: eventPick,
                    read: ({ id, key, row }) => {
                        const { editing: ed, heldCells: cellsRef, scale: curScale } = latest.current;
                        const range = rangeForKind(firstKind, curScale);
                        const draftedByKind: boolean[] = [];
                        for (const { eventKind, rowStruct, encodeRow, decodeRow } of kindCodecs) {
                            const drafts = ed?.drafts.get(eventKind.key) ?? EMPTY_SCHEDULE_DRAFTS;
                            const drafted = drafts.has(id);
                            draftedByKind.push(drafted);
                            // When the joined row matches full `entryType`, pass its encoded bytes so non-copy kinds decode
                            // synchronously without an extra round-trip (copy-backed kinds ignore `held` and read `entry(id)`).
                            const encodedJoined = row !== undefined && rowStruct !== undefined && encodeRow !== undefined && isValueOf(row, rowStruct)
                                ? encodeRow(row as never)
                                : undefined;
                            const held = encodedJoined !== undefined
                                ? some(some(encodedJoined))
                                : heldRowOf(cellsRef?.current, eventKind.key, id);
                            const read = eventKind.planEvent(id, drafts, range.from, range.to, held);
                            if (read.type === "some") {
                                // Always decode full `read.value.row` (`entryType`) when drafted, unjoined, or row shape differs (copy-backed #1725).
                                let rowObj: unknown = row;
                                if ((drafted || rowObj === undefined || (rowStruct !== undefined && !isValueOf(rowObj, rowStruct))) && decodeRow !== undefined) {
                                    try { rowObj = decodeRow(read.value.row); } catch { /* keep joined row */ }
                                }
                                return some(some<PlanFoundItem>({
                                    kind: "event", eventKind, item: read.value.item, keyLabel: evKeys.labelOf(key), keys: evKeys,
                                    sourceName: group.source, part: group.part, rowObj, rowBytes: read.value.row, drafted,
                                }));
                            }
                        }
                        // No kind returned `some`: wait if any non-drafted kind's underlying async read is still pending,
                        // covering copy-backed `entry(id)` reads (#1725), whole-table reads, and multi-kind shared parts.
                        for (let i = 0; i < kindCodecs.length; i++) {
                            if (draftedByKind[i]) continue;
                            const { eventKind } = kindCodecs[i]!;
                            if (eventKind.entries.type === "some") {
                                if (eventKind.entries.value.entry(id).type === "none") return none;
                            } else if (eventKind.history().type === "none" || (row === undefined && recordSliceRows(group.part, [key]).type === "none")) {
                                return none;
                            }
                        }
                        return some(none);
                    },
                });
            } else {
                const eventKind = group.eventKind;
                const evKeys = eventKind.editing.keyType.type === "some" ? kindKeys(eventKind.editing.keyType.value) : STRING_KEYS;
                const ever = eventKind.axis.type === "number" ? EVER_NUMBER : EVER_TIME;
                list.push({
                    rows: () => {
                        const drafts = latest.current.editing?.drafts.get(eventKind.key) ?? EMPTY_SCHEDULE_DRAFTS;
                        const scheduled = eventKind.planItems(ever.from, ever.to, drafts, SCHEDULE_READ_WINDOW);
                        const backlog = eventKind.backlog
                            ? eventKind.planUnscheduled(ever.from, ever.to, drafts, SCHEDULE_READ_WINDOW)
                            : some<PlanEventItemValue[]>([]);
                        if (scheduled.type === "none" || backlog.type === "none") return none;
                        return some([...scheduled.value, ...backlog.value].map((item): PlanFoundItem => ({
                            kind: "event", eventKind, item, keyLabel: evKeys.labelOfText(item.key), keys: evKeys,
                            sourceName: eventKind.source, part: undefined, rowObj: undefined, rowBytes: undefined, drafted: drafts.has(item.key),
                        })));
                    },
                    idOf: (found) => (found.kind === "event" ? found.item.key : found.id),
                    keys: evKeys,
                    token: () => {
                        const history = eventKind.history();
                        const last = history.type === "some" ? history.value[0] : undefined;
                        const dv = latest.current.editing?.draftsVersion ?? 0;
                        return history.type === "none" ? "-" : `${history.value.length}:${last === undefined ? "" : printDateTime(last.at)}:${dv}`;
                    },
                });
            }
        }
        return list;
    }, [part, keys, pick, eventGroups, eventPicks]);

    /** Places a top-level entry in `rowsPart`, clearing viewer hiding filters on `rows` if needed (preserving #1621 scope), then calls `controller.goToRow`. */
    const jumpToEntry = async (
        entryId: string,
        entryKey: unknown,
        turn: PickTurn,
        target?: PlanRowTarget,
        beforeJump?: () => void,
    ): Promise<boolean> => {
        const { part: source, keys: rowsKeys } = latest.current;
        if (source === undefined) return false;
        const placed = () => awaitTracked(() => {
            const rows = recordSliceRows(source, [entryKey]);
            if (rows.type === "none") return none;
            const stored = rows.value[0]!;
            if (stored.type === "none") return some({ at: null, where: source.read().where });
            const where = source.read().where;
            const at = recordSlicePosition(source, where, entryKey, stored.value);
            return at.type === "none" ? none : some({ at: at.value, where });
        });
        let place = await placed();
        if (!turn.current()) return true;
        if (place.at === null) {
            const { pick: now, clear: clearing } = latest.current;
            const hasViewerChoices = now.where !== undefined && recordSliceChoicesOf(source, now.where).size > 0;
            if (!hasViewerChoices) return false;
            // On a scoped page (#1621), never wipe viewer filters for an entry outside the page's scope.
            if (recordSliceScoped(source) && rowsKeys !== undefined) {
                const inBase = await awaitTracked(() => rowsWithin(source, recordSliceBase(source), [entryId], rowsKeys));
                if (!turn.current()) return true;
                if (inBase.get(entryId) === false) return false;
            }
            if (!clearing(hiddenOf([{ pick: now, id: entryId }]) ?? [{ pick: now, answer: undefined }])) return false;
            place = await placed();
            if (!turn.current()) return true;
        }
        if (place.at !== null) {
            beforeJump?.();
            latest.current.controller.goToRow(entryId, Number(place.at), printWhere(place.where), target);
            return true;
        }
        return false;
    };

    /** Resolves a `Plan.series.tree` node's logical ancestor path, clears conflicting `rows` filters if needed, and executes minimal-RTT `jumpToPath`. */
    const jumpToTreeNode = async (
        entryId: string,
        entryKey: unknown,
        turn: PickTurn,
    ): Promise<boolean> => {
        const { part: source, pick: rowsPick, clear: clearing, controller: ctrl, treeSeam: seam, treeJump: jump } = latest.current;
        if (source === undefined || seam === undefined || jump === undefined) return false;
        const binding = indexedBindingOf(seam.source);
        if (binding === undefined) return false;
        // Clear any viewer choices on `rows` that might hide the target node (preserving #1621 page scope).
        const hasViewerChoices = rowsPick.where !== undefined && recordSliceChoicesOf(source, rowsPick.where).size > 0;
        let nextWhere = rowsPick.where ?? recordSliceBase(source);
        if (hasViewerChoices) {
            if (!clearing(hiddenOf([{ pick: rowsPick, id: entryId }]) ?? [{ pick: rowsPick, answer: undefined }])) return false;
            nextWhere = recordSliceBase(source);
        }
        const fetched = await awaitTracked(() => recordSliceRows(source, [entryKey]));
        if (!turn.current()) return true;
        const stored = fetched[0];
        if (stored === undefined || stored.type !== "some") return false;
        const bytes = encodeBeast2For(binding.row)(stored.value as never);
        const rendered = seam.render([{ id: entryId, entry: bytes }], new Uint8Array(0), new SortedMap([], compareString), new SortedMap([], compareString));
        const ancestorIds = rendered[0]?.path;
        if (ancestorIds === undefined || ancestorIds.length === 0) return false;
        const res = await jump(ancestorIds, nextWhere);
        if (!turn.current()) return true;
        if (res.targetRowKey === undefined) return false;
        ctrl.revealTreeTarget(res.ancestorRowKeys, res.targetRowKey);
        return true;
    };

    /** Goes to a found top-level row, nested child row, or event (#1513, #1904). */
    const goTo = (found: Found<PlanFoundItem>, turn: PickTurn) => {
        const { onError: say } = latest.current;
        say(undefined);
        const item = found.item;

        if (item.kind === "row") {
            const run = latest.current.treeSeam !== undefined && latest.current.treeJump !== undefined
                ? jumpToTreeNode(item.id, item.key, turn)
                : jumpToEntry(item.id, item.key, turn);
            void run.catch((error: unknown) => {
                if (turn.current()) latest.current.onError(error instanceof Error ? error.message : latest.current.words.m.keySearchUnplaced());
            });
            return;
        }

        if (item.kind === "child") {
            const target: PlanRowTarget = {
                kind: "match",
                match: (rows) => matchNestedChildRow(item.id, item.value, rows),
            };
            void jumpToEntry(item.id, item.key, turn, target).catch((error: unknown) => {
                if (turn.current()) latest.current.onError(error instanceof Error ? error.message : latest.current.words.m.keySearchUnplaced());
            });
            return;
        }

        // Event pick (#1904): clear hiding filters (event + rows), resolve row target, shift axis window once ready, jump/unfold row, select event.
        void (async () => {
            const { part: rowsPart, keys: rowsKeys, landings: curLandings, scale: curScale, moveWindow: moveWin,
                indexRef: rowsRef, clear: clearing, controller: ctrl, eventPicks: curEventPicks } = latest.current;
            const eventPick = item.part === undefined ? undefined : curEventPicks.get(item.sourceName);
            if (found.hidden !== undefined) {
                if (!clearing(found.hidden)) return;
            }
            // Independently check `eventPick` when not already cleared via `found.hidden` (handles immediate Enter before `relist`
            // and the case where `found.hidden` held only `rowsPick` while `eventPick.askIds` was still pending).
            const eventCleared = eventPick !== undefined && found.hidden?.some((h) => Object.is(h.pick, eventPick)) === true;
            if (!eventCleared && item.part !== undefined && eventPick?.where !== undefined && recordSliceChoicesOf(item.part, eventPick.where).size > 0) {
                const evPart = item.part;
                const evWhere = eventPick.where;
                let onPage = true;
                if (recordSliceScoped(evPart)) {
                    if (item.drafted && item.rowBytes !== undefined) {
                        const [off] = await draftsOffPage([{ pick: eventPick, id: item.item.key, drafted: item.rowBytes }]);
                        if (!turn.current()) return;
                        onPage = off === undefined || off.length === 0;
                    } else {
                        const inBase = await awaitTracked(() => rowsWithin(evPart, recordSliceBase(evPart), [item.item.key], item.keys));
                        if (!turn.current()) return;
                        onPage = inBase.get(item.item.key) !== false;
                    }
                }
                if (onPage) {
                    const held = await awaitTracked(() => rowsWithin(evPart, evWhere, [item.item.key], item.keys));
                    if (!turn.current()) return;
                    if (held.get(item.item.key) === false) {
                        if (!clearing(hiddenOf([{ pick: eventPick, id: item.item.key }]) ?? [{ pick: eventPick, answer: undefined }])) return;
                    }
                }
            }
            const nextWin = eventTargetWindow(curScale, item.item.start);
            const shiftWindow = () => {
                if (nextWin !== undefined) moveWin?.(nextWin[0], nextWin[1]);
            };
            const eventElKey = printEventRef({ kind: item.eventKind.key, key: item.item.key });
            const residentRows = rowsRef?.current?.rows ?? [];

            // `Plan.series.tree` fast path (H6): derive ancestor logical IDs via `eventAncestors` (or standing path),
            // clear conflicting viewer filters on `rows`, batch-fetch missing ancestors + lane positions, shift axis window, and select event.
            const { treeSeam: seam, treeJump: jump, pick: rowsPick } = latest.current;
            if (seam !== undefined && jump !== undefined && item.item.start.type !== "none") {
                const resolver = seam.eventAncestors.get(item.eventKind.key);
                let ancestorIds: readonly string[] | undefined;
                if (resolver !== undefined && item.rowBytes !== undefined) {
                    try {
                        ancestorIds = resolver(item.rowBytes);
                    } catch {
                        ancestorIds = undefined;
                    }
                }
                if ((ancestorIds === undefined || ancestorIds.length === 0) && item.item.resource.type === "some") {
                    const { kind: rSlot, key: rKey } = item.item.resource.value;
                    const childKey = item.item.child.type === "some" ? item.item.child.value : undefined;
                    const childOf = item.eventKind.child.type === "some" ? item.eventKind.child.value.of : undefined;
                    const targetLanding = (childKey !== undefined && childOf !== undefined
                        ? curLandings.find((l) => stringEqual(l.key, childOf))
                        : undefined) ?? curLandings.find((l) => stringEqual(l.key, rSlot));
                    if (targetLanding !== undefined) {
                        const under = extractStandingUnder(item.eventKind, item.part, targetLanding, item.rowObj, rowsKeys);
                        if (under !== undefined && under.length > 0) {
                            ancestorIds = childKey !== undefined ? [...under, rKey, childKey] : [...under, rKey];
                        }
                    }
                }
                if (ancestorIds !== undefined && ancestorIds.length > 0) {
                    let nextWhere = rowsPart !== undefined ? (rowsPick.where ?? recordSliceBase(rowsPart)) : undefined;
                    if (rowsPart !== undefined && rowsPick.where !== undefined && recordSliceChoicesOf(rowsPart, rowsPick.where).size > 0) {
                        if (!clearing([{ pick: rowsPick, answer: undefined }])) return;
                        nextWhere = recordSliceBase(rowsPart);
                    }
                    const res = await jump(ancestorIds, nextWhere);
                    if (!turn.current()) return;
                    if (res.targetRowKey !== undefined) {
                        shiftWindow();
                        ctrl.revealTreeTarget(res.ancestorRowKeys, res.targetRowKey, [eventElKey]);
                        return;
                    }
                }
            }

            const resolved = resolveEventRowTarget({
                eventKind: item.eventKind,
                item: item.item,
                rowObj: item.rowObj,
                landings: curLandings,
                eventPart: item.part,
                residentRows,
                pagedRows: rowsPart !== undefined,
                rowsKeys,
            });
            if (rowsPart === undefined || rowsKeys === undefined) {
                const rowKey = item.item.start.type === "none"
                    ? null
                    : resolved.kind === "exact"
                        ? resolved.rowKey
                        : residentRows.find((r) => holdsElement(r, eventElKey))?.key ?? null;
                shiftWindow();
                // Route through `scroll.searchSeq` (`fromSearch = true`) so `usePickHandOff` keeps DOM focus in Search Records on `step`
                // and transfers focus cleanly after popover close on `pick`.
                ctrl.selectEvents([eventElKey], rowKey, true);
                return;
            }
            let entryId: string | undefined;
            let rowTarget: PlanRowTarget | undefined;
            if (resolved.kind === "exact" && resolved.entryId !== undefined) {
                entryId = resolved.entryId;
                rowTarget = { kind: "row", key: resolved.rowKey, selectEvents: [eventElKey] };
            } else if (resolved.kind === "lookup") {
                entryId = await lookupOwningRowEntry(rowsPart, rowsKeys, resolved.resourceKey, resolved.resourceSlot);
                if (!turn.current()) return;
                if (entryId !== undefined) {
                    rowTarget = {
                        kind: "match",
                        match: (rows) => matchEventLandingRow(
                            rows, resolved.targetLanding, resolved.targetSeries,
                            resolved.resourceSlot, resolved.resourceKey, resolved.childKey,
                        ),
                        selectEvents: [eventElKey],
                    };
                }
            }
            if (entryId !== undefined && rowTarget !== undefined) {
                const entryKey = rowsKeys.keyOf(entryId);
                if (entryKey !== undefined) {
                    const landed = await jumpToEntry(entryId, entryKey, turn, rowTarget, shiftWindow);
                    if (!turn.current() || landed) return;
                }
            }
            // Fallback when backlog, unassigned, or owning entry is unavailable: shift window (when scheduled) and select event (opening inspector).
            shiftWindow();
            ctrl.selectEvents([eventElKey], null, true);
        })().catch((error: unknown) => {
            if (turn.current()) latest.current.onError(error instanceof Error ? error.message : latest.current.words.m.keySearchUnplaced());
        });
    };

    const hasEvents = eventGroups.length > 0;
    const hasWholeEvents = eventGroups.some((group) => group.kind === "whole");
    const draftsVersion = editing?.draftsVersion ?? 0;
    const hidings = useMemo(() => {
        if (!hasEvents) return undefined;
        return async (items: readonly PlanFoundItem[]): Promise<readonly (readonly RowHiding[])[]> => {
            const { part: rowsPart, keys: rowsKeys, pick: rowsPick, landings: curLandings, indexRef: rowsRef, eventPicks: curEventPicks, words: curWords } = latest.current;
            const left = await draftsOffPage(items.map((entry) => (entry.kind === "event" && entry.part !== undefined
                ? { pick: curEventPicks.get(entry.sourceName), id: entry.item.key, drafted: entry.drafted ? entry.rowBytes : undefined }
                : { pick: undefined, id: "", drafted: undefined })));
            if (rowsPart === undefined || rowsKeys === undefined || rowsPick.where === undefined || rowsPick.where.size === 0) return left;
            const residentRows = rowsRef?.current?.rows ?? [];
            const resolvedOf = items.map((entry) => (entry.kind === "event"
                ? resolveEventRowTarget({
                    eventKind: entry.eventKind, item: entry.item, rowObj: entry.rowObj,
                    landings: curLandings, eventPart: entry.part, residentRows, pagedRows: true, rowsKeys,
                })
                : undefined));
            // Resolve owning entry ids for non-`standingFields` nested events (deduplicated per `(slot, resourceKey)`).
            const lookupPending = new Map<string, { readonly slot: string; readonly key: string }>();
            for (const res of resolvedOf) {
                if (res?.kind === "lookup") {
                    const k = `${res.resourceSlot}\0${res.resourceKey}`;
                    if (!lookupPending.has(k)) lookupPending.set(k, { slot: res.resourceSlot, key: res.resourceKey });
                }
            }
            const lookedUp = new Map<string, string | undefined>();
            if (lookupPending.size > 0) {
                await Promise.all([...lookupPending.entries()].map(async ([k, { slot, key }]) => {
                    lookedUp.set(k, await lookupOwningRowEntry(rowsPart, rowsKeys, key, slot));
                }));
            }
            const entryIdOf = resolvedOf.map((res): string | undefined => {
                if (res === undefined) return undefined;
                if (res.kind === "exact") return res.entryId;
                if (res.kind === "lookup") return lookedUp.get(`${res.resourceSlot}\0${res.resourceKey}`);
                return undefined;
            });
            const uniqueIds = [...new Set(entryIdOf.filter((id): id is string => id !== undefined))];
            if (uniqueIds.length === 0) return left;
            const held = await awaitTracked(() => rowsWithin(rowsPart, rowsPick.where!, uniqueIds, rowsKeys));
            const rowsWhat = curWords.m.saveNoticeNoun({ kind: undefined, n: 1 });
            return items.map((_, i) => {
                const entryId = entryIdOf[i];
                return entryId !== undefined && held.get(entryId) === false
                    ? [...left[i]!, { pick: rowsPick, id: entryId, what: rowsWhat }]
                    : left[i]!;
            });
        };
    }, [hasEvents]);

    const requeryBy = useMemo(() => (hasWholeEvents ? [draftsVersion] : undefined), [hasWholeEvents, draftsVersion]);
    const relistBy = useMemo(
        () => [...eventPicks.values(), pick, ...(hasEvents ? [draftsVersion] : [])],
        [eventPicks, pick, hasEvents, draftsVersion],
    );

    return useSearchRecords({
        name: "Plan", resetKey: PLAN_ROWS_FIND, sources,
        line: (found, page) => formatPlanFoundLine(found, page, latest.current.words),
        onPick: goTo,
        onCleared: () => latest.current.controller.leaveRow(),
        noMatchesText: words.m.keySearchNoMatches(),
        hidings,
        requeryBy,
        relistBy,
    });
}
