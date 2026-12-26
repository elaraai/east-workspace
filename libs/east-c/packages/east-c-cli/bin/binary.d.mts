/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE.md for details.
 */

/** This machine, as east-c's platform packages name it: `linux-x64`, say. */
export declare const EAST_C_TARGET: string;

/**
 * The path of this machine's east-c binary.
 *
 * @returns The binary's path
 * @throws {Error} When there is none: no binary is built for this machine, or
 *   its platform package is not installed. The message says which, and what to
 *   install.
 */
export declare function eastCBinary(): string;
