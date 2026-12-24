/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A platform that reads the records a spec gives it, whole, and refuses
 * everything else ({@link refusingPlatform}): what a board's payload is
 * evaluated against here, where its lanes, its resources and its requests are
 * read from their records as it is built. A write, a page or a call runs in
 * e3-ui-components, on e3 itself.
 *
 * @packageDocumentation
 */

import type { PlatformFunction } from "@elaraai/east/internal";
import type { TreePath } from "@elaraai/e3-types";
import { refusingPlatform } from "../refusing-platform.js";

/** What a bind's platform function makes: from its types, a function of its arguments to the handle. */
type Bind = (...types: unknown[]) => (...args: unknown[]) => Record<string, unknown>;

/** The bindings that read a record whole: how each names it, from its first argument. */
const READS: Readonly<Record<string, (first: unknown) => string>> = {
    record_bind: (name) => name as string,
    record_bind_tagged: (name) => name as string,
    data_bind: (path) => (path as TreePath).at(-1)!.value,
};

/**
 * A platform whose bound records hold the rows given.
 *
 * @param rows - Each record's rows, by its name
 * @returns The platform; a record not given refuses to be read, as every other binding does
 */
export function readingPlatform(rows: Readonly<Record<string, unknown>>): PlatformFunction[] {
    return refusingPlatform.map((platform) => {
        const nameOf = READS[platform.name];
        if (nameOf === undefined) return platform;
        const bind = platform.fn as Bind;
        return {
            ...platform,
            fn: (...types: unknown[]) => (...args: unknown[]) => {
                const handle = bind(...types)(...args), name = nameOf(args[0]);
                return Object.hasOwn(rows, name) ? { ...handle, read: () => rows[name] } : handle;
            },
        };
    });
}
