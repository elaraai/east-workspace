/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

// What `east-ui/recipe-styles` reads: each line a case, the ones it refuses first.

import type { ComponentPropsWithoutRef } from "react";
import { Box, Button, HStack, chakra, type BoxProps } from "@chakra-ui/react";

const styles: Record<string, Record<string, unknown>> = { row: {}, cell: {} };
const pad = { padding: "4px" };

/** A component of this code's own, over a Chakra element: `caret` is its own prop, though CSS has a `caret` too. */
function NewButton({ caret = false, ...rest }: ComponentPropsWithoutRef<typeof chakra.button> & { readonly caret?: boolean | undefined }) {
    return <chakra.button type="button" css={styles.row} data-caret={caret ? "" : undefined} {...rest} />;
}

/** A wrapper that passes its caller's props through to a Chakra element. */
function Card(props: BoxProps) {
    return <Box css={styles.row} {...props} />;
}

/** A component of this code's own, whose `color` is no style. */
function Dot({ color }: { color: string }) {
    return <span data-color={color} />;
}

export function Styles({ on, n }: { on: boolean; n: number }) {
    return (
        <>
            <Box gap="2" />
            <Box fontSize="12px" color="fg.muted" />
            <Box _hover={{ color: "fg" }} />
            <HStack alignItems="center" />
            <chakra.button type="button" padding="0" />
            <Card marginTop="2" />
            <Box {...pad} />
            <Box css={{ display: "flex" }} />
            <Box css={[styles.row, { color: "fg" }]} />
            <Box css={on ? styles.row : { opacity: 0.5 }} />
            <Box css={styles.row} />
            <Box css={[styles.row, on && styles.cell]} />
            <Box css={{}} />
            <Button size="xs" variant="outline" colorPalette="brand" />
            <NewButton caret />
            <Card css={styles.cell} data-card="" />
            <Dot color="red" />
            <Box style={{ left: `${n}px` }} />
            <Box as="span" role="note" aria-hidden />
            <svg width={n} />
        </>
    );
}
