/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Which fields of a record's rows are one value together, from what its kinds
 * say of their fields — every builder's, by this one rule. Changed by two
 * people, such a value is one conflict, and a choice takes one person's whole
 * (the session's `ranges` and `together`).
 *
 * - **When and where:** an event's start and end, with its lane, press, bay or
 *   shift, and how much of it is in each of its days; an item's x and y; a
 *   state's lane and its order in it; a link's two ends.
 * - **How much, how it is split, and when each part lands.**
 *
 * Values that share a field are one: a delivery's amount in each of its days
 * is of its dates and of its quantity. So are those of the kinds over one
 * record. Every other field is a value of its own.
 *
 * @packageDocumentation
 */
import { StringType, equalFor, fromEastTypeValue, type EastType, type ValueTypeOf, type option } from "@elaraai/east";
import type { EditSession } from "@elaraai/east-ui-components";
import type { PlanEventKindType, ScheduleKindType } from "@elaraai/e3-ui/internal";

/** What a kind of a record's rows says of their fields, by name. */
export interface FieldRoles {
    /** Its fields that are one value, a list for each value. */
    readonly together?: readonly (readonly string[])[] | undefined;
    /** When: the fields of its start and its end, one for an instant, both in one of those lists. */
    readonly times?: { readonly start: string; readonly end: string } | undefined;
    /** How much. */
    readonly quantity?: string | undefined;
}

type EventKind = Pick<ValueTypeOf<typeof ScheduleKindType>, "schedule" | "editing"> & Partial<Pick<ValueTypeOf<typeof PlanEventKindType>, "roles" | "child">>;

type WholeValues = Pick<EditSession<unknown>, "ranges" | "together">;

const textEqual = equalFor(StringType);
const holds = (names: readonly string[], name: string): boolean => names.some((other) => textEqual(other, name));
const named = (field: option<string> | undefined): readonly string[] => (field?.type === "some" ? [field.value] : []);

/**
 * An event kind's fields, as its roles name them. Its place is what the kind
 * says a move writes with its times (a duty's shift and group); for one that
 * says nothing, the row it is drawn on.
 *
 * @param kind - The kind
 * @returns What it says of them
 */
export function eventRoles({ schedule, editing, roles, child }: EventKind): FieldRoles {
    const { start, end, resource, withTimes, quantity, parts } = schedule;
    const row = fromEastTypeValue(editing.entryType) as EastType, rows = row.type === "Variant" ? Object.values(row.cases as Record<string, EastType>) : [row];
    const daily = parts.filter((name) => rows.some((one) => {
        const split = one.type === "Struct" ? one.fields[name] as EastType | undefined : undefined;
        return split?.type === "Dict" && (split.key as EastType).type === "DateTime";
    }));
    const drawn = [...named(resource), ...(child?.type === "some" ? [child.value.field] : []), ...named(roles?.lane)];
    const placed = [start, end, ...(withTimes.length > 0 ? withTimes : drawn), ...daily];
    return { together: [placed, [...named(quantity), ...parts]], times: { start, end }, quantity: named(quantity)[0] };
}

/**
 * The values of several fields a record's rows hold (see the module docs).
 *
 * @param kinds - What each kind over the record says of its fields
 * @param quantityLabel - The builder's own word for a quantity
 * @returns The values
 */
export function wholeValuesOf(kinds: readonly FieldRoles[], quantityLabel?: string): WholeValues {
    let values: readonly (readonly string[])[] = [];
    for (const fields of kinds.flatMap(({ together }) => together ?? [])) {
        const shares = values.filter((value) => value.some((name) => holds(fields, name)));
        values = [...values.filter((value) => !shares.includes(value)), [...new Set([...shares.flat(), ...fields])]];
    }
    // A kind that runs from a start to an end says a value's dates before one of instants does.
    const dates = kinds.flatMap(({ times }) => times ?? []).sort((a, b) => Number(textEqual(a.start, a.end)) - Number(textEqual(b.start, b.end)));
    const ranges: WholeValues["ranges"][number][] = [], together: WholeValues["together"][number][] = [];
    for (const value of values) {
        const [lead, ...others] = value;
        const range = dates.find(({ start }) => holds(value, start));
        if (range !== undefined) ranges.push({ ...range, with: value.filter((name) => !holds([range.start, range.end], name)) });
        else if (lead !== undefined && others.length > 0) {
            together.push({ lead, with: others, label: kinds.some(({ quantity }) => quantity !== undefined && textEqual(quantity, lead)) ? quantityLabel : undefined });
        }
    }
    return { ranges, together };
}
