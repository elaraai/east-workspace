/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Holds the runners the query specs run on to this checkout's own builds
 * (test-only). e3 runs the file `runnerFile` (`@elaraai/e3-core/test`) names,
 * which for east-node and east-py is the first in a `node_modules/.bin` or a
 * uv `.venv` above the repository's directory or the working directory, and
 * only then on PATH: another checkout's, above a worktree inside it, say.
 */

import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The checkout this module is in: the nearest directory above it holding `.git`, a worktree's own among them. */
function checkout(): string {
    for (let dir = dirname(fileURLToPath(import.meta.url)); ; dir = dirname(dir)) {
        if (existsSync(join(dir, '.git'))) return dir;
        if (dirname(dir) === dir) throw new Error(`no checkout holds ${fileURLToPath(import.meta.url)}`);
    }
}

/**
 * Asserts that the file e3 runs for `binary` is a build of this checkout: a
 * runner of another release need not speak this one's unit protocol, and a
 * spec that ran on one would report another build's answers as this tree's.
 *
 * @param binary - the runner's binary
 * @param file - the file e3 runs for it
 * @throws {Error} When the file's real path is outside this checkout, naming
 *   the file and the checkout.
 */
export function assertThisTreesRunner(binary: string, file: string): void {
    const real = realpathSync(file);
    const tree = checkout();
    const within = relative(tree, real);
    if (within !== '' && !within.startsWith('..') && !isAbsolute(within)) return;
    throw new Error(`e3 runs ${file}${real === file ? '' : `, which is ${real},`} for ${binary}: not a build of this checkout (${tree}). ` +
        `Build ${binary} here, and run from a directory with no other above it, in a node_modules/.bin or a .venv.`);
}
