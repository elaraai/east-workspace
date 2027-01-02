/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What a popover says of its own write once it has waited long for an answer — Publish, New page, Delete. The page goes on
 * asking by itself, so nothing is offered to press. In a library, whose notice can say what refuses the write afterwards,
 * a popover that names something or confirms a delete may then be left. Publish can't be: it stays until it is answered.
 *
 * @packageDocumentation
 */

import { createContext, useContext } from "react";
import { Box } from "@chakra-ui/react";
import { useLate, useSlotStyles } from "@elaraai/east-ui-components/internal";

/** Props of {@link NoAnswerYet}. */
export interface NoAnswerYetProps {
    /** Whether the write is out. */
    readonly waiting: boolean;
    /** Its words, from its host's message table. */
    readonly text: string;
}

/**
 * The line, in the edit popover's hint that warns.
 *
 * @param props - Whether the write is out, and the words
 * @returns The line; nothing while the write is not out, or not for long
 */
export function NoAnswerYet({ waiting, text }: NoAnswerYetProps) {
    const edit = useSlotStyles("sliceEdit");
    const late = useLate(waiting);
    return late ? <Box as="span" role="status" css={edit.hintWarn} data-no-answer="">{text}</Box> : null;
}

/** How a library lets a popover go whose write is out. */
export interface Leave {
    /** What its Cancel reads then, which takes nothing back. */
    readonly close: string;
    /** Says what refused a write whose popover is gone: the library's notice. */
    readonly refusedLate: (why: string) => void;
}

/** What a library gives the popovers in it. */
export const LeaveContext = createContext<Leave | undefined>(undefined);

/**
 * How a popover is left while its write is out: once {@link NoAnswerYet} shows, where a refusal can still be said.
 *
 * @param waiting - Whether the write is out
 * @returns What its Cancel reads, while it may be left, and what says a refusal that comes once it is gone
 */
export function useLeave(waiting: boolean): { readonly [K in keyof Leave]: Leave[K] | undefined } {
    const leave = useContext(LeaveContext), late = useLate(waiting);
    return { close: late ? leave?.close : undefined, refusedLate: leave?.refusedLate };
}
