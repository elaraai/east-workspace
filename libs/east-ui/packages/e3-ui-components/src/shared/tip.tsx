/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The tooltip that names an icon-only or colour-only button, as the builder's
 * history bar's does.
 *
 * @packageDocumentation
 */

import type { ReactElement } from "react";
import { Portal, Tooltip } from "@chakra-ui/react";

/**
 * A tooltip naming what it wraps — an icon-only button.
 *
 * @param props - What it says, and the button
 * @returns The button, with its tooltip
 */
export function Tip({ tip, children }: { tip: string; children: ReactElement }) {
    return (
        <Tooltip.Root openDelay={250}>
            <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
            <Portal><Tooltip.Positioner><Tooltip.Content>{tip}</Tooltip.Content></Tooltip.Positioner></Portal>
        </Tooltip.Root>
    );
}
