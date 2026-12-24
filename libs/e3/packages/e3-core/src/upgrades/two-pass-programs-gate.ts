/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The repository upgrade gate that marks a repository as able to hold two-pass
 * programs (`TwoPassProgramType`, #2100), which a package exported since names
 * as an `edit` mutation's program and a load's.
 *
 * No repository an earlier release wrote holds one, so applying the step
 * rewrites nothing. Recording it keeps every earlier release out
 * (`RepoLayoutError`): one would hand a runner the program as a function's IR,
 * and its gc, which takes the object for a value that names nothing, would
 * delete the two functions the object names.
 *
 * @packageDocumentation
 */

import type { RepositoryUpgrade } from '../storage/interfaces.js';

/** The name a repository's record keeps once the gate is applied. */
export const TWO_PASS_PROGRAMS_GATE = 'two-pass-programs-gate';

/** Keeps a release that does not know a two-pass program from opening, or
 *  sweeping, a repository that may hold one. */
export const twoPassProgramsGate: RepositoryUpgrade = {
  name: TWO_PASS_PROGRAMS_GATE,
  apply(): Promise<string | null> {
    return Promise.resolve(null);
  },
};
