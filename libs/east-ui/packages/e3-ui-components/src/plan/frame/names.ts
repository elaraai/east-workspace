/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The names the Plan's panes give the resources they show (#1199, #1541): a
 * resource by its landing row's name — the canvas's own row where it holds it;
 * else, over rows read a page at a time, its row read by its key
 * ({@link PlanCanvasInspect.resourceByKey}), tracked, so a pane names it once
 * the read lands. Until then — and for a key the rows do not hold, or a
 * resource nested beneath another of their rows, which is no entry of theirs —
 * no name is known, and the pane says its key, as its row draws it
 * ({@link PlanCanvasInspect.resourceKey}, east-workspace#2079).
 *
 * @packageDocumentation
 */

import { useCallback, useMemo, useRef } from "react";
import { StringType, equalFor, parseFor, printFor, type ValueTypeOf } from "@elaraai/east";
import { ScheduleResourceRefType, type PlanPayloadType } from "@elaraai/e3-ui/internal";
import { getSomeorUndefined, useTrackedEvaluation } from "@elaraai/east-ui-components";
import type { PlanRowValue } from "../model.js";
import type { PlanCanvasInspect } from "../root/inspect.js";
import { resourceKeyOf } from "../root/landings.js";

/** A resource: its landing series' key, and its key's text. */
export type PlanResourceRef = ValueTypeOf<typeof ScheduleResourceRefType>;

/** A resource's name by its landing and its key: its key, as its row draws it, while no name is known. */
export type PlanResourceNames = (ref: PlanResourceRef) => string;

/** One event kind, as the payload carries it. */
type PlanEventKindValue = ValueTypeOf<typeof PlanPayloadType>["events"][number];

const textEqual = equalFor(StringType);

/**
 * The name of the row whose key an event's field holds, as a conflict's card says it
 * (`../../shared/schedule/conflict-names.ts`): its resource by its landing row's name, the row beneath its resource by
 * that row's. The canvas's own rows name them, with no read of its own. A key beneath a resource is told apart by the
 * resource too, which the card's value does not say: it is named only where the canvas holds every row of its series,
 * and every row that has the key names it alike.
 *
 * @param inspect - What the canvas reads of its rows
 * @param kind - The event's kind
 * @param field - The field
 * @param key - The key's text
 * @param slot - The series its resource's row lands on, where the field is its resource's
 * @returns The name; `undefined` for a field that holds no such key, and for one no name is known for
 */
export function planConflictName(
    inspect: Pick<PlanCanvasInspect, "resource" | "resources">, kind: Pick<PlanEventKindValue, "child">, field: string, key: string, slot: string | undefined,
): string | undefined {
    if (slot !== undefined) return inspect.resource({ kind: slot, key })?.gutter.label;
    const child = getSomeorUndefined(kind.child);
    if (child === undefined || !textEqual(child.field, field)) return undefined;
    const [name, ...others] = new Set(inspect.resources(child.of)?.filter((row) => textEqual(resourceKeyOf(row.id) ?? "", key)).map((row) => row.gutter.label));
    return others.length > 0 ? undefined : name;
}

/** A resource as East prints it: what its read is kept under. */
const printRef = printFor(ScheduleResourceRefType);
const parseRef = parseFor(ScheduleResourceRefType);
/** Nothing read by key. */
const NOTHING_READ: ReadonlyMap<string, string> = new Map();
/** No entry rows read by key. */
const NO_ENTRY_ROWS: ReadonlyMap<string, readonly PlanRowValue[]> = new Map();
/** No resource named. */
const NONE_NAMED: readonly PlanResourceRef[] = [];

/**
 * The resources some events are on, each once, in their order: what a pane names. Its callers hold the array while the
 * events are the same, so their reads are not asked again.
 *
 * @param resources - Each event's resource, if it is on one
 * @returns The resources, each once
 */
export function resourcesNamed(resources: Iterable<PlanResourceRef | undefined>): readonly PlanResourceRef[] {
    const out = new Map<string, PlanResourceRef>();
    for (const ref of resources) if (ref !== undefined) out.set(printRef(ref), ref);
    return out.size === 0 ? NONE_NAMED : [...out.values()];
}

/**
 * The one resource a view names, held while it names the same one: its read is not asked again.
 *
 * @param ref - The resource, if any
 * @returns It, alone; none for none
 */
export function useNamedResource(ref: PlanResourceRef | undefined): readonly PlanResourceRef[] {
    const text = ref === undefined ? undefined : printRef(ref);
    return useMemo(() => {
        if (text === undefined) return NONE_NAMED;
        const read = parseRef(text);
        return read.success ? [read.value] : NONE_NAMED;
    }, [text]);
}

/**
 * The rows placed by each requested top-level entry of `data` (#1815): taken from the canvas when resident, else read
 * by key through `recordSliceRows` and derived once landed. Tracked, so a pane updates as soon as the read lands.
 *
 * @param inspect - What the canvas reads of its rows; `undefined` before it has any
 * @param entryKeys - The top-level entries' key texts, held stable while unchanged
 * @returns Each resolved entry's rows, keyed by its entry key text
 */
export function usePlanEntryRows(
    inspect: PlanCanvasInspect | undefined, entryKeys: readonly string[],
): ReadonlyMap<string, readonly PlanRowValue[]> {
    const readRows = inspect?.entryRows;
    const read = useCallback((): ReadonlyMap<string, readonly PlanRowValue[]> => {
        if (readRows === undefined || entryKeys.length === 0) return NO_ENTRY_ROWS;
        return readRows(entryKeys);
    }, [readRows, entryKeys]);
    const { result } = useTrackedEvaluation(read);
    const held = useRef(NO_ENTRY_ROWS);
    return useMemo(() => {
        if (!result.ok) {
            console.error("[Plan] an entry's rows could not be read by its key:", result.error);
            return held.current;
        }
        held.current = result.value;
        return result.value;
    }, [result]);
}

/**
 * The names of the resources a pane shows — see the module docs.
 *
 * @param inspect - What the canvas reads of its rows; `undefined` before it has any
 * @param wanted - The resources the pane names ({@link resourcesNamed}, {@link useNamedResource})
 * @param entryRows - Optional parent-entry rows read by key ({@link usePlanEntryRows}) so nested resources whose group
 *   entry is not loaded on the canvas still resolve by name (#1815)
 * @returns A resource's name: its landing row's on the canvas, else its derived entry row's, else its top-level row's
 *   once read by its key; until then its key, as its row draws it
 */
export function usePlanResourceNames(
    inspect: PlanCanvasInspect | undefined, wanted: readonly PlanResourceRef[],
    entryRows?: ReadonlyMap<string, readonly PlanRowValue[]>,
): PlanResourceNames {
    // The two reads a name is made of, each the same function while the rows it reads are: the names are read again, and
    // the function returned made again, as the rows move — never as the canvas's drafts, scale or derivations do.
    const resource = inspect?.resource;
    const resourceByKey = inspect?.resourceByKey;
    const resourceKey = inspect?.resourceKey;
    const byEntryResource = useMemo(() => {
        if (entryRows === undefined || entryRows.size === 0) return NOTHING_READ;
        const out = new Map<string, string>();
        for (const rows of entryRows.values()) {
            for (const row of rows) {
                if (row.id.type !== "entry") continue;
                const key = resourceKeyOf(row.id);
                if (key === undefined) continue;
                out.set(printRef({ kind: row.id.value.series, key }), row.gutter.label);
            }
        }
        return out;
    }, [entryRows]);
    // Each resource named that the canvas does not hold, read by its key — tracked, so a read in flight lands here.
    const read = useCallback((): ReadonlyMap<string, string> => {
        if (resource === undefined || resourceByKey === undefined || wanted.length === 0) return NOTHING_READ;
        const out = new Map<string, string>();
        for (const ref of wanted) {
            if (resource(ref) !== undefined) continue;
            const key = printRef(ref);
            if (byEntryResource.has(key)) continue;
            const name = getSomeorUndefined(resourceByKey(ref));
            if (name !== undefined && name.type === "some") out.set(key, name.value);
        }
        return out;
    }, [resource, resourceByKey, wanted, byEntryResource]);
    const { result } = useTrackedEvaluation(read);
    // The last names read stand while a read fails.
    const held = useRef(NOTHING_READ);
    const named = useMemo(() => {
        if (!result.ok) {
            console.error("[Plan] a resource could not be read by its key:", result.error);
            return held.current;
        }
        held.current = result.value;
        return result.value;
    }, [result]);
    return useCallback((ref: PlanResourceRef) => {
        const key = printRef(ref);
        return resource?.(ref)?.gutter.label ?? byEntryResource.get(key) ?? named.get(key) ?? resourceKey?.(ref) ?? ref.key;
    }, [resource, resourceKey, byEntryResource, named]);
}
