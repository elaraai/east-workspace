/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The tag that says which source a row came from (east-workspace#2079): drawn
 * by every builder on each row a load writes, and on no other. A row the app's
 * own rule locks is not a loaded row, and has none.
 *
 * It is the source's own name, or the label or the icon the page binds the
 * record with (`Record.bind(record, { sources })`). It is drawn trimmed to the
 * room its row has, so hovering it says why the row takes no edit, which names
 * the source whole. Its look and its sizes are the `sourceTag` recipe's: each
 * has a fill of its own, `bare` too, so on an item Colour by fills it keeps its
 * own ink (`data-item-ground`).
 *
 * @packageDocumentation
 */

import { memo } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { type IconName, type IconPrefix } from "@fortawesome/fontawesome-svg-core";
import { useSlotClass, useSlotStyles } from "@elaraai/east-ui-components/internal";
import { defaultRecordRuntime } from "../platform/record-runtime.js";
import { useRecordLocks, type RowOrigin } from "./lock.js";

/** What a builder gives a row's tag. */
export interface SourceTagProps {
    /** Where the row came from (`lock.ts`, `rowOrigin`); none, for a row no load wrote. */
    readonly origin: RowOrigin | undefined;
    /** Why the row takes no edit, in the builder's words: what hovering the tag says. */
    readonly says: string | undefined;
    /** Its size: a grid's `row`, an `item` of a canvas or a calendar, or `bare`, on a line with no room for an edge. */
    readonly size?: "row" | "item" | "bare" | undefined;
}

/**
 * A row's tag; nothing, for a row no load wrote.
 *
 * @param props - {@link SourceTagProps}
 * @returns The tag
 */
export const SourceTag = memo(function SourceTag({ origin, says, size = "row" }: SourceTagProps) {
    return origin === undefined ? null : <Tag origin={origin} says={says} size={size} />;
});

/** The tag of a row a load wrote. A component of its own, so no other row subscribes to its record. */
function Tag({ origin: { record, source }, says, size }: { origin: RowOrigin; says: string | undefined; size: "row" | "item" | "bare" }) {
    // A page's output written again may bind the record with other tags.
    useRecordLocks([record]);
    const styles = useSlotStyles("sourceTag", { size });
    const slot = useSlotClass();
    const tag = defaultRecordRuntime.sourceTagOf(record, source);
    return tag?.type === "icon" ? (
        <span className={slot(styles["root"])} data-slot="sourceTag" data-item-ground="" data-source={source} data-icon="" role="img" aria-label={source} title={says}>
            <FontAwesomeIcon icon={[tag.value.prefix as IconPrefix, tag.value.name as IconName]} aria-hidden />
        </span>
    ) : (
        <span className={slot(styles["root"])} data-slot="sourceTag" data-item-ground="" data-source={source} title={says}>{tag?.value ?? source}</span>
    );
}
