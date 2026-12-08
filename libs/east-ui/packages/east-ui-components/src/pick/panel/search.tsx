/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The Pick panel's search band and its empty line, one part for every list that
 * is a Pick panel's (east-workspace#1844, A6-7): the Pick panel itself — a
 * Plan's Series tab — and the Record's Columns pane, which lists its columns as
 * the Pick panel lists a Plan's series. Each host words them in its own
 * vocabulary; the `pickPanel` recipe holds their look.
 *
 * The box narrows the list, never what it lists shows: its text is the host's
 * own state, and a query surviving a reload would hide most of the list on
 * arrival, so nothing keeps it. Its × clears it, and so does Esc while it holds
 * a query — a key it takes then, so it goes no further (#1398), and says so
 * (`data-escape-layer`, as a tags box holding typed text does): a pane laid
 * over its builder, which hears an Esc before anything in it, leaves that one
 * to the box. With nothing to clear, Esc goes on as it came, and the pane
 * closes on it.
 *
 * @packageDocumentation
 */

import { type KeyboardEvent, type ReactNode } from "react";
import { Box, chakra } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faMagnifyingGlass, faXmark } from "@fortawesome/free-solid-svg-icons";
import { useSlotStyles } from "../../theme/slot-styles.js";
import { composingKey, takeKey } from "../../editing/shortcuts.js";

/** The surface a Pick list is on: standalone, read against its own border; or in a pane or an editor, inset 14px as its head is. */
export type PickSurface = "framed" | "editor";

/** Props of {@link PickSearch}. */
export interface PickSearchProps {
    /** What the box holds. */
    readonly query: string;
    /** Told what the box holds as it is typed — and `""` as its × or Esc clears it. */
    readonly onQuery: (query: string) => void;
    /** The box's words, its placeholder and its name, in its host's vocabulary: `Search columns`. */
    readonly label: string;
    /** The surface the band is on. */
    readonly surface: PickSurface;
}

/**
 * Renders a Pick list's search band: the box in its pill, its magnifier, and
 * its × while it holds a query — see the module docs.
 *
 * @param props - What the box holds, what it tells, its words and its surface ({@link PickSearchProps})
 * @returns The band, at the list's head
 */
export function PickSearch({ query, onQuery, label, surface }: PickSearchProps) {
    const frame = useSlotStyles("sliceFrame");
    const styles = useSlotStyles("pickPanel", { surface });
    const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key !== "Escape" || query === "" || composingKey(e)) return;
        takeKey(e);
        onQuery("");
    };
    return (
        <Box css={styles.search} data-slot="pickSearch">
            <Box as="span" css={[frame.searchPill, styles.searchPill]}>
                <FontAwesomeIcon icon={faMagnifyingGlass} />
                <chakra.input css={styles.searchInput} value={query} placeholder={label} aria-label={label}
                    data-escape-layer={query !== "" ? "" : undefined}
                    onChange={(e) => onQuery(e.currentTarget.value)} onKeyDown={onKeyDown} />
                {query.trim() !== "" && (
                    <chakra.button type="button" css={frame.searchClear} aria-label="Clear search" onClick={() => onQuery("")}>
                        <FontAwesomeIcon icon={faXmark} />
                    </chakra.button>
                )}
            </Box>
        </Box>
    );
}

/**
 * Renders a Pick list's empty line: what a search that matches nothing says, in
 * its host's words — `No columns match "cyann"` — where an empty list under a
 * filled box would read as a broken panel.
 *
 * @param props - Its words, and the surface it is on
 * @returns The line
 */
export function PickEmpty({ children, surface }: { readonly children: ReactNode; readonly surface: PickSurface }) {
    const styles = useSlotStyles("pickPanel", { surface });
    return <Box css={styles.empty} data-slot="pickEmpty">{children}</Box>;
}
