/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What the narrowing shows (#1336, #1339, #1372): the board reads each source
 * of its `Slice.bindRecords` itself — the lanes, the resources and the
 * requests, each under the slot the app names it by (the booking kind's
 * `resource.of`, its `allocations.of` and its `request.of`) — through the shared source
 * visibility, and a source with nothing chosen and no page scope (#1621)
 * reads no page and hides nothing. Fits, checks and totals never see it.
 *
 * @packageDocumentation
 */

import { Box, Button } from "@chakra-ui/react";
import { SortedMap, StringType, StructType, compareFor, printFor, type ValueTypeOf } from "@elaraai/east";
import { RecordSliceWhereType, type RecordSliceBindType } from "@elaraai/east-ui/internal";
import { EmptyStateView } from "@elaraai/east-ui-components";
import { sourcePart, useSourceVisibility, type KeyVisibility } from "../shared/schedule/visibility.js";
import type { AllocationStyles, AllocationValue } from "./model.js";
import { one } from "./nouns.js";

/** No choice of a source's: what a source the slice does not have narrows by. */
const NO_CHOICES: ValueTypeOf<typeof RecordSliceWhereType> = new SortedMap([], compareFor(StringType));
const printNarrowing = printFor(StructType({ bookings: StringType, lanes: RecordSliceWhereType, resources: RecordSliceWhereType, requests: RecordSliceWhereType }));

/** A narrowed source's role: what its rows are on the board. */
export type NarrowedSource = "lanes" | "resources" | "requests";

/** The noun a source's rows are. */
const NOUN = { lanes: "lane", resources: "resource", requests: "request" } as const;

/**
 * The slot the slice names a source by, each the booking kind's own: the lanes'
 * `resource.of`, the resources' `allocations.of` and the requests' `request.of` —
 * `requests` where the app declares them bare.
 *
 * @param value - The payload
 * @param source - The source's role
 * @returns Its name in the slice
 */
export function narrowingSlot(value: AllocationValue, source: NarrowedSource): string {
    return source === "lanes" ? value.booking.lanes : source === "resources" ? value.booking.allocations : value.source;
}

/**
 * A source's part of the board's narrowing, if the slice has one.
 *
 * @param value - The payload
 * @param source - The source's role
 * @returns Its record Slice's controls
 */
export function narrowingPart(value: AllocationValue, source: NarrowedSource): ValueTypeOf<RecordSliceBindType> | undefined {
    return sourcePart(value.slice.type === "some" ? value.slice.value : undefined, narrowingSlot(value, source));
}

/**
 * The board's narrowing, as text (#1398): the bookings' own choices, apart from
 * the day the board writes into their range, and the lanes', the resources'
 * and the requests' — what a view keeps its place across.
 *
 * @param value - The payload
 * @param bookingChoices - The bookings' own source's choices, printed (`bookingChoicesOf`)
 * @returns The narrowing, printed
 */
export function narrowingText(value: AllocationValue, bookingChoices: string): string {
    const where = (source: NarrowedSource) => narrowingPart(value, source)?.read().where ?? NO_CHOICES;
    return printNarrowing({ bookings: bookingChoices, lanes: where("lanes"), resources: where("resources"), requests: where("requests") });
}

/**
 * Which of a source's rows show: its narrowed keys while a choice or its
 * page's scope narrows it, every row — and no read — while neither does.
 *
 * @param value - The payload
 * @param source - The source's role
 * @param rows - Every row of it, in order
 * @returns The keys to show, and the narrowing's state
 */
export function useNarrowed(value: AllocationValue, source: NarrowedSource, rows: readonly { key: string }[]): KeyVisibility {
    const noun = value.labels[NOUN[source]];
    return useSourceVisibility(value.slice.type === "some" ? value.slice.value : undefined, narrowingSlot(value, source), value.narrowed[source], rows,
        { changed: `${noun.one} results changed; retry the narrowing.`, failed: `Could not load ${one(noun)} results` });
}

/**
 * What the board's empty state stands under (#1398, CL13): each source a choice of the viewer's narrows, and the
 * narrowing's Clear all. A page's scope (#1621) is no choice — a board its scope leaves empty is no narrowing's empty
 * state, as a board with no rows is not, and Clear filters could not bring a row back — so a board holds one only while
 * a choice narrows a source.
 */
export interface AllocationNarrowed {
    /** Whether a choice of the viewer's narrows the lanes, the resources, the requests. */
    readonly lanes: boolean;
    readonly resources: boolean;
    readonly requests: boolean;
    /** Clears every choice of the narrowing's, the page's scope kept. */
    readonly clear: () => void;
}

/**
 * The board's narrowing, as its empty state stands under it (see {@link AllocationNarrowed}).
 *
 * @param value - The payload
 * @param chosen - Whether a choice of the viewer's narrows each source (its visibility's `chosen`)
 * @returns The narrowing; `undefined` while no choice narrows a source
 */
export function allocationNarrowed(value: AllocationValue, chosen: Readonly<Record<NarrowedSource, boolean>>): AllocationNarrowed | undefined {
    const { lanes, resources, requests } = chosen;
    if (value.slice.type !== "some" || !(lanes || resources || requests)) return undefined;
    return { lanes, resources, requests, clear: value.slice.value.slice.clearAll };
}

/**
 * The narrowing left nothing to show: the shared empty state, and Clear filters.
 *
 * @param props - The recipe's styles, and the narrowing's Clear all
 * @returns The empty state
 */
export function NarrowedEmpty({ styles, clear }: { styles: AllocationStyles; clear: () => void }) {
    return <Box css={styles.narrowedEmpty} data-allocation-narrowed-empty="">
        <EmptyStateView size="sm" icon={{ prefix: "fas", name: "filter" }} title="No rows match the filters"
            description="Change or clear the filters to see more rows."
            actions={<Button size="xs" variant="outline" onClick={clear}>Clear filters</Button>} />
    </Box>;
}
