/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * `e3 verify` command — 3-tier streaming record integrity verifier.
 *
 * Usage:
 *   e3 verify <repo> <record> -w <ws> [--structural | --segments | --equivalence] [--history-limit <n>] [--json]
 *
 * Safe on multi-million-row production records:
 *   - `--structural` (default): 0 segment downloads — checks state envelope,
 *     manifests, composite splice equality, fences, index declarations, and
 *     bounded commit chain.
 *   - `--segments`: 1 segment in RAM at a time — verifies byte lengths,
 *     SHA-256 digests, headers, row counts, fences, strict ascending East key
 *     order, composite source-tag purity, and summary bounds.
 *   - `--equivalence`: bounded streaming RAM — runs each index's compiled
 *     `buildIr` one primary segment at a time and checks 256-bit modular-sum
 *     multiset equivalence (entry indexes) or homomorphic digest + streaming
 *     S-way merge equivalence (summary indexes).
 */

import {
  DEFAULT_VERIFY_HISTORY_LIMIT,
  LocalStorage,
  verifyRecord,
  type VerifyRecordReport,
  type VerifyTier,
} from '@elaraai/e3-core';
import { exitError, formatError, parseRepoLocation, shortHash } from '../utils.js';

/** CLI options for `e3 verify`. */
export interface VerifyCommandOptions {
  workspace?: string;
  structural?: boolean;
  segments?: boolean;
  equivalence?: boolean;
  historyLimit?: string;
  json?: boolean;
}

/**
 * Parses and validates CLI flags for `e3 verify`.
 *
 * @param options - Raw commander flags
 * @returns Validated tier and history limit
 */
export function resolveVerifyOptions(options: VerifyCommandOptions): { tier: VerifyTier; historyLimit: number } {
  const chosen: VerifyTier[] = [];
  if (options.structural) chosen.push('structural');
  if (options.segments) chosen.push('segments');
  if (options.equivalence) chosen.push('equivalence');
  if (chosen.length > 1) {
    throw new Error(`Pass at most one verification tier flag (--structural, --segments, --equivalence); got ${chosen.map((t) => `--${t}`).join(', ')}`);
  }
  const tier: VerifyTier = chosen[0] ?? 'structural';

  let historyLimit = DEFAULT_VERIFY_HISTORY_LIMIT;
  if (options.historyLimit !== undefined) {
    if (!/^\d+$/.test(options.historyLimit)) {
      throw new Error(`--history-limit must be a non-negative integer, got '${options.historyLimit}'`);
    }
    historyLimit = Number.parseInt(options.historyLimit, 10);
    if (!Number.isSafeInteger(historyLimit) || historyLimit < 0) {
      throw new Error(`--history-limit must be a non-negative safe integer, got '${options.historyLimit}'`);
    }
  }
  return { tier, historyLimit };
}

/** Formats a {@link VerifyRecordReport} for terminal display. */
export function formatVerifyReport(report: VerifyRecordReport): string {
  const lines: string[] = [];
  const status = report.ok ? 'OK' : 'FAILED';
  const head = report.stateHash ? shortHash(report.stateHash) : '(none)';
  const trunc = report.historyTruncated ? '+' : '';
  lines.push(
    `verify ${report.workspace}.${report.record} (${report.kind}, tier=${report.tier}): ${status} `
    + `[state=${head}, commits=${report.commitsChecked}${trunc}, sources=${report.sourcesChecked}, `
    + `indexes=${report.indexesChecked}, segments=${report.segmentsChecked}, rows=${report.rowsChecked}]`,
  );
  for (const issue of report.issues) {
    lines.push(`  [${issue.tier}:${issue.code}] ${issue.message}`);
  }
  return lines.join('\n');
}

/** `e3 verify` entry point. */
export async function verifyCommand(
  repoArg: string,
  record: string,
  options: VerifyCommandOptions,
): Promise<void> {
  try {
    if (!options.workspace) {
      exitError('e3 verify requires --workspace (records hold live workspace state)');
    }
    const { tier, historyLimit } = resolveVerifyOptions(options);
    const location = await parseRepoLocation(repoArg);
    if (location.type !== 'local') {
      exitError('e3 verify runs where the record is: point it at the local repository path');
      return;
    }

    const storage = new LocalStorage();
    const report = await verifyRecord(storage, location.path, options.workspace, record, { tier, historyLimit });
    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatVerifyReport(report));
    }
    if (!report.ok) {
      process.exit(1);
    }
  } catch (err) {
    exitError(formatError(err));
  }
}
