/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE.md for details.
 */

/**
 * Where the native east-c binary is, for this package's launcher
 * (`east-c.mjs`) and for a program that starts it directly, as e3 does: the
 * launcher is a Node process, and takes some 20 ms to start the binary.
 *
 * The binary is in the platform package (`@elaraai/east-c-cli-<target>`), an
 * optionalDependency of this one gated on the machine's system and processor;
 * in a checkout of the source, which installs no platform package, it is the
 * build's.
 */

import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The machines a binary is built for: `process.platform`-`process.arch`. */
const TARGETS = ['linux-x64', 'linux-arm64', 'darwin-arm64', 'darwin-x64', 'win32-x64'];

/** This machine's. Windows on ARM runs an x64 program as it is, and takes that one. */
export const EAST_C_TARGET = process.platform === 'win32' && process.arch === 'arm64' ? 'win32-x64' : `${process.platform}-${process.arch}`;

/**
 * The path of this machine's east-c binary.
 *
 * @returns {string} The binary's path
 * @throws {Error} When there is none: no binary is built for this machine, its
 *   platform package is not installed, or this checkout has not built one. The
 *   message says which, and what to do.
 */
export function eastCBinary() {
    if (!TARGETS.includes(EAST_C_TARGET)) {
        throw new Error(`there is no east-c for ${EAST_C_TARGET}: it is built for ${TARGETS.join(', ')}`);
    }
    const pkg = `@elaraai/east-c-cli-${EAST_C_TARGET}`;
    const file = process.platform === 'win32' ? 'east-c.exe' : 'east-c';
    let version = '';
    let checkout = false;
    try {
        // In a bundle, which has no place of its own, all of this throws
        const require = createRequire(import.meta.url);
        version = `@${require('../package.json').version}`;
        const built = fileURLToPath(new URL(`../../../build/packages/east-c-cli/${file}`, import.meta.url));
        if (existsSync(built)) return built;
        // The sources, which no published package holds
        checkout = existsSync(new URL('../CMakeLists.txt', import.meta.url));
        // The manifest is always resolvable; the binary beside it is not
        return join(dirname(require.resolve(`${pkg}/package.json`)), file);
    } catch {
        if (checkout) throw new Error('this checkout has not built east-c: make -C libs/east-c build');
        throw new Error(
            `east-c's package for this machine, ${pkg}, is not installed: npm install ${pkg}${version} ` +
            '(with -g where e3 or east-c is installed so). If it goes missing again, remove node_modules and the lock ' +
            "file and install again: npm can leave a machine's packages out of a lock file another machine wrote",
        );
    }
}
