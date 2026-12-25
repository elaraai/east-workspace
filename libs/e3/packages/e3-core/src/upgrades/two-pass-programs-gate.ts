/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The repository upgrade gate that marks a repository as able to hold programs
 * that functions run before (`BeforeType`, #2100), which a package exported
 * since names in an `edit` mutation and a load.
 *
 * No repository an earlier release wrote holds one, and an object of one reads
 * with none, so applying the step rewrites nothing. Recording it keeps every
 * earlier release out (`RepoLayoutError`): one's gc, which does not know the
 * field, would delete the functions it names.
 *
 * @packageDocumentation
 */

import type { RepositoryUpgrade } from '../storage/interfaces.js';

/** The name a repository's record keeps once the gate is applied. */
export const TWO_PASS_PROGRAMS_GATE = 'two-pass-programs-gate';

/** Keeps a release that does not know functions run before a program from
 *  opening, or sweeping, a repository that may name some. */
export const twoPassProgramsGate: RepositoryUpgrade = {
  name: TWO_PASS_PROGRAMS_GATE,
  apply(): Promise<string | null> {
    return Promise.resolve(null);
  },
};
