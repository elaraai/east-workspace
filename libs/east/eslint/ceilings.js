/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A file's ceiling, for a lint rule over code written before the rule: how
 * many of what the rule refuses the file holds, by its path from its package.
 *
 * At its ceiling a file passes. Over it, it fails, since something was added.
 * Under it, it fails too, until the ceiling is lowered to what the file holds
 * now: a ceiling only goes down, and one at none is removed. A file with no
 * ceiling holds none, so no file is added to a rule's ceilings.
 *
 * The rules that keep ceilings share these two: `east-any/ceiling`
 * (`./any-ceiling.js`) and east-ui-components' `east-ui/recipe-styles`.
 */

import path from "node:path";

/**
 * A file's ceiling, where it has one: by its path from the package, wherever lint was started from (the package, the
 * repository's root, an editor's folder).
 *
 * @param filename - The file's path, as lint gives it
 * @param ceilings - Each file's ceiling, by its path from the package
 * @returns Its ceiling, or `undefined` where it has none
 */
export function ceilingOf(filename, ceilings) {
    const file = filename.split(path.sep).join("/");
    const key = Object.keys(ceilings).find((at) => file === at || file.endsWith(`/${at}`));
    return key === undefined ? undefined : ceilings[key];
}

/**
 * What a file with a ceiling is told: nothing at its ceiling, that something was added over it, and to lower the
 * ceiling under it. A rule that keeps ceilings holds a message for each: `over`, `stale` and `cleared`.
 *
 * @param found - How many of what the rule refuses the file holds
 * @param ceiling - Its ceiling
 * @returns The message to report and its data, or `undefined` where it passes
 */
export function ceilingVerdict(found, ceiling) {
    if (found === ceiling) return undefined;
    if (found > ceiling) return { messageId: "over", data: { found: String(found), ceiling: String(ceiling), added: String(found - ceiling) } };
    return { messageId: found === 0 ? "cleared" : "stale", data: { found: String(found), ceiling: String(ceiling) } };
}
