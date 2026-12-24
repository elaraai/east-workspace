/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a panel's read says of itself, once, over the first row in view however
 * far the panel is scrolled (#1398): why it could not be read, with Retry
 * (CL11), or that nothing is in it, and how to add the first (CL13).
 *
 * @packageDocumentation
 */

import type { CSSProperties, RefObject } from "react";
import { Box } from "@chakra-ui/react";
import { faInbox } from "@fortawesome/free-solid-svg-icons";
import { LoadingEmptyLine, LoadingFailedLine } from "@elaraai/east-ui-components/internal";
import { useScrollTop } from "../shared/links/scroll.js";
import type { PanelsBoard } from "./panels-board.js";
import { ROW_H } from "./timeline-layout.js";

/** Props of {@link ReadLine}. */
export interface ReadLineProps {
    readonly board: PanelsBoard;
    /** What the panel scrolls in. */
    readonly pane: RefObject<HTMLElement | null>;
    /** Whether the panel runs across: the line then starts where its bins do. */
    readonly across: boolean;
    /** What it says where the read landed with nothing in it; `undefined` where there is something, or it is not for this panel to say. */
    readonly empty?: { readonly message: string; readonly hint: string | undefined } | undefined;
}

/** The line (see the module docs); nothing where the read has nothing to say. */
export function ReadLine({ board: { styles, read }, pane, across, empty }: ReadLineProps) {
    const failed = read.state === "failed", says = failed || empty !== undefined;
    // The first row whole in view: a row is as tall as any other while nothing is in them.
    const row = Math.ceil(useScrollTop(pane, says) / ROW_H);
    if (!says) return null;
    return <Box css={styles.readLine} style={{ "--band-row": row } as CSSProperties} data-across={across ? "" : undefined} data-allocation-read-line={failed ? "failed" : "empty"}>
        {failed ? <LoadingFailedLine message={read.message} retry={{ onRetry: read.retry }} /> : <LoadingEmptyLine icon={faInbox} message={empty!.message} hint={empty!.hint} />}
    </Box>;
}
