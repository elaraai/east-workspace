/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { memo, useMemo } from "react";
import { Box, useRecipe } from "@chakra-ui/react";
import { equivalentFor, type ValueTypeOf } from "@elaraai/east";
import { Note } from "@elaraai/east-ui/internal";
import { accentOf } from "../../style/accent.js";
import { getSomeorUndefined } from "../../utils";
import { EastChakraComponent } from "../../component";

const noteEqual = equivalentFor(Note.Types.Note);

/** East Note value type */
export type NoteValue = ValueTypeOf<typeof Note.Types.Note>;

export interface EastChakraNoteProps {
    value: NoteValue;
    storageKey?: string;
}

/**
 * Renders an East UI Note value as a block of prose: its variant's look, the
 * `note` recipe's (`theme/recipes/note.ts`), under what its author gives. Its
 * `body` is a UIComponentType child, dispatched through `EastChakraComponent`.
 *
 * An `accentColor` is the whole edge and a 6% wash of it, as a Banner says its
 * tone; a `borderColor` and a `background` given beside it win.
 */
export const EastChakraNote = memo(function EastChakraNote({ value, storageKey }: EastChakraNoteProps) {
    const recipe = useRecipe({ key: "note" });
    const computed = useMemo(() => {
        const style = getSomeorUndefined(value.style);

        const color = style ? getSomeorUndefined(style.color) : undefined;
        const background = style ? getSomeorUndefined(style.background) : undefined;
        const accent = accentOf(style ? getSomeorUndefined(style.accentColor) : undefined);
        const borderColor = style ? getSomeorUndefined(style.borderColor) : undefined;
        const emphasis = style ? getSomeorUndefined(style.emphasis)?.type : undefined;
        const width = style ? getSomeorUndefined(style.width) : undefined;
        const maxWidth = style ? getSomeorUndefined(style.maxWidth) : undefined;
        const opacity = style ? getSomeorUndefined(style.opacity) : undefined;
        const padding = style ? getSomeorUndefined(style.padding) : undefined;
        const margin = style ? getSomeorUndefined(style.margin) : undefined;

        return {
            color,
            background: background ?? accent?.wash,
            borderColor: borderColor ?? accent?.edge,
            emphasis,
            width,
            maxWidth,
            opacity,
            padding,
            margin,
        };
    }, [value]);

    return (
        <Box
            as="blockquote"
            role={value.variant.type === "callout" ? "note" : undefined}
            css={recipe({ kind: value.variant.type, emphasis: computed.emphasis })}
            {...(computed.borderColor !== undefined ? { borderColor: computed.borderColor, borderWidth: "1px" } : {})}
            {...(computed.background !== undefined ? { bg: computed.background } : {})}
            {...(computed.color !== undefined ? { color: computed.color } : {})}
            pt={computed.padding ? getSomeorUndefined(computed.padding.top) : undefined}
            pr={computed.padding ? getSomeorUndefined(computed.padding.right) : undefined}
            pb={computed.padding ? getSomeorUndefined(computed.padding.bottom) : undefined}
            pl={computed.padding ? getSomeorUndefined(computed.padding.left) : undefined}
            mt={computed.margin ? getSomeorUndefined(computed.margin.top) : undefined}
            mr={computed.margin ? getSomeorUndefined(computed.margin.right) : undefined}
            mb={computed.margin ? getSomeorUndefined(computed.margin.bottom) : undefined}
            ml={computed.margin ? getSomeorUndefined(computed.margin.left) : undefined}
            width={computed.width}
            maxWidth={computed.maxWidth}
            opacity={computed.opacity}
        >
            <EastChakraComponent
                value={value.body}
                storageKey={`${storageKey ?? ""}.body`}
            />
        </Box>
    );
}, (prev, next) => noteEqual(prev.value, next.value) && prev.storageKey === next.storageKey);
