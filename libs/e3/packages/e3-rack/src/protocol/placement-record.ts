/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Where a local repository's latest rack run placed its work, as that run
 * keeps it in the repository's `rack/` directory for another process to read:
 * the terminal UI watching the run. Pure: read by a process that loads no hub.
 */

import { ArrayType, BooleanType, DateTimeType, IntegerType, OptionType, StringType, StructType, VariantType, decodeBeast2For, encodeBeast2For, type ValueTypeOf } from '@elaraai/east';
import { ExecutionOwnerType } from '@elaraai/e3-types';
import { RackResourcesType } from './control.js';

/**
 * The directory of a repository that holds its workspaces' placement
 * records, as path segments under the repository: callers join them with
 * `node:path`.
 */
export const PLACEMENT_RECORD_DIR: readonly string[] = ['rack', 'placement'];

/**
 * The file name of a workspace's placement record in
 * {@link PLACEMENT_RECORD_DIR}: a workspace's name is already a directory's
 * name in a local repository's layout.
 *
 * @param workspace - The workspace
 * @returns Its file name, `<workspace>.beast2`
 * @example
 * const file = join(repo, ...PLACEMENT_RECORD_DIR, placementRecordFile('main'));
 */
export function placementRecordFile(workspace: string): string {
  return `${workspace}.beast2`;
}

/**
 * The most bytes a placement record is read at: one entry per task, so a
 * record of ten thousand tasks is some tens of KB and one of two hundred
 * thousand under 2 MiB. A file larger than this at the record's path is no
 * record a run wrote, and a reader takes it as none without reading it: a
 * reader decodes the record on each of its ticks, so the bound is kept near
 * the largest real record.
 */
export const PLACEMENT_RECORD_MAX_BYTES = 4 * 1024 * 1024;

/**
 * Where one task of a rack run is, by the run's placement events:
 * - `rack`: a rack claimed it, or, for a split task, claimed one of its
 *   units, since `since`;
 * - `queued`: its lease waits for a rack with room, asking `cores`, `memory`
 *   (what it reserves, in bytes) and a GPU when `gpu`, since `since`; `rack`
 *   is the rack with the most memory free, and `free` what that rack has free
 *   when it admits by its resources;
 * - `fell_back`: a rack was to run it, and this machine runs it after all, by
 *   `reason` (its `fallback:` prefix dropped).
 *
 * A task never a rack's has no entry.
 */
export const RackPlacementWhereType = VariantType({
  fell_back: StructType({ reason: StringType }),
  queued: StructType({ rack: StringType, cores: IntegerType, memory: IntegerType, gpu: BooleanType, free: OptionType(RackResourcesType), since: DateTimeType }),
  rack: StructType({ rack: StringType, since: DateTimeType }),
});

/**
 * One task's entry of a placement record: where it is, and, of a split task
 * whose units went to a rack, how many of them a rack claimed (each once,
 * though it was leased again), wait for a rack now, and ran here after a
 * rack.
 */
export const RackPlacementTaskType = StructType({
  task: StringType,
  where: RackPlacementWhereType,
  units: OptionType(StructType({ rack: IntegerType, queued: IntegerType, fellBack: IntegerType })),
});

/**
 * A rack run's placement record: what one `e3 dataflow run` of a workspace
 * with a rack knows of where its work runs, which the run rewrites whole as
 * its work is placed and once more, `final`, as its rack session closes.
 *
 * - `runId` names the run: its run state's id, which the dataflow poll
 *   answers as `runId`. A reader draws a record only for the run it names.
 * - `owner` is the process that runs the run. A reader takes a record that is
 *   not `final` whose owner has exited as no record: its writer died.
 * - `at` is when the record was written.
 * - `racks` are the compatible racks of the session's latest snapshot: each
 *   one's resources, all it has and what of them is free, when it admits by
 *   its resources, and its slots, total and busy. A reader says what a queued
 *   task's rack has free from this, refreshed with each write, rather than
 *   from what the rack had free as the task's wait began.
 * - `claimed` is how many of the run's leases a rack holds now, as `e3 rack
 *   status` counts a session's claimed leases.
 * - `tasks` holds one entry per task a rack was to run.
 * - `summary` is what the run's rack work came to so far, as the run's
 *   `Rack summary:` line counts it.
 *
 * @remarks
 * Transient, of a local repository's own layout: never state. Each rack run
 * of the workspace rewrites it whole; a reader that cannot decode it, or whose
 * run it does not name, ignores it; nothing upgrades it. So no repository
 * upgrade step ships for it, now or when this type changes.
 */
export const RackPlacementRecordType = StructType({
  runId: StringType,
  workspace: StringType,
  owner: ExecutionOwnerType,
  final: BooleanType,
  at: DateTimeType,
  racks: ArrayType(StructType({
    label: StringType,
    resources: OptionType(StructType({ total: RackResourcesType, free: RackResourcesType })),
    slots: StructType({ total: IntegerType, busy: IntegerType }),
  })),
  claimed: IntegerType,
  tasks: ArrayType(RackPlacementTaskType),
  summary: StructType({
    placed: ArrayType(StructType({ rackLabel: StringType, tasks: IntegerType, units: IntegerType, calls: IntegerType })),
    waited: IntegerType,
    longestWaitMs: IntegerType,
    ranAgain: IntegerType,
    transfersRetried: IntegerType,
    ranLocally: IntegerType,
  }),
});

/** A rack run's placement record, decoded. */
export type RackPlacementRecord = ValueTypeOf<typeof RackPlacementRecordType>;
/** One task's entry of a placement record. */
export type RackPlacementTask = ValueTypeOf<typeof RackPlacementTaskType>;

const encode = encodeBeast2For(RackPlacementRecordType);
const decode = decodeBeast2For(RackPlacementRecordType);

/**
 * Encodes a placement record as the file holds it: beast2 of
 * {@link RackPlacementRecordType}.
 *
 * @param record - The record
 * @returns Its bytes
 */
export function encodePlacementRecord(record: RackPlacementRecord): Uint8Array {
  return encode(record);
}

/**
 * Decodes a placement record's bytes.
 *
 * @param bytes - The file's bytes
 * @returns The record, or null for bytes of any other type, a record of an
 *   earlier form among them, or bytes that are no beast2 at all; never throws
 * @example
 * const record = decodePlacementRecord(await readFile(file));
 * if (record !== null && record.final) console.log(record.summary);
 */
export function decodePlacementRecord(bytes: Uint8Array): RackPlacementRecord | null {
  try {
    return decode(bytes);
  } catch {
    return null;
  }
}
