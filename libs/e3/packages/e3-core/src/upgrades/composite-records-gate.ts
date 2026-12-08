/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The repository upgrade gate that marks a repository as able to store
 * `$composite_record` envelopes and widened `RecordObjectType` objects
 * carrying declared `sources`.
 *
 * Existing repositories hold neither object kind, so applying this step
 * rewrites no existing records. Recording the step in the repository's record
 * guarantees that any earlier e3 release (API server, Step Functions worker,
 * or GC sweep that does not know `$composite_record` or widened
 * `RecordObjectType`) refuses to open the repository (`RepoLayoutError`)
 * rather than treating those objects as leaves and sweeping their children.
 *
 * @packageDocumentation
 */

import type { RepositoryUpgrade } from '../storage/interfaces.js';

/** The name a repository's record keeps once the composite-records gate is applied. */
export const COMPOSITE_RECORDS_GATE = 'composite-records-gate';

/**
 * Gate upgrade preventing older e3 releases from opening (or running GC over)
 * repositories that may hold `$composite_record` envelopes or widened
 * `RecordObjectType` declarations.
 */
export const compositeRecordsGate: RepositoryUpgrade = {
  name: COMPOSITE_RECORDS_GATE,
  apply(): Promise<string | null> {
    return Promise.resolve(null);
  },
};
