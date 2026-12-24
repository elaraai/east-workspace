/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
/** The shared disclosure and persisted fold state for scheduling builders. */
import { useCallback, type ReactNode } from "react";
import { Box, chakra } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronDown, faChevronRight } from "@fortawesome/free-solid-svg-icons";
import { usePersistedState } from "@elaraai/east-ui-components";
import { keptRead } from "@elaraai/east-ui-components/internal";

/**
 * The keys a viewer opened or folded, kept under a name of the surface's: a band's fold, an open lane, a folded heading.
 * It follows the surface through layouts, resizes and remounts. Its functions are the same while the store is, so a row
 * that draws one draws again only as its own changes (#1398, CL9).
 *
 * @param surface - The builder's surface, which its keys are kept under
 * @param name - What the keys are of
 * @returns The keys, what puts one in or takes it out, and what takes one out where it is in
 */
export function useKeptKeys(surface: string, name: string): { keys: readonly string[]; toggle: (key: string) => void; drop: (key: string) => void } {
    const { state: keys, setState } = usePersistedState<string[]>(`${surface}.${name}`, [], keptRead.array(keptRead.string));
    const toggle = useCallback((key: string) => setState(current => current.includes(key) ? current.filter(kept => kept !== key) : [...current, key]), [setState]);
    const drop = useCallback((key: string) => setState(current => current.includes(key) ? current.filter(kept => kept !== key) : current), [setState]);
    return { keys, toggle, drop };
}

/** A builder's groups' folds: the folded ones' keys, and what folds one or opens it. */
export function useGroupCollapse(surface: string) {
    // `open` opens a group to show a row of it, as a Go to shows one: an open group stays as it is.
    const { keys: collapsed, toggle, drop: open } = useKeptKeys(surface, "collapsed-groups");
    return { collapsed, toggle, open };
}

/**
 * Native button semantics keep Enter/Space and focus identical in both builders. `measure` is handed the band's element
 * as it mounts: what a virtual list measures its bands' estimate from (#1398, CL8).
 */
export function GroupHeading({ scope, group, styles, collapsed, toggle, measure, children }: {
    scope: "calendar" | "roster" | "allocation"; group: { key: string; label: string }; styles: Record<string, Record<string, unknown>>;
    collapsed: boolean; toggle: (group: string) => void; measure?: ((el: HTMLElement | null) => void) | undefined; children?: ReactNode;
}) {
    return <chakra.button ref={measure} type="button" css={styles.group} data-schedule-group={group.key}
        data-roster-group={scope === "roster" ? group.key : undefined} data-calendar-group={scope === "calendar" ? group.key : undefined}
        data-allocation-band={scope === "allocation" ? group.key : undefined}
        aria-expanded={!collapsed} onClick={() => toggle(group.key)}>
        <Box as="span" css={styles.groupContent} data-schedule-group-content="">
            <FontAwesomeIcon icon={collapsed ? faChevronRight : faChevronDown} /><Box as="span" css={styles.groupLabel} data-schedule-group-label="">{group.label}</Box>{children}
        </Box>
    </chakra.button>;
}
