/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The names a schedule builder's conflict cards give the rows its events are
 * on: `West DC`, as its views write it, never the key `W02` its record holds,
 * which tells a person nothing to choose by. Which of a kind's fields hold a
 * key is the kind's to say, and the row's name is its builder's; what of a
 * conflict's value is a key, and of which kind, is said here once for them
 * all (the cards' own words, east-ui-components' `conflict-view.ts`). A booking's
 * request, the ends of a Plan's link, and a row of the Plan that is not loaded
 * stay their keys.
 *
 * @packageDocumentation
 */
import { StringType, VariantType, equalFor, printFor, some, toEastTypeValue, variant, type EastType, type ValueTypeOf } from "@elaraai/east";
import type { HistoryBarProps } from "@elaraai/east-ui-components";
import type { ScheduleKindType } from "@elaraai/e3-ui/internal";
import type { ScheduleEditing, ScheduleEntryRef } from "./editing-types.js";
import { kindKeys } from "./kind-keys.js";

const textEqual = equalFor(StringType);

/** What of a builder's kind says which rows its events' fields name. */
type NamedKind = Pick<ValueTypeOf<typeof ScheduleKindType>, "key" | "schedule" | "takes" | "seriesKey">;

/**
 * A conflict's value in a schedule builder's words: the key of one of its rows by that row's name — held by a field, by
 * an option or a case of one, or as a key of its map (a booking's split across kilns).
 *
 * @typeParam K - The builder's kind
 * @param editing - The shared editing, whose sessions say which kinds a conflict's record holds, and whose reads say which
 *   of them its row is of: of two kinds over one record, the other may have a row of that key too, by another name
 * @param kinds - The builder's kinds
 * @param nameOf - The name of the row that a kind's field holds the key of, by the key's text, and, for the field of an
 *   event's resource, by the slot of the kind of resource it is: two kinds may each have a row of that key. `undefined`
 *   for a field that holds no row's key, and for a row the builder does not hold, which the card then names by its key
 * @returns The cards' words for a value (`conflictValue`)
 */
export function scheduleConflictValue<K extends NamedKind>(
    { history, sessions, read, heldEvent }: Pick<ScheduleEditing, "history" | "sessions" | "read" | "heldEvent">, kinds: readonly K[],
    nameOf: (kind: K, field: string, key: string, slot: string | undefined) => string | undefined,
): NonNullable<HistoryBarProps<ScheduleEntryRef>["conflictValue"]> {
    /** The kinds over a record that hold a row: as its drafts leave it, else, where they removed it, as the record held it. */
    const holding = (source: string, entry: string): readonly K[] => {
        const over = kinds.filter(({ key }) => sessions.some((one) => textEqual(one.key, source) && textEqual(one.kind, key)));
        const by = (reads: typeof read) => over.filter(({ key }) => {
            // A read that fails holds no row: the card then says the key.
            try { return reads(key, entry) !== undefined; } catch { return false; }
        });
        const now = by(read);
        return now.length > 0 ? now : by(heldEvent);
    };
    return (issue, at, value, type) => {
        // A field of the row itself, past the cases of its draft's own and an option's: what a map holds under a key is no key.
        const [step, ...deeper] = at.filter(({ kind }) => kind !== "variant");
        if (step?.kind !== "field" || deeper.length > 0) return undefined;
        const cases = at.flatMap((one) => (one.kind === "variant" ? [one.tag] : []));
        let [held, of]: [unknown, EastType | undefined] = [value, type];
        while (of?.type === "Variant") {
            const choice = held as variant<string, unknown>;
            cases.push(choice.type);
            [held, of] = [choice.value, (of.cases as Record<string, EastType>)[choice.type]];
        }
        // (A map is asked of a key at a time.)
        if (of === undefined || of.type === "Null" || of.type === "Dict") return undefined;
        const source = history.sourceOf(issue), key = kindKeys(toEastTypeValue(of)).textOf(held), texts = textsIn(cases, of, held);
        for (const kind of source === undefined ? [] : holding(source, issue.entry)) {
            const name = nameOf(kind, step.name, key, slotOf(kind, step.name, key, texts));
            if (name !== undefined) return name;
        }
        return undefined;
    };
}

/** A key as East prints it, by itself and then inside each case that holds it, from the innermost: `"c1"`, `.crew "c1"`, `.some .crew "c1"`. */
function textsIn(cases: readonly string[], of: EastType, key: unknown): readonly string[] {
    let [type, held] = [of, key];
    return [printFor(type)(held as never), ...[...cases].reverse().map((tag) => {
        [type, held] = [VariantType({ [tag]: type }), variant(tag, held)];
        return printFor(type)(held as never);
    })];
}

/** Which of the kinds of resource a kind takes a key of its resource's field is of, by what the kind itself writes there for a resource of each. */
function slotOf({ schedule: { resource }, takes, seriesKey }: NamedKind, field: string, key: string, texts: readonly string[]): string | undefined {
    if (resource.type !== "some" || !textEqual(resource.value, field)) return undefined;
    return takes.find((slot) => {
        const written = seriesKey(some({ kind: slot, key }));
        return written.type === "some" && texts.some((text) => textEqual(text, written.value));
    });
}
