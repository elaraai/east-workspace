/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import type { ReactNode } from "react";
import { Box, type BoxProps } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { IconName } from "@fortawesome/fontawesome-svg-core";
import { PinnedBar } from "@elaraai/east-ui-components/internal";
import { FOCUS_HOME_PROPS } from "../focus-home.js";
import { statusAttributes, type DrawnStatus } from "../status.js";

/**
 * The shared Plan/Calendar inspector heading, using the inspector's existing recipe slots; `children` sit under its row, in
 * its section (the Allocation's booking actions). Given `home`, it is its view's home: where the keyboard lands as the control it
 * was on goes with the view (`focus-home.ts`, #1398), as every builder's Details takes it. Given `writes` — its view takes
 * edits — its marks' row stands while it holds neither a status nor a chip, kept a chip tall by the recipe
 * (`data-writes`), so a draft's chip arriving with the view's first edit moves nothing under it (#1584). After it, in the
 * view's root, the compact bar that stands at the top of the pane's body while the heading has scrolled wholly out of it
 * — its kind's name and its title on one line (east-ui-components' `PinnedBar`, 8 Dec 2026) — so a long view's form still
 * says whose it is; none in a phone's drawer.
 */
export function ScheduleInspectorHead({ styles, kind, title, when, status, pending, writes = false, home = false, children }: {
    styles: Record<string, BoxProps["css"]>;
    kind: { name: string; icon: string }; title: string; when: ReactNode;
    status?: DrawnStatus | undefined;
    pending?: "pending" | "new" | undefined;
    writes?: boolean;
    home?: boolean;
    children?: ReactNode;
}) {
    return <><Box css={styles.head} {...(home ? FOCUS_HOME_PROPS : {})}>
        <Box css={styles.headRow}>
            <Box as="span" css={styles.kindTile} aria-hidden="true"><FontAwesomeIcon icon={["fas", kind.icon as IconName]} /></Box>
            <Box css={styles.headText}>
                <Box css={styles.eyebrow} data-inspector-kind="">{kind.name}</Box>
                <Box css={styles.name} data-inspector-title="">{title}</Box>
                <Box css={styles.when} data-inspector-when="">{when}</Box>
                {(status !== undefined || pending !== undefined || writes) && <Box css={styles.marks} data-inspector-marks="" data-writes={writes ? "" : undefined}>
                    {pending !== undefined && <Box as="span" css={styles.chip} data-state={pending}>{pending === "new" ? "New" : "Pending"}</Box>}
                    {status !== undefined && <Box as="span" css={styles.status} {...statusAttributes(status)} data-inspector-status="">{status.label}</Box>}
                </Box>}
            </Box>
        </Box>
        {children}
    </Box>
    <PinnedBar lead={kind.name} title={title} /></>;
}
