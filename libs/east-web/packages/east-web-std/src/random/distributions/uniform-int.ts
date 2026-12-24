/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Vendored from npm package 'random' (https://github.com/transitive-bullshit/random)
 * Originally by Travis Fischer, distributed under MIT license
 *
 * Ported verbatim from east-node-std's src/random/distributions/uniform-int.ts
 * (libs/east-node/packages/east-node-std/src/random/distributions/uniform-int.ts):
 * a seeded stream must stay bit-identical to east-node-std's, which
 * test/random.spec.ts checks.
 */

import type RNG from "../rng.js";

export default (random: RNG, min: bigint, max: bigint) => {
    // Counted in whole numbers: a Number is short of digits past 2^53
    const span = max - min + 1n;

    return () => {
        const offset = BigInt(Math.floor(random.next() * Number(span)));
        // Number(span) can round up past the span: held within it
        return min + (offset < span ? offset : span - 1n);
    };
};
